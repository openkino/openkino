import sharp from 'sharp';
import { setImmediate as yieldTurn } from 'node:timers/promises';
import { cutoutStrokesSchema, type CutoutStroke } from '../../../../packages/shared/media/image-cutout';

/** Replay ordered keep/remove strokes against the immutable native soft mask. */
export async function paintCutoutMask(mask: Buffer, input: CutoutStroke[], signal?: AbortSignal) {
  const strokes = cutoutStrokesSchema.parse(input);
  signal?.throwIfAborted();
  const image = sharp(mask, { limitInputPixels: 24_000_000, failOn: 'warning' });
  const metadata = await image.metadata();
  if (
    metadata.format !== 'png' ||
    metadata.channels !== 1 ||
    !metadata.width ||
    !metadata.height ||
    (metadata.pages ?? 1) !== 1
  )
    throw Error('抠图原始蒙版无效');
  const width = metadata.width,
    height = metadata.height;
  const alpha = await image.extractChannel(0).raw().toBuffer();
  let processedPixels = 0;
  for (const stroke of strokes) {
    signal?.throwIfAborted();
    const points = stroke.points.map(p => ({ x: (p.x * width) / 1000, y: (p.y * height) / 1000 }));
    const diameter = (stroke.size * Math.min(width, height)) / 1000;
    const sigma = (diameter * (1 - stroke.hardness)) / 6;
    const padding = diameter / 2 + (sigma >= 0.3 ? Math.ceil(3 * sigma) : 0) + 2;
    const left = Math.max(0, Math.floor(Math.min(...points.map(p => p.x)) - padding));
    const top = Math.max(0, Math.floor(Math.min(...points.map(p => p.y)) - padding));
    const right = Math.min(width, Math.ceil(Math.max(...points.map(p => p.x)) + padding));
    const bottom = Math.min(height, Math.ceil(Math.max(...points.map(p => p.y)) + padding));
    const w = right - left,
      h = bottom - top;
    processedPixels += w * h;
    if (processedPixels > 256_000_000) throw Error('蒙版修正面积超过本次处理预算，请减少笔画或缩小图片');
    const shape =
      points.length === 1
        ? `<circle cx="${points[0].x - left}" cy="${points[0].y - top}" r="${diameter / 2}" fill="white"/>`
        : `<path d="${points.map((p, i) => `${i ? 'L' : 'M'}${p.x - left} ${p.y - top}`).join(' ')}" fill="none" stroke="white" stroke-width="${diameter}" stroke-linecap="round" stroke-linejoin="round"/>`;
    let coverage = sharp(
      Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="black"/>${shape}</svg>`,
      ),
    );
    if (sigma >= 0.3) coverage = coverage.blur(sigma);
    const brush = await coverage.extractChannel(0).raw().toBuffer();
    for (let y = 0; y < h; y++) {
      if (y % 32 === 0) {
        signal?.throwIfAborted();
        await yieldTurn();
      }
      for (let x = 0; x < w; x++) {
        const i = (top + y) * width + left + x,
          amount = brush[y * w + x] / 255;
        alpha[i] = Math.round(stroke.mode === 'keep' ? alpha[i] + (255 - alpha[i]) * amount : alpha[i] * (1 - amount));
      }
    }
  }
  signal?.throwIfAborted();
  const result = await sharp(alpha, { raw: { width, height, channels: 1 } })
    .toColourspace('b-w')
    .png()
    .toBuffer();
  signal?.throwIfAborted();
  return result;
}
