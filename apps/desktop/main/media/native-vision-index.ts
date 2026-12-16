import { constants, existsSync } from 'node:fs';
import { open, readFile, realpath, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { release } from 'node:os';
import sharp from 'sharp';
import { z } from 'zod';
import type { MediaAsset, Project } from '../../../../packages/shared/ipc/types';
import type {
  NativeIndexMessageId,
  NativeIndexStatus,
  SimilarImagesResult,
} from '../../../../packages/shared/media/native-vision';
import { desktopMessage } from '../../../../packages/shared/i18n/desktop-i18n';
import { canvasNodeLink } from '../../../../packages/shared/domain/canvas-link';
import { atomicWrite } from '../canvas/storage';

const METHOD = 'apple-vision-ocr-feature-v1';
const observation = z
  .object({
    version: z.literal(1),
    method: z.literal(METHOD),
    ocrText: z.string().max(24000),
    truncated: z.boolean(),
    lines: z.array(z.object({ text: z.string().max(2000), confidence: z.number().min(0).max(1) })).max(300),
    feature: z.string().min(1).max(90000),
    featureRevision: z.literal(2),
    languages: z.array(z.string()),
    width: z.number().positive(),
    height: z.number().positive(),
  })
  .strict();
const videoObservation = z
  .object({
    version: z.literal(1),
    method: z.literal('apple-vision-video-ocr-v1'),
    kind: z.literal('video'),
    sampling: z.literal('five-frames-v1'),
    duration: z.number().positive().max(7200),
    ocrText: z.string().max(24000),
    truncated: z.boolean(),
    samples: z
      .array(
        z
          .object({
            seconds: z.number().nonnegative(),
            requestedSeconds: z.number().nonnegative(),
            text: z.string().max(24000),
          })
          .strict(),
      )
      .min(1)
      .max(5),
  })
  .strict()
  .refine(
    o => o.samples.every(s => s.seconds <= o.duration && s.requestedSeconds <= o.duration),
    'Invalid sample time',
  );
const indexedObservation = z.union([observation, videoObservation]);
type Observation = z.infer<typeof indexedObservation>;
const recordSchema = z.object({ hash: z.string().regex(/^[a-f0-9]{64}$/), observation: indexedObservation });
const bindingSchema = z.object({ assetId: z.string(), sourcePath: z.string(), identity: z.string(), hash: z.string() });
const cacheSchema = z
  .object({
    version: z.literal(1),
    projectId: z.string(),
    method: z.literal(METHOD),
    records: z.array(recordSchema).max(2000),
    bindings: z.array(bindingSchema).max(4000),
  })
  .strict();
type Binding = z.infer<typeof bindingSchema>;
export class NativeIndexError extends Error {
  constructor(readonly messageId: NativeIndexMessageId) {
    super(desktopMessage('zh-CN', messageId));
  }
}

class NativeProductionWait extends NativeIndexError {
  constructor() {
    super('nativeIndex.busy');
  }
}
class NativeResourceWait extends NativeIndexError {
  constructor(readonly reason: 'lowPower' | 'thermal') {
    super(`nativeIndex.wait.${reason}`);
  }
}
class NativeResourceUnavailable extends NativeIndexError {
  constructor() {
    super('nativeIndex.resourcesUnavailable');
  }
}
interface State {
  status: NativeIndexStatus;
  records: Map<string, Observation>;
  bindings: Map<string, Binding>;
  valid: Map<string, Binding>;
  failed: Map<string, string>;
  loaded?: Promise<void>;
  controller?: AbortController;
  timer?: ReturnType<typeof setTimeout>;
  pending?: Promise<void>;
}
export interface NativeVisionOptions {
  root: string;
  assetRoot: string;
  getProject: (id: string) => Project;
  helper?: string;
  busy?: () => boolean;
  changed?: (projectId: string) => void;
  /** Test boundary: unit tests inject a process runner; native QA uses the signed Swift binary. */
  run?: (input: unknown, signal: AbortSignal) => Promise<unknown>;
  resourceState?: () => Promise<{ lowPower: boolean; thermal: number }>;
}
const identity = (s: Awaited<ReturnType<typeof stat>>) => [s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs].join(':');
export class NativeVisionIndex {
  private states = new Map<string, State>();

  private disposed = false;

  private working = false;

  private processQueue: Promise<void> = Promise.resolve();

  private lifetime = new AbortController();

  private resourceChecked = 0;

  private resourceReason?: 'lowPower' | 'thermal';

  readonly helper: string;

  constructor(private options: NativeVisionOptions) {
    this.helper =
      options.helper ??
      path.join(typeof __dirname === 'string' ? __dirname : path.resolve('dist-electron'), 'native', 'openkino-vision');
  }

  private available() {
    return (
      !!this.options.run ||
      (process.platform === 'darwin' && Number.parseInt(release()) >= 23 && existsSync(this.helper))
    );
  }

  private state(id: string) {
    if (!/^[A-Za-z0-9_-]{1,160}$/.test(id)) throw Error('无效索引项目');
    let s = this.states.get(id);
    if (!s) {
      s = {
        status: {
          projectId: id,
          available: this.available(),
          state: 'off',
          working: false,
          waitingForProduction: false,
          indexedAssets: 0,
          totalAssets: 0,
          analyzed: 0,
          reused: 0,
          failures: 0,
          generation: 0,
          truncatedAssets: 0,
        },
        records: new Map(),
        bindings: new Map(),
        valid: new Map(),
        failed: new Map(),
      };
      this.states.set(id, s);
    }
    return s;
  }

  private file(id: string) {
    return path.join(this.options.root, 'native-vision-index', id + '.json');
  }

  private async load(id: string, s: State) {
    return (s.loaded ??= (async () => {
      try {
        const bytes = await readFile(this.file(id));
        if (bytes.length > 32 * 1024 * 1024) throw Error('cache limit');
        const saved = cacheSchema.parse(JSON.parse(bytes.toString()));
        if (saved.projectId !== id) throw Error('project mismatch');
        s.records = new Map(saved.records.map(r => [r.hash, r.observation]));
        s.bindings = new Map(saved.bindings.map(b => [b.assetId, b]));
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') s.status.error = { id: 'nativeIndex.cacheRecovery' };
      }
    })());
  }

  private assets(p: Project) {
    const ids = new Set(p.nodes.filter(n => n.kind === 'image' || n.kind === 'video').map(n => n.assetId));
    return [...ids].flatMap(id => (id && ['image', 'video'].includes(p.assets[id]?.kind) ? [p.assets[id]] : []));
  }

  private active(p: Project) {
    return !!this.options.busy?.() || p.tasks.some(t => ['queued', 'running'].includes(t.status));
  }

  private async source(asset: MediaAsset) {
    const root = await realpath(this.options.assetRoot),
      file = await realpath(asset.path),
      relative = path.relative(root, file);
    if (!relative || path.isAbsolute(relative) || relative.startsWith('..')) throw Error('素材不在托管素材目录');
    const info = await stat(file);
    if (!info.isFile() || info.size > (asset.kind === 'video' ? 256 : 80) * 1024 * 1024)
      throw Error('素材超过本地分析限制');
    return { file, identity: identity(info) };
  }

  async prepare(p: Project) {
    const s = this.state(p.id);
    await this.load(p.id, s);
    for (let attempt = 0; attempt < 3; attempt++) {
      const current = this.options.getProject(p.id),
        generation = s.status.generation;
      const valid = new Map<string, Binding>();
      const assets = this.assets(current);
      // Bounded parallel file metadata checks keep search independent of decoding.
      for (let i = 0; i < assets.length; i += 16)
        await Promise.all(
          assets.slice(i, i + 16).map(async asset => {
            try {
              const b = s.bindings.get(asset.id),
                o = b && s.records.get(b.hash);
              if (!b || !o || (asset.kind === 'video') !== 'samples' in o) return;
              const source = await this.source(asset);
              if (b.sourcePath === asset.path && b.identity === source.identity) valid.set(asset.id, b);
            } catch {
              /* Missing/replaced files never contribute OCR. */
            }
          }),
        );
      const latestAssets = this.assets(this.options.getProject(p.id));
      const signature = (items: MediaAsset[]) => JSON.stringify(items.map(a => [a.id, a.path, a.kind]).sort());
      // A concurrent decode or project switch must not publish an older valid set.
      if (generation !== s.status.generation || signature(assets) !== signature(latestAssets)) continue;
      const old = [...s.valid.values()].map(b => [b.assetId, b.hash]).sort(),
        next = [...valid.values()].map(b => [b.assetId, b.hash]).sort();
      s.valid = valid;
      s.status.totalAssets = assets.length;
      s.status.indexedAssets = valid.size;
      s.status.indexedVideos = assets.filter(a => a.kind === 'video' && valid.has(a.id)).length;
      s.status.indexedImages = valid.size - s.status.indexedVideos;
      s.status.truncatedAssets = [...valid.values()].filter(b => s.records.get(b.hash)?.truncated).length;
      if (JSON.stringify(old) !== JSON.stringify(next)) {
        s.status.generation++;
        this.options.changed?.(p.id);
      }
      return;
    }
    throw new NativeIndexError('nativeIndex.updating');
  }

  textFor(p: Project) {
    const s = this.states.get(p.id),
      out: Record<string, string> = Object.create(null);
    if (!s) return out;
    for (const n of p.nodes) {
      if (!['image', 'video'].includes(n.kind) || !n.assetId) continue;
      const b = s.valid.get(n.assetId);
      if (b && p.assets[n.assetId]?.path === b.sourcePath) {
        const o = s.records.get(b.hash);
        if (o) out[n.id] = o.ocrText;
      }
    }
    return out;
  }

  samplesFor(p: Project) {
    const s = this.states.get(p.id),
      out: Record<string, { assetId: string; seconds: number; text: string }[]> = Object.create(null);
    if (!s) return out;
    for (const n of p.nodes) {
      if (n.kind !== 'video' || !n.assetId) continue;
      const b = s.valid.get(n.assetId),
        o = b && s.records.get(b.hash);
      if (b && p.assets[n.assetId]?.path === b.sourcePath && o && 'samples' in o)
        out[n.id] = o.samples.map(sample => ({ assetId: n.assetId!, seconds: sample.seconds, text: sample.text }));
    }
    return out;
  }

  async status(id: string) {
    await this.prepare(this.options.getProject(id));
    return { ...this.state(id).status, available: this.available() };
  }

  async control(id: string, action: 'status' | 'start' | 'pause' | 'resume' | 'stop', validate: () => void = () => {}) {
    if (this.disposed) throw new NativeIndexError('nativeIndex.closed');
    validate();
    const project = this.options.getProject(id),
      s = this.state(id);
    // Cancellation must not wait behind a filesystem scan.
    if (action === 'pause' || action === 'stop') {
      s.status.state = action === 'pause' ? 'paused' : 'stopped';
      s.status.waitingForProduction = false;
      s.status.waitingForResources = undefined;
      clearTimeout(s.timer);
      s.timer = undefined;
      s.controller?.abort();
      return { ...s.status };
    }
    await this.prepare(project);
    validate();
    if (action === 'status') return { ...s.status };
    if (['start', 'resume'].includes(action)) {
      if (!this.available()) throw new NativeIndexError('nativeIndex.unavailable');
      if (s.status.state !== 'enabled') {
        s.status.state = 'enabled';
        s.status.error = undefined;
        if (action === 'start') s.failed.clear();
        this.schedule(id, 0);
      }
    }
    return { ...s.status };
  }

  committed(p: Project) {
    const s = this.states.get(p.id);
    if (s?.status.state === 'enabled') {
      if (this.active(p)) s.controller?.abort();
      this.schedule(p.id, 250);
    }
  }

  yieldToProduction() {
    for (const [id, s] of this.states)
      if (s.status.state === 'enabled') {
        s.controller?.abort();
        this.schedule(id, 1000);
      }
  }

  private schedule(id: string, delay: number) {
    const s = this.state(id);
    if (this.disposed || s.status.state !== 'enabled' || s.timer) return;
    s.timer = setTimeout(() => {
      s.timer = undefined;
      if (s.pending) {
        this.schedule(id, 250);
        return;
      }
      s.pending = this.pump(id)
        .catch(() => {
          s.status.error = { id: 'nativeIndex.runFailed' };
          s.status.state = 'stopped';
        })
        .finally(() => {
          s.pending = undefined;
        });
    }, delay);
    s.timer.unref();
  }

  private async run(input: unknown, signal: AbortSignal, projectId: string, videoFd?: number) {
    const combined = AbortSignal.any([signal, this.lifetime.signal]);
    const result = this.processQueue.then(async () => {
      combined.throwIfAborted();
      if (this.active(this.options.getProject(projectId))) throw new NativeProductionWait();
      const result = await this.runProcess(input, combined, videoFd);
      if (result && typeof result === 'object' && 'deferred' in result) {
        const reason = (result as { deferred: unknown }).deferred;
        if (reason === 'thermal' || reason === 'lowPower') throw new NativeResourceWait(reason);
      }
      return result;
    });
    this.processQueue = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }

  private async runProcess(input: unknown, signal: AbortSignal, videoFd?: number) {
    signal.throwIfAborted();
    if (this.options.run) return this.options.run(input, signal);
    const bytes = Buffer.from(JSON.stringify(input));
    if (bytes.length > 24 * 1024 * 1024) throw Error('本地分析请求超过预算');
    return new Promise<unknown>((resolve, reject) => {
      const child = spawn('/usr/bin/nice', ['-n', '15', this.helper], {
        stdio: ['pipe', 'pipe', 'pipe', videoFd ?? 'ignore'],
      });
      const chunks: Buffer[] = [];
      let size = 0,
        done = false,
        terminationError: Error | undefined;
      const finish = (error?: Error, result?: unknown) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        if (error) reject(error);
        else resolve(result);
      };
      const terminate = (error: Error) => {
        if (done || terminationError) return;
        terminationError = error;
        child.kill('SIGKILL');
      };
      const abort = () => terminate(Error('本地分析已取消'));
      const timer = setTimeout(() => terminate(Error('本地 Vision 分析超时')), videoFd === undefined ? 45000 : 75000);
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
      child.on('error', () => finish(Error('本地 Vision 模块启动失败')));
      child.stdin!.on('error', () => {});
      child.stderr!.resume();
      child.stdout!.on('data', (b: Buffer) => {
        size += b.length;
        if (size > 4 * 1024 * 1024) terminate(Error('本地分析输出超限'));
        else chunks.push(b);
      });
      child.on('close', code => {
        if (terminationError) return finish(terminationError);
        if (code !== 0) return finish(Error('本地 Vision 模块分析失败'));
        try {
          finish(undefined, JSON.parse(Buffer.concat(chunks).toString()));
        } catch {
          finish(Error('本地分析响应无效'));
        }
      });
      child.stdin!.end(bytes);
    });
  }

  private async resources(id: string, signal: AbortSignal) {
    if (this.options.run && !this.options.resourceState) return undefined;
    if (Date.now() - this.resourceChecked > 10000) {
      let value: unknown;
      try {
        value = this.options.resourceState
          ? await this.options.resourceState()
          : await this.run({ action: 'systemStatus' }, signal, id);
      } catch (e) {
        if (signal.aborted || e instanceof NativeProductionWait) throw e;
        throw new NativeResourceUnavailable();
      }
      const state = z.object({ lowPower: z.boolean(), thermal: z.number().int().min(0).max(3) }).parse(value);
      this.resourceChecked = Date.now();
      this.resourceReason = state.thermal >= 2 ? 'thermal' : state.lowPower ? 'lowPower' : undefined;
    }
    return this.resourceReason;
  }

  private async analyzeVideo(
    target: MediaAsset,
    source: { file: string; identity: string },
    s: State,
    signal: AbortSignal,
    id: string,
  ) {
    const file = await open(source.file, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      if (identity(await file.stat()) !== source.identity) throw Error('素材已变化');
      const digest = createHash('sha256').update('video:five-frames-v1:');
      const chunk = Buffer.allocUnsafe(1024 * 1024);
      let position = 0;
      while (true) {
        signal.throwIfAborted();
        const { bytesRead } = await file.read(chunk, 0, chunk.length, position);
        if (!bytesRead) break;
        position += bytesRead;
        if (position > 256 * 1024 * 1024) throw Error('视频超过分析预算');
        digest.update(chunk.subarray(0, bytesRead));
      }
      if (identity(await file.stat()) !== source.identity) throw Error('素材已变化');
      const hash = digest.digest('hex'),
        cached = s.records.get(hash);
      const result = cached ?? videoObservation.parse(await this.run({ action: 'analyzeVideo' }, signal, id, file.fd));
      if (identity(await file.stat()) !== source.identity) throw Error('素材已变化');
      return { hash, result, reused: !!cached };
    } finally {
      await file.close();
    }
  }

  private async persist(id: string, s: State, binding: Binding, result: Observation) {
    const bindings = new Map(s.bindings),
      records = new Map(s.records);
    bindings.set(binding.assetId, binding);
    records.set(binding.hash, result);
    const referenced = new Set([...bindings.values()].map(b => b.hash));
    for (const key of records.keys()) if (!referenced.has(key)) records.delete(key);
    const content = cacheSchema.parse({
      version: 1,
      projectId: id,
      method: METHOD,
      records: [...records].map(([hash, observation]) => ({ hash, observation })),
      bindings: [...bindings.values()],
    });
    if (Buffer.byteLength(JSON.stringify(content)) > 32 * 1024 * 1024) throw Error('本地索引缓存超过预算');
    await atomicWrite(this.file(id), content);
    return { records, bindings };
  }

  private async pump(id: string) {
    const s = this.state(id);
    if (this.working) {
      this.schedule(id, 1000);
      return;
    }
    this.working = true;
    let preparedRevision = -1;
    try {
      while (!this.disposed && s.status.state === 'enabled') {
        const p = this.options.getProject(id);
        if (this.active(p)) {
          s.status.waitingForProduction = true;
          this.schedule(id, 1000);
          return;
        }
        s.status.waitingForProduction = false;
        if (preparedRevision !== p.revision) {
          await this.prepare(p);
          preparedRevision = p.revision;
        }
        if (s.status.state !== 'enabled') return;
        // Only current own image/video assets, including hidden container members.
        const assets = this.assets(p),
          liveIds = new Set(assets.map(a => a.id));
        for (const key of s.bindings.keys()) if (!liveIds.has(key)) s.bindings.delete(key);
        let target: MediaAsset | undefined, source: { file: string; identity: string } | undefined;
        for (const a of assets) {
          if (s.valid.has(a.id)) continue;
          try {
            const value = await this.source(a);
            if (s.failed.get(a.id) === value.identity) continue;
            target = a;
            source = value;
            break;
          } catch {
            if (!s.failed.has(a.id)) {
              s.failed.set(a.id, 'unavailable');
              s.status.failures++;
            }
          }
        }
        if (!target || !source) {
          s.status.waitingForResources = undefined;
          return;
        }
        if (s.records.size >= 2000 && !s.bindings.has(target.id)) {
          s.status.error = { id: 'nativeIndex.assetLimit', values: { count: 2000 } };
          s.status.state = 'paused';
          return;
        }
        const controller = new AbortController();
        s.controller = controller;
        s.status.working = true;
        try {
          const reason = await this.resources(id, controller.signal);
          controller.signal.throwIfAborted();
          if (s.status.state !== 'enabled') return;
          s.status.waitingForResources = reason;
          if (reason) {
            this.schedule(id, 10000);
            return;
          }
          let hash: string, result: Observation, reused: boolean;
          if (target.kind === 'video') {
            ({ hash, result, reused } = await this.analyzeVideo(target, source, s, controller.signal, id));
          } else {
            const file = await open(source.file, constants.O_RDONLY | constants.O_NOFOLLOW);
            let bytes: Buffer;
            try {
              if (identity(await file.stat()) !== source.identity) throw Error('素材已变化');
              bytes = await file.readFile();
              if (identity(await file.stat()) !== source.identity) throw Error('素材已变化');
            } finally {
              await file.close();
            }
            controller.signal.throwIfAborted();
            hash = createHash('sha256').update(bytes).digest('hex');
            const cached = s.records.get(hash);
            reused = !!cached;
            if (cached) result = cached;
            else {
              const png = await sharp(bytes, { limitInputPixels: 80_000_000 })
                .rotate()
                .resize(2048, 2048, { fit: 'inside', withoutEnlargement: true })
                .png()
                .toBuffer();
              if (png.length > 6 * 1024 * 1024) throw Error('图片解码超过分析预算');
              controller.signal.throwIfAborted();
              if (this.active(this.options.getProject(id))) {
                this.schedule(id, 1000);
                return;
              }
              result = observation.parse(
                await this.run({ action: 'analyze', image: png.toString('base64') }, controller.signal, id),
              );
            }
          }
          controller.signal.throwIfAborted();
          if (s.status.state !== 'enabled') return;
          const latest = this.options.getProject(id);
          if (
            !this.assets(latest).some(a => a.id === target!.id && a.path === target!.path) ||
            (await this.source(target)).identity !== source.identity
          )
            continue;
          const binding = { assetId: target.id, sourcePath: target.path, identity: source.identity, hash };
          try {
            const committed = await this.persist(id, s, binding, result);
            s.records = committed.records;
            s.bindings = committed.bindings;
          } catch (error) {
            console.error('Local index save failed', error);
            s.status.error = { id: 'nativeIndex.saveFailed' };
            s.status.state = 'stopped';
            return;
          }
          s.valid.set(target.id, binding);
          s.status.indexedAssets = s.valid.size;
          s.status.generation++;
          if (reused) s.status.reused++;
          else s.status.analyzed++;
          this.options.changed?.(id);
        } catch (e) {
          if (e instanceof NativeResourceUnavailable) {
            s.status.error = { id: e.messageId };
            s.status.state = 'paused';
            return;
          }
          if (e instanceof NativeResourceWait) {
            s.status.waitingForResources = e.reason;
            this.resourceChecked = Date.now();
            this.resourceReason = e.reason;
            this.schedule(id, 10000);
            return;
          }
          if (e instanceof NativeProductionWait) {
            s.status.waitingForProduction = true;
            this.schedule(id, 1000);
            return;
          }
          if (!controller.signal.aborted) {
            s.failed.set(target.id, source.identity);
            s.status.failures++;
            s.status.error = e instanceof Error ? e.message : String(e);
          }
        } finally {
          s.status.working = false;
          s.controller = undefined;
        }
      }
    } catch (e) {
      if (e instanceof NativeProductionWait) {
        s.status.waitingForProduction = true;
        this.schedule(id, 1000);
      } else throw e;
    } finally {
      this.working = false;
    }
  }

  async similar(
    id: string,
    nodeId: string,
    limit: number,
    signal = new AbortController().signal,
  ): Promise<SimilarImagesResult> {
    await this.prepare(this.options.getProject(id));
    const p = this.options.getProject(id),
      s = this.state(id),
      node = p.nodes.find(n => n.id === nodeId),
      seed = node?.assetId && s.valid.get(node.assetId);
    if (node?.kind !== 'image' || !seed) throw new NativeIndexError('nativeIndex.needsIndex');
    if (this.active(p)) throw new NativeIndexError('nativeIndex.busy');
    const candidates = new Map(
      [...s.valid.values()].flatMap(b => {
        const o = s.records.get(b.hash);
        return o && 'feature' in o ? [[b.hash, o] as const] : [];
      }),
    );
    const seedObservation = candidates.get(seed.hash);
    if (!seedObservation) throw new NativeIndexError('nativeIndex.invalidSource');
    const r = z
      .object({
        matches: z.array(z.object({ key: z.string(), distance: z.number().finite().nonnegative() })).max(2000),
      })
      .parse(
        await this.run(
          {
            action: 'compare',
            feature: seedObservation.feature,
            candidates: [...candidates].map(([key, o]) => ({ key, feature: o.feature })),
          },
          signal,
          id,
        ),
      );
    signal.throwIfAborted();
    await this.prepare(this.options.getProject(id));
    const current = this.options.getProject(id),
      currentNode = current.nodes.find(n => n.id === nodeId);
    if (
      currentNode?.kind !== 'image' ||
      currentNode.assetId !== node.assetId ||
      s.valid.get(node.assetId!)?.hash !== seed.hash
    )
      throw new NativeIndexError('nativeIndex.sourceChanged');
    const distances = new Map(r.matches.map(m => [m.key, m.distance]));
    const items = current.nodes
      .flatMap(n => {
        const b = n.kind === 'image' && n.assetId ? s.valid.get(n.assetId) : undefined;
        const distance = b ? distances.get(b.hash) : undefined;
        return n.id !== nodeId && b && distance !== undefined
          ? [{ id: n.id, title: n.title, assetId: n.assetId!, distance, deepLink: canvasNodeLink(id, n.id) }]
          : [];
      })
      .sort((a, b) => a.distance - b.distance || a.id.localeCompare(b.id))
      .slice(0, limit);
    const totalAssets = this.assets(current).filter(a => a.kind === 'image').length,
      indexedAssets = new Set(
        current.nodes.flatMap(n => {
          const b = n.kind === 'image' && n.assetId ? s.valid.get(n.assetId) : undefined;
          return b && distances.has(b.hash) ? [n.assetId] : [];
        }),
      ).size;
    return {
      projectId: id,
      sourceNodeId: nodeId,
      sourceAssetId: node.assetId!,
      indexedAssets,
      totalAssets,
      complete: indexedAssets === totalAssets,
      items,
      note: 'Apple Vision 视觉距离，越小越相似；仅覆盖本次已比较的当前图片。不是语义、人物身份或版本定稿判断，不会自动合并或替换标注。',
    };
  }

  async stopAll() {
    for (const s of this.states.values()) {
      s.status.state = 'stopped';
      s.status.waitingForResources = undefined;
      s.status.waitingForProduction = false;
      clearTimeout(s.timer);
      s.timer = undefined;
      s.controller?.abort();
    }
    await Promise.all([...this.states.values()].map(s => s.pending ?? Promise.resolve()));
  }

  async dispose() {
    this.disposed = true;
    this.lifetime.abort();
    await this.stopAll();
    await this.processQueue;
  }
}
