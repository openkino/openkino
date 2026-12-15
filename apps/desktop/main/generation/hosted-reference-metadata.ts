import sharp from "sharp";
import { referenceDuration } from "../../../../packages/shared/media/reference-duration";
import { referenceVideoInfo } from "../../../../packages/shared/media/reference-video-info";

/** The one place hosted (OpenKino platform) reference billing metadata comes from: the file bytes.
 * Quote and submit both describe references with it, so the server's submit-time re-quote sees the
 * same references the user was quoted for. Stored asset duration/size are used only when the container
 * cannot be parsed (e.g. FLAC, some MP4 layouts), and every path applies that same rule. */
export async function hostedReferenceMetadata(
  bytes: Buffer,
  kind: "image" | "video" | "audio",
  extension: string,
  stored: { duration?: number; width?: number; height?: number },
) {
  if (kind === "image") {
    const metadata = await sharp(bytes, { limitInputPixels: 100_000_000 }).metadata();
    return {
      mimeType: metadata.format === "jpeg" ? "image/jpeg" : "image/" + metadata.format,
      sizeBytes: bytes.length,
      width: metadata.width,
      height: metadata.height,
    };
  }
  const mimeType =
    kind === "video"
      ? extension === ".mov"
        ? "video/quicktime"
        : extension === ".webm"
          ? "video/webm"
          : "video/mp4"
      : extension === ".wav"
        ? "audio/wav"
        : extension === ".ogg"
          ? "audio/ogg"
          : extension === ".m4a" || extension === ".aac"
            ? "audio/mp4"
            : "audio/mpeg";
  const buffer = Uint8Array.from(bytes).buffer;
  const duration = referenceDuration(buffer, mimeType) ?? stored.duration;
  if (kind === "audio") return { mimeType, sizeBytes: bytes.length, duration };
  const video = referenceVideoInfo(buffer);
  return {
    mimeType,
    sizeBytes: bytes.length,
    duration,
    fps: video?.fps,
    frameCount: video?.frameCount,
    width: video?.width ?? stored.width,
    height: video?.height ?? stored.height,
  };
}
