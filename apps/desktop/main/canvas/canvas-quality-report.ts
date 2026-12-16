import { promises as fs, statSync } from 'node:fs';
import path from 'node:path';
import type { z } from 'zod';
import { createNode } from '../../../../packages/shared/domain/domain';
import {
  compositionDuration,
  publicCompositionDocumentSchema,
  compositionAssetIds,
} from '../../../../packages/shared/media/composition/document';
import {
  qualityReportOptionsSchema,
  qualityBindingSchema,
  type QualityBinding,
  type QualityReport,
} from '../../../../packages/shared/media/quality-report';
import type { mediaOperationSchema, StepProgress } from '../../../../packages/shared/domain/canvas-step-runs';
import type { CanvasNode, Project } from '../../../../packages/shared/ipc/types';
import { effectiveMediaNode } from '../../../../packages/shared/media/media-slot';
import type { ProjectStore } from './storage';
import { canvasNodeVersion } from './canvas-node-version';
import { canvasOutputs } from './canvas-shortcut-plans';
import { CanvasMediaNotCommitted } from './canvas-media-service';
import {
  hashQualityFile,
  qualityHash,
  sourceQualityMedia,
  measureEncodedLoudness,
  measureEncoding,
} from '../media/quality-media';
import {
  measureTimelineQuality,
  validateQualityFrameGrid,
  type GraphicInput,
  type AlignmentInput,
  type SourceMedia,
} from '../generation/composition-quality';
import { measureGraphicSafety } from '../media/quality-graphics';
import { qualitySongClock } from '../media/quality-clock';
import { runMedia } from '../media/media';
import {
  readAnalysisText,
  compactAnalysisText,
  analysisReference,
  ANALYSIS_INLINE_BYTES,
} from '../generation/analysis-text';

type Args = Extract<z.infer<typeof mediaOperationSchema>, { operation: 'quality_report' }>;
const fileStamp = (file: string) => {
  const s = statSync(file);
  return `${s.dev}:${s.ino}:${s.size}:${s.mtimeMs}:${s.ctimeMs}`;
};

/** Live status is separate from the immutable measurement JSON. Reading a
 * completed receipt never silently reruns measurements or rewrites its proof. */
export function qualityReportStatus(
  project: Project,
  node: CanvasNode,
): { status: 'current' | 'stale'; reasons: string[]; compositionHash: string; renderAssetId: string } | undefined {
  if (!node.text?.trimStart().startsWith('{') || !node.text.includes('"openkino-quality-report"')) return;
  let binding: QualityBinding;
  try {
    const report = (analysisReference(node.text)?.summary ?? JSON.parse(node.text)) as QualityReport;
    if (report.kind !== 'openkino-quality-report' || report.schemaVersion !== 1) return;
    const parsed = qualityBindingSchema.safeParse(report.binding);
    if (!parsed.success)
      return { status: 'stale', reasons: ['invalid_report_binding'], compositionHash: '', renderAssetId: '' };
    binding = parsed.data;
  } catch {
    return;
  }
  const reasons: string[] = [],
    composition = project.nodes.find(n => n.id === binding.compositionNodeId),
    render = project.nodes.find(n => n.id === binding.renderNodeId);
  if (!composition || qualityHash(composition.composition) !== binding.compositionHash)
    reasons.push('composition_changed_or_missing');
  if (
    !render ||
    effectiveMediaNode(project, render).assetId !== binding.renderAssetId ||
    !project.assets[binding.renderAssetId]
  )
    reasons.push('render_changed_or_missing');
  for (const dep of binding.dependencies) {
    const n = project.nodes.find(n => n.id === dep.nodeId);
    if (!n || canvasNodeVersion(project, n) !== dep.version) reasons.push(`dependency_changed:${dep.nodeId}`);
  }
  for (const asset of binding.assets) {
    const current = project.assets[asset.assetId];
    if (!current || qualityHash(current) !== asset.metadataHash) reasons.push(`asset_changed:${asset.assetId}`);
    else
      try {
        if (fileStamp(current.path) !== asset.fileStamp) reasons.push(`asset_file_changed:${asset.assetId}`);
      } catch {
        reasons.push(`asset_file_missing:${asset.assetId}`);
      }
  }
  return {
    status: reasons.length ? 'stale' : 'current',
    reasons,
    compositionHash: binding.compositionHash,
    renderAssetId: binding.renderAssetId,
  };
}

/** No provider, ASR, beat detection or composition rendering. Existing browser
 * capture is used only for content-only keyframe measurement in its sandbox. */
export async function executeCanvasQualityReport(input: {
  store: ProjectStore;
  project: Project;
  args: Args;
  stableId: string;
  signal: AbortSignal;
  validate: (project: Project) => void;
  progress?: (p: StepProgress) => void;
}) {
  const { store, project, args, stableId, signal } = input;
  const {
    operation: _op,
    operationId: _operationId,
    nodeId: _nodeId,
    expectedVersion: _expectedVersion,
    ...rawOptions
  } = args;
  const options = qualityReportOptionsSchema.parse(rawOptions),
    nodes = new Map<string, string>(),
    assets = new Map<string, { metadataHash: string; sha256: string; file: string; stamp: string }>();
  const validate = (current: Project) => {
    signal.throwIfAborted();
    input.validate(current);
    for (const [id, version] of nodes) {
      const n = current.nodes.find(n => n.id === id);
      if (!n || canvasNodeVersion(current, n) !== version)
        throw Error(`Quality input changed: ${id}; rerun with current versions`);
    }
    for (const [id, a] of assets)
      if (qualityHash(current.assets[id]) !== a.metadataHash || fileStamp(a.file) !== a.stamp)
        throw Error(`Quality media changed during measurement: ${id}`);
  };
  const node = (target: { nodeId: string; expectedVersion: string }) => {
    const n = project.nodes.find(n => n.id === target.nodeId);
    if (!n || canvasNodeVersion(project, n) !== target.expectedVersion)
      throw Error(`Quality input version conflict: ${target.nodeId}`);
    nodes.set(n.id, target.expectedVersion);
    return n;
  };
  const jsonNode = async (target: { nodeId: string; expectedVersion: string }) => {
    const n = node(target),
      text = await readAnalysisText(n, store.assetDirectory);
    if (typeof text !== 'string') throw Error(`Quality evidence must be a text JSON node: ${n.id}`);
    return JSON.parse(text) as unknown;
  };
  const resolve = async (id: string) => {
    const existing = assets.get(id);
    if (existing) return existing.file;
    const a = project.assets[id];
    if (!a) throw Error(`Quality asset is not in project: ${id}`);
    const root = await fs.realpath(store.assetDirectory),
      file = await fs.realpath(a.path);
    if (path.dirname(file) !== root || !(await fs.stat(file)).isFile())
      throw Error('Quality inputs must be project-owned local asset files');
    const stamp = fileStamp(file),
      sha256 = await hashQualityFile(file, signal);
    if (fileStamp(file) !== stamp) throw Error('Quality input changed while hashing');
    assets.set(id, { metadataHash: qualityHash(a), sha256, file, stamp });
    validate(store.get(project.id));
    return file;
  };
  const progress = (done: number, total: number, stage: string) => {
    signal.throwIfAborted();
    input.progress?.({ done, total, stage });
  };
  let analysisFile: string | undefined;
  try {
    validate(store.get(project.id));
    const source = node(args),
      doc = publicCompositionDocumentSchema.parse(source.composition),
      render = node(options.render);
    validateQualityFrameGrid(doc);
    if (
      effectiveMediaNode(project, render).assetId !== options.render.assetId ||
      project.assets[options.render.assetId]?.kind !== 'video'
    )
      throw Error('Quality render asset must be the current persisted video on the specified render node');
    const file = await resolve(options.render.assetId),
      lyrics =
        typeof options.lyrics === 'string'
          ? options.lyrics
          : options.lyrics
            ? await readAnalysisText(node(options.lyrics), store.assetDirectory)
            : undefined;
    if (options.lyrics && typeof options.lyrics !== 'string' && typeof lyrics !== 'string')
      throw Error('Lyrics node has no text');
    const analysis = options.songAnalysis ? await jsonNode(options.songAnalysis) : undefined,
      graphics: GraphicInput[] = [],
      alignments: AlignmentInput[] = [],
      sourceMedia: Record<string, SourceMedia> = {},
      images = new Map<string, string>();
    for (const [i, shot] of doc.shots.entries()) {
      const id = shot.id ?? `shot:${i}`,
        a = options.alignments?.find(a => a.shotId === id) ?? shot.alignment;
      if (a) alignments.push({ shotId: id, data: await jsonNode(a), songShiftSeconds: a.songShiftSeconds });
    }
    for (const a of options.alignments ?? [])
      if (!doc.shots.some((s, i) => (s.id ?? `shot:${i}`) === a.shotId))
        throw Error(`Unknown alignment shotId: ${a.shotId}`);
    const ids = compositionAssetIds(doc);
    for (const [i, id] of ids.entries()) {
      progress(i, Math.max(1, ids.length), '检查源素材和文件指纹');
      const f = await resolve(id);
      if (doc.shots.some(s => s.assetId === id))
        try {
          sourceMedia[id] = await sourceQualityMedia(f, assets.get(id)!.sha256, signal);
        } catch (error) {
          signal.throwIfAborted();
          sourceMedia[id] = {
            duration: 0,
            sha256: assets.get(id)!.sha256,
            reason: `Source probe failed: ${error instanceof Error ? error.message : String(error)}`,
          };
        }
    }
    progress(0, 1, '测量成片响度与编码');
    const timeline = measureTimelineQuality({ doc, options, lyrics, analysis, graphics, alignments, sourceMedia });
    const loudness = await measureEncodedLoudness(file, options, signal),
      encoding = await measureEncoding(file, doc, options, signal);
    const clock = qualitySongClock(doc, analysis);
    const safeArea = await measureGraphicSafety({
      doc,
      graphics,
      thresholds: options.thresholds,
      signal,
      images,
      songOffset: clock.offset,
      progress: (done, total) => progress(done, total, '测量内容图层关键帧安全区'),
    });
    const ffmpegVersion = (await runMedia('ffmpeg', ['-version'], { signal })).split(/\r?\n/)[0];
    validate(store.get(project.id));
    const metrics = [...timeline, safeArea, loudness, encoding],
      binding: QualityBinding = {
        compositionNodeId: source.id,
        compositionHash: qualityHash(doc),
        renderNodeId: render.id,
        renderAssetId: options.render.assetId,
        renderHash: assets.get(options.render.assetId)!.sha256,
        dependencies: [...nodes].map(([nodeId, version]) => ({ nodeId, version })),
        assets: [...assets].map(([assetId, a]) => ({
          assetId,
          metadataHash: a.metadataHash,
          sha256: a.sha256,
          fileStamp: a.stamp,
        })),
      };
    const report: QualityReport = {
      kind: 'openkino-quality-report',
      schemaVersion: 1,
      createdAt: new Date().toISOString(),
      binding,
      inputManifestHash: qualityHash({ binding, options }),
      parameters: options,
      measurement: { engine: 'quality-report-v1', ffmpegVersion },
      scope: {
        songStart: clock.offset,
        songEnd: clock.offset + Math.round(compositionDuration(doc) * doc.fps) / doc.fps,
        fps: doc.fps,
        frames: Math.round(compositionDuration(doc) * doc.fps),
        compositionTimeOffset: doc.timeOffset ?? 0,
        clock,
      },
      metrics,
      verdict: metrics.some(m => m.status === 'fail')
        ? 'fail'
        : metrics.some(m => m.status === 'unknown')
          ? 'needs_review'
          : 'machine_checks_passed',
      visualReview: 'pending',
      humanComparableToReference: 'pending',
    };
    const reportNode = {
      ...createNode('text', source.x + source.width + 96, source.y),
      id: `${stableId}-0`,
      title: '质量报告',
      text: JSON.stringify(report, null, 2),
      workFile: true,
    };
    if (Buffer.byteLength(reportNode.text) > ANALYSIS_INLINE_BYTES) {
      const file = path.join(store.assetDirectory, `${stableId}.analysis.json`);
      const handle = await fs.open(file, 'wx', 0o600);
      analysisFile = file;
      try {
        await handle.writeFile(reportNode.text);
        await handle.sync();
      } finally {
        await handle.close();
      }
      reportNode.text = await compactAnalysisText(file, reportNode.text, store.assetDirectory);
    }
    progress(0, 1, '保存质量报告');
    const saved = await store.dispatchPrepared(
      () => ({
        type: 'batch',
        commands: [
          { type: 'create_node', node: reportNode, autoPlace: true },
          ...[...nodes.keys()].map((source, i) => ({
            type: 'connect' as const,
            edge: { id: `${stableId}-derived-${i}`, source, target: reportNode.id, role: 'derived' as const },
          })),
        ],
      }),
      project.id,
      validate,
    );
    progress(1, 1, '质量报告已保存');
    const summary = {
      verdict: report.verdict,
      compositionHash: binding.compositionHash,
      renderAssetId: binding.renderAssetId,
      metrics: metrics.map(m => ({
        id: m.id,
        status: m.status,
        violationCount: m.violations.length,
        reason: m.reason,
      })),
      visualReview: report.visualReview,
      humanComparableToReference: report.humanComparableToReference,
    };
    return {
      operationId: args.operationId,
      projectId: project.id,
      revision: saved.revision,
      status: 'completed',
      committed: true,
      undoable: true,
      paid: false,
      nodeIds: [reportNode.id],
      assetIds: [],
      outputs: canvasOutputs(saved, [reportNode.id]),
      summary,
      ...(analysisFile ? { analysisFile } : {}),
      technicalChecks: [{ operation: 'quality_report', persisted: true, ...summary }],
      effectReview: { status: 'not_reviewed' },
    };
  } catch (error) {
    if (store.get(project.id).nodes.some(n => n.id === `${stableId}-0`)) throw error;
    if (analysisFile) await fs.rm(analysisFile, { force: true });
    throw new CanvasMediaNotCommitted(error);
  }
}
