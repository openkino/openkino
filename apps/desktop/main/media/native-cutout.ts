import { spawn } from 'node:child_process';
import path from 'node:path';
import { release } from 'node:os';
import sharp from 'sharp';

export interface ForegroundMask {
  version: 1;
  method: 'apple-vision-foreground-v1';
  width: number;
  height: number;
  instances: number[];
  selected: number[];
  maskBytes: number;
  mask: Buffer;
}
const MAX_IMAGE_BYTES = 80 * 1024 * 1024,
  MAX_MASK_BYTES = 32 * 1024 * 1024;
const idsValid = (value: unknown): value is number[] =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.length <= 255 &&
  new Set(value).size === value.length &&
  value.every(id => Number.isInteger(id) && id > 0 && id <= 255);

/** A single local-inference lane. No provider, project mutation or retry path. */
export class NativeCutout {
  private queue: Promise<unknown> = Promise.resolve();

  private pending = 0;

  constructor(
    private helper = path.join(
      typeof __dirname === 'string' ? __dirname : path.resolve('dist-electron'),
      'native',
      'openkino-cutout',
    ),
  ) {}

  static supported() {
    return process.platform === 'darwin' && Number(release().split('.')[0]) >= 23;
  }

  generate(source: Buffer, instances?: number[], signal?: AbortSignal): Promise<ForegroundMask> {
    if (!NativeCutout.supported()) return Promise.reject(Error('本地抠图需要 macOS 14 或更新系统'));
    if (
      !Buffer.isBuffer(source) ||
      source.length === 0 ||
      source.length > MAX_IMAGE_BYTES ||
      (instances !== undefined && (!idsValid(instances) || instances.length > 100))
    )
      return Promise.reject(Error('本地抠图输入无效或超过限制'));
    if (signal?.aborted) return Promise.reject(signal.reason);
    if (this.pending >= 2) return Promise.reject(Error('本地抠图正在处理，请等待当前任务完成'));
    // Snapshot immediately: queued work must not see a caller's later mutations.
    const snapshot = Buffer.from(source),
      selected = instances ? [...instances] : undefined;
    this.pending++;
    const pending = this.queue
      .then(() => this.run(snapshot, selected, signal))
      .finally(() => {
        this.pending--;
      });
    this.queue = pending.catch(() => undefined);
    return pending;
  }

  private async run(source: Buffer, instances?: number[], signal?: AbortSignal): Promise<ForegroundMask> {
    signal?.throwIfAborted();
    const input = await sharp(source, { limitInputPixels: 24_000_000, failOn: 'warning' }).metadata();
    if (!input.width || !input.height || Math.max(input.width, input.height) > 16384 || (input.pages ?? 1) !== 1)
      throw Error('本地抠图不支持该图片尺寸或多帧文件');
    signal?.throwIfAborted();
    const { control, mask } = await new Promise<{ control: unknown; mask: Buffer }>((resolve, reject) => {
      // fd3 is image bytes, fd4 is mask bytes. Deny networking for this child
      // process only; never change machine-wide networking or other jobs.
      const child = spawn(
        '/usr/bin/sandbox-exec',
        ['-p', '(version 1)(allow default)(deny network*)', '/usr/bin/nice', '-n', '15', this.helper],
        { stdio: ['pipe', 'pipe', 'ignore', 'pipe', 'pipe'] },
      );
      const metadata: Buffer[] = [],
        pixels: Buffer[] = [];
      let metadataSize = 0,
        maskSize = 0,
        failure: Error | undefined,
        settled = false;
      const stop = (error: Error) => {
        if (!failure && !settled) {
          failure = error;
          child.kill('SIGKILL');
        }
      };
      const abort = () => stop(Error('本地抠图已取消'));
      const timer = setTimeout(() => stop(Error('本地抠图超时')), 90_000);
      const finish = (error?: Error, value?: { control: unknown; mask: Buffer }) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        if (error) reject(error);
        else resolve(value!);
      };
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) abort();
      child.on('error', () => finish(Error('本地抠图模块启动失败')));
      child.stdin!.on('error', () => {});
      const imageStream = child.stdio[3] as NodeJS.WritableStream;
      const maskStream = child.stdio[4] as NodeJS.ReadableStream;
      imageStream.on('error', () => {});
      child.stdout!.on('data', (chunk: Buffer) => {
        metadataSize += chunk.length;
        if (metadataSize > 16_384) stop(Error('本地抠图响应超限'));
        else metadata.push(chunk);
      });
      maskStream.on('data', (chunk: Buffer) => {
        maskSize += chunk.length;
        if (maskSize > MAX_MASK_BYTES) stop(Error('本地抠图蒙版超限'));
        else pixels.push(chunk);
      });
      maskStream.on('error', () => stop(Error('本地抠图蒙版读取失败')));
      child.on('close', code => {
        if (failure) return finish(failure);
        let control: unknown;
        try {
          control = JSON.parse(Buffer.concat(metadata).toString('utf8'));
        } catch {
          return finish(Error('本地抠图响应无效'));
        }
        if (code !== 0) {
          const reason = control && typeof control === 'object' && 'error' in control ? control.error : undefined;
          return finish(
            Error(
              reason === 'NO_FOREGROUND'
                ? '未找到可抠取的前景，请换图或手工标注'
                : reason === 'THERMAL_WAIT'
                  ? '设备温度过高，请稍后再试'
                  : reason === 'INVALID_INSTANCES'
                    ? '选择的前景实例无效'
                    : '本地抠图失败',
            ),
          );
        }
        finish(undefined, { control, mask: Buffer.concat(pixels) });
      });
      child.stdin!.end(JSON.stringify(instances ? { instances } : {}));
      imageStream.end(source);
    });
    signal?.throwIfAborted();
    if (!control || typeof control !== 'object') throw Error('本地抠图响应无效');
    const value = control as Omit<ForegroundMask, 'mask'>;
    const swapped = (input.orientation ?? 1) >= 5;
    const width = swapped ? input.height : input.width,
      height = swapped ? input.width : input.height;
    if (
      value.version !== 1 ||
      value.method !== 'apple-vision-foreground-v1' ||
      value.width !== width ||
      value.height !== height ||
      value.maskBytes !== mask.length ||
      !idsValid(value.instances) ||
      !idsValid(value.selected) ||
      value.selected.some(id => !value.instances.includes(id)) ||
      (instances
        ? instances.length !== value.selected.length || instances.some(id => !value.selected.includes(id))
        : value.selected.length !== value.instances.length)
    )
      throw Error('本地抠图结果与请求不一致');
    const metadata = await sharp(mask, { limitInputPixels: 24_000_000, failOn: 'warning' }).metadata();
    if (
      metadata.format !== 'png' ||
      metadata.width !== width ||
      metadata.height !== height ||
      metadata.channels !== 1 ||
      (metadata.pages ?? 1) !== 1
    )
      throw Error('本地抠图蒙版无效');
    signal?.throwIfAborted();
    return { ...value, mask };
  }
}
