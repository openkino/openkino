import { syncDirectory, syncFile } from '../app/durable-fs';
import { constants as fsConstants, promises as fs, createReadStream } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { Readable } from 'node:stream';
import sharp from 'sharp';
import { parseCube } from '../generation/composition-pixels';
import { doodleMarksSchema, doodleLayerSchema, type DoodleLayer } from '../../../../packages/shared/media/image-doodle';
import { compositeDoodleFile } from '../canvas/doodle-composite';
import type { MediaAsset, NativeAPI } from '../../../../packages/shared/ipc/types';
import { mediaOperationSignal, trackMediaOperation, throwIfMediaOperationAborted } from './media-operation';
import {
  displayedImageSize,
  imageCoordinateSpaceSchema,
  imageTransformSchema,
  imageFormatSchema,
  imageResizeFitSchema,
} from '../../../../packages/shared/media/image-editing';
import { preservesDoodleLayer } from '../../../../packages/shared/media/image-layer-edit';
import { editLayeredImage } from '../canvas/layered-image-edit';
import { fontMimeTypes, validateFont, FONT_MAX_BYTES } from './font-assets';
import { processMediaCapabilities, type InstalledMediaCapabilities } from './media-capabilities';
import { normalizeModel } from '../canvas/model-assets';
import os from 'node:os';

const types: Record<string, { kind: MediaAsset['kind']; mime: string; demuxer?: string }> = {
  '.cube': { kind: 'lut', mime: 'application/x-cube' },
  '.png': { kind: 'image', mime: 'image/png' },
  '.jpg': { kind: 'image', mime: 'image/jpeg' },
  '.jpeg': { kind: 'image', mime: 'image/jpeg' },
  '.webp': { kind: 'image', mime: 'image/webp' },
  '.gif': { kind: 'image', mime: 'image/gif' },
  '.avif': { kind: 'image', mime: 'image/avif' },
  '.svg': { kind: 'image', mime: 'image/svg+xml' },
  '.mp4': { kind: 'video', mime: 'video/mp4', demuxer: 'mov' },
  '.mov': { kind: 'video', mime: 'video/quicktime', demuxer: 'mov' },
  '.webm': { kind: 'video', mime: 'video/webm', demuxer: 'matroska,webm' },
  '.mkv': { kind: 'video', mime: 'video/x-matroska', demuxer: 'matroska,webm' },
  '.nut': { kind: 'video', mime: 'video/x-nut', demuxer: 'nut' },
  '.mp3': { kind: 'audio', mime: 'audio/mpeg', demuxer: 'mp3' },
  '.wav': { kind: 'audio', mime: 'audio/wav', demuxer: 'wav' },
  '.m4a': { kind: 'audio', mime: 'audio/mp4', demuxer: 'mov' },
  '.ogg': { kind: 'audio', mime: 'audio/ogg', demuxer: 'ogg' },
  '.flac': { kind: 'audio', mime: 'audio/flac', demuxer: 'flac' },
  ...Object.fromEntries(Object.entries(fontMimeTypes).map(([ext, mime]) => [ext, { kind: 'font' as const, mime }])),
};
// Portable verification follows the same audio/video format catalog as import.
export const localMediaDemuxers = [
  ...new Set(Object.values(types).flatMap(type => type.demuxer?.split(',') ?? [])),
].join(',');
export const mediaURL = (id: string) => `studio-media://asset/${encodeURIComponent(id)}`;

const incompleteAssetPattern =
  /^\.[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.(?:png|jpe?g|webp|gif|avif|svg|mp4|mov|webm|mkv|nut|mp3|wav|m4a|ogg|flac|ttf|otf|woff2?|cube|glb)\.(\d+)\.[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.tmp$/i;
const publishedAssetPattern =
  /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.(?:png|jpe?g|webp|gif|avif|svg|mp4|mov|webm|mkv|nut|mp3|wav|m4a|ogg|flac|ttf|otf|woff2?|cube|glb)$/i;
const pendingAssetPattern =
  /^\.([0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.(?:png|jpe?g|webp|gif|avif|svg|mp4|mov|webm|mkv|nut|mp3|wav|m4a|ogg|flac|ttf|otf|woff2?|cube|glb))\.pending$/i;

function pendingMarker(directory: string, file: string): string | undefined {
  if (path.resolve(path.dirname(file)) !== path.resolve(directory)) return;
  const filename = path.basename(file);
  if (!publishedAssetPattern.test(filename)) return;
  return path.join(directory, `.${filename}.pending`);
}

async function isAbandonedPublicationMarker(marker: string): Promise<boolean> {
  const stat = await fs.lstat(marker).catch(() => undefined);
  if (!stat?.isFile()) return false;
  let owner: { version?: unknown; pid?: unknown };
  try {
    owner = JSON.parse(await fs.readFile(marker, 'utf8'));
  } catch {
    return false;
  }
  if (owner.version !== 1 || !Number.isSafeInteger(owner.pid)) return false;
  const ownerPid = owner.pid as number;
  if (ownerPid === process.pid) return false;
  try {
    process.kill(ownerPid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ESRCH';
  }
}

async function syncDirectoryTolerant(directory: string): Promise<void> {
  try {
    await syncDirectory(directory);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (!['EINVAL', 'ENOTSUP', 'EISDIR', 'EPERM'].includes(code ?? '')) throw error;
  }
}

/** Record a new app-owned final media path before publishing its bytes or link. */
export async function prepareAssetPublication(directory: string, file: string): Promise<void> {
  const marker = pendingMarker(directory, file);
  if (!marker) throw new Error('无效的应用素材文件名');
  let created = false;
  try {
    const handle = await fs.open(marker, 'wx', 0o600);
    created = true;
    try {
      await handle.writeFile(JSON.stringify({ version: 1, pid: process.pid }));
      await handle.sync();
    } finally {
      await handle.close();
    }
    await syncDirectoryTolerant(directory);
  } catch (error) {
    if (created) await fs.rm(marker, { force: true }).catch(() => undefined);
    throw error;
  }
}

/** The final asset path appears only after its bytes have been synced. */
/** Copy into a fresh app-owned path. On macOS `cp -c` uses APFS clonefile (instant, no extra space on the same volume)
 * and falls back to a byte copy across volumes; Node's copyFile never clones on macOS (a 2.4 GB import took 48 s).
 * Both carry the source's mode over, so a read-only source (a staged copy, a locked file) would give a copy the app
 * cannot fsync or replace; the copy gets the app's own file mode instead. */
export const assetCopier = {
  async copy(source: string, destination: string): Promise<void> {
    if (process.platform === 'darwin') await promisify(execFile)('/bin/cp', ['-c', '-n', '--', source, destination]);
    else await fs.copyFile(source, destination, fsConstants.COPYFILE_EXCL | fsConstants.COPYFILE_FICLONE);
    await fs.chmod(destination, 0o644);
  },
};

async function publishAsset<T>(
  directory: string,
  filename: string,
  write: (temporary: string) => Promise<T>,
  beforePublish?: (temporary: string, value: T, destination: string) => Promise<void>,
): Promise<{ path: string; value: T }> {
  await fs.mkdir(directory, { recursive: true });
  const destination = path.join(directory, filename);
  const temporary = path.join(directory, `.${filename}.${process.pid}.${randomUUID()}.tmp`);
  const marker = pendingMarker(directory, destination);
  if (!marker) throw new Error('无效的应用素材文件名');
  let renamed = false;
  let markerPrepared = false;
  try {
    const value = await write(temporary);
    await syncFile(temporary);
    // Make the recovery marker durable before the final media name appears.
    // A published but unrecorded paid result must be preserved on restart.
    await prepareAssetPublication(directory, destination);
    markerPrepared = true;
    await beforePublish?.(temporary, value, destination);
    await fs.rename(temporary, destination);
    renamed = true;
    // Commit the directory entry before a project or job can reference it.
    await syncDirectoryTolerant(directory);
    return { path: destination, value };
  } catch (error) {
    await fs.rm(temporary, { force: true }).catch(() => undefined);
    let finalRemoved = !renamed;
    if (renamed) {
      try {
        await fs.rm(destination, { force: true });
        await syncDirectoryTolerant(directory);
        finalRemoved = true;
      } catch {
        // Keep the marker if the published media could not be removed.
      }
    }
    if (finalRemoved && markerPrepared) await fs.rm(marker, { force: true }).catch(() => undefined);
    throw error;
  }
}

/** Clear markers only after the owning project has durably recorded its media. */
export async function completeAssetPublications(
  directory: string,
  assets: Iterable<Pick<MediaAsset, 'path'>>,
): Promise<void> {
  const markers = [
    ...new Set(
      [...assets]
        .map(asset => pendingMarker(directory, asset.path))
        .filter((marker): marker is string => Boolean(marker)),
    ),
  ];
  const results = await Promise.allSettled(markers.map(marker => fs.rm(marker, { force: true })));
  const failures = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
  if (failures.length)
    throw new AggregateError(
      failures.map(result => result.reason),
      '已登记素材标记清理失败',
    );
}

/** A failed unrecorded operation may discard only its own new media. */
export async function discardPublishedAsset(directory: string, file: string): Promise<void> {
  const marker = pendingMarker(directory, file);
  if (!marker) throw new Error('只能回收应用素材目录中的新文件');
  await fs.rm(file, { force: true });
  // Do not erase the marker until the final-file removal is durable.
  await syncDirectoryTolerant(directory);
  await fs.rm(marker, { force: true });
}

/** Preserve unrecorded published bytes and report them for manual recovery. */
export async function inspectPendingAssetPublications(
  directory: string,
  referencedPaths: ReadonlySet<string>,
): Promise<string[]> {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const pending: string[] = [];
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const match = pendingAssetPattern.exec(entry.name);
    if (!match) continue;
    const marker = path.join(directory, entry.name);
    if (!(await isAbandonedPublicationMarker(marker))) continue;
    const file = path.join(directory, match[1]);
    const stat = await fs.lstat(file).catch(error => {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw error;
    });
    if (!stat || referencedPaths.has(path.resolve(file))) {
      await fs.rm(marker, { force: true });
    } else if (stat.isFile()) {
      pending.push(file);
    }
  }
  return pending;
}

/** Describe an intact, abandoned app-owned file without copying or deleting it. */
export async function describePendingAsset(directory: string, file: string): Promise<MediaAsset> {
  const marker = pendingMarker(directory, file);
  if (!path.isAbsolute(file) || !marker || !(await isAbandonedPublicationMarker(marker)))
    throw new Error('此素材没有可恢复的异常中断标记');
  const ext = path.extname(file).toLowerCase();
  const type = types[ext];
  const before = await fs.lstat(file);
  if (!type || !before.isFile() || before.size === 0 || before.size > 4 * 1024 ** 3)
    throw new Error('待恢复素材不是有效媒体文件或超过 4GB 限制');
  let metadata: { width?: number; height?: number; duration?: number };
  if (type.kind === 'lut') {
    parseCube(await fs.readFile(file, 'utf8'));
    metadata = {};
  } else if (type.kind === 'image') {
    const image = await sharp(file, { limitInputPixels: 100_000_000 }).metadata();
    if (!image.width || !image.height) throw new Error('待恢复图片无法读取尺寸');
    metadata = { width: image.width, height: image.height };
  } else {
    const timed = await probe(file);
    if (!timed.duration) throw new Error('待恢复媒体没有可读取的时长');
    metadata = { width: timed.width, height: timed.height, duration: timed.duration };
  }
  const after = await fs.lstat(file);
  if (
    !after.isFile() ||
    before.dev !== after.dev ||
    before.ino !== after.ino ||
    before.size !== after.size ||
    before.mtimeMs !== after.mtimeMs
  )
    throw new Error('待恢复媒体在检查期间发生变化，请重新检查文件');
  const id = path.basename(file, ext);
  return {
    id,
    name: path.basename(file),
    kind: type.kind,
    path: file,
    url: mediaURL(id),
    width: metadata.width,
    height: metadata.height,
    ...(type.kind === 'image' ? {} : { duration: metadata.duration }),
    createdAt: new Date().toISOString(),
    source: 'recovered',
  };
}

/** Remove only unfinished imports from processes that no longer exist. */
export async function cleanupIncompleteAssetImports(directory: string): Promise<number> {
  const entries = await fs.readdir(directory, { withFileTypes: true }).catch(error => {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  });
  let removed = 0;
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const match = incompleteAssetPattern.exec(entry.name);
    if (!match) continue;
    const ownerPid = Number(match[1]);
    if (ownerPid === process.pid) continue;
    try {
      process.kill(ownerPid, 0);
      continue;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') continue;
    }
    await fs.rm(path.join(directory, entry.name), { force: true });
    removed++;
  }
  return removed;
}
const executableCache = new Map<string, string>();
export async function executable(command: string): Promise<string> {
  const name = process.platform === 'win32' && !path.isAbsolute(command) ? `${command}.exe` : command;
  const cacheKey = `${name}\0${process.env.OPENKINO_MEDIA_BIN ?? ''}\0${process.env.PATH ?? ''}`;
  const cached = executableCache.get(cacheKey);
  if (cached) {
    try {
      await fs.access(cached, 1);
      return cached;
    } catch {
      executableCache.delete(cacheKey);
    }
  }
  const candidates = [
    ...(path.isAbsolute(name) ? [name] : []),
    ...mediaBinDirectories().map(dir => path.join(dir, name)),
    `/opt/homebrew/bin/${name}`,
    `/usr/local/bin/${name}`,
    ...String(process.env.PATH ?? '')
      .split(path.delimiter)
      .filter(Boolean)
      .map(dir => path.join(dir, name)),
  ];
  for (const candidate of candidates) {
    try {
      await fs.access(candidate, 1);
      if (!(await fs.stat(candidate)).isFile()) continue;
      executableCache.set(cacheKey, candidate);
      return candidate;
    } catch {
      /* continue */
    }
  }
  throw new Error(`找不到 ${name}。请检查内置媒体运行时，或通过 OPENKINO_MEDIA_BIN 指定 FFmpeg 目录。`);
}
export function mediaBinDirectories(): string[] {
  return [process.env.OPENKINO_MEDIA_BIN, ...bundledMediaBinDirectories()].filter((dir): dir is string => Boolean(dir));
}
export function bundledMediaBinDirectories(): string[] {
  return [
    process.resourcesPath && !process.defaultApp && path.join(process.resourcesPath, 'media/bin'),
    (!process.resourcesPath || process.defaultApp) && path.resolve(__dirname, '../release/media/bin'),
  ].filter((dir): dir is string => Boolean(dir));
}
export interface MediaRuntimeInfo extends InstalledMediaCapabilities {
  ffmpeg: string;
  ffprobe: string;
  source: 'bundled' | 'system';
  version: string;
  hasVideoToolbox: boolean;
  hasAacAt: boolean;
  processMedia: ReturnType<typeof processMediaCapabilities>;
}
let mediaRuntimeCache: { key: string; result: Promise<MediaRuntimeInfo> } | undefined;
export function mediaRuntimeInfo(): Promise<MediaRuntimeInfo> {
  const key = JSON.stringify([mediaBinDirectories(), process.env.PATH]);
  if (mediaRuntimeCache?.key === key) return mediaRuntimeCache.result;
  const result = (async (): Promise<MediaRuntimeInfo> => {
    const [ffmpeg, ffprobe] = await Promise.all([executable('ffmpeg'), executable('ffprobe')]);
    const [version, encoderList, decoderList, filterList, muxerList] = await Promise.all([
      runMedia(ffmpeg, ['-version']),
      runMedia(ffmpeg, ['-hide_banner', '-encoders']),
      runMedia(ffmpeg, ['-hide_banner', '-decoders']),
      runMedia(ffmpeg, ['-hide_banner', '-filters']),
      runMedia(ffmpeg, ['-hide_banner', '-muxers']),
    ]);
    const names = (list: string, pattern: RegExp) =>
      [...new Set([...list.matchAll(pattern)].flatMap(m => m[1].split(',')))].sort();
    const installed = {
      encoders: names(encoderList, /^\s*[VAS][A-Z.]{5}\s+(\w+)\s/gm),
      decoders: names(decoderList, /^\s*[VAS][A-Z.]{5}\s+(\w+)\s/gm),
      filters: names(filterList, /^\s*[TSC.]{2,3}\s+(\w+)\s/gm),
      muxers: names(muxerList, /^\s*E\s+([a-z0-9_,]+)\s/gm),
    };
    const bundled = (file: string) =>
      bundledMediaBinDirectories().some(dir => path.resolve(dir, path.basename(file)) === path.resolve(file));
    return {
      ffmpeg,
      ffprobe,
      source: bundled(ffmpeg) && bundled(ffprobe) ? 'bundled' : 'system',
      version: version.split(/\r?\n/)[0],
      ...installed,
      processMedia: processMediaCapabilities(installed),
      hasVideoToolbox: installed.encoders.includes('h264_videotoolbox'),
      hasAacAt: installed.encoders.includes('aac_at'),
    };
  })();
  mediaRuntimeCache = { key, result };
  void result.catch(() => {
    if (mediaRuntimeCache?.result === result) mediaRuntimeCache = undefined;
  });
  return result;
}
type H264EncoderOptions = {
  crf?: number;
  preset?: string;
  pixFmt?: string;
  tune?: string;
  x264Params?: string;
  profile?: 'baseline' | 'main' | 'high';
  gop?: number;
  bframes?: number;
};
type H264Encoder = 'libx264' | 'h264_videotoolbox' | 'h264_mf' | 'libopenh264';
const h264EncoderCache = new Map<string, Promise<H264Encoder>>();
/** Resolve capabilities per actual executable, sharing concurrent probes and retrying failures. */
export async function h264EncoderArgs(options: H264EncoderOptions = {}): Promise<string[]> {
  const { crf, preset, pixFmt, tune, x264Params, profile, gop, bframes } = options;
  if (crf !== undefined && (!Number.isFinite(crf) || crf < 0 || crf > 51))
    throw new Error('H.264 CRF 必须在 0 到 51 之间');
  const binary = await executable('ffmpeg');
  let encoder = h264EncoderCache.get(binary);
  if (!encoder) {
    encoder = (async (): Promise<H264Encoder> => {
      const encoders = await runMedia(binary, ['-hide_banner', '-encoders']);
      if (/\blibx264\b/.test(encoders)) return 'libx264';
      if (/\bh264_videotoolbox\b/.test(encoders)) return 'h264_videotoolbox';
      if (/\bh264_mf\b/.test(encoders)) {
        // Verify Media Foundation H.264 works on this Windows installation (Windows N / broken drivers lack it).
        const ok = await runMedia(
          binary,
          [
            '-hide_banner',
            '-v',
            'error',
            '-f',
            'lavfi',
            '-i',
            'testsrc2=s=160x96:r=30',
            '-frames:v',
            '2',
            '-c:v',
            'h264_mf',
            '-pix_fmt',
            'yuv420p',
            '-f',
            'null',
            '-',
          ],
          { timeoutMs: 15_000 },
        ).then(
          () => true,
          () => false,
        );
        if (ok) return 'h264_mf';
      }
      if (/\blibopenh264\b/.test(encoders)) return 'libopenh264';
      throw new Error('当前 FFmpeg 没有可用的 H.264 编码器，请通过 OPENKINO_MEDIA_BIN 指定支持的运行时');
    })();
    h264EncoderCache.set(binary, encoder);
    const pending = encoder;
    void pending.catch(() => {
      if (h264EncoderCache.get(binary) === pending) h264EncoderCache.delete(binary);
    });
  }
  const selected = await encoder;
  const args = ['-c:v', selected];
  if (selected === 'libx264') {
    if (preset !== undefined) args.push('-preset', preset);
    if (crf !== undefined) args.push('-crf', String(crf));
    if (tune !== undefined) args.push('-tune', tune);
    if (x264Params !== undefined) args.push('-x264-params', x264Params);
  } else if (selected === 'h264_videotoolbox') {
    if (crf === 0) throw new Error('VideoToolbox 不支持 H.264 无损编码，请使用带 libx264 的 FFmpeg');
    // FFmpeg videotoolboxenc.c maps -q:v 0..100 to kVTCompressionPropertyKey_Quality 0..1:
    // https://github.com/FFmpeg/FFmpeg/blob/n8.0/libavcodec/videotoolboxenc.c
    // CRF runs in the opposite direction (0..51). Use a monotonic endpoint mapping,
    // q=round(100*(1-CRF/51)): 18→65, 20→61, default CRF 23→55. This is a quality
    // heuristic, NOT a perceptual/lossless equivalence between two different encoders.
    // Allow Apple's software encoder when hardware is busy/does not support the dimensions.
    args.push('-q:v', String(Math.round(100 * (1 - (crf ?? 23) / 51))), '-allow_sw', '1');
    // No x264 preset/tune/private params. Avoid reordered DTS at stream-copy cut boundaries.
    if (bframes === undefined) args.push('-bf', '0');
  } else if (selected === 'h264_mf') {
    if (crf === 0) throw new Error('MediaFoundation 不支持 H.264 无损编码，请使用带 libx264 的 FFmpeg');
    const quality = String(Math.round(Math.min(100, Math.max(1, 72 + (18 - (crf ?? 23)) * 1.6))));
    args.push('-rate_control', 'quality', '-quality', quality);
  } else {
    if (crf === 0) throw new Error('OpenH264 不支持 H.264 无损编码，请使用带 libx264 的 FFmpeg');
    const q = crf ?? 23;
    args.push('-b:v', q <= 18 ? '10M' : q <= 22 ? '6M' : '4M');
  }
  if (pixFmt !== undefined) args.push('-pix_fmt', pixFmt);
  if (profile !== undefined && (selected === 'libx264' || selected === 'h264_videotoolbox'))
    args.push('-profile:v', profile);
  if (gop !== undefined) args.push('-g', String(gop));
  if (bframes !== undefined && (selected === 'libx264' || selected === 'h264_videotoolbox'))
    args.push('-bf', String(bframes));
  return args;
}
export function runMedia(
  name: string,
  args: string[],
  options: {
    signal?: AbortSignal;
    timeoutMs?: number;
    onStdout?: (chunk: Buffer) => void;
    onStderr?: (chunk: Buffer) => void;
    cwd?: string;
    input?: (write: (chunk: Buffer) => Promise<void>, signal: AbortSignal) => Promise<void>;
  } = {},
): Promise<string> {
  return trackMediaOperation(async () => {
    const scopeSignal = mediaOperationSignal();
    const signal =
      options.signal && scopeSignal ? AbortSignal.any([options.signal, scopeSignal]) : (options.signal ?? scopeSignal);
    signal?.throwIfAborted();
    const binary = await executable(name);
    signal?.throwIfAborted();
    return new Promise<string>((resolve, reject) => {
      const child = spawn(binary, args, { shell: false, windowsHide: true, cwd: options.cwd });
      let output = '';
      let errors = '';
      let failure: Error | undefined;
      const inputController = new AbortController();
      let producer: Promise<void> | undefined;
      const terminate = (error: Error) => {
        failure ??= error;
        inputController.abort(error);
        child.kill('SIGKILL');
        // close, not kill(), is the point at which no child can write into cleanup paths.
      };
      const abort = () => terminate(signal?.reason instanceof Error ? signal.reason : new Error(`${name} 已取消`));
      // timeoutMs=0 disables the deadline; long deadlines rearm in chunks because Node overflows timers above 2^31-1 ms.
      let timer: ReturnType<typeof setTimeout> | undefined;
      if (options.timeoutMs !== 0) {
        const deadline = Date.now() + (options.timeoutMs ?? 180000);
        const armTimeout = () => {
          const remaining = deadline - Date.now();
          if (remaining <= 0) terminate(new Error(`${name} 超时`));
          else timer = setTimeout(armTimeout, Math.min(remaining, 2147483647));
        };
        armTimeout();
      }
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) abort();
      // Await each write callback: frame producers cannot outrun the encoder.
      child.stdin.on('error', () => {
        /* close carries FFmpeg's actionable stderr */
      });
      if (options.input)
        producer = options
          .input(
            chunk =>
              new Promise<void>((done, fail) => {
                child.stdin.write(chunk, error => (error ? fail(error) : done()));
              }),
            inputController.signal,
          )
          .then(() => {
            child.stdin.end();
          })
          .catch(error => {
            // EPIPE is secondary to the child's stderr (e.g. ENOSPC).
            if (error?.code !== 'EPIPE' && error?.code !== 'ERR_STREAM_DESTROYED' && !inputController.signal.aborted)
              terminate(error instanceof Error ? error : new Error(String(error)));
          });
      child.stdout.on('data', (d: Buffer) => {
        if (options.onStdout) {
          try {
            options.onStdout(d);
          } catch (error) {
            terminate(error instanceof Error ? error : new Error(String(error)));
          }
        } else output = (output + d.toString()).slice(-2_000_000);
      });
      child.stderr.on('data', (d: Buffer) => {
        if (options.onStderr) {
          try {
            options.onStderr(d);
          } catch (error) {
            terminate(error instanceof Error ? error : new Error(String(error)));
          }
        }
        errors = (errors + d.toString()).slice(-5000);
      });
      child.once('error', error => {
        failure ??= error;
      });
      child.once('close', code => {
        void (async () => {
          inputController.abort(new Error(`${name} 输入已关闭`));
          await producer;
          clearTimeout(timer);
          signal?.removeEventListener('abort', abort);
          if (failure) reject(failure);
          else if (code === 0) resolve(output);
          else reject(new Error(`${name} 处理失败：${errors.slice(-1500)}`));
        })();
      });
    });
  });
}
export async function probe(
  file: string,
  signalOrOptions?: AbortSignal | { signal?: AbortSignal; timeoutMs?: number },
): Promise<{
  width?: number;
  height?: number;
  duration?: number;
  audio: boolean;
  fps?: number;
}> {
  const value = JSON.parse(
    await runMedia(
      'ffprobe',
      ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', file],
      signalOrOptions && 'aborted' in signalOrOptions ? { signal: signalOrOptions } : signalOrOptions,
    ),
  );
  const video = value.streams?.find((s: { codec_type: string }) => s.codec_type === 'video');
  const rotationRaw =
    video?.side_data_list?.find((item: { rotation?: unknown }) => item?.rotation !== undefined)?.rotation ??
    video?.tags?.rotate;
  const rotation = Number(rotationRaw);
  const rotated = Number.isFinite(rotation) && Math.abs(Math.round(rotation)) % 180 === 90;
  return {
    fps: video?.avg_frame_rate
      ? (() => {
          const [n, d] = video.avg_frame_rate.split('/').map(Number);
          return d && Number.isFinite(n / d) ? n / d : undefined;
        })()
      : undefined,
    width: rotated ? video?.height : video?.width,
    height: rotated ? video?.width : video?.height,
    duration:
      value.format?.format_name === 'nut' &&
      video?.codec_name === 'rawvideo' &&
      !value.streams.some((stream: { codec_type: string }) => stream.codec_type === 'audio')
        ? Number(value.format.duration) +
          Number(video.avg_frame_rate.split('/')[1]) / Number(video.avg_frame_rate.split('/')[0])
        : Number(value.format?.duration) || undefined,
    audio: value.streams?.some((s: { codec_type: string }) => s.codec_type === 'audio') ?? false,
  };
}
export async function importAsset(
  file: string,
  directory: string,
  source: MediaAsset['source'] = 'import',
  sourceAssetId?: string,
  checkpoint?: (temporary: string, asset: MediaAsset) => Promise<void>,
): Promise<MediaAsset> {
  const ext = path.extname(file).toLowerCase();
  if (ext === '.glb' || ext === '.gltf') return importModelAsset(file, directory, source);
  const type = types[ext];
  if (!type) throw new Error(`不支持的媒体格式：${ext}`);
  const stat = await fs.stat(file);
  if (!stat.isFile() || stat.size > 4 * 1024 ** 3 || stat.size === 0)
    throw new Error('媒体文件为空、不是文件，或超过 4GB 限制');
  if (type.kind === 'font' && stat.size > FONT_MAX_BYTES) throw Error('字体超过 32 MiB');
  const id = randomUUID();
  const createdAt = new Date().toISOString();
  const describe = (destination: string, metadata: Partial<MediaAsset>): MediaAsset => ({
    id,
    name: path.basename(file),
    kind: type.kind,
    path: destination,
    url: mediaURL(id),
    ...metadata,
    createdAt,
    source,
    ...(sourceAssetId ? { sourceAssetId } : {}),
  });
  const { path: destination, value: metadata } = await publishAsset(
    directory,
    `${id}${ext}`,
    async temporary => {
      await assetCopier.copy(file, temporary);
      // External media can change between the initial stat and copy. The
      // metadata must describe the exact app-owned bytes we will publish.
      const copied = await fs.stat(temporary);
      if (!copied.isFile() || copied.size > 4 * 1024 ** 3 || copied.size === 0)
        throw new Error('媒体文件为空、不是文件，或超过 4GB 限制');
      if (type.kind === 'lut') {
        parseCube(await fs.readFile(temporary, 'utf8'));
        return {};
      }
      if (type.kind === 'image') {
        const value = await sharp(temporary, {
          limitInputPixels: 100_000_000,
        }).metadata();
        return { width: value.width, height: value.height };
      }
      if (type.kind === 'font') {
        if (copied.size > FONT_MAX_BYTES) throw Error('字体超过 32 MiB');
        validateFont(await fs.readFile(temporary), ext);
        return {};
      }
      const value = await probe(temporary);
      if (!value.duration) throw new Error('媒体文件没有可读取的时长');
      if (type.kind === 'audio' && !value.audio) throw new Error('音频文件没有可读取的音轨');
      return { width: value.width, height: value.height, duration: value.duration, hasAudio: value.audio };
    },
    checkpoint ? (temporary, data, target) => checkpoint(temporary, describe(target, data)) : undefined,
  );
  return describe(destination, metadata);
}

/** GLB, or a .gltf with sibling files, normalized into one self-contained GLB. */
async function importModelAsset(file: string, directory: string, source: MediaAsset['source']): Promise<MediaAsset> {
  const work = await fs.mkdtemp(path.join(os.tmpdir(), 'canvas-model-'));
  try {
    const normalized = await normalizeModel(file, work);
    const id = randomUUID();
    const { path: destination } = await publishAsset(directory, `${id}.glb`, async temporary => {
      await fs.copyFile(normalized.file, temporary, fsConstants.COPYFILE_EXCL);
      return {};
    });
    return {
      id,
      name: path.basename(file),
      kind: 'model',
      path: destination,
      url: mediaURL(id),
      model: normalized.model,
      createdAt: new Date().toISOString(),
      source,
    };
  } finally {
    await fs.rm(work, { recursive: true, force: true });
  }
}

/** Persist a bitmap copied from another app as an app-owned local image. */
export async function importClipboardPng(png: Buffer, directory: string): Promise<MediaAsset> {
  if (!png.length || png.length > 100 * 1024 * 1024) throw new Error('剪贴板图片为空或超过 100 MiB');
  const metadata = await sharp(png, { limitInputPixels: 100_000_000 }).metadata();
  if (!metadata.width || !metadata.height) throw new Error('剪贴板图片无法读取');
  const id = randomUUID();
  const { path: file } = await publishAsset(directory, `${id}.png`, temporary =>
    fs.writeFile(temporary, png, { flag: 'wx', mode: 0o600 }),
  );
  return {
    id,
    name: '剪贴板图片.png',
    kind: 'image',
    path: file,
    url: mediaURL(id),
    width: metadata.width,
    height: metadata.height,
    createdAt: new Date().toISOString(),
    source: 'import',
  };
}
/** The media kind a file extension imports as, or undefined for files the media pipeline does not read. */
export const mediaKindOf = (file: string) => types[path.extname(file).toLowerCase()]?.kind;

export async function mediaResponse(
  asset: Pick<MediaAsset, 'path'> | undefined,
  request: Request,
  directory: string,
  cacheControl = 'private, max-age=3600',
): Promise<Response> {
  if (!asset) return new Response('Not found', { status: 404 });
  const resolved = await fs.realpath(asset.path).catch(() => '');
  const root = await fs.realpath(directory);
  if (!resolved.startsWith(`${root}${path.sep}`)) return new Response('Forbidden', { status: 403 });
  const stat = await fs.stat(resolved);
  const headers: Record<string, string> = {
    'Content-Type': types[path.extname(resolved)]?.mime ?? 'application/octet-stream',
    'Accept-Ranges': 'bytes',
    'Cache-Control': cacheControl,
    'Access-Control-Allow-Origin': '*',
  };
  let start = 0;
  let end = stat.size - 1;
  let status = 200;
  const range = request.headers.get('range');
  if (range) {
    const matched = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!matched || (!matched[1] && !matched[2]))
      return new Response(null, {
        status: 416,
        headers: { 'Content-Range': `bytes */${stat.size}` },
      });
    if (!matched[1]) start = Math.max(0, stat.size - Number(matched[2]));
    else {
      start = Number(matched[1]);
      if (matched[2]) end = Math.min(Number(matched[2]), end);
    }
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start < 0)
      return new Response(null, {
        status: 416,
        headers: { 'Content-Range': `bytes */${stat.size}` },
      });
    status = 206;
    headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;
  }
  headers['Content-Length'] = String(end - start + 1);
  return new Response(
    request.method === 'HEAD'
      ? null
      : (Readable.toWeb(createReadStream(resolved, { start, end })) as ReadableStream<Uint8Array>),
    { status, headers },
  );
}
export async function editImageAsset(
  asset: MediaAsset,
  input: Parameters<NativeAPI['editImage']>[0],
  directory: string,
  baseAsset?: MediaAsset,
  onDependencies?: (assets: MediaAsset[]) => void | Promise<void>,
): Promise<MediaAsset[]> {
  return trackMediaOperation(async () => {
    const check = throwIfMediaOperationAborted;
    check();
    if (asset.kind !== 'image') throw new Error('此操作只支持图片');
    if (
      (asset.doodleLayer && preservesDoodleLayer(input.operation)) ||
      (input.operation === 'doodle' && (asset.doodleLayer?.version === 2 || input.marks?.some(mark => mark.frame)))
    )
      return editLayeredImage(asset, input, directory, baseAsset, onDependencies, {
        editPlain: editImageAsset,
        publish: importAsset,
        discard: discardPublishedAsset,
      });
    const metadata = await sharp(asset.path, { limitInputPixels: 100_000_000 }).metadata();
    check();
    const coordinateSpace = imageCoordinateSpaceSchema.parse(input.coordinateSpace ?? 'stored');
    const oriented = coordinateSpace === 'display' || input.operation === 'transform' || input.operation === 'convert';
    const format = input.operation === 'convert' ? imageFormatSchema.parse(input.format) : 'png';
    if (
      input.operation === 'convert' &&
      ((input.quality !== undefined &&
        (!Number.isInteger(input.quality) || input.quality < 1 || input.quality > 100)) ||
        (input.background !== undefined && !/^#[0-9a-fA-F]{6}$/.test(input.background)))
    )
      throw new Error('导出质量或背景颜色无效');
    const { width, height } = oriented
      ? displayedImageSize(metadata.width, metadata.height, metadata.orientation)
      : { width: metadata.width, height: metadata.height };
    const transform =
      input.operation === 'transform'
        ? imageTransformSchema.parse({
            rotation: input.rotation,
            flipHorizontal: input.flipHorizontal,
            flipVertical: input.flipVertical,
          })
        : undefined;
    const integer = (v: number | undefined, fallback: number, max: number) => {
      const n = v ?? fallback;
      if (!Number.isInteger(n) || n < 1 || n > max) throw new Error('图片尺寸超出有效范围');
      return n;
    };
    const temporary = await fs.mkdtemp(path.join(directory, '.image-'));
    const files: string[] = [];
    let completed: MediaAsset[] = [];
    let doodleLayer: DoodleLayer | undefined;
    try {
      check();
      // Decode orientation before extract/rotate. Sharp merges repeated rotate calls,
      // so a separate buffer keeps EXIF and the user's rotation independent.
      const source =
        oriented && input.operation !== 'doodle'
          ? await sharp(asset.path, { limitInputPixels: 100_000_000 }).rotate().png().toBuffer()
          : asset.path;
      check();
      if (input.operation === 'split') {
        const grid = input.grid ?? 2;
        if (![2, 3, 4].includes(grid) || width < grid || height < grid)
          throw new Error('切分只支持 2×2、3×3、4×4，图片尺寸不能小于网格');
        for (let y = 0; y < grid; y++)
          for (let x = 0; x < grid; x++) {
            check();
            const left = Math.floor((x * width) / grid),
              top = Math.floor((y * height) / grid);
            const file = path.join(temporary, `tile-${y + 1}-${x + 1}.png`);
            await sharp(source, { limitInputPixels: 100_000_000 })
              .extract({
                left,
                top,
                width: Math.floor(((x + 1) * width) / grid) - left,
                height: Math.floor(((y + 1) * height) / grid) - top,
              })
              .png()
              .toFile(file);
            files.push(file);
          }
      } else {
        let pipeline = sharp(source, { limitInputPixels: 100_000_000 });
        const file = path.join(temporary, `edited-${input.operation}.${format === 'jpeg' ? 'jpg' : format}`);
        if (input.operation === 'doodle') {
          // Reject malformed marks before decoding the entire source image.
          const marks = doodleMarksSchema.parse(input.marks).map(mark => ({ ...mark, id: mark.id ?? randomUUID() }));
          if (!marks.length && !asset.doodleLayer) throw new Error('请先添加标注');
          const original = asset.doodleLayer ? baseAsset : asset;
          if (
            !original ||
            original.kind !== 'image' ||
            original.doodleLayer ||
            original.id !== (asset.doodleLayer?.baseAssetId ?? asset.id)
          )
            throw new Error('可编辑标注的原图缺失，请重新读取');
          doodleLayer = doodleLayerSchema.parse({ version: 1, baseAssetId: original.id, marks });
          const composed = path.join(temporary, 'doodle-composition.png');
          await compositeDoodleFile(original.path, marks, composed);
          check();
          pipeline = sharp(composed);
        } else if (input.operation === 'convert') {
          if (format === 'jpeg') pipeline = pipeline.flatten({ background: input.background ?? '#ffffff' });
        } else if (transform) {
          // Sharp applies flip/flop before rotation regardless of call order.
          // Materialize the rotation so the public contract is rotate THEN flip.
          if (transform.rotation) pipeline = sharp(await pipeline.rotate(transform.rotation).png().toBuffer());
          if (transform.flipHorizontal) pipeline = pipeline.flop();
          if (transform.flipVertical) pipeline = pipeline.flip();
        } else if (input.operation === 'resize') {
          const w = integer(input.width, width, 16384),
            h = integer(input.height, height, 16384);
          if (w * h > 100_000_000) throw new Error('图片总像素超过 1 亿');
          pipeline = pipeline.resize(w, h, { fit: imageResizeFitSchema.parse(input.fit ?? 'fill') });
        } else if (input.operation === 'crop') {
          const left = input.x ?? 0,
            top = input.y ?? 0;
          if (!Number.isInteger(left) || !Number.isInteger(top) || left < 0 || top < 0) throw new Error('裁剪位置无效');
          const w = integer(input.width, width - left, width),
            h = integer(input.height, height - top, height);
          if (left + w > width || top + h > height) throw new Error('裁剪超出图片边界');
          pipeline = pipeline.extract({ left, top, width: w, height: h });
        } else throw new Error('不支持的图片操作');
        await (
          format === 'jpeg'
            ? pipeline.jpeg({ quality: input.quality ?? 90, chromaSubsampling: '4:4:4' })
            : format === 'webp'
              ? pipeline.webp({ quality: input.quality ?? 90 })
              : pipeline.png()
        ).toFile(file);
        check();
        files.push(file);
      }
      // Wait for every parallel import before rolling back. Promise.all would
      // reject while other tiles were still publishing their final files.
      check();
      const imported = await Promise.allSettled(files.map(file => importAsset(file, directory, 'edit', asset.id)));
      const failures = imported.filter((result): result is PromiseRejectedResult => result.status === 'rejected');
      completed = imported
        .filter((result): result is PromiseFulfilledResult<MediaAsset> => result.status === 'fulfilled')
        .map(result => result.value);
      check();
      if (failures.length) {
        if (failures.length === 1) throw failures[0].reason;
        throw new AggregateError(
          failures.map(result => result.reason),
          '图片切分失败',
        );
      }
      await fs.rm(temporary, { recursive: true, force: true });
      check();
      return completed.map(result => (doodleLayer ? { ...result, doodleLayer } : result));
    } catch (error) {
      const cleanup = await Promise.allSettled(completed.map(result => discardPublishedAsset(directory, result.path)));
      const failures: unknown[] = cleanup
        .filter((result): result is PromiseRejectedResult => result.status === 'rejected')
        .map(result => result.reason);
      try {
        await fs.rm(temporary, { recursive: true, force: true });
      } catch (cleanupError) {
        failures.push(cleanupError);
      }
      if (failures.length)
        throw new AggregateError([error, ...failures], error instanceof Error ? error.message : String(error), {
          cause: error,
        });
      throw error;
    }
  });
}
export async function captureVideoFrame(asset: MediaAsset, time: number, directory: string): Promise<MediaAsset> {
  if (
    !asset ||
    asset.kind !== 'video' ||
    !Number.isFinite(asset.duration) ||
    asset.duration! <= 0 ||
    !Number.isFinite(time) ||
    time < 0 ||
    time > (asset.duration ?? 0)
  )
    throw new Error('无效的视频或帧时间');
  const root = await fs.realpath(directory);
  const source = await fs.realpath(asset.path);
  if (!source.startsWith(`${root}${path.sep}`)) throw new Error('只能提取项目素材目录内的视频帧');
  const stat = await fs.stat(source);
  if (!stat.isFile() || !stat.size || stat.size > 4 * 1024 ** 3)
    throw new Error('源视频为空、不是文件，或超过 4GB 限制');
  const localInput = ['-protocol_whitelist', 'file', '-format_whitelist', 'mov,matroska,webm'];
  const metadata = JSON.parse(
    await runMedia('ffprobe', ['-v', 'error', ...localInput, '-show_streams', '-show_format', '-of', 'json', source]),
  );
  const stream = metadata.streams?.find(
    (value: { codec_type?: string; disposition?: { attached_pic?: number } }) =>
      value.codec_type === 'video' && value.disposition?.attached_pic !== 1,
  );
  const actualDuration = Number(metadata.format?.duration);
  if (!stream || !Number.isInteger(stream.index) || !Number.isFinite(actualDuration) || actualDuration <= 0)
    throw new Error('素材中没有可读取的视频流或时长');
  if (Math.abs(actualDuration - asset.duration!) > 0.001)
    throw new Error('源视频实际时长与素材记录不符，请重新导入素材');
  const streamDuration = Number(stream.duration);
  const formatStart = Number(metadata.format?.start_time) || 0;
  const streamStart = Number(stream.start_time);
  // MP4 can contain an audio tail after the video stream has ended. Prefer the
  // video end over container duration; otherwise an EOF seek can return no frame.
  const videoEnd =
    Number.isFinite(streamDuration) && streamDuration > 0
      ? Math.max(0, (Number.isFinite(streamStart) ? streamStart : formatStart) - formatStart) + streamDuration
      : actualDuration;
  const [numerator, denominator] = String(stream.avg_frame_rate ?? stream.r_frame_rate)
    .split('/')
    .map(Number);
  const fps = numerator / denominator;
  const lastFrame = time === asset.duration;
  if (!lastFrame && time > videoEnd + 1e-9) throw new Error('该时间已超过视频画面时长；请选择末帧或更早的时间');
  const temporary = await fs.mkdtemp(path.join(root, '.frame-'));
  try {
    const file = path.join(temporary, 'video-frame.png');
    const capture = async (tail: boolean, tailWindow = 2) => {
      const start = tail ? Math.max(0, videoEnd - tailWindow) : time;
      await runMedia('ffmpeg', [
        '-v',
        'error',
        '-xerror',
        '-nostdin',
        ...localInput,
        '-ss',
        String(start),
        '-i',
        source,
        '-map',
        `0:${stream.index}`,
        ...(tail ? ['-t', String(videoEnd - start + 0.001)] : ['-frames:v', '1']),
        '-fps_mode',
        'passthrough',
        '-f',
        'image2',
        '-update',
        '1',
        '-y',
        file,
      ]);
      return fs.stat(file).then(
        value => value.isFile() && value.size > 0,
        () => false,
      );
    };
    // A low-rate or variable-rate video can hold its final displayed frame for
    // more than two seconds. Back off only when the tail contains no decoded
    // frame; once one exists, decode through EOF and keep the true last one.
    const captureTail = async () => {
      let window = 2;
      while (true) {
        if (await capture(true, window)) return true;
        if (window >= videoEnd) return false;
        window = Math.min(videoEnd, window * 2);
      }
    };
    let captured = lastFrame ? await captureTail() : await capture(false);
    // A time inside the final displayed frame can lie after its presentation
    // timestamp. Recover only within its measured frame interval, not a fixed
    // 50 ms clamp (which returned an earlier frame on 60/120 fps videos).
    if (!captured && !lastFrame && Number.isFinite(fps) && fps > 0 && time >= videoEnd - 1 / fps - 1e-6)
      captured = await captureTail();
    if (!captured) throw new Error('指定时间没有可解码的视频帧；未创建替代图片，请检查视频流时长');
    const result = await importAsset(file, root, 'edit', asset.id);
    return {
      ...result,
      name: `${path.parse(path.basename(asset.name)).name}-frame.png`,
    };
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
}
