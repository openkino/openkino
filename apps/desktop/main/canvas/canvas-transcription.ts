import { createHash } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { canvasNodeAncestors } from '../../../../packages/shared/domain/canvas-node-snapshot';
import { createNode } from '../../../../packages/shared/domain/domain';
import { placeMediaGroup } from '../../../../packages/shared/media/media-placement';
import {
  canvasTranscriptionRequest,
  canvasTranscriptResult,
  formatCanvasTranscript,
  type CanvasTranscriptionReceipt,
  type CanvasTranscript,
} from '../../../../packages/shared/domain/canvas-transcript';
import type { CanvasNode, Command, Project } from '../../../../packages/shared/ipc/types';
import type { ProjectStore } from './storage';
import { editorTranscriptionResult, type RoutedWhisperWords } from '../editor/video-editor-asr';
import { TranscriptionConsentDeclined } from '../editor/editor-node-transcription';

type Recognize = (input: {
  file: string;
  engine: 'local';
  language?: string;
  signal: AbortSignal;
}) => Promise<RoutedWhisperWords>;
type Active = { controller: AbortController; work: Promise<void> };

function transcriptNodeId(assetId: string) {
  return 'transcript-' + createHash('sha256').update(assetId).digest('hex').slice(0, 32);
}

/** One durable transcript per source version in a project. The editor consumes its current text. */
export class CanvasTranscriptions {
  private active = new Map<string, Active>();

  private admissions = new Map<string, Promise<CanvasTranscriptionReceipt>>();

  constructor(
    private store: ProjectStore,
    private recognize: Recognize,
  ) {}

  async recoverInterrupted() {
    for (const project of this.store.all()) {
      const commands: Command[] = [];
      for (const node of project.nodes) {
        if (node.transcription?.status === 'running')
          commands.push({
            type: 'patch_node',
            id: node.id,
            patch: {
              transcription: { ...node.transcription, status: 'failed', error: '转写已中断，请从原素材重新发起。' },
            },
          });
      }
      if (commands.length)
        await this.store.dispatch(
          { type: 'batch', commands },
          project.id,
          undefined,
          false,
          undefined,
          undefined,
          false,
        );
    }
  }

  read(projectId: string, assetId: string) {
    const node = this.store.snapshot(projectId).nodes.find(candidate => candidate.id === transcriptNodeId(assetId));
    if (node?.transcription?.status !== 'complete') return undefined;
    const text = node.text!;
    return {
      nodeId: node.id,
      revision: createHash('sha256').update(text).digest('hex'),
      result: canvasTranscriptResult(node.transcription, text),
    };
  }

  async editorResult(input: {
    projectId: string;
    nodeId: string;
    assetId: string;
    operationId: string;
    language?: string;
    resume: boolean;
    signal: AbortSignal;
    validate: (project: Project) => void;
  }) {
    const project = this.store.snapshot(input.projectId);
    const published = this.read(project.id, input.assetId);
    if (published) return published;
    if (input.resume && !project.nodes.some(node => node.id === transcriptNodeId(input.assetId))) return undefined;
    let receipt = input.resume
      ? await this.status(project.id, transcriptNodeId(input.assetId))
      : await this.start(
          { projectId: project.id, nodeId: input.nodeId, assetId: input.assetId, operationId: input.operationId },
          input.validate,
          input.language,
        );
    while (receipt.status === 'running') {
      receipt = await this.status(project.id, receipt.nodeId, 45000, input.signal);
    }
    if (receipt.status === 'cancelled') throw new TranscriptionConsentDeclined();
    if (receipt.status === 'failed') throw new Error(receipt.error);
    return this.read(project.id, input.assetId)!;
  }

  private receipt(node: CanvasNode, reused: boolean): CanvasTranscriptionReceipt {
    const state = node.transcription!;
    return {
      nodeId: node.id,
      status: state.status,
      reused,
      ...(state.status === 'complete' && {
        engine: state.engine,
        model: state.model,
        fallbackReason: state.fallbackReason,
        parts: state.parts,
      }),
      ...(state.status === 'failed' && { error: state.error }),
    };
  }

  async status(
    projectId: string,
    nodeId: string,
    waitMs = 0,
    signal?: AbortSignal,
  ): Promise<CanvasTranscriptionReceipt> {
    const active = this.active.get(`${projectId}:${nodeId}`);
    if (active && waitMs > 0) {
      const timer = new AbortController();
      try {
        await Promise.race([
          active.work,
          delay(waitMs, undefined, { signal: signal ? AbortSignal.any([signal, timer.signal]) : timer.signal }),
        ]);
      } finally {
        timer.abort();
      }
    }
    signal?.throwIfAborted();
    const node = this.store.snapshot(projectId).nodes.find(candidate => candidate.id === nodeId);
    if (!node?.transcription) throw new Error('转写节点不存在');
    if (node.transcription.status === 'running' && !this.active.has(`${projectId}:${nodeId}`))
      return { nodeId, status: 'failed', reused: true, error: '转写已中断，请从原素材重新发起。' };
    return this.receipt(node, true);
  }

  async start(
    input: unknown,
    validate: (project: Project) => void,
    language?: string,
  ): Promise<CanvasTranscriptionReceipt> {
    const args = canvasTranscriptionRequest.parse(input);
    const nodeId = transcriptNodeId(args.assetId);
    const key = `${args.projectId}:${nodeId}`;
    validate(this.store.get(args.projectId));
    const pending = this.admissions.get(key);
    if (pending) return { ...(await pending), reused: true };
    const admission = this.admit(args, nodeId, key, validate, language).finally(() => this.admissions.delete(key));
    this.admissions.set(key, admission);
    return admission;
  }

  private async admit(
    args: ReturnType<typeof canvasTranscriptionRequest.parse>,
    nodeId: string,
    key: string,
    validate: (project: Project) => void,
    language?: string,
  ) {
    let admitted = false;
    let file = '';
    const state: CanvasTranscript = { sourceAssetId: args.assetId, operationId: args.operationId, status: 'running' };
    // Persist the node and provenance edge together before handing anything to the model.
    const saved = await this.store.dispatch(
      { type: 'batch', commands: [] },
      args.projectId,
      undefined,
      false,
      validate,
      project => {
        const source = project.nodes.find(node => node.id === args.nodeId);
        const asset = project.assets[args.assetId];
        if (source?.edit && (!asset || (asset.kind !== 'audio' && asset.kind !== 'video'))) {
          throw new Error(
            '该节点是剪辑节点，尚未导出带音轨的画布视频（当前 assetId 仅为封面图）。请先调用 read_edit 获取剪辑内部源素材路径（media[].path），若需转写可用 canvas_import_files 直接导入该源素材后再调用 canvas_transcription，或在画布已有原视频节点上发起转写，无需先导出临时成片。',
          );
        }
        if (
          !source ||
          !asset ||
          (asset.kind !== 'audio' && asset.kind !== 'video') ||
          (source.assetId !== asset.id && !source.mediaVersionAssetIds?.includes(asset.id))
        )
          throw new Error('请选择当前节点的音频或视频素材版本');
        if (asset.hasAudio === false) throw new Error('该素材没有音轨');
        if (canvasNodeAncestors(project, source).some(node => node.locked)) throw new Error('来源节点或所属分组已锁定');
        const existing = project.nodes.find(node => node.id === nodeId);
        if (
          existing?.transcription?.status === 'complete' ||
          this.active.has(key) ||
          existing?.transcription?.operationId === args.operationId
        )
          return { type: 'batch', commands: [] };
        file = path.resolve(this.store.assetDirectory, asset.path);
        admitted = true;
        if (existing) return { type: 'patch_node', id: nodeId, patch: { transcription: state } };
        const node = createNode('text', source.x + source.width + 48, source.y);
        delete node.config;
        delete node.prompt;
        const placed = placeMediaGroup(
          [{ ...node, id: nodeId, title: `${source.title.slice(0, 980)} · 转写稿`, transcription: state }],
          project.nodes,
        )[0];
        return {
          type: 'batch',
          commands: [
            { type: 'create_node', node: placed },
            { type: 'connect', edge: { id: `${nodeId}-source`, source: source.id, target: nodeId, role: 'derived' } },
          ],
        };
      },
    );
    if (!admitted) return this.status(args.projectId, nodeId);

    const controller = new AbortController();
    const work = this.run(args.projectId, nodeId, state, file, args.engine, controller.signal, language).finally(() =>
      this.active.delete(key),
    );
    this.active.set(key, { controller, work });
    // Detached from the initiating tool call. Persisted receipt remains authoritative.
    void work.catch(error => console.error('保存转写结果失败', error));
    return this.receipt(
      saved.nodes.find(node => node.id === nodeId)!,
      false,
    );
  }

  private async run(
    projectId: string,
    nodeId: string,
    state: CanvasTranscript,
    file: string,
    engine: 'local',
    signal: AbortSignal,
    language?: string,
  ) {
    let patch: Partial<CanvasNode>;
    try {
      const [root, source] = await Promise.all([realpath(this.store.assetDirectory), realpath(file)]);
      if (path.dirname(source) !== root) throw new Error('转写素材不属于当前画布的素材目录');
      const output = await this.recognize({ file: source, engine, signal, language });
      signal.throwIfAborted();
      const { languageCode, utterances, parts } = editorTranscriptionResult(output);
      patch = {
        text: formatCanvasTranscript(utterances),
        transcription: {
          ...state,
          status: 'complete',
          engine: output.metadata!.engine,
          model: output.model,
          ...(parts && { parts }),
          languageCode,
          original: utterances.map(({ start, end, text, words }) => ({ start, end, text, words })),
        },
      };
    } catch (error) {
      if (error instanceof TranscriptionConsentDeclined) {
        patch = { transcription: { ...state, status: 'cancelled' } };
      } else {
        console.error('转写失败', error);
        patch = {
          transcription: { ...state, status: 'failed', error: error instanceof Error ? error.message : String(error) },
        };
      }
    }
    await this.store.dispatch(
      { type: 'batch', commands: [] },
      projectId,
      undefined,
      false,
      undefined,
      (project): Command => {
        const node = project.nodes.find(candidate => candidate.id === nodeId);
        if (node?.transcription?.status !== 'running' || node.transcription.operationId !== state.operationId)
          return { type: 'batch', commands: [] };
        return { type: 'patch_node', id: nodeId, patch };
      },
      false,
    );
  }

  /** Undo/redo must not rewrite a transcript whose result is still being written. */
  isRunning(projectId: string, nodeId: string) {
    return this.active.has(`${projectId}:${nodeId}`);
  }

  async drain() {
    const active = [...this.active.values()];
    for (const { controller } of active) controller.abort(new Error('应用退出，转写已取消'));
    await Promise.allSettled(active.map(task => task.work));
  }
}
