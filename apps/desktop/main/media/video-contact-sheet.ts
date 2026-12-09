import sharp, { type OverlayOptions } from "sharp";
import type { CanvasVideoPreview } from "../canvas/canvas-video-preview";

/** Only numeric labels enter SVG. Source names/canvas text never become markup. */
export async function videoContactSheet(
  frames: CanvasVideoPreview["frames"],
  signal?: AbortSignal,
) {
  if (!frames.length || frames.length > 12) throw new Error("视频概览帧数无效");
  const columns = Math.min(4, frames.length),
    rows = Math.ceil(frames.length / columns);
  const overlays: OverlayOptions[] = [];
  for (const [index, frame] of frames.entries()) {
    signal?.throwIfAborted();
    const left = (index % columns) * 320,
      top = Math.floor(index / columns) * 216;
    const thumbnail = await sharp(Buffer.from(frame.data, "base64"), {
      limitInputPixels: 1024 ** 2,
    })
      .resize(304, 176, { fit: "contain", background: "#16191e" })
      .jpeg({ quality: 82 })
      .toBuffer();
    overlays.push({ input: thumbnail, left: left + 8, top: top + 8 });
    overlays.push({
      input: Buffer.from(
        `<svg width="304" height="24"><text x="4" y="18" fill="#f5f5f5" font-family="sans-serif" font-size="14">${index + 1} · ${frame.actualTime.toFixed(3)} s</text></svg>`,
      ),
      left: left + 8,
      top: top + 184,
    });
  }
  const data = await sharp({
    create: {
      width: columns * 320,
      height: rows * 216,
      channels: 3,
      background: "#16191e",
    },
  })
    .composite(overlays)
    .jpeg({ quality: 85 })
    .toBuffer();
  signal?.throwIfAborted();
  return {
    mimeType: "image/jpeg" as const,
    data: data.toString("base64"),
    width: columns * 320,
    height: rows * 216,
  };
}
