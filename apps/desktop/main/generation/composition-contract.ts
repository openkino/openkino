import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { promises as fs } from "node:fs";
import {
  compositionDuration,
  type CompositionDocument,
} from "../../../../packages/shared/media/composition/document";
import {
  compositionRenderRequestSchema,
  type CompositionRenderRequest,
} from "../../../../packages/shared/media/composition/render";
import { sourceMap } from "./composition-effects";
import { interpolate, parseCube } from "./composition-pixels";
import path from "node:path";
import { runMedia } from "../media/media";
import { compositionSourceColor } from "./composition-color";
export { compositionSourceColor } from "./composition-color";

export const COMPOSITION_RENDERER_VERSION = "composition-subjects-v7";
export const contentHash = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
export async function fileHash(file: string) {
  const hash = createHash("sha256");
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  return hash.digest("hex");
}
export function compositionTiming(
  doc: CompositionDocument,
  request: CompositionRenderRequest = {},
) {
  compositionRenderRequestSchema.parse(request);
  const fullFrames = Math.round(compositionDuration(doc) * doc.fps);
  const startFrame = request.range
    ? Math.round(
        request.range.start * (request.range.unit === "frames" ? 1 : doc.fps),
      )
    : 0;
  const endFrame = request.range
    ? Math.round(
        request.range.end * (request.range.unit === "frames" ? 1 : doc.fps),
      )
    : fullFrames;
  if (
    !Number.isSafeInteger(fullFrames) ||
    fullFrames < 1 ||
    startFrame >= endFrame ||
    endFrame > fullFrames
  )
    throw Error("合成范围超出文档帧边界");
  if (request.frames?.some((f) => f >= fullFrames))
    throw Error("请求帧超出文档");
  const fps = request.previewFps ?? doc.fps,
    scale = request.previewSize
      ? Math.min(
          request.previewSize.width / doc.width,
          request.previewSize.height / doc.height,
        )
      : request.preview
        ? Math.min(1, 960 / doc.width, 540 / doc.height)
        : 1;
  const width = Math.max(2, Math.round((doc.width * scale) / 2) * 2),
    height = Math.max(2, Math.round((doc.height * scale) / 2) * 2);
  const frames = Math.round(((endFrame - startFrame) / doc.fps) * fps);
  if (!Number.isSafeInteger(frames) || frames < 1)
    throw Error("输出范围不包含可表示的视频帧");
  return {
    fps,
    frames,
    duration: frames / fps,
    width,
    height,
    startFrame,
    endFrame,
    start: startFrame / doc.fps,
    end: endFrame / doc.fps,
    fullFrames,
    fullDuration: fullFrames / doc.fps,
  };
}
export function compositionEncoding(
  doc: CompositionDocument,
  request: CompositionRenderRequest,
  encoders: string,
) {
  const { width, height, fps } = compositionTiming(doc, request),
    quality = request.quality ?? (request.preview ? "preview" : "final");
  const codec =
    request.codec ??
    (/\bh264_videotoolbox\b/.test(encoders)
      ? "h264_videotoolbox"
      : /\blibx264\b/.test(encoders)
        ? "libx264"
        : /\bh264_mf\b/.test(encoders)
          ? "h264_mf"
          : "libopenh264");
  if (!new RegExp(`\\b${codec}\\b`).test(encoders))
    throw Error(`未安装所选合成编码器：${codec}`);
  const q =
    request.encoderQuality ??
    (quality === "preview" ? 55 : quality === "final" ? 85 : 95);
  const bitrate =
    request.bitrate ??
    (quality === "preview" &&
    codec !== "prores_ks" &&
    request.encoderQuality === undefined
      ? Math.round((((8_000_000 * width * height) / (1920 * 1080)) * fps) / 30)
      : undefined);
  if (codec === "prores_ks" && request.bitrate !== undefined)
    throw Error(
      "ProRes uses quality/profile control; bitrate override requires an H264 codec",
    );
  const args =
    codec === "prores_ks"
      ? [
          "-c:v",
          codec,
          "-profile:v",
          "4",
          "-qscale:v",
          String(Math.max(1, Math.round(32 * (1 - q / 100)))),
          "-pix_fmt",
          "yuv444p10le",
        ]
      : codec === "libx264"
        ? [
            "-c:v",
            codec,
            "-preset",
            quality === "preview" ? "fast" : "slow",
            ...(bitrate
              ? ["-b:v", String(bitrate)]
              : ["-crf", String(Math.round(51 * (1 - q / 100)))]),
          ]
        : codec === "h264_mf"
          ? [
              "-c:v",
              codec,
              ...(bitrate
                ? ["-rate_control", "u_vbr", "-b:v", String(bitrate)]
                : ["-rate_control", "quality", "-quality", String(q)]),
            ]
          : codec === "libopenh264"
            ? [
                "-c:v",
                codec,
                "-b:v",
                String(bitrate ?? (q >= 85 ? 10_000_000 : q >= 60 ? 6_000_000 : 4_000_000)),
              ]
            : [
                "-c:v",
                codec,
                "-allow_sw",
                "1",
                ...(bitrate ? ["-b:v", String(bitrate)] : ["-q:v", String(q)]),
              ];
  return {
    quality,
    codec,
    encoderQuality: bitrate ? undefined : q,
    bitrate,
    pixelFormat: codec === "prores_ks" ? "yuv444p10le" : "yuv420p",
    container: codec === "prores_ks" ? "mov" : "mp4",
    width,
    height,
    fps,
    args,
  };
}
export async function compositionPreflight(
  doc: CompositionDocument,
  assets: Record<string, string>,
  signal?: AbortSignal,
) {
  const snapshots: Record<
    string,
    {
      sha256: string;
      bytes: number;
      duration?: number;
      fps?: number;
      width?: number;
      height?: number;
      frames?: number;
      hasVideo: boolean;
      hasAudio: boolean;
      colorConversion?: string;
      colorAssumption?: string;
    }
  > = Object.create(null);
  const issues: {
    kind: string;
    assetId?: string;
    shot?: string;
    message: string;
  }[] = [];
  const luts = new Set([
    ...doc.shots.flatMap((s) =>
      s.grade?.lutAssetId ? [s.grade.lutAssetId] : [],
    ),
    ...Object.values(doc.looks ?? {}).flatMap((l) =>
      l.grade?.lutAssetId ? [l.grade.lutAssetId] : [],
    ),
  ]);
  for (const [id, file] of Object.entries(assets)) {
    try {
      const stat = await fs.stat(file),
        sha256 = await fileHash(file);
      if (luts.has(id))
        try {
          if (path.extname(file).toLowerCase() !== ".cube")
            throw Error("LUT 必须为 .cube 项目资产");
          parseCube(await fs.readFile(file, "utf8"));
        } catch (error) {
          issues.push({
            kind: "invalid_lut",
            assetId: id,
            message: String(error),
          });
        }
      const media =
        doc.shots.some((s) => s.assetId === id) ||
        doc.audio.some((a) => a.assetId === id);
      let probe: any = {};
      if (media)
        probe = JSON.parse(
          await runMedia(
            "ffprobe",
            [
              "-v",
              "error",
              "-show_streams",
              "-show_format",
              "-of",
              "json",
              file,
            ],
            { signal },
          ),
        );
      const v = probe.streams?.find((s: any) => s.codec_type === "video"),
        a = probe.streams?.find((s: any) => s.codec_type === "audio"),
        rate = String(v?.avg_frame_rate ?? "0/1")
          .split("/")
          .map(Number);
      snapshots[id] = {
        sha256,
        bytes: stat.size,
        duration:
          Number(v?.duration ?? a?.duration ?? probe.format?.duration) ||
          undefined,
        fps: v ? rate[0] / (rate[1] || 1) : undefined,
        width: v?.width,
        height: v?.height,
        frames: Number(v?.nb_frames) || undefined,
        hasVideo: !!v,
        hasAudio: !!a,
        ...(v
          ? {
              colorConversion: compositionSourceColor(v),
              ...(!v.color_space
                ? {
                    colorAssumption: `Unspecified SDR: limited ${v.height < 720 ? "BT.601 matrix" : "BT.709 matrix"}, BT.709 primaries/transfer`,
                  }
                : {}),
            }
          : {}),
      };
    } catch (error) {
      signal?.throwIfAborted();
      issues.push({
        kind: "unresolved_resource",
        assetId: id,
        message: String(error),
      });
    }
  }
  const shots = doc.shots.map((s, i) => {
    const meta = snapshots[s.assetId],
      map = sourceMap(doc, s),
      count = Math.round(s.end * doc.fps) - Math.round(s.start * doc.fps);
    const sourceFps = meta?.fps ?? doc.fps,
      sourceFrames =
        meta?.frames ??
        (meta?.duration !== undefined
          ? Math.round(meta.duration * sourceFps)
          : undefined);
    const usedTime = (time: number) =>
      sourceFrames === undefined
        ? time
        : Math.max(
            0,
            Math.min(sourceFrames - 1, Math.floor(time * sourceFps + 1e-4)),
          ) / sourceFps;
    let heldFrames = 0,
      srcIn = Infinity,
      srcOut = -Infinity,
      first = 0,
      last = 0;
    for (let f = 0; f < count; f++) {
      const t =
          (Math.round(s.start * doc.fps) + f) / doc.fps -
          s.start +
          (s.offset ?? 0),
        source = interpolate(map, t);
      srcIn = Math.min(srcIn, source);
      srcOut = Math.max(srcOut, source);
      if (f === 0) first = source;
      last = source;
      if (
        sourceFrames !== undefined &&
        Math.floor(source * sourceFps + 1e-4) >= sourceFrames
      )
        heldFrames++;
    }
    if (!count) {
      srcIn = s.srcIn;
      srcOut = s.srcIn;
    }
    const id = s.id ?? String(i);
    if (!meta?.hasVideo)
      issues.push({
        kind: "missing_video",
        assetId: s.assetId,
        shot: id,
        message: `合成第 ${i + 1} 个镜头（素材 ${s.assetId}）无法解码视频帧：来源没有视频流`,
      });
    if (heldFrames)
      issues.push({
        kind: "invalid_source_range",
        assetId: s.assetId,
        shot: id,
        message: `${heldFrames} frames exceed source duration; last decoded frame will be held`,
      });
    return {
      shot: id,
      assetId: s.assetId,
      start: s.start,
      end: s.end,
      requestedSrcIn: srcIn,
      requestedSrcOut: srcOut,
      srcIn: usedTime(srcIn),
      srcOut: Math.min(
        meta?.duration ?? Infinity,
        usedTime(srcOut) + (count ? 1 / sourceFps : 0),
      ),
      heldFrames,
      heldFramesBasis: "source_frame_metadata",
      actualSpeed:
        count > 1
          ? Number((((last - first) * doc.fps) / (count - 1)).toPrecision(12))
          : 0,
      effectiveReadSpeed:
        count > 1
          ? Number(
              (
                ((usedTime(last) - usedTime(first)) * doc.fps) /
                (count - 1)
              ).toPrecision(12),
            )
          : 0,
      speedMode: s.timeMap
        ? "timeMap"
        : [
              ...(s.look ? (doc.looks?.[s.look]?.effects ?? []) : []),
              ...(s.effects ?? []),
            ].some((e) => e.kind === "speedRamp")
          ? "speedRamp"
          : "constant",
    };
  });
  doc.audio.forEach((a) => {
    const meta = snapshots[a.assetId];
    if (!meta?.hasAudio)
      issues.push({
        kind: "missing_audio",
        assetId: a.assetId,
        message: "来源没有音频流",
      });
    if (
      meta?.duration !== undefined &&
      ((a.srcIn ?? 0) >= meta.duration || (a.srcOut ?? 0) > meta.duration)
    )
      issues.push({
        kind: "invalid_audio_range",
        assetId: a.assetId,
        message: "音频源范围超过媒体时长",
      });
  });
  return { assets: snapshots, issues, shots };
}
