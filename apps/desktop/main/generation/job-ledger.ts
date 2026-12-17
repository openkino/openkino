import { createHash } from 'node:crypto';
import { createReadStream, promises as fs } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { syncDirectory } from '../app/durable-fs';
import { mediaURL } from '../media/media';
import type { GenerationTask, MediaAsset } from '../../../../packages/shared/ipc/types';
import { atomicWrite } from '../canvas/storage';

async function digest(file: string) {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  return hash.digest('hex');
}

type Entry = {
  key: string;
  account?: string;
  requestId?: string;
  cancelPending?: true;
};

export const validRequestId = (id: unknown): id is string =>
  typeof id === 'string' && /^[A-Za-z0-9_.:@~-]{1,256}$/.test(id) && !id.includes('..');

/** The durable POST barrier is independent of the canvas and its rollback
 * backup. Missing response or corrupt proof is never permission to send. */
export class JobLedger {
  constructor(
    private readonly root: string,
    private readonly owner?: () => string | undefined,
  ) {}

  private get directory() {
    return join(this.root, 'generation-requests');
  }

  private key(project: string, task: GenerationTask) {
    return createHash('sha256')
      .update(JSON.stringify([project, task.jobInstance, task.id, task.createdAt]))
      .digest('hex');
  }

  private account() {
    const id = this.owner?.();
    return id ? createHash('sha256').update(id).digest('hex') : undefined;
  }

  async seal(project: string, task: GenerationTask) {
    const key = this.key(project, task);
    const entry: Entry = { key, account: this.account() };
    await fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
    const handle = await fs.open(join(this.directory, key + '.json'), 'wx', 0o600);
    try {
      await handle.writeFile(JSON.stringify(entry));
      await handle.sync();
    } finally {
      await handle.close();
    }
    await syncDirectory(this.directory);
  }

  async read(project: string, task: GenerationTask): Promise<Entry | undefined> {
    if (!task.jobInstance) return;
    const key = this.key(project, task);
    try {
      const entry = JSON.parse(await fs.readFile(join(this.directory, key + '.json'), 'utf8'));
      if (
        entry?.key !== key ||
        (entry.account !== undefined && this.account() !== entry.account) ||
        (entry.requestId !== undefined &&
          (!validRequestId(entry.requestId) || (task.providerRequestId && entry.requestId !== task.providerRequestId)))
      )
        throw Error('The saved request or its account does not match');
      return entry;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return;
    }
  }

  /** The library file and canvas are separate atomic renames. Record the
   * validated, synced bytes before either rename so a retry can rejoin the
   * original asset even if the remote URL or signed download has changed. */
  async stage(
    project: string,
    task: GenerationTask,
    requestId: string,
    index: number,
    temporary: string,
    asset: MediaAsset,
  ) {
    const key = this.key(project, task);
    const hash = await digest(temporary);
    const proof = await atomicWrite(
      join(this.directory, key + '-' + index + '.asset'),
      {
        key,
        index,
        requestId,
        hash,
        temporary: basename(temporary),
        asset: { ...asset, path: basename(asset.path) },
      },
      { backupValue: undefined },
    );
    if (proof.durabilityWarning) throw Error(proof.durabilityWarning);
  }

  async asset(
    project: string,
    task: GenerationTask,
    requestId: string,
    index: number,
    directory: string,
  ): Promise<MediaAsset | undefined> {
    if (!task.jobInstance) return;
    const key = this.key(project, task);
    const checkpoint = join(this.directory, key + '-' + index + '.asset');
    let proof;
    try {
      proof = JSON.parse(await fs.readFile(checkpoint, 'utf8'));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    const asset = proof.asset;
    if (
      proof.key !== key ||
      proof.requestId !== requestId ||
      proof.index !== index ||
      !asset ||
      asset.kind !== task.kind ||
      asset.source !== 'openkino' ||
      !/^[0-9a-f-]{36}$/.test(asset.id) ||
      asset.url !== mediaURL(asset.id) ||
      asset.path !== asset.id + extname(asset.path) ||
      !/^\.[a-z0-9]{2,5}$/.test(extname(asset.path)) ||
      !proof.temporary.startsWith('.' + asset.path + '.') ||
      !/^\.[a-z0-9.-]+\.tmp$/.test(proof.temporary)
    )
      throw Error('Saved media receipt is invalid');
    const file = join(directory, asset.path);
    const verify = async (name: string) => {
      const stat = await fs.lstat(name).catch(error => {
        if (error.code !== 'ENOENT') throw error;
        return undefined;
      });
      if (!stat) return false;
      if (!stat.isFile() || !stat.size || (await digest(name)) !== proof.hash)
        throw Error('Saved media checksum mismatch');
      return true;
    };
    if (!(await verify(file))) {
      const staged = join(directory, proof.temporary);
      if (!(await verify(staged))) return;
      await fs.link(staged, file);
      await syncDirectory(directory);
      await fs.unlink(staged);
    }
    return { ...asset, path: file };
  }

  async record(project: string, task: GenerationTask, requestId: string, cancelPending = false) {
    if (!validRequestId(requestId)) throw Error('Invalid generation receipt');
    const entry = await this.read(project, task);
    if (!entry || (entry.requestId && entry.requestId !== requestId)) throw Error('No matching generation intent');
    const result = await atomicWrite(
      join(this.directory, entry.key + '.json'),
      {
        ...entry,
        requestId,
        ...(cancelPending ? { cancelPending: true } : {}),
      },
      { backupValue: undefined },
    );
    if (result.durabilityWarning) throw Error(result.durabilityWarning);
  }
}
