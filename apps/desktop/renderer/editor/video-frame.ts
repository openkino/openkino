export interface VisibleFrame {
  time: number;
  png: Uint8Array;
}

/** Snapshot the pixels currently displayed, not the next frame after an FFmpeg seek. */
export async function captureDisplayedFrame(
  video: HTMLVideoElement | null,
): Promise<VisibleFrame> {
  if (
    !video ||
    video.readyState < 2 ||
    video.seeking ||
    !Number.isFinite(video.currentTime)
  )
    throw new Error("画面还未准备好，请等待视频定位完成后再提取。");
  const { videoWidth: width, videoHeight: height, currentTime: time } = video;
  if (
    !width ||
    !height ||
    width > 16384 ||
    height > 16384 ||
    width * height > 32_000_000
  )
    throw new Error("当前视频画面尺寸超出抽帧限制。");
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  try {
    const context = canvas.getContext("2d");
    if (!context) throw new Error("无法读取当前画面。");
    context.drawImage(video, 0, 0, width, height);
    const blob = await new Promise<Blob>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error("当前帧编码超时，请重试。")),
        20_000,
      );
      try {
        canvas.toBlob((value) => {
          clearTimeout(timer);
          value ? resolve(value) : reject(new Error("当前帧编码失败。"));
        }, "image/png");
      } catch {
        clearTimeout(timer);
        reject(new Error("当前视频不允许读取像素，请重新导入本地素材。"));
      }
    });
    if (!blob.size || blob.size > 64 * 1024 * 1024)
      throw new Error("当前帧为空或超过 64 MiB 限制。");
    return { time, png: new Uint8Array(await blob.arrayBuffer()) };
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}
