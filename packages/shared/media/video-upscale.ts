import type { MediaAsset } from "../ipc/types";

export const FAL_VIDEO_UPSCALE_MODEL = "topaz/upscale/video/precision";
export const VIDEO_UPSCALE_RESOLUTIONS = ["720p", "1080p", "2K", "4K"] as const;

/** Fit inside the chosen landscape/portrait frame without changing aspect ratio. */
export function videoUpscalePlan(
  source: Pick<MediaAsset, "width" | "height" | "duration">,
  resolution: string,
) {
  const { width = 0, height = 0, duration = 0 } = source;
  if (![width, height, duration].every(Number.isFinite) || width <= 0 || height <= 0 || duration <= 0 || duration > 300)
    throw new Error("视频超分需要有效尺寸和时长，最长 5 分钟。");
  const size = ({ "720p": [1280, 720], "1080p": [1920, 1080], "2K": [2560, 1440], "4K": [3840, 2160] } as Record<string, number[]>)[resolution];
  if (!size) throw new Error("请选择 720p、1080p、2K 或 4K。");
  const [long, short] = size;
  const factor = Math.min(long / Math.max(width, height), short / Math.min(width, height));
  if (factor <= 1) throw new Error("原视频已达到或超过此尺寸，请选择更高分辨率。");
  if (factor > 4) throw new Error("此接口最多放大 4 倍，请选择较低分辨率。");
  return { factor, width: Math.round(width * factor / 2) * 2, height: Math.round(height * factor / 2) * 2, duration };
}
