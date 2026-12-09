import { syncDirectory } from "../app/durable-fs";
import { promises as fs } from "node:fs";
import path from "node:path";
import type { MediaAsset } from "../../../../packages/shared/ipc/types";
import { MIN_VIDEO_CLIP_SECONDS } from "../../../../packages/shared/media/media-edits";
import {
  completeAssetPublications,
  discardPublishedAsset,
  prepareAssetPublication,
  runMedia,
} from "../media/media";
import { trimVideoAsset } from "../editor/video-edit";
import {
  throwIfMediaOperationAborted,
  trackMediaOperation,
} from "../media/media-operation";

export interface ShotRange {
  in: number;
  out: number;
}
export interface ShotAnalysis {
  cuts: number[];
  segments: ShotRange[];
  threshold: number;
}
const MAX_DURATION = 30 * 60;
const MAX_SEGMENTS = 64;
const MAX_RAW_CUTS = 1024;
const EPSILON = 1e-6;
const localInput = [
  "-protocol_whitelist",
  "file",
  "-format_whitelist",
  "mov,matroska,webm",
];

async function validateSource(asset: MediaAsset, directory: string) {
  if (
    !asset ||
    asset.kind !== "video" ||
    !Number.isFinite(asset.duration) ||
    asset.duration! <= 0
  )
    throw new Error("智能切片需要有有效时长的视频素材");
  if (asset.duration! > MAX_DURATION)
    throw new Error("智能切片最多处理 30 分钟视频，请先裁切");
  const root = await fs.realpath(directory);
  const source = await fs.realpath(asset.path);
  if (!source.startsWith(root + path.sep))
    throw new Error("只能分析项目素材目录内的视频");
  const stat = await fs.stat(source);
  if (!stat.isFile() || stat.size <= 0 || stat.size > 4 * 1024 ** 3)
    throw new Error("源视频为空、不是文件，或超过 4GB 限制");
  const metadata = JSON.parse(
    await runMedia("ffprobe", [
      "-v",
      "error",
      ...localInput,
      "-show_streams",
      "-show_format",
      "-of",
      "json",
      source,
    ]),
  );
  const stream = metadata.streams?.find(
    (s: { codec_type?: string; disposition?: { attached_pic?: number } }) =>
      s.codec_type === "video" && s.disposition?.attached_pic !== 1,
  );
  const actualDuration = Number(metadata.format?.duration);
  if (
    !stream ||
    !Number.isSafeInteger(stream.index) ||
    !Number.isSafeInteger(stream.width) ||
    !Number.isSafeInteger(stream.height) ||
    stream.width <= 0 ||
    stream.height <= 0 ||
    stream.width * stream.height > 100_000_000 ||
    !Number.isFinite(actualDuration) ||
    actualDuration <= 0
  )
    throw new Error("源文件没有有效的视频流、尺寸或时长");
  if (
    metadata.streams.find(
      (value: { codec_type?: string }) => value.codec_type === "video",
    ) !== stream
  )
    throw new Error(
      "首个视频流是封面而非画面，无法安全切片；请先转换为标准 MP4",
    );
  if (actualDuration > MAX_DURATION)
    throw new Error("智能切片最多处理 30 分钟视频，请先裁切");
  if (Math.abs(actualDuration - asset.duration!) > 0.001)
    throw new Error("源视频实际时长与素材记录不符，请重新导入");
  const [numerator, denominator] = String(
    stream.avg_frame_rate ?? stream.r_frame_rate,
  )
    .split("/")
    .map(Number);
  const fps = numerator / denominator;
  const streamDuration = Number(stream.duration);
  const hasAudio = metadata.streams.some(
    (value: { codec_type?: string }) => value.codec_type === "audio",
  );
  if (hasAudio && (!Number.isFinite(streamDuration) || streamDuration <= 0))
    throw new Error(
      "无法验证视频画面的实际时长，不能把音频拖尾当成镜头；请先转换为 MP4",
    );
  const formatStart = Number(metadata.format?.start_time) || 0;
  const streamStart = Number(stream.start_time);
  const videoStart = Math.max(
    0,
    (Number.isFinite(streamStart) ? streamStart : formatStart) - formatStart,
  );
  const videoEnd =
    Number.isFinite(streamDuration) && streamDuration > 0
      ? Math.min(actualDuration, videoStart + streamDuration)
      : actualDuration;
  if (!Number.isFinite(videoEnd) || videoEnd <= videoStart)
    throw new Error("视频画面时间范围无效");
  return {
    root,
    source,
    streamIndex: stream.index as number,
    duration: asset.duration!,
    frameDuration: Number.isFinite(fps) && fps > 0 ? 1 / fps : 0.05,
    videoStart,
    videoEnd,
  };
}

/** Real local hard-cut detection; no clear transition yields no generated shots. */
export function analyzeVideoShots(
  asset: MediaAsset,
  input: { threshold?: number; minDuration?: number },
  assetRoot: string,
): Promise<ShotAnalysis> {
  return trackMediaOperation(() =>
    analyzeVideoShotsInternal(asset, input, assetRoot),
  );
}

async function analyzeVideoShotsInternal(
  asset: MediaAsset,
  input: { threshold?: number; minDuration?: number },
  assetRoot: string,
): Promise<ShotAnalysis> {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(input)) ||
    Object.keys(input).some(
      (key) => key !== "threshold" && key !== "minDuration",
    )
  )
    throw new Error("智能切片参数无效");
  const threshold = input.threshold === undefined ? 0.3 : input.threshold;
  const minDuration = input.minDuration === undefined ? 1 : input.minDuration;
  if (
    !Number.isFinite(threshold) ||
    threshold <= 0 ||
    threshold > 1 ||
    !Number.isFinite(minDuration) ||
    minDuration < MIN_VIDEO_CLIP_SECONDS ||
    minDuration > MAX_DURATION
  )
    throw new Error(
      "切镜阈值须大于 0 且不超过 1，最短片段须在 1 至 1800 秒之间",
    );
  const { source, duration, streamIndex, videoStart, videoEnd } =
    await validateSource(asset, assetRoot);
  if (videoEnd - videoStart + EPSILON < 2 * minDuration)
    return { cuts: [], segments: [], threshold };

  // FFmpeg documents scene as a 0..1 transition score. RGB catches chromatic
  // cuts with similar luma; downscaling bounds filter work without sampling time.
  // https://ffmpeg.org/ffmpeg-filters.html#select_002c-aselect
  const output = await runMedia("ffmpeg", [
    "-v",
    "error",
    "-xerror",
    "-nostdin",
    ...localInput,
    "-i",
    source,
    "-map",
    `0:${streamIndex}`,
    "-an",
    "-sn",
    "-dn",
    "-vf",
    `scale=w='min(320,iw)':h='min(320,ih)':force_original_aspect_ratio=decrease:flags=area,format=rgb24,select='gt(scene,${threshold})',metadata=mode=print:key=lavfi.scene_score:file=-`,
    "-frames:v",
    String(MAX_RAW_CUTS + 1),
    "-t",
    String(duration),
    "-fps_mode",
    "vfr",
    "-f",
    "null",
    "-",
  ]);
  const rawCuts = Array.from(output.matchAll(/pts_time:([^\s]+)/g), (match) =>
    Number(match[1]),
  );
  if (rawCuts.length > MAX_RAW_CUTS)
    throw new Error(
      "检测到超过 1024 次画面突变，请提高阈值或先裁切；未返回不完整结果",
    );
  if (
    rawCuts.some(
      (time) => !Number.isFinite(time) || time < 0 || time > duration + EPSILON,
    )
  )
    throw new Error("切镜分析返回无效时间，未创建片段");
  const cuts: number[] = [];
  for (const time of [...new Set(rawCuts)].sort((a, b) => a - b)) {
    const previous = cuts.at(-1) ?? videoStart;
    // Discard a short initial/intermediate shot by absorbing it into its neighbor.
    if (time - previous >= minDuration - 1e-9 && time < duration)
      cuts.push(time);
  }
  // Merge a short tail instead of losing it or inventing a scene boundary.
  while (cuts.length && videoEnd - cuts[cuts.length - 1] < minDuration - 1e-9)
    cuts.pop();
  if (cuts.length + 1 > MAX_SEGMENTS)
    throw new Error("检测到超过 64 个可用镜头，请提高阈值或先裁切");
  if (!cuts.length) return { cuts: [], segments: [], threshold };
  const points = [0, ...cuts, duration];
  return {
    cuts,
    segments: points
      .slice(0, -1)
      .map((start, i) => ({ in: start, out: points[i + 1] })),
    threshold,
  };
}

/** Stage every shot before publishing any asset; caller commits all project records together. */
export function renderVideoShots(
  asset: MediaAsset,
  segments: ShotRange[],
  assetRoot: string,
): Promise<MediaAsset[]> {
  return trackMediaOperation(() =>
    renderVideoShotsInternal(asset, segments, assetRoot),
  );
}

async function renderVideoShotsInternal(
  asset: MediaAsset,
  segments: ShotRange[],
  assetRoot: string,
): Promise<MediaAsset[]> {
  if (!Array.isArray(segments) || segments.length > MAX_SEGMENTS)
    throw new Error("智能切片只能输出最多 64 个镜头");
  if (!segments.length) return [];
  if (
    segments.length < 2 ||
    segments.some(
      (segment, index) =>
        !segment ||
        typeof segment !== "object" ||
        Array.isArray(segment) ||
        Object.keys(segment).some((key) => key !== "in" && key !== "out") ||
        !Number.isFinite(segment.in) ||
        !Number.isFinite(segment.out) ||
        segment.in < 0 ||
        segment.out - segment.in < MIN_VIDEO_CLIP_SECONDS - 1e-9 ||
        segment.in !== (index === 0 ? 0 : segments[index - 1].out),
    ) ||
    segments[segments.length - 1].out !== asset?.duration
  )
    throw new Error(`镜头范围必须连续覆盖完整视频，每段至少 ${MIN_VIDEO_CLIP_SECONDS} 秒且不能重叠`);
  const ranges = segments.map((segment) => ({ ...segment }));
  const { root, source, frameDuration, videoStart, videoEnd } =
    await validateSource(asset, assetRoot);
  if (
    ranges.some(
      (range) =>
        Math.min(range.out, videoEnd) - Math.max(range.in, videoStart) <
        MIN_VIDEO_CLIP_SECONDS - 1e-9,
    )
  )
    throw new Error(
      `每个镜头至少需要 ${MIN_VIDEO_CLIP_SECONDS} 秒实际视频画面，不能单独输出音频拖尾`,
    );
  const stage = await fs.mkdtemp(path.join(root, ".smart-clip-"));
  const published: string[] = [];
  try {
    throwIfMediaOperationAborted();
    const stagedSource = path.join(stage, "source-video.mp4");
    // A local hard link avoids copying gigabytes. Nothing in the trim pipeline
    // opens this source for writing; removing the link never removes the original.
    await fs
      .link(source, stagedSource)
      .catch(async (error: NodeJS.ErrnoException) => {
        if (
          !["EPERM", "EOPNOTSUPP", "ENOTSUP", "EXDEV"].includes(
            error.code ?? "",
          )
        )
          throw error;
        await fs.copyFile(source, stagedSource);
      });
    const stagedAsset = { ...asset, path: stagedSource };
    const completed: MediaAsset[] = [];
    for (let i = 0; i < ranges.length; i++) {
      throwIfMediaOperationAborted();
      const result = await trimVideoAsset(stagedAsset, ranges[i], stage);
      if (
        !Number.isFinite(result.duration) ||
        Math.abs(result.duration! - (ranges[i].out - ranges[i].in)) >
          Math.max(0.1, frameDuration + 0.05)
      )
        throw new Error("镜头导出时长与检测范围不符，未发布不完整结果");
      await runMedia("ffmpeg", [
        "-v",
        "error",
        "-xerror",
        "-nostdin",
        ...localInput,
        "-i",
        result.path,
        "-map",
        "0:v:0",
        "-map",
        "0:a:0?",
        "-f",
        "null",
        "-",
      ]);
      completed.push({
        ...result,
        name: `${path.parse(path.basename(asset.name)).name}-镜头${String(i + 1).padStart(2, "0")}.mp4`,
      });
    }
    const results: MediaAsset[] = [];
    for (const result of completed) {
      throwIfMediaOperationAborted();
      const destination = path.join(root, `${result.id}.mp4`);
      // link is atomic and refuses an existing destination; no user asset can
      // be overwritten or mistakenly included in cleanup on an EEXIST error.
      await prepareAssetPublication(root, destination);
      try {
        await fs.link(result.path, destination);
      } catch (error) {
        await completeAssetPublications(root, [{ path: destination }]).catch(() => undefined);
        throw error;
      }
      published.push(destination);
      results.push({ ...result, path: destination });
    }
    await syncDirectory(root);
    await fs.rm(stage, { recursive: true, force: true });
    throwIfMediaOperationAborted();
    return results;
  } catch (error) {
    const cleanup = await Promise.allSettled([
      ...published.map((file) => discardPublishedAsset(root, file)),
      fs.rm(stage, { recursive: true, force: true }),
    ]);
    const failures = cleanup.filter((item) => item.status === "rejected");
    if (failures.length)
      throw new AggregateError(
        [error, ...failures.map((item) => item.reason)],
        "智能切片失败，部分临时输出清理失败",
      );
    throw error;
  }
}
