import { promises as fs } from "node:fs";
import path from "node:path";
import sharp, { type OverlayOptions } from "sharp";
import type { MediaAsset } from "../../../../packages/shared/ipc/types";
import { AgentVideoPreviewError, runAgentVideoTool } from "./canvas-video-decoder";
import { inspectCanvasVideo, type CanvasVideoPreview, type CanvasVideoPreviewInput } from "./canvas-video-preview";
import type { VideoFrameCache } from "../media/video-frame-cache";

const localInput = ["-protocol_whitelist", "file", "-format_whitelist", "mov,matroska,webm"];

async function managedFile(asset: MediaAsset, assetRoot: string) {
  const root = await fs.realpath(assetRoot),
    file = await fs.realpath(asset.path);
  const relative = path.relative(root, file);
  if (!relative || path.isAbsolute(relative) || relative.startsWith(".."))
    throw new AgentVideoPreviewError("视频路径不在托管素材目录内");
  return file;
}

export interface VideoCuts {
  duration: number;
  fps: number;
  cuts: { time: number; frame: number; score: number }[];
}

/** Hard cuts from the decoder's scene score; times are presentation seconds of the first frame after each cut. */
export async function detectVideoCuts(
  asset: MediaAsset,
  assetRoot: string,
  threshold: number,
  signal?: AbortSignal,
): Promise<VideoCuts> {
  const file = await managedFile(asset, assetRoot);
  const probe = JSON.parse(
    (
      await runAgentVideoTool(
        "ffprobe",
        [
          "-v",
          "error",
          ...localInput,
          "-select_streams",
          "v:0",
          "-show_entries",
          "stream=avg_frame_rate,duration",
          "-of",
          "json",
          file,
        ],
        signal,
        20_000,
        true,
      )
    ).stdout.toString(),
  );
  const [num, den] = String(probe.streams[0].avg_frame_rate).split("/").map(Number);
  // Video stream duration, not the container: audio tails are not part of the picture.
  const fps = num / den,
    duration = Number(probe.streams[0].duration);
  const { timestamps } = await runAgentVideoTool(
    "ffmpeg",
    [
      "-v",
      "error",
      ...localInput,
      "-i",
      file,
      "-an",
      "-vf",
      `select='gt(scene,${threshold})',metadata=print:file='pipe\\:3'`,
      "-f",
      "null",
      "-",
    ],
    signal,
    120_000,
    true,
  );
  const cuts: VideoCuts["cuts"] = [];
  for (const block of timestamps.split(/\n(?=frame:)/)) {
    const time = Number(/pts_time:([0-9.]+)/.exec(block)?.[1]),
      score = Number(/lavfi\.scene_score=([0-9.]+)/.exec(block)?.[1]);
    if (Number.isFinite(time) && Number.isFinite(score))
      cuts.push({ time, frame: Math.round(time * fps), score: Number(score.toFixed(3)) });
  }
  return { duration, fps, cuts };
}

/** Pairs each reference cut with the nearest candidate cut; delta in candidate frames (positive = candidate late). */
export function alignCuts(reference: VideoCuts, candidate: VideoCuts) {
  const used = new Set<number>();
  const pairs = reference.cuts.map(cut => {
    let best = -1;
    candidate.cuts.forEach((c, i) => {
      if (!used.has(i) && (best < 0 || Math.abs(c.time - cut.time) < Math.abs(candidate.cuts[best].time - cut.time)))
        best = i;
    });
    if (best < 0) return { referenceTime: cut.time, candidateTime: null, deltaFrames: null };
    used.add(best);
    const time = candidate.cuts[best].time;
    return { referenceTime: cut.time, candidateTime: time, deltaFrames: Math.round((time - cut.time) * candidate.fps) };
  });
  return { pairs, unmatchedCandidateTimes: candidate.cuts.filter((_, i) => !used.has(i)).map(c => c.time) };
}

async function gray(data: string) {
  return sharp(Buffer.from(data, "base64")).resize(96, 54, { fit: "fill" }).greyscale().raw().toBuffer();
}

/** One sheet of reference/candidate pairs (two rows per band, at most 6 pairs per band) plus per-pair pixel metrics. */
export async function videoCompareSheet(
  reference: CanvasVideoPreview["frames"],
  candidate: CanvasVideoPreview["frames"],
  signal?: AbortSignal,
) {
  if (!reference.length || reference.length !== candidate.length || reference.length > 12)
    throw new Error("对照帧数无效");
  const columns = Math.min(6, reference.length),
    bands = Math.ceil(reference.length / columns);
  const cellW = 320,
    cellH = 200,
    overlays: OverlayOptions[] = [],
    pairs = [];
  for (const [index, ref] of reference.entries()) {
    signal?.throwIfAborted();
    const cand = candidate[index],
      [a, b] = await Promise.all([gray(ref.data), gray(cand.data)]);
    let diff = 0,
      lumaA = 0,
      lumaB = 0;
    for (let i = 0; i < a.length; i++) {
      diff += Math.abs(a[i] - b[i]);
      lumaA += a[i];
      lumaB += b[i];
    }
    pairs.push({
      pair: index + 1,
      referenceTime: ref.actualTime,
      candidateTime: cand.actualTime,
      meanAbsDiff: Number((diff / a.length).toFixed(1)),
      lumaDelta: Number(((lumaB - lumaA) / a.length).toFixed(1)),
    });
    const left = (index % columns) * cellW,
      top = Math.floor(index / columns) * cellH * 2;
    for (const [row, frame, label] of [
      [0, ref, "ref"],
      [1, cand, "ours"],
    ] as const) {
      const thumb = await sharp(Buffer.from(frame.data, "base64"))
        .resize(cellW - 8, cellH - 30, { fit: "contain", background: "#16191e" })
        .jpeg({ quality: 82 })
        .toBuffer();
      overlays.push({ input: thumb, left: left + 4, top: top + row * cellH + 4 });
      overlays.push({
        input: Buffer.from(
          `<svg width="${cellW - 8}" height="24"><text x="4" y="17" fill="#f5f5f5" font-family="sans-serif" font-size="14">${index + 1} ${label} · ${frame.actualTime.toFixed(3)} s</text></svg>`,
        ),
        left: left + 4,
        top: top + row * cellH + cellH - 26,
      });
    }
  }
  const width = columns * cellW,
    height = bands * cellH * 2;
  const data = await sharp({ create: { width, height, channels: 3, background: "#0d0f12" } })
    .composite(overlays)
    .jpeg({ quality: 84 })
    .toBuffer();
  return { width, height, mimeType: "image/jpeg" as const, data: data.toString("base64"), pairs };
}

/** Midpoint of each reference shot inside range; one pair per shot keeps sub-second shots in the comparison. */
export function referenceShotMidpoints(reference: VideoCuts, range: { in: number; out: number }) {
  // Shot ∩ range, midpoint snapped down to a frame start: the decoder returns the first frame at or after a time.
  const edges = [0, ...reference.cuts.map(c => c.time), reference.duration];
  const times = edges
    .slice(1)
    .map((end, i) => [Math.max(edges[i], range.in), Math.min(end, range.out)])
    .filter(([a, b]) => b > a)
    .map(([a, b]) => Math.max(a, Math.floor(((a + b) / 2) * reference.fps) / reference.fps));
  if (times.length > 12) throw new Error(`参考片在该范围内有 ${times.length} 个镜头，超过 12；用 range 分段对照`);
  return times;
}

/** Explicit moments, decoded in groups of the public 4-frame limit. */
export async function inspectVideoTimes(
  asset: MediaAsset,
  assetRoot: string,
  times: number[],
  crop: CanvasVideoPreviewInput["crop"],
  cache: VideoFrameCache,
  signal: AbortSignal | undefined,
  busy: (() => boolean) | undefined,
) {
  const frames: CanvasVideoPreview["frames"] = [];
  for (let i = 0; i < times.length; i += 4)
    frames.push(
      ...(
        await inspectCanvasVideo({
          asset,
          assetRoot,
          times: times.slice(i, i + 4),
          crop,
          previewEdge: 480,
          cache,
          signal,
          busy,
        })
      ).frames,
    );
  return frames;
}
