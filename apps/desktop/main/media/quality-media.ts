import { createReadStream } from "node:fs";
import { createHash } from "node:crypto";
import { runMedia } from "./media";
import { metric, type SourceMedia } from "../generation/composition-quality";
import type { CompositionDocument } from "../../../../packages/shared/media/composition/document";
import { compositionDuration } from "../../../../packages/shared/media/composition/document";
import type { QualityMetric, QualityOptions, QualityEvidence } from "../../../../packages/shared/media/quality-report";
import { qualitySongClock } from "./quality-clock";

/** Canonical JSON: schema parsing and property insertion order must not make
 * an unchanged document instantly stale. Arrays retain their authored order. */
export const qualityHash = (value: unknown) =>
  createHash("sha256")
    .update(
      JSON.stringify(value, (_key, item) =>
        item && typeof item === "object" && !Array.isArray(item)
          ? Object.fromEntries(
              Object.keys(item)
                .sort()
                .map(key => [key, item[key]]),
            )
          : item,
      ) ?? "null",
    )
    .digest("hex");
export async function hashQualityFile(file: string, signal: AbortSignal): Promise<string> {
  signal.throwIfAborted();
  const hash = createHash("sha256"),
    stream = createReadStream(file, { signal });
  for await (const chunk of stream) hash.update(chunk);
  signal.throwIfAborted();
  return hash.digest("hex");
}
const rate = (v: unknown) => {
  const [a, b] = String(v).split("/").map(Number);
  const n = a / (b || 1);
  return Number.isFinite(n) && n > 0 ? n : undefined;
};
export async function probeQualityMedia(file: string, signal: AbortSignal, countFrames = false) {
  return JSON.parse(
    await runMedia(
      "ffprobe",
      [
        "-v",
        "error",
        "-protocol_whitelist",
        "file,pipe",
        ...(countFrames ? ["-count_frames"] : []),
        "-show_streams",
        "-show_format",
        "-of",
        "json",
        file,
      ],
      { signal, timeoutMs: 0 },
    ),
  ) as {
    streams: {
      codec_type?: string;
      codec_name?: string;
      width?: number;
      height?: number;
      avg_frame_rate?: string;
      r_frame_rate?: string;
      nb_frames?: string;
      nb_read_frames?: string;
      duration?: string;
      bit_rate?: string;
      color_space?: string;
      color_primaries?: string;
      color_transfer?: string;
      color_range?: string;
      channels?: number;
      sample_rate?: string;
    }[];
    format?: { duration?: string; bit_rate?: string };
  };
}
export async function sourceQualityMedia(file: string, sha256: string, signal: AbortSignal): Promise<SourceMedia> {
  const probe = await probeQualityMedia(file, signal, true),
    video = probe.streams.find(s => s.codec_type === "video");
  if (!video) return { duration: Number(probe.format?.duration) || 0, sha256, reason: "Source has no video stream" };
  return {
    duration: Number(video.duration ?? probe.format?.duration),
    fps: rate(video.avg_frame_rate === "0/0" ? video.r_frame_rate : video.avg_frame_rate),
    frames: Number(video.nb_read_frames ?? video.nb_frames) || undefined,
    sha256,
  };
}

/** Metadata is printed to stdout, not discarded successful stderr. Stream it
 * so an arbitrarily long film neither truncates the final meter nor grows RAM. */
export async function measureEncodedLoudness(
  file: string,
  options: QualityOptions,
  signal: AbortSignal,
): Promise<QualityMetric> {
  let pending = "",
    stderr = "",
    integrated: number | undefined,
    lra: number | undefined,
    peak = 0,
    samples = 0;
  let summaryI: number | undefined, summaryLra: number | undefined, summaryPeak: number | undefined;
  const summaryLine = (s: string) => {
    const m = /^\s*(I|LRA|Peak):\s*([-+\d.]+)\s*(?:LUFS|LU|dBFS)/.exec(s);
    if (!m) return;
    const value = Number(m[2]);
    if (!Number.isFinite(value)) return;
    if (m[1] === "I") summaryI = value;
    else if (m[1] === "LRA") summaryLra = value;
    else summaryPeak = value;
  };
  const line = (s: string) => {
    const m = /^lavfi\.r128\.(I|LRA|true_peak)=([-+\d.eE]+)$/.exec(s.trim());
    if (!m) return;
    const v = Number(m[2]);
    if (!Number.isFinite(v)) return;
    if (m[1] === "I") {
      integrated = v;
      samples++;
    } else if (m[1] === "LRA") lra = v;
    else peak = Math.max(peak, v);
  };
  try {
    await runMedia(
      "ffmpeg",
      [
        "-hide_banner",
        "-v",
        "info",
        "-nostats",
        "-xerror",
        "-nostdin",
        "-protocol_whitelist",
        "file,pipe",
        "-i",
        file,
        "-filter_complex",
        "[0:a:0]ebur128=metadata=1:peak=true:framelog=verbose,ametadata=mode=print:file=-[meter]",
        "-map",
        "[meter]",
        "-vn",
        "-f",
        "null",
        "-",
      ],
      {
        signal,
        timeoutMs: 0,
        onStdout: chunk => {
          pending += chunk.toString();
          let i: number;
          while ((i = pending.indexOf("\n")) >= 0) {
            line(pending.slice(0, i));
            pending = pending.slice(i + 1);
          }
        },
        onStderr: chunk => {
          stderr += chunk.toString();
          let i: number;
          while ((i = stderr.indexOf("\n")) >= 0) {
            summaryLine(stderr.slice(0, i));
            stderr = stderr.slice(i + 1);
          }
        },
      },
    );
    line(pending);
    summaryLine(stderr);
  } catch (error) {
    signal.throwIfAborted();
    return metric(
      "loudness",
      null,
      options.thresholds,
      "decoded-final-ebur128-true-peak",
      [],
      `Unable to measure final audio: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const t = options.thresholds,
    metadata = {
      integratedLufs: integrated ?? null,
      lra: lra ?? null,
      truePeakDbtp: peak > 0 ? 20 * Math.log10(peak) : null,
    };
  // 100ms metadata omits a final partial meter block's true peak. The flushed
  // summary includes it; never certify the ceiling from metadata alone.
  integrated = summaryI;
  lra = summaryLra;
  const truePeakDbtp = summaryPeak ?? null,
    precision = 0.05,
    violations: QualityEvidence[] = [];
  let boundary = false;
  if (integrated !== undefined && integrated <= -70)
    return metric(
      "loudness",
      { integratedLufs: integrated, lra, truePeakDbtp, samples },
      { lufs: t.lufs, tolerance: t.lufsTolerance, truePeakDbtp: t.truePeakDbtp, lra: t.lra ?? null },
      "decoded-final-ebur128-true-peak",
      [],
      "No gated audible programme; silence/short material cannot certify integrated loudness",
    );
  if (integrated !== undefined && t.lufs !== undefined && t.lufsTolerance !== undefined) {
    const error = Math.abs(integrated - t.lufs);
    if (error - precision > t.lufsTolerance)
      violations.push({
        reason: "Integrated loudness outside target tolerance",
        measured: integrated,
        expected: t.lufs,
        scope: "entire encoded audio",
      });
    else if (error + precision > t.lufsTolerance) boundary = true;
  }
  if (truePeakDbtp !== null && t.truePeakDbtp !== undefined) {
    if (truePeakDbtp - precision > t.truePeakDbtp)
      violations.push({
        reason: "Decoded true peak above ceiling",
        measured: truePeakDbtp,
        expected: t.truePeakDbtp,
        scope: "entire encoded audio (including partial last block)",
      });
    else if (truePeakDbtp + precision > t.truePeakDbtp) boundary = true;
  }
  if (t.lra && lra !== undefined) {
    if (lra + precision < t.lra.min || lra - precision > t.lra.max)
      violations.push({
        reason: "LRA outside supplied style range",
        measured: lra,
        expected: t.lra,
        scope: "entire encoded audio",
      });
    else if (lra - precision < t.lra.min || lra + precision > t.lra.max) boundary = true;
  }
  return metric(
    "loudness",
    {
      integratedLufs: integrated ?? null,
      lra: lra ?? null,
      truePeakDbtp,
      summaryRoundingUncertainty: precision,
      metadata,
      samples,
    },
    {
      lufs: t.lufs,
      tolerance: t.lufsTolerance,
      truePeakDbtp: t.truePeakDbtp,
      lra: t.lra ?? "measured, no style threshold",
    },
    "decoded-final-ebur128-flushed-summary-and-metadata;no-padding",
    violations,
    t.lufs === undefined || t.truePeakDbtp === undefined
      ? "Measurements only; missing loudness target/peak ceiling"
      : integrated === undefined || lra === undefined || truePeakDbtp === null
        ? "Incomplete EBU R128 final summary"
        : boundary
          ? "Rounded meter value straddles a threshold; no inferred pass"
          : undefined,
  );
}

export async function measureEncoding(
  file: string,
  doc: CompositionDocument,
  options: QualityOptions,
  signal: AbortSignal,
): Promise<QualityMetric> {
  const t = { width: doc.width, height: doc.height, fps: doc.fps, ...options.thresholds.encoding },
    violations: QualityEvidence[] = [];
  const songOffset = qualitySongClock(doc).offset;
  try {
    const p = await probeQualityMedia(file, signal),
      v = p.streams.find(s => s.codec_type === "video"),
      audio = p.streams.find(s => s.codec_type === "audio");
    if (!v)
      return metric("encoding", p, t, "final-ffprobe-stream-metadata", [
        { reason: "Final has no video stream", frame: 0, time: songOffset },
      ]);
    const value = {
      codec: v.codec_name ?? null,
      width: v.width ?? null,
      height: v.height ?? null,
      fps: rate(v.avg_frame_rate),
      bitrate: Number(v.bit_rate) || null,
      colorSpace: v.color_space ?? null,
      colorPrimaries: v.color_primaries ?? null,
      colorTransfer: v.color_transfer ?? null,
      colorRange: v.color_range ?? null,
      duration: Number(v.duration ?? p.format?.duration),
      frames: Number(v.nb_frames) || null,
      audio: audio
        ? { codec: audio.codec_name, channels: audio.channels, sampleRate: Number(audio.sample_rate) }
        : null,
    };
    let missing = !value.codec || !value.width || !value.height || !value.fps || !value.bitrate;
    for (const key of ["codec", "width", "height", "fps"] as const)
      if (t[key] !== undefined) {
        if (value[key] === undefined || value[key] === null) missing = true;
        else if (
          typeof value[key] === "number" && typeof t[key] === "number"
            ? Math.abs(Number(value[key]) - Number(t[key])) > 1e-5
            : value[key] !== t[key]
        )
          violations.push({
            reason: `Encoding ${key} does not match required output`,
            measured: value[key],
            expected: t[key],
            frame: 0,
            time: songOffset,
          });
      }
    if (t.minBitrate !== undefined) {
      if (!value.bitrate) missing = true;
      else if (value.bitrate < t.minBitrate)
        violations.push({
          reason: "Video bitrate below supplied minimum (not a perceptual quality score)",
          measured: value.bitrate,
          expected: t.minBitrate,
          frame: 0,
          time: songOffset,
        });
    }
    if (t.bt709)
      for (const key of ["colorSpace", "colorPrimaries", "colorTransfer"] as const)
        if (value[key] !== "bt709")
          violations.push({
            reason: `Missing/wrong BT.709 ${key} tag; tags do not prove correct conversion`,
            measured: value[key],
            expected: "bt709",
            frame: 0,
            time: songOffset,
          });
    const duration = Math.round(compositionDuration(doc) * doc.fps) / doc.fps;
    if (!Number.isFinite(value.duration)) missing = true;
    else if (Math.abs(value.duration - duration) > 0.5 / doc.fps)
      violations.push({
        reason: "Final duration differs from composition frame boundary",
        measured: value.duration,
        expected: duration,
        time: songOffset + value.duration,
        frame: Math.round(value.duration * doc.fps),
      });
    return metric(
      "encoding",
      value,
      { ...t, duration },
      "final-ffprobe-stream-metadata;tags-do-not-prove-color-conversion",
      violations,
      missing ? "Some requested encoding metadata is missing" : undefined,
    );
  } catch (error) {
    signal.throwIfAborted();
    return metric(
      "encoding",
      null,
      t,
      "final-ffprobe-stream-metadata",
      [],
      `Unable to probe final: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}
