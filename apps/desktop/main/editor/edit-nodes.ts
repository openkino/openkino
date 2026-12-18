// Edit nodes: a canvas video node that owns a film (packages/film, OpenFilm's format) in its own folder under the
// data root. The film is the timeline; every change to it goes through Studio's edit route (FilmHost.edit), the same
// path the editor page writes by. The canvas card (summary, cover, exports) is a projection of the film.
import type { DesktopLocale } from '../../../../packages/shared/ipc/desktop-language';
import { desktopMessage } from '../../../../packages/shared/i18n/desktop-i18n';
import path from 'node:path';
import { canvasHtmlRevision, canvasNodeVersion } from '../canvas/canvas-node-version';
import { createHash } from 'node:crypto';
import { copyFile, link, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { watch, type FSWatcher } from 'node:fs';
import type { CanvasNode, Command, MediaAsset, Project } from '../../../../packages/shared/ipc/types';
import { canvasNodeAncestors } from '../../../../packages/shared/domain/canvas-node-snapshot';
import { applyCommand, createNode } from '../../../../packages/shared/domain/domain';
import { createAddToGroupCommand, createGroupingCommand } from '../../../../packages/shared/domain/grouping';
import { resultBatchProjection } from '../../../../packages/shared/domain/result-batch';
import { FOLDER_CARD } from '../../../../packages/shared/domain/folders';
import {
  editNodeTitle,
  isEditNode,
  readingOrder,
  timelineExportRevision,
  type EditNodeState,
} from '../../../../packages/shared/domain/edit-node';
import { placeMediaGroup } from '../../../../packages/shared/media/media-placement';
import { editRatios, type EditRatio } from '../../../../packages/shared/ipc/video-editor';
import { executable, probe } from '../media/media';
import { persistEditOutput } from './edit-output';
import { getGifMetadataFromBytes } from '../../../../packages/shared/media/gif-metadata';
import { TimelineExport, type ExportPublication } from './timeline-export';
import { ProjectStore } from '../canvas/storage';
import { TimelineCommit, type TimelineAccess } from './timeline-commit';
import type { FilmHost, FilmOp } from './film-host';

type Store = Partial<Pick<ProjectStore, 'pinFilm'>> & {
  get(id: string): Project;
  snapshot(id: string): Project;
  dispatch(
    command: Command,
    id?: string,
    expectedRevision?: number,
    requireActiveProject?: boolean,
    validate?: (project: Project) => void,
    prepare?: (project: Project) => Command,
    recordHistory?: boolean,
  ): Promise<Project>;
  readonly assetDirectory: string;
  readonly root: string;
};
export type Film = Pick<FilmHost, 'read' | 'edit' | 'createCaptionTrack' | 'startExport' | 'finishExport'> &
  Partial<Pick<FilmHost, 'listLibrary' | 'takeSaved' | 'editPinned'>>;
type Preparation = {
  account?: () => { id?: string; epoch: number };
  drafting?(filmId: string): boolean;
  locale?(): DesktopLocale;
  mediaChanged?(projectId: string, nodeId: string): void;
  onExportCompleted?(event: { ok: boolean; durationMs: number }): void;
};
export type CreateFromNodesOrder = 'input' | 'spatial';
export type CreateFromNodesOptions = {
  title?: string;
  order?: CreateFromNodesOrder;
  compositionWidth?: number;
  compositionHeight?: number;
  unplacedNodeIds?: string[];
};

/** A film's clip as Studio reads it (packages/film src/film-doc.mjs). */
type FilmClip = { id: string; src: string; at?: number; time?: number[]; speed?: number };
type FilmCaptions = { src: string; kind?: 'captions' | 'subtitles'; srclang?: string; label?: string };
type FilmDoc = {
  stage?: { w: number; h: number };
  tracks: Array<{ clips: FilmClip[]; hidden?: boolean; captions?: FilmCaptions }>;
};

/** Studio's mark on a caption track it made by itself from the clips' transcripts (packages/film src/captions.mjs SPEECH_NOTE). */
const SPEECH_CAPTIONS_NOTE = 'NOTE Captions of what is said in the film, made again of it after cuts.';

/** One caption track as `read_edit` reports it: where it sits, whether it is shown (and so exported), and its origin. */
export type EditCaptionTrack = {
  track: number;
  src: string;
  kind: 'captions' | 'subtitles';
  label?: string;
  srclang?: string;
  hidden: boolean;
  /** A visible caption track is drawn into the exported film; a hidden one is not. */
  exported: boolean;
  /** Made by Studio from the clips' speech transcripts (ASR), not written by the user or an Agent. */
  autoTranscript: boolean;
  cueCount?: number;
};

/** The film's caption tracks with their on/off state; `readVtt` returns the track file's text or null when missing. */
export async function captionTracksOf(
  doc: { tracks?: ReadonlyArray<{ hidden?: boolean; captions?: FilmCaptions }> },
  readVtt: (src: string) => Promise<string | null>,
): Promise<EditCaptionTrack[]> {
  const out: EditCaptionTrack[] = [];
  for (const [index, track] of (doc.tracks ?? []).entries()) {
    const captions = track.captions;
    if (!captions?.src) continue;
    const text = await readVtt(captions.src).catch(() => null);
    const hidden = track.hidden === true;
    out.push({
      track: index,
      src: captions.src,
      kind: captions.kind === 'subtitles' ? 'subtitles' : 'captions',
      ...(captions.label ? { label: captions.label } : {}),
      ...(captions.srclang ? { srclang: captions.srclang } : {}),
      hidden,
      exported: !hidden,
      autoTranscript: text != null && text.split(/\r?\n/).some(line => line.startsWith(SPEECH_CAPTIONS_NOTE)),
      ...(text != null ? { cueCount: (text.match(/-->/g) ?? []).length } : {}),
    });
  }
  return out;
}

function editorProjectId(projectId: string): string {
  const uuid = projectId.replace(/^project-/, '');
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uuid)) return uuid.toLowerCase();
  const hash = createHash('sha256').update(projectId).digest('hex');
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-4${hash.slice(13, 16)}-a${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

export const EDITOR_STILL_SECONDS = 3;
const run = promisify(execFile);

function availableEditTitle(project: Project, locale: DesktopLocale, title?: string): string {
  const titles = new Set(project.nodes.filter(isEditNode).map(node => node.title));
  if (title !== undefined && !titles.has(title)) return title;
  const base = title ?? desktopMessage(locale, 'edit.title');
  let number = title === undefined ? 1 : 2;
  while (titles.has(`${base} ${number}`)) number++;
  return `${base} ${number}`;
}

/** Media in rows of up to four (in edit order) with the edit node to their right, anchored at the media's top-left. */
function compactEditBlock(media: CanvasNode[], edit: CanvasNode): CanvasNode[] {
  const gap = 40,
    columns = Math.min(4, media.length);
  const cellWidth = Math.max(...media.map(item => item.width)),
    cellHeight = Math.max(...media.map(item => item.height));
  const left = Math.min(...media.map(item => item.x)),
    top = Math.min(...media.map(item => item.y));
  const laid = media.map((item, index) => ({
    ...item,
    x: left + (index % columns) * (cellWidth + gap),
    y: top + Math.floor(index / columns) * (cellHeight + gap),
  }));
  return [...laid, { ...edit, x: left + columns * (cellWidth + gap) + gap, y: top }];
}

function formatVttStamp(ms: number): string {
  const t = Math.max(0, Math.round(ms));
  const h = Math.floor(t / 3_600_000),
    m = Math.floor(t / 60_000) % 60,
    s = Math.floor(t / 1000) % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(t % 1000).padStart(3, '0')}`;
}

function escapeVttText(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** Formats a completed canvas transcript for `assetId` as a word-timed WebVTT matching `studio/server/transcripts.mjs`. */
function transcriptVttForAsset(project: Project, assetId: string): string | null {
  const node = project.nodes.find(
    n => n.transcription?.status === 'complete' && n.transcription.sourceAssetId === assetId,
  );
  if (!node || node.transcription?.status !== 'complete' || !node.transcription.original.length) return null;
  const blocks = ['WEBVTT'];
  for (const utterance of node.transcription.original) {
    const start = formatVttStamp(utterance.start);
    const end = formatVttStamp(utterance.end);
    const body = utterance.words.length
      ? utterance.words
          .map((word, idx) =>
            idx === 0 ? escapeVttText(word.text) : `<${formatVttStamp(word.start)}>${escapeVttText(word.text)}`,
          )
          .join('')
      : escapeVttText(utterance.text);
    if (body.trim()) blocks.push(`${start} --> ${end}\n${body}`);
  }
  return blocks.length > 1 ? `${blocks.join('\n\n')}\n` : null;
}

/** A file's name in the film's assets/: readable, and unique to its canvas asset. */
function filmAssetName(asset: Pick<MediaAsset, 'id' | 'name' | 'path'>): string {
  const ext = path.extname(asset.path).toLowerCase();
  const stem =
    path
      .basename(asset.name || asset.id, path.extname(asset.name || ''))
      .replace(/[^\p{L}\p{N}_-]+/gu, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'media';
  return `${stem}-${asset.id.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8)}${ext}`;
}

/** The film's length: the end of its last visible clip. `native` is a source's own length, for a clip without a trim. */
export function filmDuration(doc: FilmDoc, native: Map<string, number>): number {
  let end = 0;
  for (const track of doc.tracks) {
    if (track.hidden) continue;
    for (const clip of track.clips) {
      const [from = 0, to = native.get(clip.src)!] = clip.time ?? [];
      end = Math.max(end, (clip.at ?? 0) + (to - from) / (clip.speed ?? 1));
    }
  }
  return end;
}

export class EditNodes {
  private readonly timelineWatchers = new Map<
    string,
    { file: string; watcher: FSWatcher; timer?: ReturnType<typeof setTimeout> }
  >();

  private readonly webpageRenders = new Set<string>();

  constructor(
    private readonly store: Store,
    private readonly film: Film,
    private readonly importAsset: (
      file: string,
      directory: string,
      source: MediaAsset['source'],
    ) => Promise<MediaAsset>,
    private readonly preparation: Preparation = {},
    private readonly mediaProbe: (
      file: string,
    ) => Promise<{ audio?: boolean; duration?: number; width?: number; height?: number }> = probe,
  ) {}

  node(projectId: string, nodeId: string): CanvasNode & { edit: EditNodeState } {
    const node = this.store.get(projectId).nodes.find(candidate => candidate.id === nodeId);
    if (!isEditNode(node)) throw new Error('指定节点不是剪辑节点');
    return node;
  }

  /** The edit's film folder: film.html, assets/, exports/. A copied node shares its original's film. */
  filmDirectory(projectId: string, nodeId: string): string {
    return path.join(this.store.root, 'films', this.node(projectId, nodeId).edit.projectId);
  }

  private assetFile(asset: MediaAsset) {
    return path.isAbsolute(asset.path) ? asset.path : path.join(this.store.assetDirectory, asset.path);
  }

  /** Canvas media into the film's assets/, hard-linked (a copy across volumes); its path as the film refers to it.
   *  When the canvas already holds a completed word-timed transcript for this asset, write the sibling `.vtt`
   *  (`packages/film/studio/server/transcripts.mjs`) so Studio unlocks speech captions and word effects without re-running ASR. */
  private async linkAsset(dir: string, asset: MediaAsset, project?: Project): Promise<string> {
    const src = `assets/${filmAssetName(asset)}`;
    const target = path.join(dir, src);
    if (
      !(await stat(target).then(
        () => true,
        () => false,
      ))
    ) {
      await mkdir(path.dirname(target), { recursive: true });
      await link(this.assetFile(asset), target).catch(async (error: NodeJS.ErrnoException) => {
        if (error.code !== 'EXDEV') throw error;
        await copyFile(this.assetFile(asset), target);
      });
    }
    if (project) await this.writeSiblingTranscript(dir, src, asset.id, project);
    return src;
  }

  private async writeSiblingTranscript(dir: string, src: string, assetId: string, project: Project): Promise<void> {
    const vtt = transcriptVttForAsset(project, assetId);
    if (!vtt) return;
    const ext = path.extname(src);
    const vttPath = path.join(dir, `${ext ? src.slice(0, -ext.length) : src}.vtt`);
    if (
      await stat(vttPath).then(
        () => true,
        () => false,
      )
    )
      return;
    await writeFile(vttPath, vtt, 'utf8');
  }

  /** 剪成片: a new edit node with the selection laid out in canvas reading order. Unplaced nodes become edit assets only. */
  async createFromNodes(projectId: string, nodeIds: string[], options: CreateFromNodesOptions = {}) {
    const project = this.store.get(projectId);
    const order = options.order ?? 'spatial';
    const ordered =
      order === 'input'
        ? nodeIds
            .flatMap(id => readingOrder(project, [id]))
            .filter((node, index, all) => all.findIndex(candidate => candidate.id === node.id) === index)
        : readingOrder(project, nodeIds);
    const media = ordered.filter(
      node => node.assetId && ['video', 'audio', 'image'].includes(project.assets[node.assetId]?.kind),
    );
    if (!media.length) throw new Error('请先选择已就绪的视频、图片或音频节点');
    const unplacedIds = options.unplacedNodeIds ?? [];
    const unknown = unplacedIds.filter(id => !project.nodes.some(candidate => candidate.id === id));
    if (unknown.length) throw new Error(`unplacedNodeIds 里有画布上不存在的节点：${unknown.join(', ')}`);
    const unplaced = new Set(readingOrder(project, unplacedIds).map(node => node.id));
    const stray = [...unplaced].filter(id => !media.some(node => node.id === id));
    if (stray.length) throw new Error(`unplacedNodeIds 必须是 nodeIds 里的媒体节点（或其组成员）：${stray.join(', ')}`);
    if ((options.compositionWidth === undefined) !== (options.compositionHeight === undefined))
      throw new Error('compositionWidth 和 compositionHeight 要同时给出');
    const size =
      options.compositionWidth === undefined
        ? pictureSize(project, media)
        : { width: options.compositionWidth, height: options.compositionHeight! };
    const placed = media.filter(node => !unplaced.has(node.id));
    const lengths = new Map<string, number>();
    for (const source of placed) {
      const asset = project.assets[source.assetId!];
      if (asset.kind === 'image')
        lengths.set(
          asset.id,
          path.extname(asset.path).toLowerCase() === '.gif'
            ? getGifMetadataFromBytes(await readFile(this.assetFile(asset))).durationInSeconds
            : EDITOR_STILL_SECONDS,
        );
      else {
        if (!asset.duration || !Number.isFinite(asset.duration))
          throw new Error(`素材「${source.title}」缺少有效时长，请先完成媒体探测`);
        lengths.set(asset.id, asset.duration);
      }
    }
    const locale = this.preparation.locale?.() ?? 'zh-CN';
    const node = await this.createNode(
      projectId,
      availableEditTitle(project, locale, options.title ?? editNodeTitle(project, nodeIds, locale)),
      media,
      undefined,
      async dir => {
        const ops: FilmOp[] = [{ op: 'stage', w: size.width, h: size.height }];
        for (const item of media) await this.linkAsset(dir, project.assets[item.assetId!], project);
        // Pictures one after another on the first track; sounds one after another on a track of their own below it.
        // A video plays its own sound: no separate sound clip.
        const lane = (items: CanvasNode[], track: number) =>
          items.reduce(async (atPromise, item, index) => {
            const at = await atPromise;
            const asset = project.assets[item.assetId!];
            const length = lengths.get(asset.id)!;
            ops.push({
              op: 'insert',
              clip: { src: await this.linkAsset(dir, asset, project), time: [0, length] },
              at,
              track: index ? track : { insert: track },
            });
            return at + length;
          }, Promise.resolve(0));
        const pictures = placed.filter(item => project.assets[item.assetId!].kind !== 'audio');
        await lane(pictures, 0);
        await lane(
          placed.filter(item => project.assets[item.assetId!].kind === 'audio'),
          pictures.length ? 1 : 0,
        );
        return ops;
      },
    );
    return {
      nodeId: node.id,
      title: node.title,
      placed: placed.length,
      unplaced: media.length - placed.length,
      skipped: [...nodeIds.filter(id => !project.nodes.some(candidate => candidate.id === id))],
    };
  }

  async createEmpty(
    projectId: string,
    position?: { x: number; y: number },
    title?: string,
    parentId?: string,
    insert?: import('../../../../packages/shared/domain/node-placement').InsertIntent,
  ) {
    const node = await this.createNode(
      projectId,
      availableEditTitle(this.store.get(projectId), this.preparation.locale?.() ?? 'zh-CN', title),
      [],
      position,
      async () => [],
      parentId,
      insert,
    );
    return { nodeId: node.id, title: node.title };
  }

  private assertEditTarget(projectId: string, editNodeId: string) {
    const target = this.node(projectId, editNodeId);
    if (canvasNodeAncestors(this.store.get(projectId), target).some(node => node.locked))
      throw new Error(`剪辑「${target.title}」或所属分组已锁定，先解锁再加入素材`);
  }

  /** A rendered file into the film's assets/ under a name made from its content: the same render is there once. */
  private async addRenderedFile(projectId: string, editNodeId: string, file: string, name: string) {
    const target = path.join(this.filmDirectory(projectId, editNodeId), 'assets', name);
    const alreadyPresent = await stat(target).then(
      () => true,
      () => false,
    );
    if (!alreadyPresent) {
      await mkdir(path.dirname(target), { recursive: true });
      await copyFile(file, target);
      this.preparation.mediaChanged?.(projectId, editNodeId);
    }
    return { src: `assets/${name}`, alreadyPresent };
  }

  async addWebpageStill(
    projectId: string,
    editNodeId: string,
    frame: {
      nodeId: string;
      sourceRevision: string;
      png: Buffer;
      width: number;
      height: number;
      diagnostics?: string[];
    },
    { validate }: { validate: () => void; signal?: AbortSignal },
  ) {
    validate();
    this.assertEditTarget(projectId, editNodeId);
    const assetId = `webpage-still-${createHash('sha256')
      .update(JSON.stringify([frame.nodeId, frame.sourceRevision]))
      .update(frame.png)
      .digest('hex')}`;
    const scratch = await mkdtemp(path.join(this.store.assetDirectory, '.webpage-still-'));
    try {
      const file = path.join(scratch, 'frame.png');
      await writeFile(file, frame.png);
      const { src, alreadyPresent } = await this.addRenderedFile(
        projectId,
        editNodeId,
        file,
        `${assetId.slice(0, 32)}.png`,
      );
      return {
        committed: true,
        alreadyPresent,
        assetId,
        src,
        editNodeId,
        sourceNodeId: frame.nodeId,
        sourceRevision: frame.sourceRevision,
        width: frame.width,
        height: frame.height,
        diagnostics: frame.diagnostics,
      };
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
  }

  async captureWebpageStill(
    projectId: string,
    editNodeId: string,
    input: {
      nodeId: string;
      expectedVersion: string;
      viewport?: { width: number; height: number };
    },
    signal: AbortSignal,
    validate: () => void,
  ) {
    const project = this.store.get(projectId);
    const node = project.nodes.find(candidate => candidate.id === input.nodeId);
    if (!node?.html || canvasNodeVersion(project, node) !== input.expectedVersion)
      throw new Error('网页节点或版本已变化，请重新读取');
    const { captureCanvasHtml } = await import('../canvas/canvas-html');
    const frame = await captureCanvasHtml({
      project,
      node,
      assetDirectory: this.store.assetDirectory,
      ...(input.viewport ?? { width: 1280, height: 720 }),
      signal,
    });
    return this.addWebpageStill(projectId, editNodeId, { ...frame, nodeId: node.id }, { signal, validate });
  }

  async renderWebpageVideo(
    projectId: string,
    editNodeId: string,
    input: {
      nodeId: string;
      expectedVersion: string;
    },
    signal: AbortSignal | undefined,
    validate: () => void,
  ) {
    const project = this.store.get(projectId);
    const node = project.nodes.find(candidate => candidate.id === input.nodeId);
    if (!node?.html || canvasNodeVersion(project, node) !== input.expectedVersion)
      throw new Error('网页节点或版本已变化，请重新读取');
    const animation = node.html.animation;
    if (!animation) throw new Error('请先在网页源码设置中启用动画并保存画幅、帧率和时长');
    const sourceRevision = canvasHtmlRevision(node.html);
    const assetId = `webpage-video-${createHash('sha256')
      .update(JSON.stringify([node.id, sourceRevision]))
      .digest('hex')}`;
    const frames = Math.round(animation.durationSeconds * animation.fps);
    const receipt = {
      committed: true,
      assetId,
      editNodeId,
      sourceNodeId: node.id,
      sourceRevision,
      type: 'video' as const,
      ...animation,
      frames,
      durationSeconds: frames / animation.fps,
    };
    const checkBinding = () => {
      signal?.throwIfAborted();
      validate();
    };
    const checkTarget = () => {
      checkBinding();
      const current = this.store.get(projectId).nodes.find(candidate => candidate.id === node.id);
      if (!current?.html || canvasHtmlRevision(current.html) !== sourceRevision)
        throw new Error('网页源码或动画设置已变化，请重新渲染');
      this.assertEditTarget(projectId, editNodeId);
    };
    checkTarget();
    const name = `${assetId.slice(0, 32)}.mp4`;
    if (
      await stat(path.join(this.filmDirectory(projectId, editNodeId), 'assets', name)).then(
        () => true,
        () => false,
      )
    )
      return { ...receipt, src: `assets/${name}`, alreadyPresent: true };
    const key = JSON.stringify([projectId, editNodeId, assetId]);
    if (this.webpageRenders.has(key)) throw new Error('这段网页动画正在渲染');
    this.webpageRenders.add(key);
    const scratch = await mkdtemp(path.join(this.store.assetDirectory, '.webpage-video-'));
    try {
      const output = path.join(scratch, 'render.mp4');
      const { encodeCanvasHtmlVideo } = await import('../canvas/canvas-html');
      const rendered = await encodeCanvasHtmlVideo({
        project,
        node,
        assetDirectory: this.store.assetDirectory,
        animation,
        output,
        signal: signal ?? new AbortController().signal,
        validate: checkBinding,
      });
      checkTarget();
      const { src } = await this.addRenderedFile(projectId, editNodeId, output, name);
      return { ...receipt, ...rendered, src, alreadyPresent: false };
    } finally {
      this.webpageRenders.delete(key);
      await rm(scratch, { recursive: true, force: true });
    }
  }

  /** Canvas media into the film's assets/ (its media pool), without placing clips or changing canvas layout. */
  /** The canvas's media nodes Studio's Canvas chip offers (addCanvasMedia brings them in): newest first, with their files. */
  async canvasMedia(projectId: string, editNodeId: string) {
    const project = this.store.get(projectId);
    const dir = this.filmDirectory(projectId, editNodeId);
    const media = project.nodes.filter(
      node => !node.edit && node.assetId && ['image', 'video', 'audio'].includes(project.assets[node.assetId]?.kind),
    );
    return Promise.all(
      [...media].reverse().map(async node => {
        const asset = project.assets[node.assetId!];
        return {
          id: node.id,
          name: node.title || asset.name,
          kind: asset.kind as 'image' | 'video' | 'audio',
          file: this.assetFile(asset),
          ...(asset.duration ? { durationMs: Math.round(asset.duration * 1000) } : {}),
          added: await stat(path.join(dir, 'assets', filmAssetName(asset))).then(
            () => true,
            () => false,
          ),
        };
      }),
    );
  }

  /** Whether a project's asset is already in this film's media pool (the editor's 资产库 marks it 已添加). */
  async hasFilmAsset(projectId: string, editNodeId: string, source: { projectId: string; assetId: string }) {
    const asset = this.store.snapshot(source.projectId).assets[source.assetId];
    return stat(path.join(this.filmDirectory(projectId, editNodeId), 'assets', filmAssetName(asset))).then(
      () => true,
      () => false,
    );
  }

  /** Assets of any project (Home's and the canvas's 资产) into the film's media pool, as addCanvasMedia brings canvas media. */
  async addLibraryMedia(projectId: string, editNodeId: string, sources: { projectId: string; assetId: string }[]) {
    this.assertEditTarget(projectId, editNodeId);
    const dir = this.filmDirectory(projectId, editNodeId);
    for (const source of sources) {
      const sourceProject = this.store.snapshot(source.projectId);
      await this.linkAsset(dir, sourceProject.assets[source.assetId], sourceProject);
    }
    this.preparation.mediaChanged?.(projectId, editNodeId);
  }

  async addCanvasMedia(projectId: string, editNodeId: string, nodeIds: string[]) {
    this.assertEditTarget(projectId, editNodeId);
    const project = this.store.get(projectId);
    const dir = this.filmDirectory(projectId, editNodeId);
    const ordered = readingOrder(project, nodeIds);
    const skipped = nodeIds.filter(id => !project.nodes.some(node => node.id === id));
    const mediaNodes = ordered.filter(node => {
      const supported =
        node.id !== editNodeId &&
        node.assetId &&
        ['image', 'video', 'audio'].includes(project.assets[node.assetId]?.kind);
      if (!supported) skipped.push(node.id);
      return supported;
    });
    const added: string[] = [],
      alreadyPresent: string[] = [];
    for (const node of mediaNodes) {
      const asset = project.assets[node.assetId!];
      const present = await stat(path.join(dir, 'assets', filmAssetName(asset))).then(
        () => true,
        () => false,
      );
      if (!present) await this.linkAsset(dir, asset, project);
      (present ? alreadyPresent : added).push(node.id);
    }
    const current = this.node(projectId, editNodeId);
    const sources = [...new Set([...(current.edit.sources ?? []), ...mediaNodes.map(node => node.id)])];
    if (JSON.stringify(sources) !== JSON.stringify(current.edit.sources ?? []))
      await this.store.dispatch(
        { type: 'patch_node', id: editNodeId, patch: { edit: { ...current.edit, sources } } },
        projectId,
      );
    if (added.length) this.preparation.mediaChanged?.(projectId, editNodeId);
    return { added, alreadyPresent, skipped };
  }

  /** The canvas node first (so its film folder is known), then the film, written by Studio. */
  private async createNode(
    projectId: string,
    title: string,
    near: CanvasNode[],
    position: { x: number; y: number } | undefined,
    ops: (dir: string) => Promise<FilmOp[]>,
    parentId?: string,
    insert?: import('../../../../packages/shared/domain/node-placement').InsertIntent,
  ) {
    const project = this.store.get(projectId);
    let node: CanvasNode = { ...createNode('video', position?.x ?? 0, position?.y ?? 0), ...FOLDER_CARD };
    node.title = title;
    node.edit = { projectId: editorProjectId(node.id), owner: node.id, sources: near.map(item => item.id) };
    const dir = path.join(this.store.root, 'films', node.edit.projectId);
    await mkdir(dir, { recursive: true });
    const { rev } = await this.film.read(dir);
    const first = await ops(dir);
    if (first.length) await this.film.edit(dir, rev, first);
    node = {
      ...node,
      edit: {
        ...node.edit,
        ...(await this.summaryOf(
          dir,
          near.map(item => item.id),
          project,
        )),
      },
    };
    const batches = resultBatchProjection(project);
    const selectedIds = new Set(near.map(item => item.id));
    const batch = [...batches.roots.values()].find(result => result.members.some(member => selectedIds.has(member.id)));
    const anchors = batch ? [batch.root] : near;
    const right = anchors.length ? Math.max(...anchors.map(item => item.x + item.width)) : 0;
    const top = anchors.length ? Math.min(...anchors.map(item => item.y)) : 0;
    const targetGroupId = batch ? batch.root.parentId : near.map(item => item.parentId).find(Boolean);
    const occupied = batch
      ? project.nodes.filter(item => item.parentId === targetGroupId && !batches.hidden.has(item.id))
      : project.nodes;
    const placed = position
      ? node
      : placeMediaGroup([{ ...node, x: right + 80, y: top }], occupied, Infinity, {
          preserveOffsets: Boolean(batch),
        })[0];
    if (targetGroupId) {
      const plan = createAddToGroupCommand(
        applyCommand(project, { type: 'create_node', node: placed }),
        [placed.id],
        targetGroupId,
      );
      await this.store.dispatch(
        {
          type: 'batch',
          commands: [
            { type: 'create_node', node: placed },
            ...(plan.command.type === 'batch' ? plan.command.commands : [plan.command]),
          ],
        },
        projectId,
      );
      return this.node(projectId, placed.id);
    }
    // Batch outputs share a card. Place the edit beside it and leave the sources in place.
    if (near.length && !batch) {
      // A new group gets a compact block (media rows on the left, the edit on the right) in free space near the media,
      // so its frame never encloses unrelated nodes that sat between scattered sources.
      const block = compactEditBlock(near, placed);
      const nearIds = new Set(near.map(item => item.id));
      const moved = placeMediaGroup(
        block,
        project.nodes.filter(item => !nearIds.has(item.id) && !item.parentId),
        Infinity,
        { preserveOffsets: true },
      );
      const edit = { ...placed, x: moved.at(-1)!.x, y: moved.at(-1)!.y };
      const moves = moved.slice(0, -1).map(item => ({ id: item.id, x: item.x, y: item.y }));
      const projected = applyCommand(applyCommand(project, { type: 'move_nodes', moves }), {
        type: 'create_node',
        node: edit,
      });
      const plan = createGroupingCommand(projected, [...near.map(item => item.id), edit.id]);
      await this.store.dispatch(
        {
          type: 'batch',
          commands: [
            { type: 'move_nodes', moves },
            { type: 'create_node', node: edit },
            ...(plan.command.type === 'batch' ? plan.command.commands : [plan.command]),
            { type: 'patch_node', id: plan.groupId, patch: { title: `剪辑：${title}` } },
          ],
        },
        projectId,
        undefined,
        false,
        undefined,
        undefined,
        false,
      );
      return this.node(projectId, edit.id);
    }
    const create = { type: 'create_node' as const, node: parentId ? { ...placed, parentId } : placed };
    await this.store.dispatch(insert ? { type: 'batch', commands: [create], insert } : create, projectId);
    return this.node(projectId, placed.id);
  }

  private async summaryOf(
    dir: string,
    known: string[],
    project: Project,
  ): Promise<Pick<EditNodeState, 'summary' | 'sources' | 'timelineFingerprint'>> {
    const { rev, doc } = (await this.film.read(dir)) as { rev: string; doc: FilmDoc };
    const clips = doc.tracks.flatMap(track => track.clips);
    const native = new Map<string, number>();
    for (const clip of clips)
      if (!clip.time || clip.time.length < 2)
        native.set(clip.src, (await this.mediaProbe(path.join(dir, clip.src))).duration!);
    const names = new Set(clips.map(clip => path.basename(clip.src)));
    const used = project.nodes.filter(
      item =>
        !item.edit &&
        item.assetId &&
        project.assets[item.assetId] &&
        names.has(filmAssetName(project.assets[item.assetId])),
    );
    return {
      summary: { durationSeconds: filmDuration(doc, native), clips: clips.length },
      timelineFingerprint: rev,
      sources: [...new Set([...known, ...used.map(item => item.id)])],
    };
  }

  async summary(projectId: string, nodeId: string) {
    const node = this.node(projectId, nodeId);
    return this.summaryOf(this.filmDirectory(projectId, nodeId), node.edit.sources ?? [], this.store.get(projectId));
  }

  async refreshSummary(projectId: string, nodeId: string) {
    const result = await this.summary(projectId, nodeId);
    const node = this.node(projectId, nodeId);
    if (
      JSON.stringify(result) ===
      JSON.stringify({
        summary: node.edit.summary,
        timelineFingerprint: node.edit.timelineFingerprint,
        sources: node.edit.sources ?? [],
      })
    )
      return;
    const project = this.store.get(projectId);
    const groupId = node.parentId;
    const known = new Set(node.edit.sources);
    const additions = groupId
      ? (result.sources ?? []).filter(sourceId => {
          if (known.has(sourceId)) return false;
          const source = project.nodes.find(item => item.id === sourceId);
          return Boolean(source && !source.parentId && !source.locked && !source.stackId && source.id !== nodeId);
        })
      : [];
    if (groupId && additions.length) {
      // Media first used mid-edit (a new voice-over, sound effects…) joins the group as one row under its current members,
      // so the group frame does not stretch across the canvas to wherever the media was imported.
      const members = project.nodes.filter(item => item.parentId === groupId);
      const left = Math.min(...members.map(item => item.x)),
        bottom = Math.max(...members.map(item => item.y + item.height));
      let x = left;
      const moves = additions.map(id => {
        const source = project.nodes.find(item => item.id === id)!;
        const move = { id, x, y: bottom + 40 };
        x += source.width + 40;
        return move;
      });
      const moved = applyCommand(project, { type: 'move_nodes', moves });
      const plan = createAddToGroupCommand(moved, additions, groupId);
      await this.store.dispatch(
        {
          type: 'batch',
          commands: [
            { type: 'patch_node', id: nodeId, patch: { edit: { ...node.edit, ...result } } },
            { type: 'move_nodes', moves },
            ...(plan.command.type === 'batch' ? plan.command.commands : [plan.command]),
          ],
        },
        projectId,
      );
      return;
    }
    await this.store.dispatch(
      { type: 'patch_node', id: nodeId, patch: { edit: { ...node.edit, ...result } } },
      projectId,
      undefined,
      false,
      undefined,
      undefined,
      false,
    );
  }

  /** The card follows film.html however it changes: the editor page, an agent's edit, a hand edit. */
  watchTimeline(projectId: string, nodeId: string) {
    const file = path.join(this.filmDirectory(projectId, nodeId), 'film.html');
    const key = `${projectId}:${nodeId}`;
    const previous = this.timelineWatchers.get(key);
    if (previous?.file === file) return;
    if (previous) {
      previous.watcher.close();
      clearTimeout(previous.timer);
    }
    const watcher = watch(path.dirname(file), { persistent: false }, (_event, filename) => {
      if (String(filename) !== 'film.html') return;
      const current = this.timelineWatchers.get(key);
      if (current?.timer) clearTimeout(current.timer);
      if (current)
        current.timer = setTimeout(() => {
          current.timer = undefined;
          void this.refreshCard(projectId, nodeId);
        }, 250);
    });
    this.timelineWatchers.set(key, { file, watcher });
  }

  /**
   * The canvas card is a projection of a committed edit: a failed projection never turns the saved edit into a
   * failure. It stays on the card (coverError) and returns as a note for the caller to append to the edit receipt.
   */
  async refreshCard(projectId: string, nodeId: string): Promise<string | undefined> {
    const failures: string[] = [];
    await this.refreshSummary(projectId, nodeId).catch(error => {
      failures.push(`summary: ${error instanceof Error ? error.message : String(error)}`);
    });
    await this.refreshCover(projectId, nodeId).catch(error => {
      failures.push(`cover: ${error instanceof Error ? error.message : String(error)}`);
    });
    if (!failures.length) return undefined;
    return `\n\nThe edit was saved, but the canvas card could not refresh (${failures.join('; ')}). Do not repeat the edit; read the film to see the saved state.`;
  }

  /** The card's picture: the first frame of the film's first picture clip. */
  async refreshCover(projectId: string, nodeId: string) {
    const node = this.node(projectId, nodeId);
    const dir = this.filmDirectory(projectId, nodeId);
    const { doc } = (await this.film.read(dir)) as { doc: FilmDoc };
    const first = doc.tracks
      .flatMap(track => (track.hidden ? [] : track.clips))
      .filter(clip => (clip.at ?? 0) === 0 && !/\.(mp3|wav|m4a|aac|ogg|flac|opus)$/i.test(clip.src))
      .find(clip => !/\.html?$/i.test(clip.src));
    if (!first) {
      if (node.edit.coverAssetId || node.edit.coverError) await this.saveCover(projectId, nodeId, null);
      return undefined;
    }
    const outputDir = await mkdtemp(path.join(this.store.assetDirectory, '.edit-cover-'));
    try {
      const frame = path.join(outputDir, 'cover.jpg');
      await run(
        await executable('ffmpeg'),
        [
          '-v',
          'error',
          '-ss',
          String(first.time?.[0] ?? 0),
          '-i',
          path.join(dir, first.src),
          '-frames:v',
          '1',
          '-vf',
          "scale='min(640,iw)':-2",
          '-q:v',
          '3',
          '-y',
          frame,
        ],
        { windowsHide: true },
      );
      const cover = await this.importAsset(frame, this.store.assetDirectory, 'edit');
      await this.store.dispatch(
        {
          type: 'batch',
          commands: [
            { type: 'add_asset', asset: cover },
            {
              type: 'patch_node',
              id: nodeId,
              patch: { edit: { ...this.node(projectId, nodeId).edit, coverAssetId: cover.id, coverError: undefined } },
            },
          ],
        },
        projectId,
        undefined,
        false,
        undefined,
        undefined,
        false,
      );
      return cover;
    } catch (error) {
      await this.store.dispatch(
        {
          type: 'patch_node',
          id: nodeId,
          patch: { edit: { ...node.edit, coverError: String(error instanceof Error ? error.message : error) } },
        },
        projectId,
        undefined,
        false,
        undefined,
        undefined,
        false,
      );
      throw error;
    } finally {
      await rm(outputDir, { recursive: true, force: true });
    }
  }

  async saveCover(projectId: string, nodeId: string, dataUrl: string | null) {
    const node = this.node(projectId, nodeId);
    if (dataUrl === null) {
      await this.store.dispatch(
        {
          type: 'patch_node',
          id: nodeId,
          patch: { edit: { ...node.edit, coverAssetId: undefined, coverError: undefined } },
        },
        projectId,
        undefined,
        false,
        undefined,
        undefined,
        false,
      );
      return;
    }
    const match = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
    if (!match) throw new Error('无效的剪辑封面图片');
    const outputDir = await mkdtemp(path.join(this.store.assetDirectory, '.edit-cover-'));
    try {
      const file = path.join(outputDir, `cover.${match[1] === 'jpeg' ? 'jpg' : match[1]}`);
      await writeFile(file, Buffer.from(match[2], 'base64'));
      const cover = await this.importAsset(file, this.store.assetDirectory, 'edit');
      await this.store.dispatch(
        {
          type: 'batch',
          commands: [
            { type: 'add_asset', asset: cover },
            {
              type: 'patch_node',
              id: nodeId,
              patch: { edit: { ...this.node(projectId, nodeId).edit, coverAssetId: cover.id, coverError: undefined } },
            },
          ],
        },
        projectId,
        undefined,
        false,
        undefined,
        undefined,
        false,
      );
      return cover;
    } finally {
      await rm(outputDir, { recursive: true, force: true });
    }
  }

  /** The film's stage size and the nearest offered ratio. */
  async format(projectId: string, nodeId: string): Promise<{ width: number; height: number; ratio?: EditRatio }> {
    const { doc } = (await this.film.read(this.filmDirectory(projectId, nodeId))) as { doc: FilmDoc };
    const { w: width, h: height } = doc.stage ?? { w: 1920, h: 1080 };
    const ratio = editRatios.find(candidate => {
      const [a, b] = candidate.split(':').map(Number);
      return Math.abs(width / height - a / b) < 0.01;
    });
    return { width, height, ratio };
  }

  /** The film as Studio reads it: its tracks and clips (doc), revision, and probed internal media metadata. */
  private timeline(projectId: string, nodeId: string, access: TimelineAccess) {
    if (!this.store.pinFilm) throw Error('Timeline publication is unavailable.');
    return new TimelineCommit(
      { root: this.store.root, get: id => this.store.get(id), pinFilm: this.store.pinFilm.bind(this.store) },
      projectId,
      nodeId,
      access,
      id => !!this.preparation.drafting?.(id),
    );
  }

  async readFilm(projectId: string, nodeId: string, access?: TimelineAccess) {
    const timeline = access && this.timeline(projectId, nodeId, access);
    const node = this.node(projectId, nodeId);
    const dir = this.filmDirectory(projectId, nodeId);
    const { doc, rev, problems } = (await this.film.read(dir)) as { doc: FilmDoc; rev: string; problems?: string[] };
    const seen = new Set<string>();
    const media: Array<{
      src: string;
      path: string;
      width?: number;
      height?: number;
      duration?: number;
      hasTranscript: boolean;
    }> = [];
    for (const track of doc.tracks ?? []) {
      for (const clip of track.clips ?? []) {
        if (!clip.src || !clip.src.startsWith('assets/') || seen.has(clip.src)) continue;
        seen.add(clip.src);
        const abs = path.join(dir, clip.src);
        const exists = await stat(abs).then(
          () => true,
          () => false,
        );
        if (!exists) continue;
        const ext = path.extname(clip.src);
        const vttPath = path.join(dir, `${ext ? clip.src.slice(0, -ext.length) : clip.src}.vtt`);
        const hasTranscript = await stat(vttPath).then(
          () => true,
          () => false,
        );
        const probed = await this.mediaProbe(abs).catch(() => null);
        media.push({
          src: clip.src,
          path: abs,
          ...(probed?.width ? { width: probed.width } : {}),
          ...(probed?.height ? { height: probed.height } : {}),
          ...(probed?.duration ? { duration: probed.duration } : {}),
          hasTranscript,
        });
      }
    }
    const captionTracks = await captionTracksOf(doc, async src => {
      const abs = path.resolve(dir, src);
      if (!abs.startsWith(path.resolve(dir) + path.sep)) return null;
      return readFile(abs, 'utf8').catch(() => null);
    });
    timeline?.remember(rev);
    const receipt = access?.operationId && (await timeline?.query(access.operationId));
    const exportReceipt = access?.exportId
      ? await this.exporter(projectId, nodeId, access).query(access.exportId)
      : access?.subject && this.store instanceof ProjectStore
        ? await this.exporter(projectId, nodeId, access).lookupLegacy(rev)
        : undefined;
    return {
      rev,
      ...(receipt ? { receipt } : {}),
      ...(exportReceipt ? { exportReceipt } : {}),
      doc,
      media,
      captionTracks,
      sources: node.edit.sources ?? [],
      ...(problems?.length ? { problems } : {}),
    };
  }

  /** Lists Studio's built-in editable timeline components (title/text cards, transitions, effects, filters, stickers, sounds). */
  async listLibrary(options: { category?: string; query?: string; limit?: number } = {}) {
    if (!this.film.listLibrary) throw new Error('此剪辑服务不支持列出内置组件库');
    const catalog = await this.film.listLibrary();
    const rawItems = Array.isArray(catalog.items) ? catalog.items : [];
    const categoryAliases: Record<string, string> = {
      text: 'text',
      transition: 'transition',
      transitions: 'transition',
      effect: 'effect',
      effects: 'effect',
      layer: 'layer',
      layers: 'layer',
      filter: 'filter',
      filters: 'filter',
      sticker: 'sticker',
      stickers: 'sticker',
      sound: 'sound',
      sounds: 'sound',
      music: 'music',
    };
    const allowedCategories = new Set(['text', 'transition', 'effect', 'layer', 'filter', 'sticker', 'sound', 'music']);
    const installableKinds = new Set(['page', 'sound']);
    const category =
      options.category && options.category !== 'all'
        ? (categoryAliases[options.category.toLowerCase()] ?? options.category.toLowerCase())
        : undefined;
    const query = options.query?.trim().toLowerCase() ?? '';
    const limit = Math.max(1, Math.min(options.limit ?? 40, 100));
    const filtered = rawItems.filter(entry => {
      const cat = typeof entry.cat === 'string' ? entry.cat.toLowerCase() : '';
      const id = typeof entry.id === 'string' ? entry.id : '';
      const kind = typeof entry.kind === 'string' ? entry.kind : '';
      if (!id || !allowedCategories.has(cat)) return false;
      // Only clip bundles (`page` or `sound`) can be installed into saved/ via add_edit_library_item.
      // Inline styles (`textstyle`, `look`, `fade`) are not saved/take bundles.
      if (kind && !installableKinds.has(kind)) return false;
      if (id.includes('..')) return false;
      if (category && cat !== category) return false;
      if (!query) return true;
      const hay = JSON.stringify([id, entry.name, entry.about, entry.group, entry.tags]).toLowerCase();
      return hay.includes(query);
    });
    return {
      total: filtered.length,
      items: filtered.slice(0, limit).map(entry => {
        const id = String(entry.id);
        return {
          itemPath: id.startsWith('openfilm/') ? id : `openfilm/${id}`,
          id,
          category: String(entry.cat),
          ...(entry.kind ? { kind: String(entry.kind) } : {}),
          ...(entry.group ? { group: String(entry.group) } : {}),
          ...(entry.name ? { name: entry.name } : {}),
          ...(entry.about ? { about: entry.about } : {}),
        };
      }),
    };
  }

  /** Installs a built-in editable timeline component (e.g. "openfilm/text/lower-simple") into the edit project's saved/ folder. */
  async addLibraryItem(projectId: string, nodeId: string, itemPath: string) {
    this.assertEditTarget(projectId, nodeId);
    if (!this.film.takeSaved) throw new Error('此剪辑服务不支持添加内置组件');
    if (itemPath.includes('..') || !/^openfilm\/[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_.-]+)+$/.test(itemPath)) {
      throw new Error('组件路径无效；请先用 list_edit_library 查询可用组件（如 openfilm/text/lower-simple）。');
    }
    const dir = this.filmDirectory(projectId, nodeId);
    const taken = await this.film.takeSaved(dir, itemPath);
    const clip = taken.clip as { src?: string; time?: [number, number]; attrs?: Record<string, string> } | undefined;
    let editableProps: unknown[] | undefined;
    if (typeof clip?.attrs?.['data-props'] === 'string') {
      try {
        const parsed = JSON.parse(clip.attrs['data-props']);
        if (Array.isArray(parsed)) editableProps = parsed;
      } catch {
        editableProps = undefined;
      }
    }
    return {
      itemPath,
      ...taken,
      ...(editableProps ? { editableProps } : {}),
      usageHint:
        'Use apply_edit with {op:"insert", clip, at:<seconds>, track:{insert:0}} to place this transparent editable component on its own timeline track above the video. Override text or CSS vars in clip.overrides (e.g. [{at:"<selector>", text:"..." }, {at:":root", style:{"--color":"#ffffff"}}]).',
    };
  }

  /** Agent changes use a pinned revision. Native Studio edits retain clip-based rebase. */
  async applyOps(projectId: string, nodeId: string, base: string, ops: FilmOp[], access?: TimelineAccess) {
    const dir = this.filmDirectory(projectId, nodeId);
    const resolveCaptions = () =>
      Promise.all(
        ops.map(async op => {
          if (op.op !== 'captions' || typeof op.text !== 'string') return op;
          const {
            text,
            name = 'Captions',
            captions = {},
          } = op as FilmOp & { text: string; name?: string; captions?: Record<string, unknown> };
          const made = await this.film.createCaptionTrack(dir, String(name), text);
          return { ...op, captions: { ...captions, src: made.src }, text: undefined, name: undefined };
        }),
      );
    if (access) {
      const timeline = this.timeline(projectId, nodeId, access);
      const result = await timeline.apply(base, ops, async publish => {
        if (!this.film.editPinned) throw Error('Studio does not support versioned publication.');
        const resolved = await resolveCaptions();
        access.validate();
        await this.film.editPinned(dir, base, resolved, publish);
      });
      if (result.replayed) return result;
      const note = await this.refreshCard(projectId, nodeId);
      if (!result.note) await timeline.projected(result.operationId, result.rev).catch(() => undefined);
      return { ...result, note: [result.note, note].filter(Boolean).join(' ') || undefined };
    }
    const { rev, rebased } = await this.film.edit(dir, base, await resolveCaptions());
    const note = await this.refreshCard(projectId, nodeId);
    return { rev, rebased, ...(note ? { note } : {}) };
  }

  /** Reshapes the stage, keeping its long side. */
  async setRatio(projectId: string, nodeId: string, ratio: EditRatio) {
    const dir = this.filmDirectory(projectId, nodeId);
    const { width, height } = await this.format(projectId, nodeId);
    const long = Math.max(width, height);
    const [a, b] = ratio.split(':').map(Number);
    const even = (value: number) => Math.round(value / 2) * 2;
    const stage = a >= b ? { w: long, h: even((long * b) / a) } : { w: even((long * a) / b), h: long };
    const { rev } = await this.film.read(dir);
    await this.film.edit(dir, rev, [{ op: 'stage', ...stage }]);
    await this.refreshCard(projectId, nodeId);
    return this.format(projectId, nodeId);
  }

  /** The version an export of this edit records: the film's revision as stored now. */
  async exportVersion(projectId: string, nodeId: string) {
    return timelineExportRevision((await this.film.read(this.filmDirectory(projectId, nodeId))).rev);
  }

  private exporter(projectId: string, nodeId: string, access?: TimelineAccess) {
    if (!(this.store instanceof ProjectStore)) throw Error('Persistent project storage is required for exports.');
    return new TimelineExport(
      this.store,
      this.film,
      projectId,
      nodeId,
      access,
      id => !!this.preparation.drafting?.(id),
      this.preparation.account,
    );
  }

  recoverExport(
    { projectId, nodeId, exportId, base }: { projectId: string; nodeId: string; exportId: string; base: string },
    validate: () => void,
    confirm?: (digest: string) => Promise<boolean>,
  ) {
    return this.exporter(projectId, nodeId, { scoped: true, reads: new Map(), validate }).recover(
      exportId,
      base,
      input => this.addExport(projectId, nodeId, input),
      confirm,
    );
  }

  async exportFilm(
    projectId: string,
    nodeId: string,
    ask: Record<string, unknown> = { kind: 'video' },
    access?: TimelineAccess,
    studio?: { id: string; rev: string },
  ) {
    const startedAt = Date.now();
    let ok = false;
    try {
      const result = await this.exporter(projectId, nodeId, access).run(
        ask,
        input => this.addExport(projectId, nodeId, input),
        studio,
      );
      ok = true;
      return result;
    } finally {
      this.preparation.onExportCompleted?.({ ok, durationMs: Math.max(0, Date.now() - startedAt) });
    }
  }

  /** Studio has already queued the render. Adopt that job, never render it again. */
  async takeStudioExport(projectId: string, nodeId: string, jobId: string, rev: string) {
    return this.exportFilm(projectId, nodeId, undefined, undefined, { id: jobId, rev });
  }

  async rename(projectId: string, nodeId: string, title: string) {
    await this.store.dispatch({ type: 'patch_node', id: nodeId, patch: { title } }, projectId);
    return this.node(projectId, nodeId).title;
  }

  /** Persist the finished film against the version it was rendered from. */
  async addExport(projectId: string, nodeId: string, publication: ExportPublication) {
    const { file, exportId, revision } = publication;
    await publication.beforeImport();
    // Studio names the file after the film folder (an id); the canvas names it after the edit node.
    const name = `${this.node(projectId, nodeId).title}${path.extname(file)}`;
    return persistEditOutput(this.store, {
      projectId,
      sourceEditNodeId: nodeId,
      revision,
      exportId,
      name,
      validate: publication.validate,
      publish: publication.dispatch,
      loadAsset: async () => {
        const asset = await this.importAsset(file, this.store.assetDirectory, 'edit');
        await publication.afterImport(this.assetFile(asset));
        return { ...asset, name };
      },
    });
  }
}

/** The first picture's shape, its long side at most 1920 and both sides even; 1920×1080 without a picture. */
function pictureSize(project: Project, media: CanvasNode[]) {
  const first = media
    .map(node => project.assets[node.assetId!])
    .find(asset => asset.kind !== 'audio' && asset.width && asset.height);
  if (!first) return { width: 1920, height: 1080 };
  const scale = Math.min(1, 1920 / Math.max(first.width!, first.height!));
  const even = (value: number) => Math.max(2, Math.round((value * scale) / 2) * 2);
  return { width: even(first.width!), height: even(first.height!) };
}
