import sharp from 'sharp';
import { setImmediate as yieldTurn } from 'node:timers/promises';

export interface CutoutRefinement {
  /** Pixels in the oriented, full-resolution image. Negative shrinks. */
  edgeShift?: number;
  feather?: number;
  /** Optional foreground colour propagation, limited to the outer edge. */
  decontaminate?: number;
  /** Conservative soft-edge colour blending; absent keeps legacy pixels reproducible. */
  preserveTexture?: boolean;
}

const MAX_PIXELS = 24_000_000;

/** Separable sliding-window grayscale min/max; soft alpha is never thresholded. */
async function shiftAlpha(input: Buffer, width: number, height: number, shift: number, signal?: AbortSignal) {
  if (shift === 0) return input;
  const radius = Math.abs(shift),
    grow = shift > 0;
  const horizontal = Buffer.alloc(input.length),
    output = Buffer.alloc(input.length);
  const queue = new Int32Array(Math.max(width, height));
  for (const vertical of [false, true]) {
    const src = vertical ? horizontal : input,
      dst = vertical ? output : horizontal;
    const lines = vertical ? width : height,
      length = vertical ? height : width;
    for (let line = 0; line < lines; line++) {
      if (line % 32 === 0) {
        signal?.throwIfAborted();
        await yieldTurn();
      }
      const offset = (point: number) => (vertical ? point * width + line : line * width + point);
      let head = 0,
        tail = 0,
        next = 0;
      for (let point = 0; point < length; point++) {
        while (next <= Math.min(length - 1, point + radius)) {
          const value = src[offset(next)];
          while (tail > head && (grow ? src[offset(queue[tail - 1])] <= value : src[offset(queue[tail - 1])] >= value))
            tail--;
          queue[tail++] = next++;
        }
        while (queue[head] < point - radius) head++;
        dst[offset(point)] = src[offset(queue[head])];
      }
    }
  }
  return output;
}

function settings(input: CutoutRefinement) {
  const { edgeShift = 0, feather = 0, decontaminate = 0, preserveTexture = false } = input;
  if (
    !Number.isInteger(edgeShift) ||
    Math.abs(edgeShift) > 8 ||
    !Number.isFinite(feather) ||
    feather < 0 ||
    feather > 8 ||
    !Number.isFinite(decontaminate) ||
    decontaminate < 0 ||
    decontaminate > 1 ||
    typeof preserveTexture !== 'boolean'
  ) {
    throw Error('抠图边缘参数无效');
  }
  return { edgeShift, feather, decontaminate, preserveTexture };
}

/** Pure pixel processing: neither writes files nor mutates the supplied buffers. */
export async function compositeCutout(
  source: Buffer,
  mask: Buffer,
  options: CutoutRefinement = {},
  signal?: AbortSignal,
) {
  const config = settings(options);
  const check = () => signal?.throwIfAborted();
  check();
  const image = sharp(source, { limitInputPixels: MAX_PIXELS, failOn: 'warning' });
  const maskImage = sharp(mask, { limitInputPixels: MAX_PIXELS, failOn: 'warning' });
  const [metadata, maskMetadata] = await Promise.all([image.metadata(), maskImage.metadata()]);
  // The native helper produces a single grayscale PNG, never a colour/layered mask.
  if (
    maskMetadata.format !== 'png' ||
    maskMetadata.channels !== 1 ||
    (maskMetadata.pages ?? 1) !== 1 ||
    (metadata.pages ?? 1) !== 1
  )
    throw Error('抠图输入或蒙版格式无效');
  check();
  const { data: rgba, info } = await image
    .autoOrient()
    .toColourspace('srgb')
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (info.width !== maskMetadata.width || info.height !== maskMetadata.height || info.channels !== 4)
    throw Error('抠图蒙版与图片方向或尺寸不一致');
  const rawMask = await maskImage.extractChannel(0).raw().toBuffer();
  let alpha = await shiftAlpha(rawMask, info.width, info.height, config.edgeShift, signal);
  if (config.feather > 0)
    alpha = await sharp(alpha, { raw: { width: info.width, height: info.height, channels: 1 } })
      .blur(Math.max(0.3, config.feather))
      .extractChannel(0)
      .raw()
      .toBuffer();
  check();
  // Optional correction for background-coloured fringes. Search only a narrow
  // band for an opaque foreground sample; isolated fine strands are left alone.
  // Read from the original buffer so scan order cannot change the result.
  const clean = config.decontaminate > 0 ? await shiftAlpha(alpha, info.width, info.height, -3, signal) : undefined;
  const original = clean ? Buffer.from(rgba) : undefined;
  const directions = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
    [1, 1],
    [1, -1],
    [-1, 1],
    [-1, -1],
  ];
  for (let y = 0; y < info.height; y++) {
    if (y % 32 === 0) {
      check();
      await yieldTurn();
    }
    for (let x = 0; x < info.width; x++) {
      const i = y * info.width + x,
        offset = i * 4;
      if (clean && original && config.preserveTexture && alpha[i] > 0 && alpha[i] < 250 && original[offset + 3] > 0) {
        // Blend several directions instead of copying one pixel along a ray.
        // Keep opaque texture untouched and taper colour replacement with alpha.
        const colour = [0, 0, 0];
        let weights = 0;
        for (const [dx, dy] of directions)
          for (let radius = 1; radius <= 12; radius++) {
            const sx = x + dx * radius,
              sy = y + dy * radius;
            if (sx < 0 || sy < 0 || sx >= info.width || sy >= info.height) break;
            const candidate = sy * info.width + sx;
            if (clean[candidate] < 250 || original[candidate * 4 + 3] !== 255) continue;
            const weight = 1 / ((dx * dx + dy * dy) * radius * radius);
            weights += weight;
            for (let c = 0; c < 3; c++) colour[c] += original[candidate * 4 + c] * weight;
            break;
          }
        const amount = config.decontaminate * (1 - alpha[i] / 255) ** 2;
        if (weights)
          for (let c = 0; c < 3; c++)
            rgba[offset + c] = Math.round(original[offset + c] * (1 - amount) + (colour[c] / weights) * amount);
      } else if (
        clean &&
        original &&
        !config.preserveTexture &&
        alpha[i] > 0 &&
        clean[i] < 250 &&
        original[offset + 3] > 0
      ) {
        let nearest = -1,
          distance = Infinity;
        for (let radius = 1; radius <= 12 && radius * radius < distance; radius++) {
          for (const [dx, dy] of directions) {
            const sx = x + dx * radius,
              sy = y + dy * radius;
            if (sx < 0 || sy < 0 || sx >= info.width || sy >= info.height) continue;
            const candidate = sy * info.width + sx,
              d = (dx * dx + dy * dy) * radius * radius;
            if (clean[candidate] >= 250 && original[candidate * 4 + 3] === 255 && d < distance) {
              nearest = candidate;
              distance = d;
            }
          }
        }
        if (nearest >= 0)
          for (let channel = 0; channel < 3; channel++) {
            rgba[offset + channel] = Math.round(
              original[offset + channel] * (1 - config.decontaminate) +
                original[nearest * 4 + channel] * config.decontaminate,
            );
          }
      }
      rgba[offset + 3] = Math.round((rgba[offset + 3] * alpha[i]) / 255);
    }
  }
  check();
  const png = await sharp(rgba, { raw: { width: info.width, height: info.height, channels: 4 } })
    .png()
    .toBuffer();
  check();
  return { png, width: info.width, height: info.height };
}
