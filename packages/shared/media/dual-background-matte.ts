/** Recover straight RGBA from matching opaque RGB captures on black and white. */
export function dualBackgroundMatte(black: Uint8Array, white: Uint8Array): Uint8Array {
  if (black.length !== white.length || black.length % 3) throw new Error('黑白截图的 RGB 尺寸不一致');
  const rgba = new Uint8Array((black.length / 3) * 4);
  const clamp = (value: number) => Math.max(0, Math.min(255, Math.round(value)));
  for (let source = 0, target = 0; source < black.length; source += 3, target += 4) {
    // All channels encode the same alpha; averaging reduces 8-bit rounding noise
    // without the systematic low-alpha bias of choosing the maximum difference.
    const difference =
      (white[source] - black[source] + white[source + 1] - black[source + 1] + white[source + 2] - black[source + 2]) /
      3;
    const alpha = Math.max(0, Math.min(1, 1 - difference / 255));
    rgba[target + 3] = clamp(alpha * 255);
    for (let channel = 0; channel < 3; channel++)
      rgba[target + channel] = alpha ? clamp(black[source + channel] / alpha) : 0;
  }
  return rgba;
}
