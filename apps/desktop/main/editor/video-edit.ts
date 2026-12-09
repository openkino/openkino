import { promises as fs } from "node:fs";
import path from "node:path";
import type { MediaAsset } from "../../../../packages/shared/ipc/types";
import { MIN_VIDEO_CLIP_SECONDS } from "../../../../packages/shared/media/media-edits";
import { importAsset, runMedia, h264EncoderArgs } from "../media/media";

// The editor only accepts owned video files, never a playlist or a URL that can
// make FFmpeg fetch another local/remote resource while inspecting its contents.
const localVideoInput = [
  "-protocol_whitelist",
  "file",
  "-format_whitelist",
  "mov,matroska,webm",
];

export async function extractVideoAudio(
  asset: MediaAsset,
  assetRoot: string,
): Promise<MediaAsset> {
  if (asset.kind !== "video") throw new Error("请选择视频素材");
  const root = await fs.realpath(assetRoot);
  const source = await fs.realpath(asset.path);
  if (!source.startsWith(`${root}${path.sep}`))
    throw new Error("只能提取项目素材目录内的视频");
  const metadata = JSON.parse(
    await runMedia("ffprobe", [
      "-v",
      "error",
      ...localVideoInput,
      "-show_streams",
      "-of",
      "json",
      source,
    ]),
  );
  if (
    !metadata.streams?.some(
      (stream: { codec_type: string }) => stream.codec_type === "audio",
    )
  )
    throw new Error("这个视频没有音轨，无法提取音频。");
  const temporary = await fs.mkdtemp(path.join(root, ".video-audio-"));
  try {
    const output = path.join(temporary, "audio.wav");
    await runMedia("ffmpeg", [
      "-v",
      "error",
      "-nostdin",
      ...localVideoInput,
      "-i",
      source,
      "-map",
      "0:a:0",
      "-vn",
      "-map_metadata",
      "-1",
      "-c:a",
      "pcm_s16le",
      "-y",
      output,
    ]);
    return {
      ...(await importAsset(output, root, "edit", asset.id)),
      name: `${path.parse(path.basename(asset.name)).name}-音轨.wav`,
    };
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
}

export async function trimVideoAsset(
  asset: MediaAsset,
  input: { in: number; out: number },
  assetRoot: string,
): Promise<MediaAsset> {
  if (
    !asset ||
    asset.kind !== "video" ||
    !input ||
    typeof input !== "object" ||
    Object.keys(input).some((key) => key !== "in" && key !== "out") ||
    !Number.isFinite(input.in) ||
    !Number.isFinite(input.out) ||
    input.in < 0 ||
    input.out - input.in < MIN_VIDEO_CLIP_SECONDS - 1e-9 ||
    !Number.isFinite(asset.duration) ||
    input.out > asset.duration!
  )
    throw new Error(
      `裁切范围无效：起点不能小于 0，终点不能超过视频时长，至少保留 ${MIN_VIDEO_CLIP_SECONDS} 秒`,
    );

  const root = await fs.realpath(assetRoot);
  const source = await fs.realpath(asset.path);
  if (!source.startsWith(`${root}${path.sep}`))
    throw new Error("只能裁切项目素材目录内的视频");
  const stat = await fs.stat(source);
  if (!stat.isFile() || !stat.size || stat.size > 4 * 1024 ** 3)
    throw new Error("源视频为空、不是文件，或超过 4GB 限制");

  const metadata = JSON.parse(
    await runMedia("ffprobe", [
      "-v",
      "error",
      ...localVideoInput,
      "-show_streams",
      "-show_format",
      "-of",
      "json",
      source,
    ]),
  );
  const duration = Number(metadata.format?.duration);
  const streams: { codec_type?: string }[] = metadata.streams ?? [];
  if (
    !streams.some((stream) => stream.codec_type === "video") ||
    !Number.isFinite(duration) ||
    input.out > duration
  )
    throw new Error("源视频实际时长与裁切范围不符，请重新导入素材");

  const temporary = await fs.mkdtemp(path.join(root, ".video-trim-"));
  try {
    // Use a fixed temporary filename: the display name is not a filesystem path.
    const output = path.join(temporary, "trimmed-video.mp4");
    await runMedia("ffmpeg", [
      "-v",
      "error",
      "-nostdin",
      ...localVideoInput,
      "-ss",
      String(input.in),
      "-i",
      source,
      "-t",
      String(input.out - input.in),
      "-map",
      "0:v:0",
      "-map",
      "0:a:0?",
      "-map_metadata",
      "-1",
      "-map_chapters",
      "-1",
      "-vf",
      "pad=ceil(iw/2)*2:ceil(ih/2)*2",
      ...await h264EncoderArgs({preset: "fast", crf: 20, pixFmt: "yuv420p"}),
      "-c:a",
      "aac",
      "-movflags",
      "+faststart",
      "-y",
      output,
    ]);
    const result = await importAsset(output, root, "edit", asset.id);
    return {
      ...result,
      name: `${path.parse(path.basename(asset.name)).name}-裁切.mp4`,
    };
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
}
