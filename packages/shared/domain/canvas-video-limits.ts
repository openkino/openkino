/** Bounded native decoding limits shared by Canvas readers and annotation. */
export const CANVAS_VIDEO_LIMITS = {
  imagePixels: 100_000_000,
  videoBytes: 4 * 1024 ** 3,
  videoSeconds: 1800,
} as const;
