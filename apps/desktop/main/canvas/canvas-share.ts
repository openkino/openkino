import { promises as fs, createReadStream } from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import sharp from 'sharp';
import type { Project, MediaAsset } from '../../../../packages/shared/ipc/types';
import type { PlatformService } from '../platform/platform';
import type { CloudSync, CloudBlobEntry } from '../platform/cloud-sync';
import { atomicWrite } from './storage';
import {
  buildShareManifest as buildPublicShareManifest,
  resolveShareSelection,
  shareMediaAssetId,
  type ShareHtmlBundle,
} from '../../../../packages/shared/domain/share-manifest';
import { canvasHtmlSharedDocument } from '../../../../packages/shared/domain/canvas-html';
import { canvasHtmlRevision } from './canvas-node-version';
import { captureCanvasHtml } from './canvas-html';

export type ShareViewMode = 'canvas' | 'page';

export interface ShareReceipt {
  id: string;
  projectId: string;
  title: string;
  url?: string;
  anonymous: boolean;
  revoked?: boolean;
  viewMode?: ShareViewMode;
  description?: string | null;
  coverHash?: string | null;
  coverUrl?: string;
  skillId?: string | null;
  manifestHash: string;
  blobHashes: string[];
  createdAt: string;
  updatedAt?: string;
  [key: string]: unknown;
}
export interface ShareComment {
  id: string;
  [key: string]: unknown;
}
export type SharePublishProgress = {
  phase: 'preview' | 'optimize' | 'check' | 'upload' | 'publish';
  done: number;
  total: number;
  bytes: number;
};
export interface SharePublishOptions {
  title?: string;
  anonymous?: boolean;
  /** Update an existing remote share instead of creating a new record. */
  shareId?: string;
  /** Create a selection share; groups are re-resolved to their current descendants on every publish. */
  nodeIds?: string[];
  /** Standalone webpage rendering mode ('page') or read-only canvas viewer ('canvas'). */
  viewMode?: ShareViewMode;
  /** Optional summary (<= 200 characters) for social preview cards and page metadata. */
  description?: string;
  /** Optional skill ID (e.g. 'openkino-video-report') for the 'Make one like this' footer CTA. */
  skillId?: string;
  signal?: AbortSignal;
  onProgress?: (progress: SharePublishProgress) => void;
}
export interface SharePreviewOptions {
  makePreview?: (file: string, kind: MediaAsset['kind']) => Promise<Buffer | undefined>;
  makeTiny?: (file: string, kind: MediaAsset['kind']) => Promise<Buffer | undefined>;
}
export interface ShareDisplayOptions {
  makeDisplay?: (
    file: string,
    kind: MediaAsset['kind'],
    signal?: AbortSignal,
  ) => Promise<{ data?: Buffer; file?: string; mime: string } | undefined>;
}

export const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
};
const HASH = /^[a-f0-9]{64}$/;
const SOCIAL_COVER_WIDTH = 1200;
const SOCIAL_COVER_HEIGHT = 630;
const MAX_SHARE_DESCRIPTION = 200;
const SHARE_SKILL_ID = /^[a-z0-9][a-z0-9_-]{0,79}$/i;
/** Videos always need a poster frame; images only when larger than the 960px preview. */
export const needsSharePreview = (asset: Pick<MediaAsset, 'kind' | 'width' | 'height'>) =>
  asset.kind === 'video' || (asset.kind === 'image' && ((asset.width ?? 961) > 960 || (asset.height ?? 0) > 960));
const checkAbort = (signal?: AbortSignal) => {
  if (signal?.aborted) throw new DOMException('分享操作已取消', 'AbortError');
};

export class ShareService {
  private readonly root: string;

  constructor(
    private readonly options: {
      dataRoot: string;
      assetDirectory: string;
      platform: PlatformService;
      sync: CloudSync;
    } & SharePreviewOptions &
      ShareDisplayOptions,
  ) {
    this.root = path.join(options.dataRoot, 'cloud', 'shares');
  }

  private file(projectId: string) {
    return path.join(this.root, encodeURIComponent(projectId) + '.json');
  }

  private commentsFile(projectId: string, shareId: string) {
    return path.join(this.root, encodeURIComponent(projectId) + '.' + encodeURIComponent(shareId) + '.comments.json');
  }

  private previewFile(hash: string) {
    return path.join(this.root, 'previews', `${hash}.jpg`);
  }

  private tinyFile(hash: string) {
    return path.join(this.root, 'previews', `${hash}.tiny.jpg`);
  }

  private displayFile(hash: string, mime: string) {
    const ext = Object.entries(MIME).find(([, value]) => value === mime)?.[0] ?? '.bin';
    return path.join(this.root, 'display', `${hash}${ext}`);
  }

  private displayMime(file: string) {
    return MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
  }

  private async records(projectId: string): Promise<ShareReceipt[]> {
    return fs
      .readFile(this.file(projectId), 'utf8')
      .then(text => {
        const value = JSON.parse(text) as ShareReceipt | { records?: ShareReceipt[] } | ShareReceipt[];
        if (Array.isArray(value)) return value;
        if (Array.isArray((value as { records?: ShareReceipt[] }).records))
          return (value as { records: ShareReceipt[] }).records;
        return value && typeof value === 'object' && 'id' in value ? [value as ShareReceipt] : [];
      })
      .catch(() => []);
  }

  private async read(projectId: string, shareId?: string): Promise<ShareReceipt | undefined> {
    const values = await this.records(projectId);
    if (shareId) return values.find(value => value.id === shareId);
    const live = values.filter(value => !value.revoked);
    return live.find(value => value.scope !== 'selection') ?? live[live.length - 1] ?? values[values.length - 1];
  }

  private async writeRecords(projectId: string, values: ShareReceipt[]) {
    await atomicWrite(this.file(projectId), { records: values });
  }

  private async hash(file: string, signal?: AbortSignal) {
    const h = createHash('sha256');
    let bytes = 0;
    for await (const chunk of createReadStream(file, { signal })) {
      checkAbort(signal);
      h.update(chunk as Buffer);
      bytes += (chunk as Buffer).length;
    }
    return { hash: h.digest('hex'), bytes };
  }

  async publish(project: Project, options: SharePublishOptions = {}): Promise<ShareReceipt> {
    const { signal } = options;
    checkAbort(signal);
    const current = options.shareId ? await this.read(project.id, options.shareId) : undefined;
    if (options.shareId && (!current || current.revoked)) throw new Error('分享不存在');
    const recorded = (current?.selection as { nodeIds?: string[] } | undefined)?.nodeIds;
    if (current?.scope === 'selection' && !recorded?.length)
      throw new Error('这条分享是在其他设备上创建的，本机无法更新，只能停止分享');
    const nodeIds = options.nodeIds?.length ? [...options.nodeIds] : recorded;
    const scope = nodeIds?.length ? ('selection' as const) : ('project' as const);
    // Upload only what the shared nodes reference, never every asset in the project.
    const sharedNodes = scope === 'selection' ? resolveShareSelection(project, nodeIds!) : project.nodes;
    const referenced = new Set(
      sharedNodes.flatMap(node => [shareMediaAssetId(node) ?? [], Object.values(node.html?.assets ?? {})].flat()),
    );
    const sharedProject: Project = {
      ...project,
      assets: Object.fromEntries(Object.entries(project.assets).filter(([id]) => referenced.has(id))),
    };
    // Assets whose file is gone are shown as empty frames rather than failing the share.
    const files = new Map<string, CloudBlobEntry & { file: string }>();
    const visualAssets = Object.values(sharedProject.assets).filter(
      asset => asset.kind === 'image' || asset.kind === 'video',
    );
    let previewDone = 0;
    for (const [id, asset] of Object.entries(sharedProject.assets)) {
      checkAbort(signal);
      const stat = await fs.stat(asset.path).catch(() => undefined);
      if (!stat?.isFile() || stat.size <= 0) {
        if (asset.kind === 'image' || asset.kind === 'video')
          options.onProgress?.({ phase: 'preview', done: ++previewDone, total: visualAssets.length, bytes: 0 });
        continue;
      }
      const info = await this.hash(asset.path, signal);
      files.set(id, {
        ...info,
        file: asset.path,
        mime: MIME[path.extname(asset.path).toLowerCase()] ?? 'application/octet-stream',
      });
      if (asset.kind === 'image' || asset.kind === 'video')
        options.onProgress?.({ phase: 'preview', done: ++previewDone, total: visualAssets.length, bytes: 0 });
    }
    const media = new Map<
      string,
      {
        hash: string;
        mime: string;
        display?: string;
        displayMime?: string;
        thumb?: string;
        poster?: string;
        tiny?: string;
      }
    >();
    const displays = new Map<string, CloudBlobEntry>();
    const previews = new Map<string, CloudBlobEntry>();
    if (this.options.makeDisplay && files.size) await fs.mkdir(this.root, { recursive: true });
    let optimizeDone = 0;
    for (const [id, entry] of files) {
      const asset = sharedProject.assets[id];
      const item: {
        hash: string;
        mime: string;
        display?: string;
        displayMime?: string;
        thumb?: string;
        poster?: string;
        tiny?: string;
      } = { hash: entry.hash, mime: entry.mime };
      if (this.options.makeDisplay) {
        checkAbort(signal);
        let display: { data?: Buffer; file?: string; mime: string } | undefined;
        const cached = await fs
          .readdir(path.join(this.root, 'display'))
          .then(names => names.find(name => name.startsWith(`${entry.hash}.`)))
          .catch(() => undefined);
        if (cached) {
          const cachedFile = path.join(this.root, 'display', cached);
          const mime = this.displayMime(cachedFile);
          const stat = await fs.stat(cachedFile).catch(() => undefined);
          if (stat?.isFile() && stat.size > 0) display = { file: cachedFile, mime };
        }
        if (!display) {
          display = await this.options.makeDisplay(entry.file, asset.kind, signal);
          checkAbort(signal);
          if (display?.data?.length || display?.file) {
            const displayFile = this.displayFile(entry.hash, display.mime);
            await fs.mkdir(path.dirname(displayFile), { recursive: true });
            if (display.data?.length) await fs.writeFile(displayFile, display.data);
            else if (display.file !== displayFile) {
              // Transcodes land in a temp folder next to the cache; move, then drop the folder.
              await fs.rename(display.file!, displayFile);
              if (path.basename(path.dirname(display.file!)).startsWith('.display-'))
                await fs.rm(path.dirname(display.file!), { recursive: true, force: true });
            }
            display = { file: displayFile, mime: display.mime };
          }
        }
        if (display?.file || display?.data?.length) {
          const info = display.data?.length
            ? { hash: createHash('sha256').update(display.data).digest('hex'), bytes: display.data.length }
            : await this.hash(display.file!, signal);
          {
            const cachedEntry: CloudBlobEntry = { ...info, file: display.file, data: display.data, mime: display.mime };
            displays.set(info.hash, cachedEntry);
            item.display = info.hash;
            item.displayMime = display.mime;
          }
        }
      }
      if (needsSharePreview(asset) && this.options.makePreview) {
        const cached = await fs.readFile(this.previewFile(entry.hash)).catch(() => undefined);
        let preview = cached;
        if (!preview) {
          preview = (await this.options.makePreview(entry.file, asset.kind)) as Buffer<ArrayBuffer> | undefined;
          if (preview?.length) {
            await fs.mkdir(path.dirname(this.previewFile(entry.hash)), { recursive: true });
            await fs.writeFile(this.previewFile(entry.hash), preview);
          }
        }
        if (preview?.length) {
          const thumbHash = createHash('sha256').update(preview).digest('hex');
          previews.set(thumbHash, { hash: thumbHash, bytes: preview.length, data: preview, mime: 'image/jpeg' });
          item.thumb = thumbHash;
          if (asset.kind === 'video') item.poster = thumbHash;
        }
      }
      if (this.options.makeTiny && (asset.kind === 'image' || asset.kind === 'video')) {
        checkAbort(signal);
        const tinyFile = this.tinyFile(entry.hash);
        let tiny = await fs.readFile(tinyFile).catch(() => undefined);
        if (!tiny) {
          tiny = (await this.options.makeTiny(entry.file, asset.kind)) as Buffer<ArrayBuffer> | undefined;
          checkAbort(signal);
          if (tiny?.length) {
            await fs.mkdir(path.dirname(tinyFile), { recursive: true });
            await fs.writeFile(tinyFile, tiny);
          }
        }
        if (tiny?.length) {
          const tinyHash = createHash('sha256').update(tiny).digest('hex');
          previews.set(tinyHash, { hash: tinyHash, bytes: tiny.length, data: tiny, mime: 'image/jpeg' });
          item.tiny = tinyHash;
        }
      }
      media.set(id, item);
      options.onProgress?.({ phase: 'optimize', done: ++optimizeDone, total: files.size, bytes: 0 });
    }
    // A webpage is served by the share host from a bundle naming its page and the blobs it may load.
    const htmlBundles = new Map<string, string>();
    const htmlPosters = new Map<string, string>();
    const pages: CloudBlobEntry[] = [];
    let three: CloudBlobEntry | undefined;
    let coverHash: string | undefined;
    const isSingleHtmlPageShare =
      options.viewMode === 'page' && sharedNodes.length === 1 && Boolean(sharedNodes[0]?.html?.source);
    for (const node of sharedNodes) {
      if (!node.html?.source) continue;
      const revision = canvasHtmlRevision(node.html);
      const snapshotFile = path.join(this.options.dataRoot, 'cache', 'webpage-snapshots', `${revision}.webp`);
      let snapshot = await fs.readFile(snapshotFile).catch(() => undefined);
      if (!snapshot) {
        const frame = await captureCanvasHtml({
          project: sharedProject,
          node,
          assetDirectory: this.options.assetDirectory,
          width: node.width,
          height: node.height,
          signal,
        });
        snapshot = await sharp(frame.png).webp().toBuffer();
        await fs.mkdir(path.dirname(snapshotFile), { recursive: true });
        await fs.writeFile(snapshotFile, snapshot);
      }
      const posterHash = createHash('sha256').update(snapshot).digest('hex');
      pages.push({ hash: posterHash, bytes: snapshot.length, data: snapshot, mime: 'image/webp' });
      htmlPosters.set(node.id, posterHash);
      if (isSingleHtmlPageShare) {
        const coverFile = path.join(
          this.options.dataRoot,
          'cache',
          'webpage-snapshots',
          `${revision}.cover-${SOCIAL_COVER_WIDTH}x${SOCIAL_COVER_HEIGHT}.jpg`,
        );
        let cover = await fs.readFile(coverFile).catch(() => undefined);
        if (!cover) {
          const coverFrame = await captureCanvasHtml({
            project: sharedProject,
            node,
            assetDirectory: this.options.assetDirectory,
            width: SOCIAL_COVER_WIDTH,
            height: SOCIAL_COVER_HEIGHT,
            signal,
          });
          cover = await sharp(coverFrame.png)
            .resize(SOCIAL_COVER_WIDTH, SOCIAL_COVER_HEIGHT, { fit: 'cover', position: 'top' })
            .jpeg({ quality: 86, mozjpeg: true })
            .toBuffer();
          await fs.mkdir(path.dirname(coverFile), { recursive: true });
          await fs.writeFile(coverFile, cover);
        }
        coverHash = createHash('sha256').update(cover).digest('hex');
        pages.push({ hash: coverHash, bytes: cover.length, data: cover, mime: 'image/jpeg' });
      }
      if (node.html.three && !three) {
        const data = Buffer.from((await import('../generation/three-runtime')).threeRuntimeSource);
        three = {
          hash: createHash('sha256').update(data).digest('hex'),
          bytes: data.length,
          data,
          mime: 'text/javascript',
        };
        pages.push(three);
      }
      const assets = Object.fromEntries(
        Object.entries(node.html.assets ?? {}).flatMap(([alias, id]) =>
          files.has(id) ? [[alias, files.get(id)!.hash]] : [],
        ),
      );
      const bundle: ShareHtmlBundle = {
        kind: 'openkino-share-html',
        document: canvasHtmlSharedDocument(node.html.source),
        assets,
        ...(node.html.three ? { three: three!.hash } : {}),
      };
      const data = Buffer.from(JSON.stringify(bundle));
      const hash = createHash('sha256').update(data).digest('hex');
      pages.push({ hash, bytes: data.length, data, mime: 'application/json' });
      htmlBundles.set(node.id, hash);
    }
    const manifest = gzipSync(
      Buffer.from(
        JSON.stringify(
          buildPublicShareManifest(sharedProject, media, undefined, {
            ...(scope === 'selection' ? { scope, nodeIds } : {}),
            htmlBundles,
            htmlPosters,
          }),
        ),
      ),
    );
    const manifestHash = createHash('sha256').update(manifest).digest('hex');
    const all: CloudBlobEntry[] = [
      { hash: manifestHash, bytes: manifest.length, data: manifest, mime: 'application/gzip' },
    ];
    for (const entry of files.values()) if (!all.some(item => item.hash === entry.hash)) all.push(entry);
    for (const entry of displays.values()) if (!all.some(item => item.hash === entry.hash)) all.push(entry);
    for (const entry of previews.values()) if (!all.some(item => item.hash === entry.hash)) all.push(entry);
    for (const entry of pages) if (!all.some(item => item.hash === entry.hash)) all.push(entry);
    const missing = new Set<string>();
    if (typeof this.options.sync.transport.checkBlobs === 'function') {
      for (let i = 0; i < all.length; i += 1000) {
        options.onProgress?.({ phase: 'check', done: i, total: all.length, bytes: 0 });
        const checked = await this.options.sync.transport.checkBlobs(
          all.slice(i, i + 1000).map(item => item.hash),
          signal,
        );
        for (const hash of checked.missing) missing.add(hash);
      }
    } else {
      for (const item of all) missing.add(item.hash);
    }
    const pending = all.filter(item => missing.has(item.hash));
    if (typeof (this.options.sync as any).uploadMany === 'function') {
      await this.options.sync.uploadMany(pending, signal, (progress: { done: number; total: number; bytes: number }) =>
        options.onProgress?.({ phase: 'upload', done: progress.done, total: progress.total, bytes: progress.bytes }),
      );
    } else {
      let done = 0;
      for (const item of pending) {
        checkAbort(signal);
        await this.options.sync.upload(item, signal);
        options.onProgress?.({ phase: 'upload', done: ++done, total: pending.length, bytes: item.bytes });
      }
    }
    options.onProgress?.({ phase: 'publish', done: 0, total: 1, bytes: 0 });
    const normalizedDescription =
      typeof options.description === 'string'
        ? [...options.description.trim()].slice(0, MAX_SHARE_DESCRIPTION).join('')
        : undefined;
    const normalizedSkillId = options.skillId?.trim();
    if (normalizedSkillId && !SHARE_SKILL_ID.test(normalizedSkillId)) {
      throw new Error(`无效的技能标识：${normalizedSkillId}`);
    }
    const response = await this.options.platform.accountFetch(
      'shares',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectLocalId: project.id,
          title: options.title ?? project.name,
          manifestHash,
          blobHashes: all.map(item => item.hash),
          ...(options.shareId ? { shareId: options.shareId } : scope === 'selection' ? { scope } : {}),
          ...(options.viewMode ? { viewMode: options.viewMode } : {}),
          ...(normalizedDescription !== undefined ? { description: normalizedDescription } : {}),
          ...(coverHash ? { coverHash } : {}),
          ...(normalizedSkillId ? { skillId: normalizedSkillId } : {}),
        }),
      },
      signal,
    );
    if (!response.ok) {
      const detail = (await response.json().catch(() => ({}))) as { error?: string };
      throw Error(detail.error || `分享创建失败（HTTP ${response.status}）`);
    }
    const payload = (await response.json()) as Partial<ShareReceipt> & { share?: Partial<ShareReceipt> };
    const share = payload.share ?? payload;
    const receipt: ShareReceipt = {
      ...share,
      scope,
      ...(scope === 'selection' ? { selection: { nodeIds } } : {}),
      ...(options.viewMode ? { viewMode: (share.viewMode ?? options.viewMode) as ShareViewMode } : {}),
      ...(normalizedDescription !== undefined
        ? { description: (share.description ?? normalizedDescription) || null }
        : {}),
      ...(coverHash ? { coverHash: share.coverHash ?? coverHash } : {}),
      ...(normalizedSkillId ? { skillId: share.skillId ?? normalizedSkillId } : {}),
      revoked: false,
      id: String(share.id ?? options.shareId ?? randomUUID()),
      projectId: project.id,
      title: String(share.title ?? options.title ?? project.name),
      anonymous: Boolean(share.allowAnonymous ?? true),
      manifestHash,
      blobHashes: all.map(item => item.hash),
      createdAt: String(share.createdAt ?? new Date().toISOString()),
      updatedAt: String(share.updatedAt ?? new Date().toISOString()),
    };
    const existing = await this.records(project.id);
    const next = existing.some(item => item.id === receipt.id)
      ? existing.map(item => (item.id === receipt.id ? { ...item, ...receipt, createdAt: item.createdAt } : item))
      : [...existing, receipt];
    await this.writeRecords(project.id, next);
    return receipt;
  }

  /** Local records merged with the platform's live list, so shares made on another device stay visible and revocable. */
  async list(projectId: string): Promise<ShareReceipt[]> {
    const local = (await this.records(projectId)).filter(value => !value.revoked);
    const remote = await this.options.platform
      .accountFetch(`shares?projectLocalId=${encodeURIComponent(projectId)}`, { method: 'GET' })
      .then(async response =>
        response.ok ? ((await response.json()) as { shares?: Array<Partial<ShareReceipt>> }).shares : undefined,
      )
      .catch(() => undefined);
    if (!Array.isArray(remote)) return local;
    return remote
      .filter(item => typeof item.id === 'string')
      .map(item => {
        const mine = local.find(value => value.id === item.id);
        return {
          ...mine,
          ...item,
          id: String(item.id),
          projectId,
          title: String(item.title ?? mine?.title ?? ''),
          anonymous: Boolean(item.allowAnonymous ?? mine?.anonymous),
          manifestHash: mine?.manifestHash ?? '',
          blobHashes: mine?.blobHashes ?? [],
          createdAt: String(item.createdAt ?? mine?.createdAt ?? ''),
          scope: item.scope ?? mine?.scope ?? 'project',
          ...(mine?.selection ? { selection: mine.selection } : {}),
        } as ShareReceipt;
      });
  }

  async status(projectId: string) {
    const shares = await this.list(projectId);
    return { share: shares.find(value => value.scope !== 'selection') ?? null, shares };
  }

  private async remember(projectId: string, value: ShareReceipt) {
    const values = await this.records(projectId);
    await this.writeRecords(
      projectId,
      values.some(item => item.id === value.id)
        ? values.map(item => (item.id === value.id ? value : item))
        : [...values, value],
    );
  }

  private async current(projectId: string, shareId?: string) {
    const local = await this.read(projectId, shareId);
    if (local && !local.revoked) return local;
    if (!shareId) throw new Error('分享不存在');
    const remote = (await this.list(projectId)).find(value => value.id === shareId);
    if (!remote) throw new Error('分享不存在');
    return remote;
  }

  async setAnonymous(projectId: string, anonymous: boolean, shareId?: string): Promise<ShareReceipt> {
    const current = await this.current(projectId, shareId);
    const response = await this.options.platform.accountFetch(`shares/${encodeURIComponent(current.id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ allowAnonymous: anonymous }),
    });
    const value = (await response.json()) as { share?: Partial<ShareReceipt> } & Partial<ShareReceipt>;
    const next = { ...current, ...(value.share ?? value), anonymous, allowAnonymous: anonymous };
    await this.remember(projectId, next);
    return next;
  }

  async revoke(projectId: string, shareId?: string): Promise<ShareReceipt> {
    const current = await this.current(projectId, shareId);
    const snapshot = await this.comments(projectId, current.id).catch(() => []);
    await atomicWrite(this.commentsFile(projectId, current.id), { comments: snapshot, untrusted: true });
    await this.options.platform.accountFetch(`shares/${encodeURIComponent(current.id)}`, { method: 'DELETE' });
    const next = { ...current, revoked: true, updatedAt: new Date().toISOString() };
    await this.remember(projectId, next);
    return next;
  }

  async comments(projectId: string, shareId?: string): Promise<ShareComment[]> {
    const current = await this.read(projectId, shareId);
    if (current?.revoked) {
      const saved = await fs
        .readFile(this.commentsFile(projectId, current.id), 'utf8')
        .then(text => JSON.parse(text) as { comments?: ShareComment[] })
        .catch(() => undefined);
      return saved?.comments ?? [];
    }
    const id = current?.id ?? shareId;
    if (!id) return [];
    const response = await this.options.platform.accountFetch(`shares/${encodeURIComponent(id)}/comments`);
    const value = (await response.json()) as { comments?: ShareComment[] } | ShareComment[];
    return Array.isArray(value) ? value : (value.comments ?? []);
  }

  async deleteComment(projectId: string, commentId: string, shareId?: string): Promise<void> {
    const current = await this.current(projectId, shareId);
    await this.options.platform.accountFetch(
      `shares/${encodeURIComponent(current.id)}/comments/${encodeURIComponent(commentId)}`,
      { method: 'DELETE' },
    );
  }
}
