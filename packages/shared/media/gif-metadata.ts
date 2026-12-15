// Reused from the shipped editor's file-copy-progress module (getGifMetadataFromBytes).
// Native media.read-info intentionally treats GIF as an image; imports read its timing separately.
export function getGifMetadataFromBytes(data: Uint8Array) {
  let totalDelayMs = 0;
  let frameCount = 0;
  for (let i = 0; i < data.length - 6; i++) {
    if (data[i] === 33 && data[i + 1] === 249 && data[i + 2] === 4) {
      const delayCentiseconds = data[i + 4] | (data[i + 5] << 8);
      const effectiveDelay = delayCentiseconds === 0 ? 10 : delayCentiseconds;
      totalDelayMs += effectiveDelay * 10;
      frameCount += 1;
      i += 7;
    }
  }
  const durationInSeconds = totalDelayMs / 1e3;
  const fps = frameCount > 0 && durationInSeconds > 0 ? frameCount / durationInSeconds : null;
  return { durationInSeconds, frameCount, fps };
}
