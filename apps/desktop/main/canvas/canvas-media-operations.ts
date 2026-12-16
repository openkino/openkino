import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { z } from 'zod';
import type { mediaOperationSchema, StepProgress } from '../../../../packages/shared/domain/canvas-step-runs';
import { publicCompositionDocumentSchema } from '../../../../packages/shared/media/composition/document';
import type { CanvasNode, Project } from '../../../../packages/shared/ipc/types';
import { effectiveMediaNode } from '../../../../packages/shared/media/media-slot';
import { canvasNodeVersion } from './canvas-node-version';
import type { WhisperWords } from '../media/local-asr';
import { lyricAlignmentOptionsSchema } from '../../../../packages/shared/media/media-analysis/options';
import {
  analyzeBeats,
  analyzeAudioAlignment,
  analyzeLipSync,
  transcribeAudioInWorker,
  alignLyricsInWorker,
  serializeAnalysisInWorker,
} from '../media/media-analysis';
import { parseMediaFilterGraph } from '../media/media-filter-graph';
import { preflightProcessMedia } from '../media/media-capabilities';
import { renderComposition } from '../generation/composition-render';
import { runMedia, mediaRuntimeInfo } from '../media/media';
import { importCanvasFiles, importFilesSchema } from './canvas-import-files';
import { CanvasMediaNotCommitted } from './canvas-media-service';
import type { ProjectStore } from './storage';
import { executeCanvasQualityReport } from './canvas-quality-report';
import { contentHash, fileHash } from '../generation/composition-contract';
import {
  compositionRenderFields,
  type CompositionRenderRequest,
} from '../../../../packages/shared/media/composition/render';
import { analyzeSubjects } from '../media/media-analysis';
import { subjectAnalysisSchema } from '../../../../packages/shared/media/subject-analysis';
import { readAnalysisText } from '../generation/analysis-text';
import { compositionRevision } from '../../../../packages/shared/domain/edit-node';
import { canvasOutputs } from './canvas-shortcut-plans';
import { importAsset, discardPublishedAsset } from '../media/media';

/** Resolve all graphics before heavy work and bind every draft/font/image to the receipt. */
export async function compositionProjectInputs(
  project: Project,
  resolveAsset: (id: string) => Promise<string>,
  bindNode: (id: string, version: string) => void,
  signal?: AbortSignal,
  progress?: (p: StepProgress) => void,
) {
  return async (doc: ReturnType<typeof publicCompositionDocumentSchema.parse>) => {
    const dependencies: Record<string, unknown> = Object.create(null),
      issues: string[] = [];
    const subjects: Record<string, ReturnType<typeof subjectAnalysisSchema.parse>> = Object.create(null);
    for (const shot of doc.shots) {
      const ref = shot.subjectAnalysis;
      if (!ref || subjects[ref.nodeId]) continue;
      try {
        const node = project.nodes.find(n => n.id === ref.nodeId);
        if (!node || canvasNodeVersion(project, node) !== ref.expectedVersion || !node.text)
          throw Error('Subject analysis node missing or changed');
        const sourceFile = await resolveAsset(shot.assetId);
        const analysis = subjectAnalysisSchema.parse(
          JSON.parse((await readAnalysisText(node, path.dirname(sourceFile)))!),
        );
        if (analysis.source.assetId !== shot.assetId) throw Error('Subject analysis belongs to another asset');
        if (analysis.source.sha256 && (await fileHash(await resolveAsset(shot.assetId))) !== analysis.source.sha256)
          throw Error('Subject source bytes changed; rerun analysis explicitly');
        bindNode(ref.nodeId, ref.expectedVersion);
        subjects[ref.nodeId] = analysis;
        dependencies[`subjects:${ref.nodeId}`] = { version: ref.expectedVersion, contentHash: contentHash(analysis) };
      } catch (error) {
        issues.push(`subject_dependency: ${ref.nodeId}: ${String(error)}`);
      }
    }
    return { dependencies, issues, subjects };
  };
}

export function renderableComposition(node: CanvasNode) {
  return publicCompositionDocumentSchema.parse(node.composition);
}

/** Read-only project inspection: lossless original-time composition pixels, no import/commands/providers. */
export async function inspectCanvasComposition(options: {
  store: ProjectStore;
  project: Project;
  nodeId: string;
  expectedVersion: string;
  times?: number[];
  preflightOnly?: boolean;
  cacheMode?: 'reuse' | 'bypass';
  cacheMaxBytes?: number;
  signal?: AbortSignal;
  validate: () => void;
}) {
  const { store, project, signal, validate } = options,
    node = project.nodes.find(n => n.id === options.nodeId);
  if (!node || canvasNodeVersion(project, node) !== options.expectedVersion) throw Error('合成版本已变化');
  const doc = renderableComposition(node),
    versions = new Map<string, string>(),
    assetSnapshots = new Map<string, string>();
  const check = () => {
    validate();
    const p = store.get(project.id);
    for (const [id, v] of versions) {
      const n = p.nodes.find(n => n.id === id);
      if (!n || canvasNodeVersion(p, n) !== v) throw Error('合成图形依赖版本已变化');
    }
    for (const [id, v] of assetSnapshots) if (JSON.stringify(p.assets[id]) !== v) throw Error('合成资源已变化');
  };
  const resolveAsset = async (id: string) => {
    check();
    const asset = project.assets[id];
    if (!asset) throw Error(`缺失资源 ${id}`);
    const root = await fs.realpath(store.assetDirectory),
      file = await fs.realpath(asset.path);
    if (path.dirname(file) !== root || !(await fs.stat(file)).isFile()) throw Error('合成资源不在当前项目素材目录');
    assetSnapshots.set(id, JSON.stringify(asset));
    return file;
  };
  const prepare = await compositionProjectInputs(project, resolveAsset, (id, v) => versions.set(id, v), signal);
  const inputs = await prepare(doc);
  if (inputs.issues.length && !options.preflightOnly)
    throw Error(`Composition preflight failed: ${inputs.issues.join('; ')}`);
  const temporary = await fs.mkdtemp(path.join(store.assetDirectory, '.composition-inspection-'));
  try {
    const receipt = await renderComposition({
      doc,
      ...inputs,
      cacheMode: options.cacheMode,
      cacheMaxBytes: options.cacheMaxBytes,
      preflightIssues: inputs.issues.map(message => ({ kind: 'graphics_dependency', message })),
      ...(options.preflightOnly
        ? { preflightOnly: true }
        : { frames: options.times!.map(t => Math.round(t * doc.fps)) }),
      out: path.join(temporary, 'inspect'),
      resolveAssetPath: resolveAsset,
      cacheDir: path.join(store.assetDirectory, '.composition-cache'),
      signal,
    });
    check();
    return {
      receipt,
      validate: check,
      frames: await Promise.all(
        (receipt.frames ?? []).map(async frame => ({ ...frame, png: await fs.readFile(frame.file) })),
      ),
    };
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
}

export { alignLyrics } from '../../../../packages/shared/media/media-analysis/lyrics';

export async function executeCanvasMediaOperation(options: {
  store: ProjectStore;
  project: Project;
  args: z.infer<typeof mediaOperationSchema>;
  stableId: string;
  signal: AbortSignal;
  validate: (project: Project) => void;
  progress?: (progress: StepProgress) => void;
  beforeCommit?: () => Promise<void>;
}) {
  if (options.args.operation === 'quality_report')
    return executeCanvasQualityReport({ ...options, args: options.args });
  const { store, project, args, stableId, signal } = options;
  const operationStarted = performance.now();
  let compositionProgress: StepProgress | undefined;
  const source = project.nodes.find(n => n.id === args.nodeId);
  if (!source) throw new CanvasMediaNotCommitted(Error('来源节点不存在'));
  const nodes = new Map([[source.id, canvasNodeVersion(project, source)]]),
    assets = new Map<string, string>();
  const validate = (current: Project) => {
    signal.throwIfAborted();
    options.validate(current);
    for (const [id, version] of nodes) {
      const node = current.nodes.find(n => n.id === id);
      if (!node || canvasNodeVersion(current, node) !== version) throw Error('媒体来源节点已变化，请重新读取');
    }
    for (const [id, snapshot] of assets)
      if (JSON.stringify(current.assets[id]) !== snapshot) throw Error('合成素材已变化，请重新读取');
  };
  const resolveAsset = async (id: string) => {
    validate(store.get(project.id));
    const asset = project.assets[id];
    if (!asset) throw Error('素材不属于当前项目');
    const root = await fs.realpath(store.assetDirectory),
      file = await fs.realpath(asset.path);
    if (path.dirname(file) !== root || !(await fs.stat(file)).isFile()) throw Error('媒体输入必须是应用素材文件');
    assets.set(id, JSON.stringify(asset));
    return file;
  };
  const resolveNode = async (target: { nodeId: string; expectedVersion: string }) => {
    const node = project.nodes.find(n => n.id === target.nodeId);
    if (!node || canvasNodeVersion(project, node) !== target.expectedVersion) throw Error('媒体输入版本已变化');
    nodes.set(node.id, target.expectedVersion);
    const id = effectiveMediaNode(project, node).assetId;
    if (!id) throw Error('媒体节点没有已保存的资产');
    return { asset: project.assets[id], file: await resolveAsset(id) };
  };
  const progress = (done: number, total: number, stage: string) => {
    signal.throwIfAborted();
    options.progress?.({ done, total, stage });
  };
  let temporary: string | undefined,
    analysisFile: string | undefined,
    analysisFileCreated = false,
    compositionManifestFile: string | undefined,
    compositionManifestCreated = false,
    compositionManifestSha256: string | undefined,
    committed = false,
    processing: Record<string, unknown> | undefined,
    compositionReceipt: Awaited<ReturnType<typeof renderComposition>> | undefined,
    outputFiles: string[] | undefined;
  try {
    validate(store.get(project.id));
    temporary = await fs.mkdtemp(path.join(store.assetDirectory, '.media-operation-'));
    let file: string, textContents: Map<string, string> | undefined;
    const derivedFrom = [{ nodeId: source.id, expectedVersion: args.expectedVersion }];
    if (args.operation === 'analyze_subjects') {
      const input = await resolveNode(args);
      if (input.asset.kind !== 'video') throw Error('Subject analysis requires a saved video');
      progress(0, 1, '分析主体与人物蒙版');
      const sourceHash = await fileHash(input.file),
        observation = await analyzeSubjects(input.file, args.subjects ?? {}, signal);
      if ((await fileHash(input.file)) !== sourceHash) throw Error('Subject source bytes changed during analysis');
      const analysis = subjectAnalysisSchema.parse({
        ...observation,
        schemaVersion: 1,
        source: { nodeId: source.id, assetId: input.asset.id, version: args.expectedVersion, sha256: sourceHash },
      });
      analysisFile = path.join(store.assetDirectory, `${stableId}.analysis.json`);
      const json = await serializeAnalysisInWorker(analysis, signal),
        handle = await fs.open(analysisFile, 'wx', 0o600);
      analysisFileCreated = true;
      try {
        await handle.writeFile(json);
        await handle.sync();
      } finally {
        await handle.close();
      }
      file = analysisFile;
      textContents = new Map([[file, json]]);
    } else if (args.operation === 'analyze_audio') {
      const input = await resolveNode(args);
      if (!['audio', 'video'].includes(input.asset.kind)) throw Error('请选择音频或视频素材');
      const reference = args.alignTo ? await resolveNode(args.alignTo) : undefined;
      if (reference && !['audio', 'video'].includes(reference.asset.kind)) throw Error('对齐参考需要音频或视频素材');
      if (args.lipSync && input.asset.kind !== 'video') throw Error('视觉口型测量需要视频素材');
      if (args.alignTo)
        derivedFrom.push({ nodeId: args.alignTo.nodeId, expectedVersion: args.alignTo.expectedVersion });
      progress(0, 3, reference ? '准备音频对齐' : '识别词时间');
      const savedWords = (asset: typeof input.asset) =>
        asset.audioMetadata?.lyrics_sections
          ?.flatMap(section => section.lines ?? [])
          .flatMap(line => line.words ?? [])
          .filter(
            (word): word is { text: string; start: number; end: number } =>
              typeof word.text === 'string' &&
              typeof word.start === 'number' &&
              typeof word.end === 'number' &&
              word.end >= word.start,
          )
          .map(word => ({ text: word.text, start: word.start / 1000, end: word.end / 1000, p: 1 }));
      const timed = savedWords(input.asset);
      const transcript: WhisperWords | undefined =
        (args.alignTo || args.lipSync) && args.lyrics === undefined
          ? undefined
          : timed?.length
            ? { language: 'auto', model: 'platform_lyrics', words: timed, segments: [] }
            : await transcribeAudioInWorker(
                input.file,
                signal,
                !!reference,
                args.lyrics === undefined ? undefined : [args.lyrics],
              );
      progress(1, 3, reference ? '对齐参考音频' : '分析节拍');
      const referenceWords = args.alignTo?.words ?? (reference ? savedWords(reference.asset) : undefined);
      const alignment = reference
        ? {
            ...(await analyzeAudioAlignment(
              input.file,
              reference.file,
              {
                near: args.alignTo?.near,
                wordAlignment: args.alignTo?.wordAlignment,
                spectralAlignment: args.alignTo?.spectralAlignment,
                sourceWords: transcript?.words ?? (timed?.length ? timed : undefined),
                referenceWords: referenceWords?.length ? referenceWords : undefined,
              },
              signal,
            )),
            reference: {
              nodeId: args.alignTo!.nodeId,
              expectedVersion: args.alignTo!.expectedVersion,
              assetId: reference.asset.id,
            },
            referenceWordTiming: args.alignTo?.words
              ? 'provided-lyric-aligned'
              : referenceWords?.length
                ? 'platform_lyrics'
                : 'local-asr',
          }
        : undefined;
      let lipSync;
      if (args.lipSync) {
        progress(1, 3, '逐帧测量嘴部与人声');
        const lipOptions = typeof args.lipSync === 'object' ? args.lipSync : {};
        if (
          reference &&
          lipOptions.referenceStart === undefined &&
          (alignment?.status !== 'matched' || alignment.offsetSeconds === null)
        )
          throw Error('音频对齐不唯一；请在 lipSync.referenceStart 指定测量区间对应的参考人声起点');
        lipSync = await analyzeLipSync(
          input.file,
          reference?.file ?? input.file,
          {
            ...lipOptions,
            referenceStart: lipOptions.referenceStart ?? (lipOptions.start ?? 0) + (alignment?.offsetSeconds ?? 0),
          },
          signal,
        );
      }
      const drumStem = args.drumStem ? await resolveNode(args.drumStem) : undefined;
      const riserStem = args.riserStem ? await resolveNode(args.riserStem) : undefined;
      if (drumStem && !['audio', 'video'].includes(drumStem.asset.kind)) throw Error('鼓轨需要已保存的音频或视频素材');
      if (riserStem && !['audio', 'video'].includes(riserStem.asset.kind))
        throw Error('上升音效参考轨需要已保存的音频或视频素材');
      if (args.drumStem) derivedFrom.push(args.drumStem);
      if (args.riserStem) derivedFrom.push(args.riserStem);
      // Hit times always refer to the source timeline, including audio PTS gaps.
      const { hits, sections, hitDetection, ...beats } = await analyzeBeats(
        input.file,
        signal,
        true,
        args.hitOptions,
        drumStem?.file,
        riserStem?.file,
        args.beatOptions,
      );
      const analysis = {
        schemaVersion: 1,
        source: { nodeId: source.id, assetId: input.asset.id, version: args.expectedVersion },
        transcript,
        beats,
        hits,
        sections,
        hitDetection: {
          ...hitDetection,
          ...(args.drumStem ? { drumStem: { ...args.drumStem, assetId: drumStem!.asset.id } } : {}),
          ...(args.riserStem ? { riserStem: { ...args.riserStem, assetId: riserStem!.asset.id } } : {}),
        },
        ...(alignment ? { alignment } : {}),
        ...(lipSync ? { lipSync } : {}),
        ...(args.lyrics !== undefined && transcript
          ? {
              lyrics: await alignLyricsInWorker(args.lyrics, transcript.words, signal, args.lyricAlignment),
              lyricAlignment: lyricAlignmentOptionsSchema.parse(args.lyricAlignment ?? {}),
            }
          : {}),
      };
      progress(2, 3, '保存分析结果');
      // Large results use this project-owned JSON sidecar as authoritative text.
      // Its exact path is retained by the durable operation receipt.
      analysisFile = path.join(store.assetDirectory, `${stableId}.analysis.json`);
      const json = await serializeAnalysisInWorker(analysis, signal),
        handle = await fs.open(analysisFile, 'wx', 0o600);
      analysisFileCreated = true;
      try {
        await handle.writeFile(json);
        await handle.sync();
      } finally {
        await handle.close();
      }
      file = analysisFile;
      textContents = new Map([[file, json]]);
    } else if (args.operation === 'process_media') {
      const graph = parseMediaFilterGraph(args.graph);
      if (!graph.outputs.length) throw Error('滤镜图需要具名终端输出，例如 [out]');
      const runtime = await mediaRuntimeInfo();
      const { container, codec, audioCodec } = preflightProcessMedia(runtime, graph.filters, args.output);
      processing = {
        filters: graph.filters,
        container,
        encoder: codec,
        ...(args.output.kind === 'video' ? { audioEncoder: audioCodec } : {}),
        fileBindings: graph.bindings,
      };
      const input = await resolveNode(args);
      const extra = await Promise.all((args.extraInputs ?? []).map(resolveNode));
      derivedFrom.push(...(args.extraInputs ?? []));
      let boundGraph = args.graph;
      for (const [index, alias] of graph.bindings.entries()) {
        const binding = args.filterAssets?.[alias];
        if (!binding) throw Error(`缺少 filterAssets.${alias} 项目资产绑定`);
        // FFmpeg sees only an app-generated relative filename. No path quoting
        // ambiguity, original asset extension or user-supplied path enters graph.
        const lut = new RegExp(`\\bfile=@${alias}(?=[:;,\\[\\]\\s]|$)`).test(args.graph);
        const filename = `filter-${index}.${lut ? 'cube' : 'acv'}`,
          destination = path.join(temporary, filename);
        if (typeof binding === 'string') await fs.copyFile(await resolveAsset(binding), destination);
        else {
          const node = project.nodes.find(n => n.id === binding.nodeId);
          if (!node || canvasNodeVersion(project, node) !== binding.expectedVersion || typeof node.text !== 'string')
            throw Error('滤镜数据节点不存在、没有文本或版本已变化');
          nodes.set(node.id, binding.expectedVersion);
          derivedFrom.push({ nodeId: node.id, expectedVersion: binding.expectedVersion });
          const text = (await readAnalysisText(node, store.assetDirectory))!;
          if (
            binding.format === 'acv_base64' &&
            !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(text.trim())
          )
            throw Error('曲线数据必须是有效 base64');
          await fs.writeFile(destination, binding.format === 'cube' ? text : Buffer.from(text.trim(), 'base64'), {
            flag: 'wx',
            mode: process.platform === 'win32' ? 0o600 : 0o400,
          });
        }
        if (process.platform !== 'win32') await fs.chmod(destination, 0o400);
        boundGraph = boundGraph.replace(
          new RegExp(`((?:file|psfile)=)@${alias}(?=[:;,\\[\\]\\s]|$)`, 'g'),
          `$1${filename}`,
        );
      }
      file = path.join(temporary, `处理结果.${container}`);
      progress(0, 1, '处理媒体');
      await runMedia(
        'ffmpeg',
        [
          '-v',
          'error',
          '-nostdin',
          '-n',
          ...[input, ...extra].flatMap(value => [
            '-protocol_whitelist',
            'file',
            '-format_whitelist',
            'mov,matroska,webm,mp3,wav,ogg,flac,aac,png_pipe,jpeg_pipe,webp_pipe,gif',
            '-i',
            value.file,
          ]),
          '-filter_complex',
          boundGraph,
          ...graph.outputs.flatMap(label => ['-map', `[${label}]`]),
          ...(args.output.kind === 'audio'
            ? ['-vn', '-c:a', codec]
            : [
                '-c:v',
                codec,
                ...(codec === 'h264_videotoolbox' ? ['-b:v', '8M'] : []),
                '-pix_fmt',
                codec.startsWith('prores') ? 'yuv422p10le' : 'yuv420p',
                ...(audioCodec ? ['-c:a', audioCodec] : []),
              ]),
          file,
        ],
        { signal, timeoutMs: 0, cwd: temporary },
      );
      // The graph decides which streams exist, so check the result before it is registered under output.kind.
      const streams =
        JSON.parse(
          await runMedia('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type', '-of', 'json', file], {
            signal,
          }),
        ).streams ?? [];
      if (!streams.some((stream: { codec_type?: string }) => stream.codec_type === args.output.kind))
        throw Error(
          args.output.kind === 'video' ? '处理结果没有视频流；纯音频请使用 output.kind=audio' : '处理结果没有音频流',
        );
    } else {
      const doc = renderableComposition(source);
      const filmName =
        (source.title || '')
          .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 80) || '合成视频';
      file = path.join(temporary, `${filmName}.${args.codec === 'prores_ks' ? 'mov' : 'mp4'}`);
      progress(0, 1, '准备合成素材');
      const prepare = await compositionProjectInputs(
          project,
          resolveAsset,
          (id, v) => nodes.set(id, v),
          signal,
          p => options.progress?.(p),
        ),
        inputs = await prepare(doc);
      if (inputs.issues.length) throw Error(`Composition preflight failed: ${inputs.issues.join('; ')}`);
      const settings = Object.fromEntries(
        Object.keys(compositionRenderFields)
          .filter(k => (args as any)[k] !== undefined)
          .map(k => [k, (args as any)[k]]),
      ) as CompositionRenderRequest;
      compositionReceipt = await renderComposition({
        doc,
        out: file,
        ...settings,
        ...inputs,
        signal,
        resolveAssetPath: resolveAsset,
        cacheDir: path.join(store.assetDirectory, '.composition-cache'),
        onProgress: p => {
          const stages: Record<string, string> = {
            source: '准备镜头',
            graphics: '截图透明图形',
            pixels: '合成画面',
            audio: '准备整片音频母带',
            encode: '编码视频',
            verify: '核验输出',
          };
          compositionProgress = {
            done: p.frame,
            total: p.totalFrames,
            stage: stages[p.phase ?? ''] ?? '处理合成',
            ...Object.fromEntries(
              ['phase', 'layer', 'shot', 'cumulativeFrames']
                .filter(k => (p as any)[k] !== undefined)
                .map(k => [k, (p as any)[k]]),
            ),
            elapsedSeconds: (performance.now() - operationStarted) / 1000,
          };
          options.progress?.(compositionProgress);
        },
      });
      if (compositionReceipt.frames) outputFiles = compositionReceipt.frames.map(f => f.file);
      derivedFrom.push(
        ...[...nodes]
          .filter(([id]) => id !== source.id)
          .map(([nodeId, expectedVersion]) => ({ nodeId, expectedVersion })),
      );
      compositionManifestFile = path.join(store.assetDirectory, `${stableId}.composition.json`);
      const manifestHandle = await fs.open(compositionManifestFile, 'wx', 0o600);
      compositionManifestCreated = true;
      try {
        await manifestHandle.writeFile(
          JSON.stringify(
            { ...compositionReceipt, frames: compositionReceipt.frames?.map(f => ({ ...f, file: undefined })) },
            null,
            2,
          ),
        );
        await manifestHandle.sync();
      } finally {
        await manifestHandle.close();
      }
      compositionManifestSha256 = await fileHash(compositionManifestFile);
    }
    validate(store.get(project.id));
    await options.beforeCommit?.();
    // Analysis and partial renders are working material; only a full render is the user's film.
    const workFile =
      args.operation === 'analyze_audio' ||
      args.operation === 'analyze_subjects' ||
      (args.operation === 'render_composition' &&
        Boolean((args as any).preview || (args as any).range || (args as any).frames));
    const result = await (async () => {
      const imported = await importCanvasFiles(
        store,
        project.id,
        importFilesSchema.parse({
          operationId: args.operationId,
          paths: outputFiles ?? [file],
          derivedFrom,
          ...(workFile ? { workFile: true } : {}),
        }),
        stableId,
        validate,
        { source: 'edit' },
        textContents,
      );
      if (args.operation !== 'render_composition' || workFile) return imported;
      const saved = await store.dispatchPrepared(
        () => ({
          type: 'batch',
          commands: imported.nodeIds.map(id => ({
            type: 'patch_node',
            id,
            patch: { compositionRenderRevision: compositionRevision(source.composition) },
          })),
        }),
        project.id,
        validate,
      );
      return { ...imported, revision: saved.revision, outputs: canvasOutputs(saved, imported.nodeIds) };
    })();
    committed = true;
    options.progress?.({
      ...compositionProgress,
      ...(compositionProgress
        ? { phase: 'completed', elapsedSeconds: (performance.now() - operationStarted) / 1000 }
        : {}),
      done: 1,
      total: 1,
      stage: '结果已保存',
    });
    return {
      ...result,
      paid: false,
      ...(analysisFile ? { analysisFile } : {}),
      ...(compositionReceipt
        ? {
            composition: {
              ...compositionReceipt,
              manifest: undefined,
              frames: compositionReceipt.frames?.map((f, i) => ({
                ...f,
                file: undefined,
                nodeId: result.nodeIds[i],
                assetId: result.assetIds[i],
              })),
            },
            compositionManifestFile,
            compositionManifestSha256,
          }
        : {}),
      ...(processing ? { processing } : {}),
      technicalChecks: [{ operation: args.operation, persisted: true }],
      effectReview: { status: 'not_reviewed' },
    };
  } catch (error) {
    // If acknowledgement fails after commit, preserve outputs and uncertain receipt.
    if (store.get(project.id).nodes.some(node => node.id === `${stableId}-0`)) throw error;
    if (analysisFile && analysisFileCreated) await fs.rm(analysisFile, { force: true });
    if (compositionManifestFile && compositionManifestCreated) await fs.rm(compositionManifestFile, { force: true });
    throw new CanvasMediaNotCommitted(error);
  } finally {
    if (temporary)
      await fs.rm(temporary, { recursive: true, force: true }).catch(error => {
        if (!committed) throw error;
      });
  }
}
