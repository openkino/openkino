import { createReadStream, readFileSync, promises as fs } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { downloadVerifiedFile } from '../app/resource-download';
import path from 'node:path';
import os from 'node:os';
import {
  LOCAL_ASR_BASE,
  LOCAL_ASR_MODELS,
  WHISPER_MODEL_LICENSE,
  localAsrModelCommandSchema,
  type LocalAsrModelCommand,
  type LocalAsrModelId,
  type LocalAsrModelStatus,
} from '../../../../packages/shared/media/local-asr-model';
import { desktopDataRoot, desktopDistribution } from '../platform/desktop-distribution';
import packageMetadata from '../../../../package.json';

export function localAsrDataRoot(runtimeRoot?: string) {
  let metadata: unknown = packageMetadata;
  if (runtimeRoot)
    try {
      metadata = JSON.parse(readFileSync(path.join(runtimeRoot, '..', 'app.asar', 'package.json'), 'utf8'));
    } catch {
      /* Development runtime has no packaged metadata. */
    }
  const appDataRoot =
    process.platform === 'win32'
      ? process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
      : path.join(os.homedir(), 'Library', 'Application Support');
  return desktopDataRoot(desktopDistribution(metadata), appDataRoot, process.env.STUDIO_DATA_DIR);
}
export class LocalAsrModels {
  private controller?: AbortController;

  private task?: Promise<void>;

  private state: LocalAsrModelStatus['state'] = 'missing';

  private downloadedBytes = 0;

  private error?: string;

  private verified = new Map<LocalAsrModelId, string>();

  private downloadModel: LocalAsrModelId = 'base';

  private failure?: unknown;

  readonly modelRoot: string;

  private preferenceFile: string;

  constructor(private options: { runtimeRoot: string; dataRoot: string; modelRoot?: string; fetch?: typeof fetch }) {
    this.modelRoot =
      options.modelRoot ?? process.env.STUDIO_ASR_MODEL_DIR ?? path.join(options.dataRoot, 'models', 'whisper');
    this.preferenceFile = path.join(options.dataRoot, 'local-asr.json');
  }

  private async preferred(): Promise<LocalAsrModelId> {
    try {
      return JSON.parse(await fs.readFile(this.preferenceFile, 'utf8')).preferred === 'base'
        ? 'base'
        : 'large-v3-turbo';
    } catch {
      return 'base';
    }
  }

  private async available(model: LocalAsrModelId) {
    const definition = LOCAL_ASR_MODELS[model];
    const file = path.join(this.modelRoot, definition.file);
    try {
      const stat = await fs.stat(file),
        key = `${stat.size}:${stat.mtimeMs}:${stat.ino}`;
      if (stat.size !== definition.bytes) return false;
      if (this.verified.get(model) === key) return true;
      const hash = createHash('sha256');
      for await (const chunk of createReadStream(file)) hash.update(chunk);
      if (hash.digest('hex') !== definition.sha256) return false;
      this.verified.set(model, key);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
      throw error;
    }
  }

  async status(): Promise<LocalAsrModelStatus> {
    const preferred = await this.preferred();
    const baseAvailable =
      (await fs.access(path.join(this.options.runtimeRoot, LOCAL_ASR_BASE.file)).then(
        () => true,
        () => false,
      )) || (await this.available('base'));
    const turboAvailable = await this.available('large-v3-turbo');
    const selected =
      preferred === 'base' && baseAvailable
        ? 'base'
        : turboAvailable
          ? 'large-v3-turbo'
          : baseAvailable
            ? 'base'
            : null;
    const model = LOCAL_ASR_MODELS[this.downloadModel];
    const downloaded = this.downloadModel === 'base' ? baseAvailable : turboAvailable;
    const state =
      this.state === 'missing' && downloaded ? 'ready' : this.state === 'ready' && !downloaded ? 'missing' : this.state;
    return {
      preferred,
      selected,
      baseAvailable,
      turboAvailable,
      state,
      downloadedBytes: downloaded ? model.bytes : this.downloadedBytes,
      totalBytes: model.bytes,
      error: this.error,
      model,
    };
  }

  async resolve(requested?: LocalAsrModelId, signal?: AbortSignal): Promise<{ model: string; file: string }> {
    signal?.throwIfAborted();
    const status = await this.status();
    const selected = requested ?? status.preferred;
    const ready = selected === 'base' ? status.baseAvailable : status.turboAvailable;
    if (!ready) {
      await this.command({ action: 'download', model: selected });
      const task = this.task;
      if (task) {
        const controller = this.controller!;
        const abort = () => controller.abort(signal!.reason);
        signal?.addEventListener('abort', abort, { once: true });
        try {
          if (signal?.aborted) abort();
          await task;
          signal?.throwIfAborted();
          if (this.state !== 'ready') throw this.failure;
        } finally {
          signal?.removeEventListener('abort', abort);
        }
      }
      // A fast failure can finish and clear task while command() reads status.
      const after = await this.status();
      if (!(selected === 'base' ? after.baseAvailable : after.turboAvailable)) throw this.failure;
    }
    const definition = LOCAL_ASR_MODELS[selected];
    const bundled = path.join(this.options.runtimeRoot, definition.file);
    const file =
      selected === 'base' &&
      (await fs.access(bundled).then(
        () => true,
        () => false,
      ))
        ? bundled
        : path.join(this.modelRoot, definition.file);
    signal?.throwIfAborted();
    return { model: definition.actualModel, file };
  }

  async command(input: LocalAsrModelCommand): Promise<LocalAsrModelStatus> {
    const args = localAsrModelCommandSchema.parse(input);
    if (args.action === 'prefer') {
      await fs.mkdir(path.dirname(this.preferenceFile), { recursive: true });
      const temporary = this.preferenceFile + `.${randomUUID()}.tmp`;
      try {
        await fs.writeFile(temporary, JSON.stringify({ preferred: args.model }));
        await fs.rename(temporary, this.preferenceFile);
      } finally {
        await fs.rm(temporary, { force: true });
      }
    }
    if (args.action === 'cancel' && this.controller) {
      this.controller.abort(new Error('模型下载已取消'));
      await this.task;
    }
    if (args.action === 'download') {
      const model = args.model ?? 'large-v3-turbo';
      if (this.task) {
        if (this.downloadModel !== model) throw Error('请先完成或取消当前模型下载');
        return this.status();
      }
      const status = await this.status();
      if (this.task) {
        if (this.downloadModel !== model) throw Error('请先完成或取消当前模型下载');
        return this.status();
      }
      if (!(model === 'base' ? status.baseAvailable : status.turboAvailable)) {
        this.downloadModel = model;
        this.controller = new AbortController();
        this.state = 'downloading';
        this.downloadedBytes = 0;
        this.error = undefined;
        this.failure = undefined;
        this.task = this.download(this.controller.signal).finally(() => {
          this.task = undefined;
          this.controller = undefined;
        });
      }
    }
    return this.status();
  }

  private async download(signal: AbortSignal) {
    const model = LOCAL_ASR_MODELS[this.downloadModel];
    // One partial per download: a media-analysis worker thread has its own service but the main thread's pid, and a shared name let
    // one download's cleanup delete the other's file. Each verified copy is renamed into place whole, so a second one is harmless.
    const partial = path.join(this.modelRoot, `.${model.file}.${randomUUID()}.download`);
    let outcome: LocalAsrModelStatus['state'] = 'error';
    try {
      await fs.mkdir(this.modelRoot, { recursive: true });
      await downloadVerifiedFile(model, partial, {
        fetch: this.options.fetch ?? fetch,
        signal,
        progress: bytes => {
          this.downloadedBytes = bytes;
        },
        verifying: () => {
          this.state = 'verifying';
        },
      });
      signal.throwIfAborted();
      await fs.writeFile(path.join(this.modelRoot, 'LICENSE-whisper-model.txt'), WHISPER_MODEL_LICENSE);
      signal.throwIfAborted();
      await fs.rename(partial, path.join(this.modelRoot, model.file));
      this.verified.delete(model.id);
      outcome = 'ready';
    } catch (error) {
      this.failure = error;
      outcome = signal.aborted ? 'cancelled' : 'error';
      this.error = signal.aborted ? undefined : error instanceof Error ? error.message : String(error);
    } finally {
      try {
        await fs.rm(partial, { force: true });
      } catch (error) {
        outcome = 'error';
        this.error = `下载临时文件清理失败：${error instanceof Error ? error.message : String(error)}`;
      }
      this.state = outcome;
    }
  }
}
const services = new Map<string, LocalAsrModels>();
export function localAsrModels(runtimeRoot: string, dataRoot = localAsrDataRoot(runtimeRoot), fetcher?: typeof fetch) {
  const key = `${dataRoot}\0${runtimeRoot}`;
  let service = services.get(key);
  if (!service) {
    service = new LocalAsrModels({ runtimeRoot, dataRoot, fetch: fetcher });
    services.set(key, service);
  }
  return service;
}
