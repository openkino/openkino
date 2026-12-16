import { promises as fs } from 'node:fs';
import path from 'node:path';
import { sha256File } from '../app/file-sha256';
import { createHash, randomUUID } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import { atomicWrite, type ProjectStore } from '../canvas/storage';
import { installPortableProject } from '../canvas/portable-project';
import { analysisReference } from '../generation/analysis-text';
import type { Project } from '../../../../packages/shared/ipc/types';
import {
  buildCloudSnapshotManifest,
  CLOUD_ANALYSIS_DIR,
  restoredProjectName,
  snapshotToPortableProject,
  type CloudAssetFile,
  type CloudManifest,
} from '../../../../packages/shared/domain/cloud-snapshot';
import type { CloudTransport } from './platform';

export type CloudProgress = {
  phase: 'hash' | 'check' | 'upload' | 'commit' | 'publish' | 'download' | 'install' | 'preview' | 'optimize';
  done: number;
  total: number;
  bytes: number;
};
type Options = { signal?: AbortSignal; onProgress?: (progress: CloudProgress) => void };
export type CloudBlobEntry = { hash: string; bytes: number; mime: string; file?: string; data?: Buffer };
type Entry = CloudBlobEntry;
type HashCache = Record<string, { hash: string; bytes: number }>;
export type SyncState = {
  lastSnapshotId?: string;
  lastRevision?: number;
  lastSyncedAt?: number;
  autoSync?: boolean;
  lastAutoSyncAt?: number;
  lastAutoSyncError?: string;
};

// 16 MiB single-PUT threshold before switching to multipart upload.
const SINGLE_PUT_BYTES = 16 * 1024 * 1024;
const DEFAULT_ASSET_CONCURRENCY = 4;
const DEFAULT_MULTIPART_CONCURRENCY = 4;
const DEFAULT_UPLOAD_CONCURRENCY = 6;
const CHECK_BATCH = 1000;
const MIME: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
};
const checkAbort = (signal?: AbortSignal) => {
  if (signal?.aborted) throw new DOMException('云端操作已取消', 'AbortError');
};
export class Semaphore {
  private active = 0;

  private readonly waiters: Array<() => void> = [];

  constructor(private readonly limit: number) {}

  async acquire(signal?: AbortSignal) {
    checkAbort(signal);
    if (this.active < this.limit) {
      this.active++;
      return;
    }
    // A released slot is handed straight to the next waiter; a cancelled waiter leaves the queue,
    // so its slot can never be swallowed and a later upload never waits forever.
    await new Promise<void>((resolve, reject) => {
      const wake = () => {
        signal?.removeEventListener('abort', onAbort);
        resolve();
      };
      const onAbort = () => {
        this.waiters.splice(this.waiters.indexOf(wake), 1);
        reject(new DOMException('云端操作已取消', 'AbortError'));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      this.waiters.push(wake);
    });
    if (signal?.aborted) {
      this.release();
      checkAbort(signal);
    }
  }

  release() {
    const next = this.waiters.shift();
    if (next) next();
    else this.active--;
  }
}

async function mapConcurrent<T>(items: T[], limit: number, task: (item: T) => Promise<void>, signal?: AbortSignal) {
  let next = 0;
  const worker = async () => {
    while (true) {
      checkAbort(signal);
      const index = next++;
      if (index >= items.length) return;
      await task(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/** Network errors (no HTTP status) on slow links can last several seconds; back off 1/2/4/8s before giving up. */
async function retryTransport<T>(operation: () => Promise<T>, signal?: AbortSignal) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await operation();
    } catch (error) {
      checkAbort(signal);
      const status = Number(
        (error as { status?: unknown; response?: { status?: unknown } })?.status ??
          (error as { response?: { status?: unknown } })?.response?.status,
      );
      const retryable = !Number.isFinite(status) || status === 408 || status === 429 || status >= 500;
      if (attempt >= 5 || !retryable) throw error;
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, 1000 * 2 ** (attempt - 1));
        if (signal && typeof signal.addEventListener === 'function')
          signal.addEventListener(
            'abort',
            () => {
              clearTimeout(timer);
              reject(new DOMException('云端操作已取消', 'AbortError'));
            },
            { once: true },
          );
      });
    }
  }
}

/** Nodes that may carry analysis sidecar references, same set as portable export. */
const analysisNodes = (project: Project) => [
  ...project.nodes,
  ...(project.trash?.flatMap(entry => entry.nodes) ?? []),
  ...project.templates.flatMap(entry => entry.nodes),
];

async function readRange(file: string, offset: number, length: number) {
  const handle = await fs.open(file, 'r');
  try {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, offset);
    if (bytesRead !== length) throw new Error('素材在上传期间被修改，已停止同步');
    return buffer;
  } finally {
    await handle.close();
  }
}

/** Manual, user-triggered cloud backup. Uploads content-addressed blobs the
 * account does not have yet, then commits an immutable snapshot manifest.
 * Local sync state is written only after the server accepted the snapshot. */
export class CloudSync {
  readonly transport: CloudTransport;

  private readonly singlePutBytes: number;

  private readonly assetConcurrency: number;

  private readonly multipartConcurrency: number;

  private readonly uploadSemaphore: Semaphore;

  constructor(
    private readonly options: {
      dataRoot: string;
      transport: CloudTransport;
      store: ProjectStore;
      singlePutBytes?: number;
      assetConcurrency?: number;
      multipartConcurrency?: number;
      uploadConcurrency?: number;
    },
  ) {
    this.transport = options.transport;
    this.singlePutBytes = options.singlePutBytes ?? SINGLE_PUT_BYTES;
    this.assetConcurrency = Math.max(1, Math.floor(options.assetConcurrency ?? DEFAULT_ASSET_CONCURRENCY));
    this.multipartConcurrency = Math.max(1, Math.floor(options.multipartConcurrency ?? DEFAULT_MULTIPART_CONCURRENCY));
    this.uploadSemaphore = new Semaphore(
      Math.max(1, Math.floor(options.uploadConcurrency ?? DEFAULT_UPLOAD_CONCURRENCY)),
    );
  }

  private get root() {
    return path.join(this.options.dataRoot, 'cloud');
  }

  private stateFile(projectId: string) {
    return path.join(this.root, 'projects', encodeURIComponent(projectId) + '.json');
  }

  private get cacheFile() {
    return path.join(this.root, 'hash-cache.json');
  }

  private async readState(projectId: string) {
    return fs
      .readFile(this.stateFile(projectId), 'utf8')
      .then(text => JSON.parse(text) as SyncState)
      .catch(() => undefined);
  }

  private async writeState(projectId: string, patch: Partial<SyncState>) {
    const state = (await this.readState(projectId)) ?? {};
    await atomicWrite(this.stateFile(projectId), { ...state, ...patch });
  }

  async status(project: Project) {
    const state = await this.readState(project.id);
    return {
      lastSyncedAt: state?.lastSyncedAt,
      lastRevision: state?.lastRevision,
      lastSnapshotId: state?.lastSnapshotId,
      autoSync: state?.autoSync ?? false,
      lastAutoSyncAt: state?.lastAutoSyncAt,
      lastAutoSyncError: state?.lastAutoSyncError,
      dirty: !state || project.revision > (state.lastRevision ?? -1),
    };
  }

  async setAutoSync(projectId: string, enabled: boolean) {
    await this.writeState(projectId, { autoSync: enabled, ...(enabled ? { lastAutoSyncError: undefined } : {}) });
  }

  async recordAutoSyncSuccess(projectId: string, at: number) {
    await this.writeState(projectId, { lastAutoSyncAt: at, lastAutoSyncError: undefined });
  }

  async recordAutoSyncFailure(projectId: string, error: string) {
    await this.writeState(projectId, { lastAutoSyncError: error });
  }

  async sync(project: Project, options: Options & { deviceLabel?: string } = {}) {
    const { signal, onProgress } = options;
    checkAbort(signal);
    const cache: HashCache = await fs
      .readFile(this.cacheFile, 'utf8')
      .then(text => JSON.parse(text) as HashCache)
      .catch(() => ({}));
    const entries = new Map<string, Entry>();
    const add = (entry: Entry) => {
      if (!entries.has(entry.hash)) entries.set(entry.hash, entry);
    };
    const identify = async (file: string) => {
      const stat = await fs.stat(file).catch(() => undefined);
      if (!stat?.isFile() || stat.size <= 0) return undefined;
      const key = `${file}\0${stat.size}\0${stat.mtimeMs}`;
      cache[key] ??= { hash: await sha256File(file, signal), bytes: stat.size };
      return cache[key];
    };

    const assets = Object.values(project.assets),
      files = new Map<string, CloudAssetFile>(),
      missing: string[] = [];
    let hashed = 0;
    try {
      for (const asset of assets) {
        checkAbort(signal);
        const identity = await identify(asset.path);
        if (!identity) {
          missing.push(asset.name || asset.id);
          continue;
        }
        const ext = path.extname(asset.path).toLowerCase();
        files.set(asset.id, { hash: identity.hash, ext, bytes: identity.bytes });
        add({ ...identity, file: asset.path, mime: MIME[ext] ?? 'application/octet-stream' });
        onProgress?.({ phase: 'hash', done: ++hashed, total: assets.length, bytes: 0 });
      }
    } finally {
      await atomicWrite(this.cacheFile, cache).catch(() => undefined);
    }
    if (missing.length)
      throw new Error(`有 ${missing.length} 个素材文件丢失，未同步：${missing.slice(0, 5).join('、')}`);

    // Analysis sidecars are referenced from node text by content hash; ship
    // them under analysis/<sha>.analysis.json exactly like portable export.
    const snapshotProject = structuredClone(project);
    for (const node of analysisNodes(snapshotProject)) {
      const ref = analysisReference(node.text);
      if (!ref) continue;
      const file = path.join(this.options.store.assetDirectory, ref.file);
      const identity = await identify(file);
      if (!identity || identity.hash !== ref.sha256) throw new Error('分析结果文件丢失或已被修改，未同步');
      add({ ...identity, file, mime: 'application/json' });
      node.text = JSON.stringify({ ...ref, file: `${CLOUD_ANALYSIS_DIR}/${ref.sha256}.analysis.json` }, null, 2);
    }

    const manifest = gzipSync(Buffer.from(JSON.stringify(buildCloudSnapshotManifest(snapshotProject, files))));
    const manifestHash = createHash('sha256').update(manifest).digest('hex');
    add({ hash: manifestHash, bytes: manifest.length, mime: 'application/gzip', data: manifest });

    const all = [...entries.values()],
      absent = new Set<string>();
    // Asking the account which blobs it lacks is a network round trip per batch; report it, or the bar sits full on hashing.
    for (let i = 0; i < all.length; i += CHECK_BATCH) {
      checkAbort(signal);
      onProgress?.({ phase: 'check', done: i, total: all.length, bytes: 0 });
      const { missing: part } = await this.transport.checkBlobs(
        all.slice(i, i + CHECK_BATCH).map(entry => entry.hash),
        signal,
      );
      part.forEach(hash => absent.add(hash));
    }
    const uploads = all.filter(entry => absent.has(entry.hash));
    const uploadedBytes = await this.uploadMany(uploads, signal, progress =>
      onProgress?.({ phase: 'upload', ...progress }),
    );

    onProgress?.({ phase: 'commit', done: 0, total: 1, bytes: uploadedBytes });
    checkAbort(signal);
    const { snapshot } = await this.transport.createSnapshot(
      {
        projectLocalId: project.id,
        projectName: project.name,
        revision: project.revision,
        manifestHash,
        blobHashes: all.map(entry => entry.hash).filter(hash => hash !== manifestHash),
        bytesTotal: all.reduce((sum, entry) => sum + entry.bytes, 0),
        assetCount: assets.length,
        deviceLabel: options.deviceLabel,
      },
      signal,
    );
    await this.writeState(project.id, {
      lastSnapshotId: snapshot.id,
      lastRevision: project.revision,
      lastSyncedAt: snapshot.createdAt,
    });
    return {
      snapshotId: snapshot.id,
      uploadedBlobs: uploads.length,
      skippedBlobs: all.length - uploads.length,
      uploadedBytes,
    };
  }

  /** Single PUT up to 16 MiB, multipart above; shared with project sharing. */
  async upload(entry: Entry, signal?: AbortSignal, onBytes?: (bytes: number) => void) {
    if (entry.bytes <= this.singlePutBytes) {
      await this.uploadSemaphore.acquire(signal);
      try {
        const body = entry.data ?? (await fs.readFile(entry.file!));
        if (body.length !== entry.bytes) throw new Error('素材在上传期间被修改，已停止同步');
        await retryTransport(() => this.transport.putBlob(entry.hash, body, entry.mime, signal), signal);
      } finally {
        this.uploadSemaphore.release();
      }
      onBytes?.(entry.bytes);
      return;
    }
    await this.uploadSemaphore.acquire(signal);
    let uploadId: string, partSize: number;
    try {
      ({ uploadId, partSize } = await retryTransport(
        () => this.transport.createMultipart(entry.hash, entry.bytes, entry.mime, signal),
        signal,
      ));
    } finally {
      this.uploadSemaphore.release();
    }
    const parts: { partNumber: number; etag: string }[] = [];
    const ranges: Array<{ offset: number; part: number; length: number }> = [];
    for (let offset = 0, part = 1; offset < entry.bytes; offset += partSize, part++)
      ranges.push({ offset, part, length: Math.min(partSize, entry.bytes - offset) });
    await mapConcurrent(
      ranges,
      this.multipartConcurrency,
      async range => {
        checkAbort(signal);
        // Take a slot before reading so only in-flight parts sit in memory.
        await this.uploadSemaphore.acquire(signal);
        try {
          const body = entry.data
            ? entry.data.subarray(range.offset, range.offset + range.length)
            : await readRange(entry.file!, range.offset, range.length);
          parts.push(
            await retryTransport(() => this.transport.putPart(entry.hash, uploadId, range.part, body, signal), signal),
          );
        } finally {
          this.uploadSemaphore.release();
        }
        onBytes?.(range.length);
      },
      signal,
    );
    parts.sort((a, b) => a.partNumber - b.partNumber);
    await this.uploadSemaphore.acquire(signal);
    try {
      await retryTransport(() => this.transport.completeMultipart(entry.hash, uploadId, parts, signal), signal);
    } finally {
      this.uploadSemaphore.release();
    }
  }

  async uploadMany(
    entries: CloudBlobEntry[],
    signal?: AbortSignal,
    onProgress?: (progress: { done: number; total: number; bytes: number }) => void,
  ) {
    let done = 0,
      bytes = 0;
    await mapConcurrent(
      entries,
      this.assetConcurrency,
      async entry => {
        await this.upload(entry, signal, amount => {
          bytes += amount;
          onProgress?.({ done, total: entries.length, bytes });
        });
        done++;
        onProgress?.({ done, total: entries.length, bytes });
      },
      signal,
    );
    return bytes;
  }

  /** Download a snapshot into a private staging folder, verify every file's
   * sha256, then hand it to the portable importer as a brand-new project. */
  async restore(snapshotId: string, options: Options = {}) {
    const { signal, onProgress } = options;
    checkAbort(signal);
    const detail = await this.transport.getSnapshot(snapshotId, signal);
    const tmp = path.join(this.options.dataRoot, 'tmp');
    await fs.mkdir(tmp, { recursive: true });
    const stage = await fs.mkdtemp(path.join(tmp, 'cloud-restore-'));
    try {
      await fs.chmod(stage, 0o700);
      const fetchVerified = async (url: string, hash: string, relative: string) => {
        const file = path.join(stage, relative);
        await fs.mkdir(path.dirname(file), { recursive: true });
        if ((await this.transport.downloadTo(url, file, signal)) !== hash)
          throw new Error('云端文件校验失败，已放弃恢复');
        return file;
      };
      const manifestFile = await fetchVerified(detail.manifestUrl, detail.manifestHash, 'manifest.gz');
      const manifest = JSON.parse(gunzipSync(await fs.readFile(manifestFile)).toString('utf8')) as CloudManifest;
      const { project, files } = snapshotToPortableProject(manifest);
      const urls = new Map(detail.blobs.map(blob => [blob.hash, blob.url]));
      const sidecars = analysisNodes(project).flatMap(node => {
        const ref = analysisReference(node.text);
        return ref ? [{ hash: ref.sha256, relativePath: ref.file }] : [];
      });
      const downloads = [
        ...files,
        ...sidecars.filter(
          (item, index) => sidecars.findIndex(other => other.relativePath === item.relativePath) === index,
        ),
      ];
      let done = 0;
      for (const item of downloads) {
        checkAbort(signal);
        const url = urls.get(item.hash);
        if (!url) throw new Error('云端快照缺少文件，无法恢复');
        await fetchVerified(url, item.hash, item.relativePath);
        onProgress?.({ phase: 'download', done: ++done, total: downloads.length, bytes: 0 });
      }
      project.name = restoredProjectName(project.name, new Date());
      const projectFile = path.join(stage, `${randomUUID()}.json`);
      await atomicWrite(projectFile, project);
      onProgress?.({ phase: 'install', done: 0, total: 1, bytes: 0 });
      const installed = await installPortableProject(projectFile, this.options.store, { signal });
      // Imports get a fresh local project id and ProjectStore.install resets its
      // revision to zero. Record that local revision as the clean baseline so
      // the restored project is synced immediately, while the next edit bumps
      // the revision and correctly becomes dirty.
      await atomicWrite(this.stateFile(installed.id), {
        lastSnapshotId: snapshotId,
        lastRevision: installed.revision,
        lastSyncedAt: detail.snapshot.createdAt,
      } satisfies SyncState);
      return { projectId: installed.id };
    } finally {
      await fs.rm(stage, { recursive: true, force: true });
    }
  }
}
