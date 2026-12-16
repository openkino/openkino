import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { totalmem } from 'node:os';
import { createHash } from 'node:crypto';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import sharp from 'sharp';
import {
  IMAGE_UPSCALE_MODEL,
  UPSCALE_FILES,
  UPSCALE_FILE_BYTES,
  UPSCALE_INPUT_PIXELS,
  UPSCALE_OUTPUT_PIXELS,
  imageUpscaleEditSchema,
  type ImageEnhancement,
  type ImageUpscaleProcessingMode,
} from '../../../../packages/shared/media/image-upscale';
const hash = (b: Buffer) => createHash('sha256').update(b).digest('hex');
// Packaging re-signs the binary (hardened runtime), so its bytes differ from the release hash; trust its code signature instead.
const signed = (file: string) =>
  promisify(execFile)('/usr/bin/codesign', ['--verify', '--strict', file]).then(
    () => true,
    () => false,
  );
const MAX_MODEL_BYTES = 220 * 1024 * 1024;
export function imageUpscaleTileSize(
  mode: ImageUpscaleProcessingMode = 'auto',
  device = { platform: process.platform, arch: process.arch, memoryBytes: totalmem() },
): 64 | 128 {
  if (mode === 'compatibility') return 64;
  if (mode === 'balanced') return 128;
  return device.platform === 'darwin' && device.arch === 'arm64' && device.memoryBytes >= 16 * 1024 ** 3 ? 128 : 64;
}
export class NativeUpscaleModel {
  private queue: Promise<unknown> = Promise.resolve();

  private pending = 0;

  constructor(
    private runtime = path.join(
      typeof __dirname === 'string' ? __dirname : path.resolve('dist-electron'),
      'native/image-upscale',
    ),
    private ensureRuntime?: (signal?: AbortSignal) => Promise<string>,
  ) {}

  configureResources(ensure: (signal?: AbortSignal) => Promise<string>) {
    this.ensureRuntime = ensure;
  }

  async available() {
    if (process.platform !== 'darwin') return false;
    if (this.ensureRuntime) return true;
    try {
      await this.verify();
      return true;
    } catch {
      return false;
    }
  }

  render(input: Buffer, signal?: AbortSignal, tileSize: 64 | 128 = 64): Promise<Buffer> {
    if (process.platform !== 'darwin') return Promise.reject(Error('本地AI增强当前需要macOS'));
    if (!Buffer.isBuffer(input) || !input.length || input.length > 20 * 1024 * 1024)
      return Promise.reject(Error('增强输入超过处理限制'));
    if (signal?.aborted) return Promise.reject(signal.reason);
    if (tileSize !== 64 && tileSize !== 128) return Promise.reject(Error('增强处理方式无效'));
    if (this.pending >= 2) return Promise.reject(Error('本地增强队列已满，请等待当前处理完成'));
    const frozen = Buffer.from(input);
    this.pending++;
    const next = this.queue.then(() => this.run(frozen, signal, tileSize)).finally(() => this.pending--);
    this.queue = next.catch(() => {});
    return next;
  }

  private async verify(runtime = this.runtime, pinned = false) {
    const root = await fs.realpath(runtime).catch(() => {
      throw Error('当前安装缺少本地增强组件，请使用完整桌面安装包');
    });
    for (const [relative, expected] of Object.entries(UPSCALE_FILES)) {
      const file = path.join(root, relative),
        info = await fs.lstat(file);
      const intact =
        relative === 'realesrgan-ncnn-vulkan' && !pinned
          ? await signed(file)
          : info.size === UPSCALE_FILE_BYTES[relative as keyof typeof UPSCALE_FILE_BYTES] &&
            hash(await fs.readFile(file)) === expected;
      if (!info.isFile() || info.isSymbolicLink() || !(await fs.realpath(file)).startsWith(root + path.sep) || !intact)
        throw Error('本地增强组件校验失败，未启动模型');
    }
    return root;
  }

  private async run(input: Buffer, signal: AbortSignal | undefined, tileSize: 64 | 128) {
    signal?.throwIfAborted();
    const m = await sharp(input, { limitInputPixels: UPSCALE_INPUT_PIXELS }).metadata();
    if (
      m.format !== 'png' ||
      !m.width ||
      !m.height ||
      m.channels !== 3 ||
      (m.pages ?? 1) !== 1 ||
      Math.max(m.width, m.height) > 4096
    )
      throw Error('增强模型输入无效');
    const runtime = this.ensureRuntime
      ? await this.verify(await this.ensureRuntime(signal), true)
      : await this.verify();
    signal?.throwIfAborted();
    const temporary = await fs.mkdtemp(path.join(tmpdir(), 'openkino-enhance-')),
      root = await fs.realpath(temporary);
    try {
      const source = path.join(root, 'input.png'),
        output = path.join(root, 'output.png');
      await fs.writeFile(source, input, { flag: 'wx' });
      signal?.throwIfAborted();
      await new Promise<void>((resolve, reject) => {
        const profile = `(version 1)(allow default)(deny network*)(deny file-write*)(allow file-write* (subpath ${JSON.stringify(root)}))`;
        const child = spawn(
          '/usr/bin/sandbox-exec',
          [
            '-p',
            profile,
            '/usr/bin/nice',
            '-n',
            '15',
            path.join(runtime, 'realesrgan-ncnn-vulkan'),
            '-i',
            source,
            '-o',
            output,
            '-m',
            path.join(runtime, 'models'),
            '-n',
            'realesrgan-x4plus',
            '-s',
            '4',
            '-t',
            String(tileSize),
            '-j',
            '1:1:1',
            '-f',
            'png',
          ],
          { cwd: runtime, env: { PATH: '/usr/bin:/bin', TMPDIR: root + path.sep }, stdio: ['ignore', 'pipe', 'pipe'] },
        );
        let failure: Error | undefined,
          size = 0,
          finished = false;
        const stop = (error: Error) => {
          if (!finished && !failure) {
            failure = error;
            child.kill('SIGKILL');
          }
        };
        const abort = () => stop(Error('本地增强已取消'));
        signal?.addEventListener('abort', abort, { once: true });
        if (signal?.aborted) abort();
        const timeout = setTimeout(() => stop(Error('本地增强超时，未自动重试；可先缩小图片')), 240000);
        const append = (b: Buffer) => {
          size += b.length;
          if (size > 64 * 1024) stop(Error('本地增强进度超过限制'));
        };
        child.stdout!.on('data', append);
        child.stderr!.on('data', append);
        const finish = (error?: Error) => {
          if (finished) return;
          finished = true;
          clearTimeout(timeout);
          signal?.removeEventListener('abort', abort);
          if (error) reject(error);
          else resolve();
        };
        child.on('error', () => finish(Error('本地增强组件无法启动')));
        child.on('close', code =>
          finish(failure ?? (code !== 0 ? Error('本地增强模型处理失败，未自动重试') : undefined)),
        );
      });
      signal?.throwIfAborted();
      const info = await fs.lstat(output);
      if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_MODEL_BYTES)
        throw Error('本地增强输出无效或超过限制');
      const bytes = await fs.readFile(output),
        result = await sharp(bytes, { limitInputPixels: 64_000_000 }).metadata();
      if (
        result.format !== 'png' ||
        result.width !== m.width * 4 ||
        result.height !== m.height * 4 ||
        (result.pages ?? 1) !== 1
      )
        throw Error('本地增强输出尺寸或格式不符');
      signal?.throwIfAborted();
      return bytes;
    } finally {
      await fs.rm(temporary, { recursive: true, force: true });
    }
  }
}
const lane = new NativeUpscaleModel();
export function configureImageUpscaleResources(ensure: (signal?: AbortSignal) => Promise<string>) {
  lane.configureResources(ensure);
}
export function imageUpscaleAvailable() {
  return lane.available();
}
export class ImageUpscaleService {
  constructor(private model: Pick<NativeUpscaleModel, 'render'> = lane) {}

  async render(source: Buffer, input: unknown, signal?: AbortSignal) {
    const config = imageUpscaleEditSchema.parse(input),
      processingTileSize = imageUpscaleTileSize(config.processingMode);
    signal?.throwIfAborted();
    if (source.length > 80 * 1024 * 1024) throw Error('增强来源超过80MiB');
    const image = sharp(source, { limitInputPixels: UPSCALE_INPUT_PIXELS, failOn: 'warning' }),
      metadata = await image.metadata();
    if (
      !metadata.width ||
      !metadata.height ||
      Math.max(metadata.width, metadata.height) > 4096 ||
      (metadata.pages ?? 1) !== 1
    )
      throw Error('增强来源尺寸或帧数不受支持');
    const oriented = await image.autoOrient().toColourspace('srgb').ensureAlpha().png().toBuffer(),
      m = await sharp(oriented).metadata(),
      width = m.width! * config.scale,
      height = m.height! * config.scale;
    if (width * height > UPSCALE_OUTPUT_PIXELS) throw Error('增强输出最多1600万像素；请选2倍或先调整像素');
    signal?.throwIfAborted();
    const protectedRegions = config.protectedRegions ?? [];
    if (protectedRegions.some(r => r.x + r.width > m.width! || r.y + r.height > m.height!))
      throw Error('保护区域超出原图边界，请按显示方向原图像素指定');
    const regions = protectedRegions.map(r => ({
        left: r.x * config.scale,
        top: r.y * config.scale,
        right: (r.x + r.width) * config.scale,
        bottom: (r.y + r.height) * config.scale,
      })),
      feather = (config.protectionFeather ?? 8) * config.scale;
    const base = await sharp(oriented).resize(width, height, { kernel: 'lanczos3' }).ensureAlpha().raw().toBuffer();
    if (config.strength > 0) {
      const rgb = await sharp(oriented).removeAlpha().png().toBuffer(),
        result = await this.model.render(rgb, signal, processingTileSize),
        check = await sharp(result, { limitInputPixels: 64_000_000 }).metadata();
      if (
        check.format !== 'png' ||
        check.width !== m.width! * 4 ||
        check.height !== m.height! * 4 ||
        (check.pages ?? 1) !== 1
      )
        throw Error('增强模型返回了错误尺寸或格式');
      const model = await sharp(result)
        .resize(width, height, { kernel: 'lanczos3' })
        .toColourspace('srgb')
        .removeAlpha()
        .raw()
        .toBuffer();
      for (let y = 0; y < height; y++) {
        if (y % 32 === 0) {
          signal?.throwIfAborted();
          await yieldTurn();
        }
        const rowRegions = regions.filter(r => y >= r.top - feather && y < r.bottom + feather);
        for (let x = 0; x < width; x++) {
          const i = y * width + x;
          let protection = 1;
          for (const r of rowRegions) {
            if (x >= r.left && x < r.right && y >= r.top && y < r.bottom) {
              protection = 0;
              break;
            }
            if (feather) {
              const distance = Math.max(r.left - x, x - r.right + 1, r.top - y, y - r.bottom + 1, 0),
                t = Math.min(1, distance / feather);
              protection = Math.min(protection, t * t * (3 - 2 * t));
            }
          }
          const amount = config.strength * (base[i * 4 + 3] / 255) ** 2 * protection;
          for (let c = 0; c < 3; c++)
            base[i * 4 + c] = Math.round(base[i * 4 + c] * (1 - amount) + model[i * 3 + c] * amount);
        }
      }
    }
    signal?.throwIfAborted();
    const png = await sharp(base, { raw: { width, height, channels: 4 } })
      .png()
      .toBuffer();
    signal?.throwIfAborted();
    const recipe: ImageEnhancement = {
      version: 1,
      method: config.strength === 0 ? 'lanczos' : 'real-esrgan',
      model: IMAGE_UPSCALE_MODEL,
      scale: config.scale,
      strength: config.strength,
      inputWidth: m.width!,
      inputHeight: m.height!,
      sourceSHA256: hash(source),
      ...(config.strength > 0 ? { processingTileSize } : {}),
      ...(protectedRegions.length ? { protectedRegions, protectionFeather: config.protectionFeather ?? 8 } : {}),
    };
    return { png, width, height, recipe };
  }
}
