import { promises as fs, constants, createReadStream } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import type { MediaAsset } from '../../../../packages/shared/ipc/types';
import { assetCopier, probe } from '../media/media';

const readonlyMode = process.platform === 'win32' ? 0o600 : 0o400;
const freezeFile = (file: string) => (process.platform === 'win32' ? Promise.resolve() : fs.chmod(file, 0o400));
const leaseMs = 3600000;
/** Every lease directory lives under this root, so an agent session can be granted read access to staged inputs up front. */
export const stageRoot = path.join(os.tmpdir(), 'openkino-stage');
export type StageData = {
  nodeId?: string;
  expectedVersion?: string;
  analysisFile?: string;
  text?: string;
  mime: string;
};
type StageFile = {
  renderSource?: { path: string; files: string[] };
  assetId?: string;
  nodeId?: string;
  expectedVersion?: string;
  analysisFile?: string;
  path: string;
  sha256: string;
  bytes: number;
  mime: string;
  duration?: number;
};
type Lease = {
  id: string;
  owner: string;
  operationId: string;
  signature: string;
  expiresAt: number;
  timer?: ReturnType<typeof setTimeout>;
  pins: Set<string>;
  directory: Promise<string>;
  files: Promise<StageFile[]>;
  expired: boolean;
  recovery: unknown;
};
export class StageLeaseExpired extends Error {
  readonly code = 'STAGING_LEASE_EXPIRED';

  constructor(
    readonly leaseId: string,
    readonly nextAction: unknown,
  ) {
    super('暂存租约已过期；旧路径不可恢复，请通过 nextAction 从项目原始数据重新暂存，随后使用新返回路径');
  }
}
const mimes: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

async function fingerprint(file: string, signal: AbortSignal) {
  const digest = createHash('sha256');
  let bytes = 0;
  for await (const chunk of createReadStream(file, { signal })) {
    digest.update(chunk);
    bytes += chunk.length;
  }
  return { sha256: digest.digest('hex'), bytes };
}

/** Disposable read-only snapshots; originals and project JSON are never removed. */
export class CanvasStagedAssets {
  private cleanups = new Set<Promise<void>>();

  private leases = new Map<string, Lease>();

  private operations = new Map<string, Map<string, Lease>>();

  private running = new Map<string, Set<string>>();

  private closing = new Set<string>();

  private arm(lease: Lease) {
    clearTimeout(lease.timer);
    if (lease.expired || lease.pins.size || this.running.get(lease.owner)?.size) return;
    lease.timer = setTimeout(() => void this.expire(lease).catch(() => {}), Math.max(0, lease.expiresAt - Date.now()));
    lease.timer.unref();
  }

  private async expire(lease: Lease) {
    if (lease.expired || lease.pins.size || this.running.get(lease.owner)?.size) return;
    lease.expired = true;
    clearTimeout(lease.timer);
    const work = (async () => {
      await lease.files.catch(() => {});
      await fs.rm(await lease.directory, { recursive: true, force: true });
    })();
    this.cleanups.add(work);
    try {
      await work;
    } finally {
      this.cleanups.delete(work);
    }
  }

  private get(owner: string, leaseId: string) {
    const lease = this.leases.get(leaseId);
    if (!lease || lease.owner !== owner) throw Error('租约不属于当前绑定；请重新 canvas_stage_assets 暂存项目输入');
    if (lease.expired) throw new StageLeaseExpired(leaseId, lease.recovery);
    return lease;
  }

  private async result(lease: Lease) {
    const files = await lease.files;
    if (Date.now() >= lease.expiresAt && !lease.pins.size && !this.running.get(lease.owner)?.size)
      await this.expire(lease);
    if (lease.expired) throw new StageLeaseExpired(lease.id, lease.recovery);
    return {
      operationId: lease.operationId,
      leaseId: lease.id,
      files,
      readOnly: true,
      expiresAt: lease.expiresAt,
      pinnedBy: [...lease.pins, ...(this.running.get(lease.owner) ?? [])],
      scope: 'binding',
      recovery: lease.recovery,
    };
  }

  /** projectAssets resolves the media files a render source references. */
  async stage(
    owner: string,
    operationId: string,
    assets: MediaAsset[],
    assetRoot: string,
    signal: AbortSignal,
    validate: () => void,
    data: StageData[] = [],
    recovery?: unknown,
    projectAssets: Record<string, MediaAsset> = {},
  ) {
    validate();
    signal.throwIfAborted();
    if (this.closing.has(owner)) throw Error('暂存绑定已结束');
    let operations = this.operations.get(owner);
    if (!operations) {
      operations = new Map();
      this.operations.set(owner, operations);
    }
    const signature = createHash('sha256')
        .update(JSON.stringify([assets, data]))
        .digest('hex'),
      old = operations.get(operationId);
    if (old) {
      if (old.signature !== signature) throw Error('operationId 已用于其他素材/数据版本');
      return this.result(old);
    }
    const directory = fs
      .mkdir(stageRoot, { recursive: true, mode: 0o700 })
      .then(() => fs.mkdtemp(path.join(stageRoot, 'lease-')));
    const lease: Lease = {
      id: randomUUID(),
      owner,
      operationId,
      signature,
      expiresAt: Date.now() + leaseMs,
      pins: new Set(),
      directory,
      expired: false,
      files: Promise.resolve([]),
      recovery: recovery ?? {
        tool: 'canvas_stage_assets',
        arguments: { operationId: randomUUID(), assetIds: assets.map(a => a.id) },
      },
    };
    lease.files = (async () => {
      const root = await fs.realpath(assetRoot),
        dir = await directory,
        files: StageFile[] = [];
      await fs.chmod(dir, 0o700);
      const sourceFile = async (source: string) => {
        const file = await fs.realpath(source);
        if (path.dirname(file) !== root || !(await fs.stat(file)).isFile()) throw Error('暂存输入不属于应用资产目录');
        return file;
      };
      try {
        for (const asset of assets) {
          validate();
          signal.throwIfAborted();
          const source = await sourceFile(asset.path),
            destination = path.join(dir, `${files.length}${path.extname(source)}`);
          await assetCopier.copy(source, destination);
          await freezeFile(destination);
          const metadata = ['audio', 'video'].includes(asset.kind) ? await probe(destination, signal) : undefined;
          let renderSource: StageFile['renderSource'];
          if (asset.renderSource) {
            const root = path.join(dir, `${files.length}.source`),
              names = Object.keys(asset.renderSource.files);
            for (const name of names) {
              const file = path.join(root, name);
              await fs.mkdir(path.dirname(file), { recursive: true });
              await fs.writeFile(file, asset.renderSource.files[name], { flag: 'wx', mode: readonlyMode });
            }
            const media = Object.entries(asset.renderSource.assets ?? {});
            for (const [name, id] of media) {
              const file = path.join(root, name);
              await fs.mkdir(path.dirname(file), { recursive: true });
              await assetCopier.copy(await sourceFile(projectAssets[id].path), file);
              await freezeFile(file);
            }
            renderSource = { path: root, files: [...names, ...media.map(([name]) => name)] };
          }
          files.push({
            assetId: asset.id,
            ...(renderSource ? { renderSource } : {}),
            path: destination,
            ...(await fingerprint(destination, signal)),
            mime: mimes[path.extname(source).toLowerCase()] ?? 'application/octet-stream',
            ...(metadata?.duration !== undefined ? { duration: metadata.duration } : {}),
          });
        }
        for (const resource of data) {
          validate();
          signal.throwIfAborted();
          const destination = path.join(
            dir,
            `${files.length}${resource.mime === 'application/json' ? '.json' : '.txt'}`,
          );
          if (resource.analysisFile)
            await fs.copyFile(await sourceFile(resource.analysisFile), destination, constants.COPYFILE_EXCL);
          else await fs.writeFile(destination, resource.text ?? '', { flag: 'wx', mode: readonlyMode });
          await freezeFile(destination);
          const { text: _text, ...metadata } = resource;
          files.push({ ...metadata, path: destination, ...(await fingerprint(destination, signal)) });
        }
        validate();
        signal.throwIfAborted();
        return files;
      } catch (error) {
        lease.expired = true;
        await fs.rm(dir, { recursive: true, force: true });
        throw error;
      }
    })();
    operations.set(operationId, lease);
    this.leases.set(lease.id, lease);
    // Copy/hash/probe is itself active work; start the idle clock after it drains.
    try {
      await lease.files;
      lease.expiresAt = Date.now() + leaseMs;
      this.arm(lease);
      return await this.result(lease);
    } catch (error) {
      operations.delete(operationId);
      this.leases.delete(lease.id);
      throw error;
    }
  }

  async control(owner: string, action: 'renew' | 'pin' | 'unpin', leaseId: string, taskId?: string) {
    if (action !== 'renew' && !taskId) throw Error('pin/unpin 需要稳定的本地 taskId');
    const lease = this.get(owner, leaseId);
    if (Date.now() >= lease.expiresAt && !lease.pins.size && !this.running.get(owner)?.size) {
      await this.expire(lease);
      throw new StageLeaseExpired(lease.id, lease.recovery);
    }
    if (action === 'renew') lease.expiresAt = Date.now() + leaseMs;
    if (action === 'pin') {
      lease.pins.add(taskId!);
      lease.expiresAt = Date.now() + leaseMs;
    }
    if (action === 'unpin') {
      lease.pins.delete(taskId!);
      lease.expiresAt = Date.now() + leaseMs;
    }
    this.arm(lease);
    return this.result(lease);
  }

  /** Pins are tied to the actual backend promise, including cancellation drain. */
  async withTask<T>(owner: string, taskId: string, work: () => Promise<T>) {
    let tasks = this.running.get(owner);
    if (!tasks) {
      tasks = new Set();
      this.running.set(owner, tasks);
    }
    tasks.add(taskId);
    for (const lease of this.operations.get(owner)?.values() ?? []) this.arm(lease);
    try {
      return await work();
    } finally {
      tasks.delete(taskId);
      if (!tasks.size) this.running.delete(owner);
      if (this.closing.has(owner)) await this.release(owner);
      else
        for (const lease of this.operations.get(owner)?.values() ?? []) {
          if (!lease.expired) lease.expiresAt = Date.now() + leaseMs;
          this.arm(lease);
        }
    }
  }

  async release(owner: string) {
    this.closing.add(owner);
    for (const lease of this.operations.get(owner)?.values() ?? []) {
      lease.pins.clear();
      await this.expire(lease);
    }
    if (!this.running.get(owner)?.size) {
      for (const lease of this.operations.get(owner)?.values() ?? []) this.leases.delete(lease.id);
      this.operations.delete(owner);
      this.closing.delete(owner);
    }
  }

  async dispose() {
    await Promise.all([...this.operations.keys()].map(owner => this.release(owner)));
    await Promise.all(this.cleanups);
  }
}
