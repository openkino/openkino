import { promises as fs } from 'node:fs';
import path from 'node:path';
import { DEFAULT_COMPOSITION_CACHE_BYTES } from './composition-resources';

type Entry = { files: string[]; bytes: number; used: number };
/** Only renderer-owned complete cache entries, never project assets or arbitrary files. */
export class CompositionCache {
  private entries = new Map<string, Entry>();

  private ready: Promise<void>;

  private queue: Promise<unknown> = Promise.resolve();

  private clock = Date.now();

  private tick() {
    return (this.clock = Math.max(Date.now(), this.clock + 1));
  }

  constructor(readonly root: string) {
    this.ready = this.scan();
  }

  private async scan() {
    const list = async (dir: string) =>
      fs.readdir(dir, { withFileTypes: true }).catch(e => {
        if (e.code === 'ENOENT') return [];
        throw e;
      });
    for (const folder of await list(path.join(this.root, 'graphics'))) {
      if (!folder.isDirectory() || !/^[a-f0-9]{64}$/.test(folder.name)) continue;
      for (const file of await list(path.join(this.root, 'graphics', folder.name))) {
        if (!file.isFile() || !/^\d+(?:\.\d+)?(?:e[+-]?\d+)?\.rgba\.deflate$/.test(file.name)) continue;
        const key = path.join('graphics', folder.name, file.name),
          stat = await fs.stat(path.join(this.root, key)).catch(e => {
            if (e.code === 'ENOENT') return undefined;
            throw e;
          });
        if (!stat) continue;
        this.entries.set(key, { files: [key], bytes: stat.size, used: stat.mtimeMs });
      }
    }
    for (const file of await list(path.join(this.root, 'audio'))) {
      if (!file.isFile() || !/^[a-f0-9]{64}\.json$/.test(file.name)) continue;
      const key = path.join('audio', file.name.slice(0, -5)),
        files = [key + '.json', key + '.wav'];
      try {
        const stats = await Promise.all(files.map(f => fs.stat(path.join(this.root, f))));
        this.entries.set(key, {
          files,
          bytes: stats.reduce((n, s) => n + s.size, 0),
          used: Math.max(...stats.map(s => s.mtimeMs)),
        });
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      }
    }
  }

  async size() {
    await this.ready;
    return [...this.entries.values()].reduce((n, e) => n + e.bytes, 0);
  }

  async refresh() {
    const task = this.queue
      .catch(() => {})
      .then(async () => {
        await this.ready;
        this.entries.clear();
        await this.scan();
      });
    this.queue = task;
    return task;
  }

  async trim(max = DEFAULT_COMPOSITION_CACHE_BYTES) {
    const task = this.queue
      .catch(() => {})
      .then(async () => {
        let total = await this.size();
        for (const [key, entry] of [...this.entries].sort((a, b) => a[1].used - b[1].used)) {
          if (total <= max) break;
          for (const file of entry.files) await fs.rm(path.join(this.root, file), { force: true });
          this.entries.delete(key);
          total -= entry.bytes;
        }
      });
    this.queue = task;
    return task;
  }

  async touch(key: string) {
    await this.ready;
    const entry = this.entries.get(key);
    if (!entry) return;
    entry.used = this.tick();
    await Promise.all(
      entry.files.map(f =>
        fs.utimes(path.join(this.root, f), new Date(entry.used), new Date(entry.used)).catch(() => {}),
      ),
    );
  }

  async publish(
    key: string,
    files: string[],
    bytes: number,
    max = DEFAULT_COMPOSITION_CACHE_BYTES,
    write: () => Promise<void>,
  ) {
    const task = this.queue
      .catch(() => {})
      .then(async () => {
        await this.ready;
        if (this.entries.has(key)) return true;
        if (bytes > max || max === 0) return false;
        let total = await this.size();
        for (const [old, entry] of [...this.entries].sort((a, b) => a[1].used - b[1].used)) {
          if (total + bytes <= max) break;
          for (const file of entry.files) await fs.rm(path.join(this.root, file), { force: true });
          this.entries.delete(old);
          total -= entry.bytes;
        }
        await write();
        this.entries.set(key, { files, bytes, used: this.tick() });
        return true;
      });
    this.queue = task;
    return task;
  }
}
const caches = new Map<string, CompositionCache>();
export const compositionCache = (root: string) => {
  let cache = caches.get(root);
  if (!cache) {
    cache = new CompositionCache(root);
    caches.set(root, cache);
  }
  return cache;
};
