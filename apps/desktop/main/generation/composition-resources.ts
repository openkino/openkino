import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { CompositionDocument } from '../../../../packages/shared/media/composition/document';
import type { CompositionRenderRequest } from '../../../../packages/shared/media/composition/render';
import { compositionTiming } from './composition-contract';

export const DEFAULT_COMPOSITION_CACHE_BYTES = 1024 ** 3;
export function isDiskFull(error: unknown): boolean {
  if (!error) return false;
  const e = error as { code?: string; message?: string; cause?: unknown };
  return (
    e.code === 'ENOSPC' ||
    /ENOSPC|No space left on device|磁盘空间不足/i.test(e.message ?? '') ||
    (!!e.cause && e.cause !== error && isDiskFull(e.cause))
  );
}
export class CompositionDiskFull extends Error {
  readonly code = 'ENOSPC';

  readonly recoverable = true;

  constructor(
    message = '渲染时磁盘空间不足；本次临时文件已清理，完整缓存和已提交输出保留。释放空间后检查原运行，再 resume 同一 runId；不要新建运行重复提交。',
    cause?: unknown,
  ) {
    super(message, { cause });
  }
}

async function volume(directory: string) {
  let current = directory;
  for (;;) {
    try {
      const [space, stat] = await Promise.all([fs.statfs(current), fs.stat(current)]);
      return { directory, device: stat.dev, available: space.bavail * space.bsize };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || path.dirname(current) === current) throw error;
      current = path.dirname(current);
    }
  }
}

/** Sum simultaneous allocations on the same volume, including publication copies. */
export async function checkCompositionVolumes(allocations: { directory: string; bytes: number; role: string }[]) {
  const volumes = new Map<number, { available: number; required: number; roles: string[] }>();
  for (const allocation of allocations) {
    if (!Number.isSafeInteger(allocation.bytes) || allocation.bytes < 0) throw Error('渲染空间估算无法精确表示');
    const v = await volume(allocation.directory),
      group = volumes.get(v.device) ?? { available: v.available, required: 0, roles: [] };
    group.available = Math.min(group.available, v.available);
    group.required += allocation.bytes;
    group.roles.push(allocation.role);
    volumes.set(v.device, group);
  }
  const checks = [...volumes.values()].map(v => ({ ...v, required: Math.ceil(v.required * 1.15) + 64 * 1024 ** 2 }));
  for (const v of checks)
    if (v.required > v.available)
      throw new CompositionDiskFull(
        `渲染磁盘空间不足（${v.roles.join('、')}所在卷）：需要 ${Math.ceil(v.required / 1048576)} MiB，可用 ${Math.floor(v.available / 1048576)} MiB。请清理不再需要的渲染缓存（.composition-cache）或自行移走旧导出，或使用 range/frames 缩小范围；未开始渲染，未删除用户文件。`,
      );
  return checks;
}
/** A storage safety check, never a duration/frame-count ceiling. */
export async function assertCompositionSpace(directory: string, bytes: number) {
  await checkCompositionVolumes([{ directory, bytes, role: '临时目录' }]);
}
/** Decoded sources are released after their transition/tail handles. Reserve
 * the peak live files, rather than the sum of every shot in the whole film. */
export function peakCompositionSourceBytes(allocations: { start: number; end: number; bytes: number }[]) {
  const events = allocations
    .flatMap(a => [
      { time: a.start, delta: a.bytes },
      { time: a.end, delta: -a.bytes },
    ])
    .sort((a, b) => a.time - b.time || b.delta - a.delta);
  let live = 0,
    peak = 0;
  for (const e of events) {
    live += e.delta;
    peak = Math.max(peak, live);
  }
  return peak;
}
export function estimateCompositionSpace(
  doc: CompositionDocument,
  request: CompositionRenderRequest,
  options: {
    pixelEffects: boolean;
    still?: boolean;
    graphicsSizes?: Record<string, { width: number; height: number }>;
    sourceBytes?: number;
    cacheBytes?: number;
    streamGraphics?: boolean;
  },
) {
  const t = compositionTiming(doc, request),
    pixels = t.width * t.height;
  const graphics = doc.graphics.reduce((sum, g) => {
    const duration = request.frames
      ? request.frames.some(f => f / doc.fps >= g.start && f / doc.fps < g.end)
        ? 1 / t.fps
        : 0
      : Math.max(0, Math.min(t.end, g.end) - Math.max(t.start, g.start));
    const size = g.source.kind === 'code_draft' ? options.graphicsSizes?.[g.source.nodeId] : undefined;
    return (
      sum +
      Math.ceil(duration * t.fps) *
        (size ? size.width * size.height : Math.max(pixels, doc.width * doc.height)) *
        4 *
        1.01
    );
  }, 0);
  const pcm = Math.ceil(t.fullDuration * 48000) * 8 + 4096;
  const quality = request.quality ?? (request.preview ? 'preview' : 'final');
  const q = request.encoderQuality ?? (quality === 'master' ? 95 : quality === 'final' ? 85 : 55);
  // Quality mode is content dependent. Grow the envelope towards raw YUV420
  // at q=100 (x264 CRF 0), rather than estimating lossless as delivery bitrate.
  const bitsPerPixel = request.codec === 'prores_ks' ? 8 + 16 * (q / 100) ** 2 : 0.08 + 11.92 * (q / 100) ** 8;
  const bitrate = request.bitrate ?? pixels * t.fps * bitsPerPixel;
  const output =
    options.still || request.frames
      ? pixels * 4.04 * (request.frames?.length ?? 1)
      : ((t.duration * (bitrate + 256000)) / 8) * 1.5;
  const cacheLimit = request.cacheMaxBytes ?? DEFAULT_COMPOSITION_CACHE_BYTES;
  const cache =
    request.cacheMode === 'bypass'
      ? 0
      : Math.max(0, Math.min(cacheLimit, graphics * 1.01 + pcm) - (options.cacheBytes ?? 0));
  const graphicsDisk = options.streamGraphics ? 0 : graphics;
  const temporary =
    graphicsDisk +
    (options.still ? 0 : pcm * 2) +
    (options.pixelEffects ? (options.sourceBytes ?? 0) : doc.shots.length * pixels * 3) +
    (options.still ? pixels * 3 : 0);
  return {
    temporary: Math.ceil(temporary),
    output: Math.ceil(output),
    cache: Math.ceil(cache),
    cacheLimit,
    existingCacheBytes: options.cacheBytes ?? 0,
    estimatedBitrate: bitrate,
    graphics: Math.ceil(graphicsDisk),
    streamedGraphicsBytesSaved: options.streamGraphics ? Math.ceil(graphics) : 0,
    pcm,
    streamedRgbBytesSaved: options.pixelEffects && !options.still ? pixels * 3 * t.frames : 0,
    cacheState: 'existing_bytes_with_conservative_misses',
  };
}
