import { promises as fs } from "node:fs";
import path from "node:path";
import { probe } from "../media/media";
import type { FalLocalFileReference } from "../../../../packages/shared/models/fal-models";
import { videoUpscalePlan } from "../../../../packages/shared/media/video-upscale";

export async function prepareFalUpscaleReference(file: string, resolution: string, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const mime = ({ ".mp4": "video/mp4", ".mov": "video/quicktime" } as const)[path.extname(file).toLowerCase() as ".mp4" | ".mov"];
  const stat = await fs.stat(file, { bigint: true });
  const size = Number(stat.size);
  if (!mime || !stat.isFile() || !size || size > 200_000_000)
    throw new Error("视频超分当前支持不超过 200 MB 的 MP4/MOV。");
  const meta = await probe(file, signal);
  signal?.throwIfAborted();
  videoUpscalePlan(meta, resolution);
  const dataUri: FalLocalFileReference = {
    type: "fal-local-file", path: file, mimeType: mime, size,
    dev: stat.dev, ino: stat.ino, mtimeMs: Number(stat.mtimeMs),
    split: () => { throw new Error("视频不能作为图片引用"); },
  };
  return { dataUri, width: meta.width, height: meta.height, duration: meta.duration };
}

/** Whole-file audio for generic fal audio endpoints (stem separation, voice
 * changer): any duration; the provider decides what it accepts. */
export async function prepareFalAudioInput(file: string, size: number, signal?: AbortSignal) {
  const mimeType = ({ ".mp3": "audio/mpeg", ".wav": "audio/wav" } as const)[path.extname(file).toLowerCase() as ".mp3" | ".wav"];
  if (!mimeType) throw new Error("连入 fal 音频端点的音频须为 MP3/WAV");
  const meta = await probe(file, signal);
  if (!meta.audio || meta.width) throw new Error("音频引用不是有效的纯音频文件");
  const stat = await fs.stat(file, { bigint: true });
  const actualSize = Number(stat.size);
  if (!stat.isFile() || !actualSize || actualSize !== size) throw new Error("参考媒体已变化，请重新选择后生成");
  const source: FalLocalFileReference = {
    type: "fal-local-file", path: file, mimeType, size: actualSize,
    dev: stat.dev, ino: stat.ino, mtimeMs: Number(stat.mtimeMs),
    split: () => { throw new Error("音频不能作为图片参考"); },
  };
  return source;
}

/** Local validation only; no transcoding or hidden uploads. The transport
 * uploads references separately before submitting the URL-only queue payload. */
export async function prepareFalTimedReference(
  file: string,
  kind: "video" | "audio",
  size: number,
  seedance2 = false,
  signal?: AbortSignal,
  passthrough = false,
) {
  const ext = path.extname(file).toLowerCase();
  const passthroughMime = passthrough ? (kind === "video"
    ? { ".webm": "video/webm", ".mkv": "video/x-matroska", ".m4v": "video/mp4", ".avi": "video/x-msvideo" }
    : { ".m4a": "audio/mp4", ".aac": "audio/aac", ".ogg": "audio/ogg", ".flac": "audio/flac", ".aiff": "audio/aiff" }) as Record<string, string> : {};
  const mime = passthroughMime[ext] ?? (
    kind === "video"
      ? (
          { ".mp4": "video/mp4", ".mov": "video/quicktime" } as Record<
            string,
            string
          >
        )[ext]
      : (
          { ".mp3": "audio/mpeg", ".wav": "audio/wav" } as Record<
            string,
            string
          >
        )[ext]);
  if (!mime) throw new Error("全能参考视频须为 MP4/MOV，音频须为 MP3/WAV");
  if (!passthrough && size > (kind === "video" ? 200 : 15) * 1_000_000)
    throw new Error("全能参考媒体超过单文件大小限制");
  const meta = await probe(file, signal);
  if (!passthrough && (
    !meta.duration ||
    meta.duration < (seedance2 ? (kind === "video" ? 2 : 0.001) : 1.8) ||
    meta.duration > (seedance2 ? 15 : 30.2)
  ))
    throw new Error("全能参考视频或音频时长须为 1.8–30.2 秒");
  if (kind === "video" && !passthrough) {
    const { width = 0, height = 0, fps = 0 } = meta;
    if (
      seedance2 &&
      (width * height < 640 * 640 || width * height > 834 * 1112)
    )
      throw new Error(
        "Seedance 2.0 参考视频分辨率须介于约 480p 和 720p（640×640 至 834×1112 像素面积）",
      );
    if (
      width < 300 ||
      height < 300 ||
      width > 6000 ||
      height > 6000 ||
      width / height < 0.4 ||
      width / height > 2.5 ||
      fps < 24 ||
      fps > 60
    )
      throw new Error("参考视频须为 300–6000 像素、比例 0.4–2.5、24–60 FPS");
  } else if (!passthrough && (!meta.audio || meta.width))
    throw new Error("音频引用不是有效的纯音频文件");
  const stat = await fs.stat(file, { bigint: true });
  const actualSize = Number(stat.size);
  if (!stat.isFile() || !actualSize || actualSize !== size)
    throw new Error("参考媒体已变化，请重新选择后生成");
  const source: FalLocalFileReference = {
    type: "fal-local-file",
    path: file,
    mimeType: mime as FalLocalFileReference["mimeType"],
    size: actualSize,
    dev: stat.dev,
    ino: stat.ino,
    mtimeMs: Number(stat.mtimeMs),
    split: () => {
      throw new Error("视频或音频不能作为图片参考");
    },
  };
  return { dataUri: source, duration: meta.duration };
}
