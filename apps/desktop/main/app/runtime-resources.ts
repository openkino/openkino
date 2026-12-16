import { createReadStream, createWriteStream, promises as fs } from 'node:fs';
import { createHash } from 'node:crypto';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import yauzl from 'yauzl';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { downloadVerifiedFile } from './resource-download';
import { platformFeatures } from '../../../../packages/shared/ipc/platform-features';
import {
  RUNTIME_RESOURCES,
  runtimeResourceCommandSchema,
  type RuntimeResourceCommand,
  type RuntimeResourceId,
  type RuntimeResourceStatus,
} from '../../../../packages/shared/ipc/runtime-resources';

type FileEntry = { path: string; bytes: number; sha256: string; executable?: boolean; archivePath?: string };
type Build = {
  version: string;
  format: string;
  source: { url: string; bytes: number; sha256: string };
  files: FileEntry[];
};
type Definition = Build & { label: string; license: string; win32?: Build };
type Operation = {
  state: RuntimeResourceStatus['state'];
  downloadedBytes: number;
  error?: string;
  controller: AbortController;
  task: Promise<string>;
};
export class RuntimeResources {
  private operations = new Map<RuntimeResourceId, Operation>();

  private verified = new Map<string, string>();

  private catalog: Record<RuntimeResourceId, Definition>;

  constructor(
    private options: {
      dataRoot: string;
      fetch: typeof fetch;
      catalog?: Record<RuntimeResourceId, Definition>;
      platform?: string;
    },
  ) {
    this.catalog = options.catalog ?? RUNTIME_RESOURCES;
  }

  /** The build for this platform: the base entry is macOS, `win32` is the Windows build; other platforms have none. */
  private definition(id: RuntimeResourceId): Definition | undefined {
    const base = this.catalog[id],
      platform = this.options.platform ?? process.platform;
    if (platform === 'win32') return base.win32 && { ...base, ...base.win32 };
    return platformFeatures(platform).localRuntimes ? base : undefined;
  }

  private build(id: RuntimeResourceId) {
    const definition = this.definition(id);
    if (!definition) throw new Error(`「${this.catalog[id].label}」目前只提供 macOS 版`);
    return definition;
  }

  directory(id: RuntimeResourceId) {
    return path.join(this.options.dataRoot, 'runtime-resources', id, this.build(id).version);
  }

  private async valid(directory: string, files: FileEntry[]) {
    for (const entry of files) {
      const file = path.join(directory, entry.path);
      let stat;
      try {
        stat = await fs.lstat(file);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
        throw error;
      }
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== entry.bytes) return false;
      const identity = `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}`;
      if (this.verified.get(file) === identity) continue;
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(file)) hash.update(chunk);
      if (hash.digest('hex') !== entry.sha256) return false;
      this.verified.set(file, identity);
    }
    return true;
  }

  /** The installed directory when the current version is complete and verified; never downloads. */
  async installed(id: RuntimeResourceId) {
    const definition = this.definition(id);
    if (!definition) return undefined;
    const directory = path.join(this.options.dataRoot, 'runtime-resources', id, definition.version);
    return (await this.valid(directory, definition.files)) ? directory : undefined;
  }

  async status(): Promise<RuntimeResourceStatus[]> {
    return Promise.all(
      (Object.keys(this.catalog) as RuntimeResourceId[])
        .filter(id => this.definition(id))
        .map(async id => {
          const definition = this.build(id),
            operation = this.operations.get(id);
          const ready = await this.valid(this.directory(id), definition.files);
          return {
            id,
            label: definition.label,
            version: definition.version,
            license: definition.license,
            state: ready ? 'ready' : operation?.state === 'ready' ? 'missing' : (operation?.state ?? 'missing'),
            downloadedBytes: ready ? definition.source.bytes : (operation?.downloadedBytes ?? 0),
            totalBytes: definition.source.bytes,
            installedBytes: definition.files.reduce((n, file) => n + file.bytes, 0),
            error: operation?.error,
          };
        }),
    );
  }

  private start(id: RuntimeResourceId) {
    this.build(id);
    const previous = this.operations.get(id);
    if (previous && ['downloading', 'verifying'].includes(previous.state)) return previous;
    const operation: Operation = {
      state: 'downloading',
      downloadedBytes: 0,
      controller: new AbortController(),
      task: undefined!,
    };
    this.operations.set(id, operation);
    operation.task = this.install(id, operation).then(
      directory => {
        operation.state = 'ready';
        return directory;
      },
      error => {
        operation.state = operation.controller.signal.aborted ? 'cancelled' : 'error';
        operation.error = error instanceof Error ? error.message : String(error);
        throw error;
      },
    );
    // Commands expose failures as state; ensure() still rejects the original error.
    void operation.task.catch(() => {});
    return operation;
  }

  async ensure(id: RuntimeResourceId, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const operation = this.start(id);
    const abort = () => operation.controller.abort(signal!.reason);
    signal?.addEventListener('abort', abort, { once: true });
    try {
      if (signal?.aborted) abort();
      const directory = await operation.task;
      signal?.throwIfAborted();
      return directory;
    } finally {
      signal?.removeEventListener('abort', abort);
    }
  }

  async command(input: RuntimeResourceCommand) {
    const args = runtimeResourceCommandSchema.parse(input);
    if (args.action === 'download') this.start(args.id);
    if (args.action === 'cancel') {
      const operation = this.operations.get(args.id);
      if (operation && ['downloading', 'verifying'].includes(operation.state)) {
        operation.controller.abort(Error('组件下载已取消'));
        await operation.task.catch(() => {}); // Failure is returned by status below.
      }
    }
    return this.status();
  }

  private async install(id: RuntimeResourceId, operation: Operation) {
    const definition = this.build(id),
      destination = this.directory(id),
      signal = operation.controller.signal;
    if (await this.valid(destination, definition.files)) return destination;
    await fs.mkdir(path.dirname(destination), { recursive: true });
    const staging = await fs.mkdtemp(path.join(path.dirname(destination), '.install-'));
    const archive = path.join(staging, '.artifact');
    try {
      operation.state = 'downloading';
      await downloadVerifiedFile(definition.source, archive, {
        fetch: this.options.fetch,
        signal,
        progress: bytes => {
          operation.downloadedBytes = bytes;
        },
        verifying: () => {
          operation.state = 'verifying';
        },
      });
      if (definition.format === 'file') await fs.rename(archive, path.join(staging, definition.files[0].path));
      else if (definition.format === 'zip') await this.unzip(archive, staging, definition.files, signal);
      else if (definition.format === 'tgz') await this.untar(archive, staging, definition.files, signal);
      else throw Error('未知资源格式：' + definition.format);
      signal.throwIfAborted();
      if (!(await this.valid(staging, definition.files))) throw Error('组件文件 SHA256 校验失败');
      for (const file of definition.files) if (file.executable) await fs.chmod(path.join(staging, file.path), 0o755);
      if (definition.format !== 'file') await fs.rm(archive);
      await fs.writeFile(
        path.join(staging, 'receipt.json'),
        JSON.stringify({ id, version: definition.version, source: definition.source, files: definition.files }),
      );
      signal.throwIfAborted();
      // Only the current catalog version's invalid cache is replaced.
      await fs.rm(destination, { recursive: true, force: true });
      await fs.rename(staging, destination);
      return destination;
    } finally {
      await fs.rm(staging, { recursive: true, force: true });
    }
  }

  /** npm tarballs: the system tar extracts only the listed members; each then moves to its catalog path. */
  private async untar(archive: string, destination: string, files: FileEntry[], signal: AbortSignal) {
    const extracted = path.join(destination, '.tar');
    await fs.mkdir(extracted);
    const tarCommand = process.platform === 'win32' ? 'tar.exe' : '/usr/bin/tar';
    await promisify(execFile)(tarCommand, ['-xzf', archive, '-C', extracted, ...files.map(file => file.archivePath!)], {
      signal,
      windowsHide: true,
    });
    for (const file of files) {
      const target = path.join(destination, file.path);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.rename(path.join(extracted, file.archivePath!), target);
    }
    await fs.rm(extracted, { recursive: true });
  }

  private unzip(archive: string, destination: string, files: FileEntry[], signal: AbortSignal) {
    return new Promise<void>((resolve, reject) =>
      yauzl.open(archive, { lazyEntries: true }, (error, zip) => {
        if (error) return reject(error);
        const found = new Set<string>();
        const abort = () => {
          zip.close();
          reject(signal.reason);
        };
        signal.addEventListener('abort', abort, { once: true });
        zip.on('close', () => signal.removeEventListener('abort', abort));
        zip.on('error', reject);
        zip.on('end', () => (found.size === files.length ? resolve() : reject(Error('资源归档缺少清单文件'))));
        zip.on('entry', entry => {
          void (async () => {
            signal.throwIfAborted();
            const file = files.find(file => file.archivePath === entry.fileName);
            if (!file) {
              zip.readEntry();
              return;
            }
            if (
              found.has(file.path) ||
              entry.uncompressedSize !== file.bytes ||
              ((entry.externalFileAttributes >>> 16) & 0o170000) === 0o120000
            )
              throw Error('资源归档文件不符');
            found.add(file.path);
            const target = path.join(destination, file.path);
            await fs.mkdir(path.dirname(target), { recursive: true });
            const stream = await new Promise<import('node:stream').Readable>((resolve, reject) =>
              zip.openReadStream(entry, (error, stream) => (error ? reject(error) : resolve(stream))),
            );
            await pipeline(stream, createWriteStream(target, { flags: 'wx' }), { signal });
            zip.readEntry();
          })().catch(error => {
            zip.close();
            reject(error);
          });
        });
        zip.readEntry();
      }),
    );
  }
}
