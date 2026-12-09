import { promises as fs } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import type { MediaAsset } from "../../../../packages/shared/ipc/types";
import { importAsset } from "../media/media";

const MAX_PNG_BYTES = 64 * 1024 ** 2;
const MAX_PIXELS = 100_000_000;
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

/** Persist the pixels captured from the renderer's displayed, paused video. */
export async function persistVisibleFrame(
  asset: MediaAsset,
  input: { time: number; png: Uint8Array },
  assetRoot: string,
): Promise<MediaAsset> {
  const frames = asset.kind === "video" ? { duration: asset.duration, width: asset.width, height: asset.height } : undefined;
  if (
    !frames ||
    !Number.isFinite(frames.duration) ||
    frames.duration! <= 0 ||
    !Number.isSafeInteger(frames.width) ||
    !Number.isSafeInteger(frames.height) ||
    frames.width! <= 0 ||
    frames.height! <= 0 ||
    frames.width! * frames.height! > MAX_PIXELS ||
    !input ||
    typeof input !== "object" ||
    Object.keys(input).some((key) => key !== "time" && key !== "png") ||
    !Number.isFinite(input.time) ||
    input.time < 0 ||
    input.time > frames.duration!
  )
    throw new Error("当前帧来源、视频尺寸或时间无效");
  if (
    !(input.png instanceof Uint8Array) ||
    input.png.byteLength > MAX_PNG_BYTES
  )
    throw new Error("当前帧必须是 PNG 字节，且不能超过 64 MiB");
  // Own a byte snapshot before any await; the caller cannot mutate its backing
  // buffer between signature validation, metadata inspection and full decoding.
  const bytes = Buffer.from(input.png);
  if (
    bytes.length < PNG_SIGNATURE.length ||
    !bytes.subarray(0, 8).equals(PNG_SIGNATURE)
  )
    throw new Error("当前帧不是有效的 PNG 图片");

  const root = await fs.realpath(assetRoot);
  const source = await fs.realpath(asset.path);
  if (!source.startsWith(`${root}${path.sep}`))
    throw new Error("只能保存项目素材目录内的视频当前帧");
  const stat = await fs.stat(source);
  if (!stat.isFile() || stat.size <= 0 || stat.size > 4 * 1024 ** 3)
    throw new Error("源视频为空、不是文件，或超过 4GB 限制");

  const options = { limitInputPixels: MAX_PIXELS, failOn: "warning" as const };
  const metadata = await sharp(bytes, options).metadata();
  if (metadata.format !== "png" || (metadata.pages ?? 1) !== 1)
    throw new Error("当前帧必须是单帧 PNG 图片");
  const matchesDimensions =
    (metadata.width === frames.width && metadata.height === frames.height) ||
    (metadata.width === frames.height && metadata.height === frames.width);
  if (!matchesDimensions)
    throw new Error("当前帧尺寸与来源视频不符，请重新打开预览");

  const temporary = await fs.mkdtemp(path.join(root, ".visible-frame-"));
  try {
    const output = path.join(temporary, "visible-frame.png");
    // Full decoding catches damaged IDAT data; re-encoding strips untrusted
    // EXIF/XMP/profiles without asking FFmpeg to seek to a neighboring frame.
    await sharp(bytes, options).png().toFile(output);
    const result = await importAsset(output, root, "edit", asset.id);
    return {
      ...result,
      name: `${path.parse(path.basename(asset.name)).name}-当前帧.png`,
    };
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
}
