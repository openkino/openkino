import { syncFile } from "../app/durable-fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type {
  RenderCompositionOptions,
  CompositionRenderReceipt,
  CompositionProgress,
} from "./composition-render";
import {
  compositionTiming,
  compositionPreflight,
  contentHash,
  fileHash,
} from "./composition-contract";
import {
  prepareCompositionAudio,
  measureCompositionAudio,
} from "./composition-audio";
import { checkCompositionVolumes } from "./composition-resources";
import { runMedia } from "../media/media";
import type { CompositionRenderRequest } from "../../../../packages/shared/media/composition/render";
import type { CompositionDocument } from "../../../../packages/shared/media/composition/document";

/** Never split a browser layer's history between workers. Layers spanning a
 * proposed boundary defer the cut until their original end. */
export function compositionParallelRanges(
  doc: CompositionDocument,
  request: CompositionRenderRequest,
) {
  const t = compositionTiming(doc, request),
    target = Math.max(1, Math.round(t.fps * 5));
  const candidates = [
    ...new Set([
      ...doc.graphics.flatMap((g) => [
        Math.round(g.start * t.fps),
        Math.round(g.end * t.fps),
      ]),
      ...Array.from(
        { length: Math.ceil(t.frames / target) },
        (_, i) => t.startFrame + (i + 1) * target,
      ),
    ]),
  ].sort((a, b) => a - b);
  const cuts = [t.startFrame];
  for (const cut of candidates) {
    if (cut <= cuts.at(-1)! || cut >= t.endFrame || cut - cuts.at(-1)! < target)
      continue;
    if (
      doc.graphics.some(
        (g) =>
          Math.round(g.start * t.fps) < cut && Math.round(g.end * t.fps) > cut,
      )
    )
      continue;
    cuts.push(cut);
  }
  cuts.push(t.endFrame);
  return cuts
    .slice(0, -1)
    .map((start, i) => ({
      start,
      end: cuts[i + 1],
      frames: cuts[i + 1] - start,
    }));
}

/** Parallel local ranges use the ordinary validated renderer and independent
 * serial browser histories. Same codec/quality, original source/flash clock,
 * and one whole-film audio master. Only video GOP boundaries may differ. */
export async function renderCompositionParallel(context: {
  options: RenderCompositionOptions;
  base: CompositionRenderReceipt;
  assets: Readonly<Record<string, string>>;
  preflight: Awaited<ReturnType<typeof compositionPreflight>>;
  workers: number;
  render: (
    options: RenderCompositionOptions,
  ) => Promise<CompositionRenderReceipt>;
  progress: (value: CompositionProgress) => void;
  request: CompositionRenderRequest;
}): Promise<CompositionRenderReceipt> {
  const { options, base, assets, preflight, progress } = context;
  const t = compositionTiming(options.doc, context.request),
    doc = options.doc;
  const cacheDir =
    options.cacheMode === "bypass" || options.cacheMaxBytes === 0
      ? undefined
      : options.cacheDir;
  const controller = new AbortController(),
    signal = options.signal
      ? AbortSignal.any([options.signal, controller.signal])
      : controller.signal;
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "canvas-composition-parallel-"),
  );
  const temporary = path.join(
    path.dirname(options.out),
    `.composition-${randomUUID()}.${base.encoding.container}`,
  );
  const sidecar = temporary + ".manifest.json";
  let published = false,
    complete = false;
  const ranges = compositionParallelRanges(doc, context.request);
  const segmentFrames = Math.max(...ranges.map((r) => r.frames));
  const count = ranges.length,
    workers = Math.min(count, Math.max(1, Math.floor(context.workers)));
  try {
    const storage = base.storage!;
    const volumes = await checkCompositionVolumes([
      {
        directory,
        bytes: storage.temporary * workers + storage.output,
        role: "并行源帧、音频及视频分段",
      },
      {
        directory: path.dirname(options.out),
        bytes: storage.output * 2,
        role: "最终输出及素材目录",
      },
      ...(cacheDir
        ? [{ directory: cacheDir, bytes: storage.cache, role: "缓存目录" }]
        : []),
    ]);
    const master =
      options._preparedAudioMaster ??
      (await prepareCompositionAudio(
        doc,
        assets,
        directory,
        cacheDir,
        signal,
        preflight.assets,
        options.cacheMaxBytes,
      ));
    const parts: Array<{
      file: string;
      frames: number;
      receipt: CompositionRenderReceipt;
    }> = [];
    const done = new Array(count).fill(0);
    let next = 0;
    const worker = async () => {
      for (;;) {
        signal.throwIfAborted();
        const index = next++;
        if (index >= count) return;
        const from = ranges[index].start - t.startFrame,
          frames = ranges[index].frames;
        const file = path.join(
          directory,
          `part-${String(index).padStart(5, "0")}.${base.encoding.container}`,
        );
        const receipt = await context.render({
          ...options,
          _serial: true,
          _preparedAudioMaster: master,
          _validatedPreflight: preflight,
          resolveAssetPath: (id) => assets[id],
          _pixelClock: { start: t.start, offset: from },
          out: file,
          signal,
          codec: base.encoding.codec as RenderCompositionOptions["codec"],
          range: {
            start: t.startFrame + from,
            end: t.startFrame + from + frames,
            unit: "frames",
          },
          onProgress: (p) => {
            done[index] = Math.max(
              done[index],
              Math.min(frames, Math.floor(p.ratio * frames)),
            );
            const frame = done.reduce((a, b) => a + b, 0);
            progress({
              ...p,
              frame,
              totalFrames: t.frames,
              seconds: frame / t.fps,
              ratio: (frame / t.frames) * 0.94,
              cumulativeFrames: frame,
            });
          },
        });
        if (
          receipt.encoding.codec !== base.encoding.codec ||
          receipt.encoding.width !== t.width ||
          receipt.encoding.height !== t.height ||
          receipt.encoding.fps !== t.fps
        )
          throw Error("Parallel segment encoding changed");
        parts[index] = { file, frames, receipt };
        done[index] = frames;
      }
    };
    const results = await Promise.allSettled(
      Array.from({ length: workers }, () =>
        worker().catch((error) => {
          controller.abort(error);
          throw error;
        }),
      ),
    );
    for (const result of results)
      if (result.status === "rejected") throw result.reason;
    signal.throwIfAborted();
    // Explicit video durations prevent AAC encoder padding from moving cuts.
    const concat = path.join(directory, "parts.ffconcat");
    await fs.writeFile(
      concat,
      "ffconcat version 1.0\n" +
        parts
          .map(
            (p) =>
              `file '${path.basename(p.file)}'\nduration ${(p.frames / t.fps).toPrecision(17)}\n`,
          )
          .join(""),
      { flag: "wx" },
    );
    const encoders = await runMedia("ffmpeg", ["-hide_banner", "-encoders"], {
      signal,
    });
    let audioEncoder = /\baac_at\b/.test(encoders) ? "aac_at" : "aac";
    for (;;) {
      try {
        await runMedia(
          "ffmpeg",
          [
            "-hide_banner",
            "-v",
            "error",
            "-nostdin",
            "-n",
            // AAC priming gives the concat demuxer a negative start time.
            // Preserve the video PTS instead of shifting it by that priming.
            "-copyts",
            "-f",
            "concat",
            "-safe",
            "0",
            "-i",
            concat,
            "-i",
            master.file,
            "-map",
            "0:v:0",
            "-map",
            "1:a:0",
            "-af",
            `atrim=start=${t.start}:duration=${t.duration},asetpts=PTS-STARTPTS,aresample=192000,alimiter=limit=0.7943282347242815:level=0:latency=1,aresample=48000`,
            "-c:v",
            "copy",
            "-c:a",
            audioEncoder,
            "-b:a",
            "256k",
            "-ar",
            "48000",
            "-movflags",
            "+faststart",
            temporary,
          ],
          { signal, timeoutMs: 0 },
        );
        break;
      } catch (error) {
        signal.throwIfAborted();
        if (audioEncoder !== "aac_at" || !/aac_at/i.test(String(error)))
          throw error;
        audioEncoder = "aac";
        await fs.rm(temporary, { force: true });
      }
    }
    progress({
      frame: t.frames,
      totalFrames: t.frames,
      seconds: t.duration,
      ratio: 0.97,
      phase: "verify",
      cumulativeFrames: t.frames,
    });
    const measured = await measureCompositionAudio(temporary, signal);
    const info = JSON.parse(
      await runMedia(
        "ffprobe",
        ["-v", "error", "-show_streams", "-of", "json", temporary],
        { signal },
      ),
    );
    const video = info.streams?.find(
        (s: { codec_type: string }) => s.codec_type === "video",
      ),
      audio = info.streams?.find(
        (s: { codec_type: string }) => s.codec_type === "audio",
      );
    if (
      Number(video?.nb_frames) !== t.frames ||
      !audio ||
      video.width !== t.width ||
      video.height !== t.height ||
      ![video.start_time,video.duration,audio.start_time,audio.duration].every(v=>Number.isFinite(Number(v))) ||
      Math.abs(Number(video.start_time)) > 1e-6 ||
      Math.abs(Number(video.duration)-t.duration) > 1e-5 ||
      Math.abs(Number(audio.start_time)) > 1/48000 ||
      Number(audio.duration) < t.duration-1/48000
    )
      throw Error(
        `Parallel composition output frames, dimensions or audio are incomplete: expected ${t.frames} ${t.width}x${t.height} from0 for${t.duration}s, actual ${video?.nb_frames} ${video?.width}x${video?.height} from${video?.start_time} for${video?.duration}s, audio=${audio?.start_time}/${audio?.duration}s`,
      );
    for (const [id, asset] of Object.entries(preflight.assets))
      if ((await fileHash(assets[id])) !== asset.sha256)
        throw Error(`合成资源在渲染中改变：${id}`);
    const encoding = {
      ...base.encoding,
      actualBitrate: Number(video.bit_rate) || undefined,
      actualCodec: video.codec_name,
      actualPixelFormat: video.pix_fmt,
      actualFrameRate: video.avg_frame_rate,
      color: {
        space: video.color_space,
        primaries: video.color_primaries,
        transfer: video.color_transfer,
        range: video.color_range,
      },
    };
    const manifest = {
      ...base.manifest,
      encoding,
      audio: {
        ...master,
        file: undefined,
        cacheHit: undefined,
        encoder: audioEncoder,
        bitrate: 256000,
      },
      execution: {
        mode: "parallel-segments",
        workers,
        segmentFrames,
        segments: count,
        clock: "original-document",
        audioMaster: "whole-film-once",
        videoStartSeconds:Number(video.start_time),
        videoDurationSeconds:Number(video.duration),
        audioStartSeconds:Number(audio.start_time),
        audioDurationSeconds:Number(audio.duration),
      },
    };
    const graphics = new Map<
      string,
      NonNullable<CompositionRenderReceipt["graphics"]>[number]
    >();
    for (const part of parts)
      for (const g of part.receipt.graphics ?? []) {
        const row = graphics.get(g.layer) ?? {
          layer: g.layer,
          cacheHits: 0,
          capturedFrames: 0,
          warmupFrames: 0,
          reusedFrames: 0,
        };
        row.cacheHits += g.cacheHits;
        row.capturedFrames += g.capturedFrames;
        row.warmupFrames = (row.warmupFrames ?? 0) + (g.warmupFrames ?? 0);
        row.reusedFrames = (row.reusedFrames ?? 0) + (g.reusedFrames ?? 0);
        graphics.set(g.layer, row);
      }
    const receipt: CompositionRenderReceipt = {
      ...base,
      encoding,
      manifest,
      manifestHash: contentHash(manifest),
      outputSha256: await fileHash(temporary),
      storage: { ...storage, temporary: storage.temporary * workers, volumes },
      audio: {
        ...manifest.audio,
        actualCodec: audio.codec_name,
        actualBitrate: Number(audio.bit_rate) || undefined,
        cacheHit: master.cacheHit,
        measured,
      },
      graphics: [...graphics.values()],
    };
    await syncFile(temporary);
    await fs.writeFile(sidecar, JSON.stringify(receipt, null, 2), {
      flag: "wx",
    });
    signal.throwIfAborted();
    await fs.link(temporary, options.out);
    published = true;
    await fs.link(sidecar, options.out + ".manifest.json");
    complete = true;
    progress({
      frame: t.frames,
      totalFrames: t.frames,
      seconds: t.duration,
      ratio: 1,
      phase: "verify",
      cumulativeFrames: t.frames,
    });
    return receipt;
  } finally {
    if (published && !complete) await fs.rm(options.out, { force: true });
    await fs.rm(temporary, { force: true });
    await fs.rm(sidecar, { force: true });
    await fs.rm(directory, { recursive: true, force: true });
  }
}
