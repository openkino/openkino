import { promises as fs } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import type { MediaAsset } from '../../../../packages/shared/ipc/types';
import { CANVAS_VIDEO_LIMITS } from '../../../../packages/shared/domain/canvas-video-limits';
import { AgentVideoPreviewError, runAgentVideoTool } from './canvas-video-decoder';
import type { VideoFrameCache } from '../media/video-frame-cache';

export const CANVAS_VIDEO_PREVIEW_LIMITS = Object.freeze({
  frames: 4,
  concurrentRequests: 2,
  previewEdge: 1024,
  frameBytes: 2 * 1024 ** 2,
  totalBytes: 6 * 1024 ** 2,
  timeoutMs: 60_000,
  processTimeoutMs: 20_000,
});

export interface CanvasVideoPreviewInput {
  asset: MediaAsset;
  assetRoot: string;
  /** Seconds on the player/container timeline, not offsets from the video stream. */
  times?: number[];
  /** Internal bounded sampling plan. Public explicit-time inspection keeps its 4-frame limit. */
  sampling?: { count: number; range?: { in: number; out: number } };
  previewEdge?: 480 | 1024;
  cache?: VideoFrameCache;
  expectedSourceDigest?: string;
  busy?: () => boolean;
  /** Integer pixels in the displayed, autorotated frame, before preview resizing. */
  crop?: { left: number; top: number; width: number; height: number };
  signal?: AbortSignal;
}

export interface CanvasVideoPreview {
  assetId: string;
  crop?: CanvasVideoPreviewInput['crop'];
  metadata: {
    width: number;
    height: number;
    duration: number;
    containerDuration: number;
    startTime: number;
    fps: number;
    hasAudio: boolean;
    timeBase: number;
  };
  frames: {
    frameRef?: string;
    cacheStatus?: 'hit' | 'shared' | 'decoded';
    requestedTime: number;
    actualTime: number;
    mimeType: 'image/jpeg';
    data: string;
    width: number;
    height: number;
  }[];
  coverage: {
    unavailableTimes?: number[];
    requestedTimes: number[];
    actualTimes: number[];
    fullVideoReviewed: false;
    audioReviewed: false;
    fullFrameReviewed: boolean;
    note: string;
  };
}

const limits = CANVAS_VIDEO_PREVIEW_LIMITS;
const localInput = ['-protocol_whitelist', 'file', '-format_whitelist', 'mov,matroska,webm'];
let activeRequests = 0;
const slotWaiters: Array<() => void> = [];

/** Waits for a decoding slot instead of refusing the call; a released slot passes straight to the next waiter. */
function takeSlot(limit: number, signal?: AbortSignal): Promise<void> {
  if (activeRequests < limit) {
    activeRequests++;
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    const grant = () => {
      signal?.removeEventListener('abort', abort);
      resolve();
    };
    const abort = () => {
      slotWaiters.splice(slotWaiters.indexOf(grant), 1);
      reject(signal!.reason);
    };
    slotWaiters.push(grant);
    signal?.addEventListener('abort', abort, { once: true });
  });
}

function releaseSlot() {
  const next = slotWaiters.shift();
  if (next) next();
  else activeRequests--;
}

function checkAbort(signal?: AbortSignal) {
  if (signal?.aborted) throw Object.assign(new Error('视频预览已取消'), { name: 'AbortError' });
}

/** In-memory visual evidence only. No project mutation, external URL or audio inference. */
export async function inspectCanvasVideo(input: CanvasVideoPreviewInput): Promise<CanvasVideoPreview> {
  checkAbort(input?.signal);
  if (
    !input?.asset ||
    input.asset.kind !== 'video' ||
    typeof input.asset.path !== 'string' ||
    !path.isAbsolute(input.asset.path) ||
    typeof input.assetRoot !== 'string' ||
    !path.isAbsolute(input.assetRoot) ||
    !/\.(mp4|mov|webm)$/i.test(input.asset.path)
  )
    throw new AgentVideoPreviewError('仅能读取托管的视频素材');
  if (
    input.sampling
      ? input.times !== undefined ||
        !Number.isInteger(input.sampling.count) ||
        input.sampling.count < 2 ||
        input.sampling.count > 12 ||
        (input.sampling.range !== undefined &&
          (!Number.isFinite(input.sampling.range.in) ||
            !Number.isFinite(input.sampling.range.out) ||
            input.sampling.range.in < 0 ||
            input.sampling.range.out <= input.sampling.range.in))
      : !Array.isArray(input.times) ||
        input.times.length < 1 ||
        input.times.length > limits.frames ||
        input.times.some(time => !Number.isFinite(time) || time < 0 || time > CANVAS_VIDEO_LIMITS.videoSeconds)
  )
    throw new AgentVideoPreviewError('请提供 1 至 4 个有限的非负视频时间点');
  if (input.previewEdge !== undefined && input.previewEdge !== 480 && input.previewEdge !== 1024)
    throw new AgentVideoPreviewError('视频预览尺寸无效');
  if (
    input.crop &&
    (![input.crop.left, input.crop.top, input.crop.width, input.crop.height].every(Number.isSafeInteger) ||
      input.crop.left < 0 ||
      input.crop.top < 0 ||
      input.crop.width < 1 ||
      input.crop.height < 1 ||
      input.crop.width > 16384 ||
      input.crop.height > 16384)
  )
    throw new AgentVideoPreviewError('视频选区必须使用非负整数位置和正整数尺寸');
  // Capture caller-owned values before any await; later mutation cannot retarget a read.
  const signal = input.cache
    ? AbortSignal.any([...(input.signal ? [input.signal] : []), AbortSignal.timeout(limits.timeoutMs)])
    : input.signal;
  const asset = { ...input.asset },
    assetRoot = input.assetRoot,
    busy = input.busy;
  const sampling = input.sampling && structuredClone(input.sampling),
    cache = input.cache,
    expectedSourceDigest = input.expectedSourceDigest;
  const edge = input.previewEdge ?? limits.previewEdge;
  let times = input.times ? [...input.times] : [];
  const crop = input.crop ? { ...input.crop } : undefined;
  await takeSlot(limits.concurrentRequests, signal);
  const deadline = Date.now() + limits.timeoutMs;
  const remaining = () => {
    checkAbort(signal);
    const ms = deadline - Date.now();
    if (ms <= 0) throw new AgentVideoPreviewError('视频预览解码超时');
    return Math.min(ms, limits.processTimeoutMs);
  };
  try {
    const root = await fs.realpath(assetRoot),
      file = await fs.realpath(asset.path);
    const relative = path.relative(root, file);
    if (!relative || path.isAbsolute(relative) || relative === '..' || relative.startsWith(`..${path.sep}`))
      throw new AgentVideoPreviewError('视频路径不在托管素材目录内');
    const before = await fs.stat(file);
    if (!before.isFile() || before.size <= 0 || before.size > CANVAS_VIDEO_LIMITS.videoBytes)
      throw new AgentVideoPreviewError('视频文件为空、不是普通文件或超过 4 GiB 限制');
    const verifyFile = async () => {
      if ((await fs.realpath(asset.path)) !== file)
        throw new AgentVideoPreviewError('视频在读取期间已变化，请重新读取');
      const after = await fs.stat(file);
      if (
        !after.isFile() ||
        before.dev !== after.dev ||
        before.ino !== after.ino ||
        before.size !== after.size ||
        before.mtimeMs !== after.mtimeMs ||
        before.ctimeMs !== after.ctimeMs
      )
        throw new AgentVideoPreviewError('视频在读取期间已变化，请重新读取');
    };
    const verifySource = async () => {
      remaining();
      await verifyFile();
    };
    const identity = JSON.stringify([file, before.dev, before.ino, before.size, before.mtimeMs, before.ctimeMs]);
    const sourceDigest = cache ? await cache.sourceDigest(file, identity, signal) : undefined;
    await verifySource();
    if (expectedSourceDigest && sourceDigest !== expectedSourceDigest)
      throw new AgentVideoPreviewError('帧引用属于其他素材内容或旧版本，请重新查看视频概览');
    // Demuxer and protocol allowlists reject disguised images, playlists and remote references.
    const probeBytes =
      (sourceDigest && cache?.probe(sourceDigest)) ||
      (
        await runAgentVideoTool(
          'ffprobe',
          ['-v', 'error', ...localInput, '-show_streams', '-show_format', '-of', 'json', file],
          signal,
          remaining(),
          true,
        )
      ).stdout;
    const probe = JSON.parse(probeBytes.toString());
    const stream = probe.streams?.find(
      (s: { codec_type?: string; disposition?: { attached_pic?: number } }) =>
        s.codec_type === 'video' && s.disposition?.attached_pic !== 1,
    );
    const containerDuration = Number(probe.format?.duration),
      streamDuration = Number(stream?.duration);
    const hasAudio = Boolean(probe.streams?.some((s: { codec_type?: string }) => s.codec_type === 'audio'));
    if (
      !stream ||
      !Number.isSafeInteger(stream.index) ||
      stream.index < 0 ||
      !Number.isSafeInteger(stream.width) ||
      !Number.isSafeInteger(stream.height) ||
      stream.width <= 0 ||
      stream.height <= 0 ||
      stream.width * stream.height > CANVAS_VIDEO_LIMITS.imagePixels ||
      !Number.isFinite(containerDuration) ||
      containerDuration <= 0 ||
      containerDuration > CANVAS_VIDEO_LIMITS.videoSeconds ||
      (hasAudio && (!Number.isFinite(streamDuration) || streamDuration <= 0))
    )
      throw new AgentVideoPreviewError('无法验证视频流尺寸/时长，或素材超过安全限制；不能用音频拖尾代替视频时长');
    const formatStart = Number(probe.format?.start_time) || 0,
      streamStart = Number(stream.start_time);
    const startTime = Math.max(0, (Number.isFinite(streamStart) ? streamStart : formatStart) - formatStart);
    const duration =
      Number.isFinite(streamDuration) && streamDuration > 0 ? streamDuration : containerDuration - startTime;
    const [fpsN, fpsD] = String(stream.avg_frame_rate ?? stream.r_frame_rate)
      .split('/')
      .map(Number);
    const [timeN, timeD] = String(stream.time_base).split('/').map(Number);
    const fps = fpsN / fpsD,
      timeBase = timeN / timeD;
    if (
      !Number.isFinite(startTime) ||
      !Number.isFinite(duration) ||
      duration <= 0 ||
      startTime + duration > containerDuration + 0.1 ||
      !Number.isFinite(fps) ||
      fps <= 0 ||
      fps > 1000 ||
      !Number.isSafeInteger(timeN) ||
      !Number.isSafeInteger(timeD) ||
      timeN <= 0 ||
      timeD <= 0 ||
      timeBase > 1
    )
      throw new AgentVideoPreviewError('无法验证视频帧时间基准或实际视频区间');
    if (sampling) {
      const from = sampling.range?.in ?? startTime,
        out = sampling.range?.out ?? startTime + duration;
      if (from < startTime || out > startTime + duration || out <= from)
        throw new AgentVideoPreviewError('采样区间必须处于实际视频区间，不能包含音频拖尾');
      // Stay before the stream end; this is explicitly a coverage sample, never a true-last-frame claim.
      times = Array.from({ length: sampling.count }, (_, i) => from + ((out - from) * i) / sampling.count);
    }
    if (times.some(time => time < startTime || time >= startTime + duration))
      throw new AgentVideoPreviewError(
        `时间点必须处于实际视频区间 [${startTime}, ${startTime + duration}) 秒；未替换为其他帧`,
      );
    const rotation = Number(
      stream.side_data_list?.find((data: { rotation?: number }) => data.rotation !== undefined)?.rotation ??
        stream.tags?.rotate ??
        0,
    );
    if (crop && (!Number.isFinite(rotation) || Math.abs(rotation / 90 - Math.round(rotation / 90)) > 1e-6))
      throw new AgentVideoPreviewError('此视频旋转角度无法可靠对应像素选区，请先查看全帧');
    const quarterTurn = Number.isFinite(rotation) && Math.abs(Math.round(rotation / 90)) % 2 === 1;
    const width = quarterTurn ? stream.height : stream.width,
      height = quarterTurn ? stream.width : stream.height;
    if (crop && (crop.left + crop.width > width || crop.top + crop.height > height))
      throw new AgentVideoPreviewError('视频选区超出定向后的实际画面');
    // Crop native displayed pixels BEFORE reducing to the bounded preview edge.
    // RGB conversion keeps odd-pixel regions from snapping to chroma block boundaries.
    const cropFilter = crop ? `format=rgb24,crop=${crop.width}:${crop.height}:${crop.left}:${crop.top}:exact=1,` : '';
    await verifySource();
    if (sourceDigest) cache?.saveProbe(sourceDigest, probeBytes);
    const frames: CanvasVideoPreview['frames'] = [];
    const unavailableTimes: number[] = [];
    let totalBytes = 0;
    // A frame is shown from its timestamp until the next one: the frame on screen at requestedTime may start up to one
    // frame earlier (a rounded 14.9667 s request is the 14.966667 s frame).
    for (const requestedTime of times) {
      await verifySource();
      const decode = async (decodeSignal = signal) => {
        if (busy?.()) throw new AgentVideoPreviewError('本地媒体生产正在运行，请稍后重试视频预览');
        const decoded = await runAgentVideoTool(
          'ffmpeg',
          [
            '-hide_banner',
            '-nostats',
            '-v',
            'error',
            '-xerror',
            '-nostdin',
            '-copyts',
            '-start_at_zero',
            '-threads',
            '1',
            '-filter_threads',
            '1',
            ...localInput,
            '-ss',
            String(requestedTime),
            '-i',
            file,
            '-map',
            `0:${stream.index}`,
            '-an',
            '-sn',
            '-dn',
            '-vf',
            cropFilter +
              `scale=w='min(${edge},iw)':h='min(${edge},ih)':force_original_aspect_ratio=decrease,metadata=mode=delete,metadata=mode=add:key=studio_agent_preview:value=1,metadata=mode=print:key=studio_agent_preview:file='pipe\\:3'`,
            '-frames:v',
            '1',
            '-fps_mode',
            'passthrough',
            '-f',
            'image2pipe',
            '-c:v',
            'png',
            'pipe:1',
          ],
          decodeSignal,
          cache ? limits.processTimeoutMs : remaining(),
          true,
        );
        if (!decoded.stdout.length && sampling) {
          await verifyFile();
          return null;
        }
        // The dedicated metadata pipe cannot be spoofed by container tags or stderr.
        const match = /^frame:0\s+pts:(-?\d+)\s+pts_time:([+\-\d.eE]+)\r?$/m.exec(decoded.timestamps);
        const pts = match ? Number(match[1]) : NaN,
          printedTime = match ? Number(match[2]) : NaN;
        const actualTime = (pts * timeN) / timeD;
        if (
          !decoded.stdout.length ||
          !Number.isSafeInteger(pts) ||
          !Number.isFinite(printedTime) ||
          !Number.isFinite(actualTime) ||
          Math.abs(actualTime - printedTime) > Math.max(1e-6, Math.abs(printedTime) * 0.0000051) ||
          actualTime <= requestedTime - 1 / fps - 1e-6 ||
          actualTime < startTime - 1e-6 ||
          actualTime >= startTime + duration + 1e-6
        )
          throw new AgentVideoPreviewError('请求时间没有可验证的解码帧，未发送替代画面或伪造尾帧');
        const frame = await sharp(decoded.stdout, { limitInputPixels: limits.previewEdge ** 2 })
          .timeout({ seconds: cache ? 20 : Math.max(1, Math.ceil(remaining() / 1000)) })
          .jpeg({ quality: 85 })
          .toBuffer({ resolveWithObject: true });
        // Verify before publishing under the content key, independently of any one
        // subscriber's cancellation. A failed source read must never poison cache.
        await verifyFile();
        return {
          requestedTime,
          actualTime,
          mimeType: 'image/jpeg' as const,
          data: frame.data.toString('base64'),
          width: frame.info.width,
          height: frame.info.height,
        };
      };
      const result = cache
        ? await cache.frame([sourceDigest, requestedTime, edge, crop ?? null], signal, decode)
        : { frame: await decode(), status: undefined };
      if (!result.frame) {
        if (!sampling) throw new AgentVideoPreviewError('请求时间没有可验证的解码帧，未发送替代画面或伪造尾帧');
        unavailableTimes.push(requestedTime);
        continue;
      }
      const frame = result.frame;
      if (
        frame.requestedTime !== requestedTime ||
        frame.actualTime <= requestedTime - 1 / fps - 1e-6 ||
        frame.actualTime >= startTime + duration + 1e-6
      )
        throw new AgentVideoPreviewError('缓存帧时间与来源不符，请清理视频预览缓存');
      // A seek may land after a very narrow requested interval. Keep the valid
      // source frame cached, but never present it as evidence inside that range.
      if (sampling?.range && frame.actualTime >= sampling.range.out) {
        unavailableTimes.push(requestedTime);
        continue;
      }
      totalBytes += Buffer.byteLength(frame.data, 'base64');
      if (Buffer.byteLength(frame.data, 'base64') > limits.frameBytes || totalBytes > limits.totalBytes)
        throw new AgentVideoPreviewError('视频预览图像总字节超过安全限制');
      await verifySource();
      frames.push({
        ...frame,
        ...(sourceDigest ? { frameRef: `vf1.${sourceDigest}.${frame.actualTime}` } : {}),
        ...(result.status ? { cacheStatus: result.status } : {}),
      });
    }
    remaining();
    await verifySource();
    if (!frames.length) throw new AgentVideoPreviewError('采样区间内没有可验证的解码帧，请选择其他区间');
    return {
      assetId: asset.id,
      ...(crop ? { crop } : {}),
      metadata: { width, height, duration, containerDuration, startTime, fps, hasAudio, timeBase },
      frames,
      coverage: {
        requestedTimes: times,
        actualTimes: frames.map(frame => frame.actualTime),
        fullVideoReviewed: false,
        ...(sampling ? { unavailableTimes } : {}),
        audioReviewed: false,
        fullFrameReviewed: !crop,
        note: '仅检查所列时间的静态帧；返回请求位置起解码得到的帧及其真实 PTS，可能晚于请求时间。不是完整视频、运动连续性、真实尾帧或声音内容验收；音轨存在不代表已听取。',
      },
    };
  } catch (error) {
    if (signal?.aborted && signal.reason?.name === 'TimeoutError') throw new AgentVideoPreviewError('视频预览解码超时');
    if (error instanceof AgentVideoPreviewError || (error as Error)?.name === 'AbortError') throw error;
    throw new AgentVideoPreviewError('无法读取托管视频或生成预览，请检查素材是否完整、格式是否支持');
  } finally {
    releaseSlot();
  }
}
