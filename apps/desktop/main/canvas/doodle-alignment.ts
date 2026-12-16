import sharp from 'sharp';
import {
  alignDoodleMarks,
  doodleActionsSchema,
  doodleElements,
  doodleMarksSchema,
  moveDoodlesIntoFrame,
  patchDoodleMarks,
  validateDoodleFrameSelection,
  validateDoodleSelection,
  type DoodleAlignment,
  type DoodleInkBounds,
  type DoodleMark,
} from '../../../../packages/shared/media/image-doodle';
import type { z } from 'zod';

/** Measure the same SVG/font/stroke renderer used by saved PNGs, without publishing files. */
export async function measureDoodleInk(
  marks: readonly DoodleMark[],
  size: { width: number; height: number },
  signal?: AbortSignal,
): Promise<DoodleInkBounds> {
  const { width, height } = size;
  const pad = Math.ceil(Math.max(20, Math.min(width, height) * 0.1)),
    w = width + pad * 2,
    h = height + pad * 2;
  if (
    !Number.isInteger(width) ||
    !Number.isInteger(height) ||
    width < 1 ||
    height < 1 ||
    w * h > 24_000_000 ||
    w * h * marks.length > 256_000_000
  )
    throw new Error('对齐测量超出图片或选区大小限制，请减少所选标注或图片尺寸');
  const bounds: DoodleInkBounds = {};
  for (const mark of doodleMarksSchema.parse(marks)) {
    signal?.throwIfAborted();
    if (!mark.id) throw new Error('对齐需要稳定标注 ID');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${(-pad / width) * 1000} ${(-pad / width) * 1000} ${(w / width) * 1000} ${(h / width) * 1000}">${doodleElements([mark], height / width)}</svg>`;
    const alpha = await sharp(Buffer.from(svg), { limitInputPixels: 24_000_000 })
      .ensureAlpha()
      .extractChannel(3)
      .raw()
      .toBuffer();
    signal?.throwIfAborted();
    let left = w,
      top = h,
      right = -1,
      bottom = -1;
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++)
        if (alpha[y * w + x]) {
          left = Math.min(left, x);
          right = Math.max(right, x);
          top = Math.min(top, y);
          bottom = Math.max(bottom, y);
        }
    if (right < 0) throw new Error('所选标注没有可见内容，请先修改或删除空标注');
    if (left === 0 || top === 0 || right === w - 1 || bottom === h - 1)
      throw new Error('标注超出可测量范围，请先将其移入图片或缩小文字');
    bounds[mark.id] = {
      x: ((left - pad) / width) * 1000,
      y: ((top - pad) / height) * 1000,
      width: ((right - left + 1) / width) * 1000,
      height: ((bottom - top + 1) / height) * 1000,
    };
  }
  return bounds;
}

export async function alignNativeDoodles(
  marks: readonly DoodleMark[],
  ids: readonly string[],
  alignment: DoodleAlignment,
  size: { width: number; height: number },
  signal?: AbortSignal,
) {
  validateDoodleSelection(marks, ids);
  const bounds = await measureDoodleInk(
    marks.filter(m => m.id && ids.includes(m.id)),
    size,
    signal,
  );
  return alignDoodleMarks(marks, ids, alignment, bounds, size);
}

/** A local conservative viewport follows the complete object, even far outside
 * the image. Only the subsequent Sharp alpha scan determines its actual ink.
 * Touching a measurement edge is an error, never a truncated success.
 */
export async function measureUnclippedDoodleInk(
  marks: readonly DoodleMark[],
  size: { width: number; height: number },
  signal?: AbortSignal,
): Promise<DoodleInkBounds> {
  const { width, height } = size,
    aspect = height / width,
    scale = width / 1000;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1)
    throw Error('移入画幅测量的图片尺寸无效');
  const regions = doodleMarksSchema.parse(marks).map(mark => {
    if (!mark.id) throw Error('移入画幅需要稳定标注 ID');
    if (mark.frame && Math.abs(mark.frame.targetAspect - aspect) > 1e-8)
      throw Error('标注空间与当前画幅不符，请重新读取');
    const localAspect = mark.frame?.aspect ?? aspect,
      xs = mark.points.map(p => p.x),
      ys = mark.points.map(p => p.y * localAspect);
    let left = Math.min(...xs),
      right = Math.max(...xs),
      top = Math.min(...ys),
      bottom = Math.max(...ys);
    if (mark.tool === 'text') {
      // Font fallback and combining glyphs may exceed this estimate. The edge
      // check below then rejects safely rather than trusting guessed metrics.
      const font = mark.width * 5;
      left -= font * 2;
      right += font * (2 * mark.text!.length + 2);
      top -= font * 2;
      bottom += font * 4;
    } else {
      const pad = mark.tool === 'arrow' ? Math.max(12, mark.width * 4) + mark.width : mark.width + 2;
      left -= pad;
      right += pad;
      top -= pad;
      bottom += pad;
    }
    const [a, b, c, d, e, f] = mark.frame?.matrix ?? [1, 0, 0, 1, 0, 0];
    const corners = [
      [left, top],
      [right, top],
      [left, bottom],
      [right, bottom],
    ].map(([x, y]) => ({ x: a * x + c * y + e, y: b * x + d * y + f }));
    const x = Math.floor(Math.min(...corners.map(p => p.x)) * scale) - 2,
      y = Math.floor(Math.min(...corners.map(p => p.y)) * scale) - 2;
    const w = Math.ceil(Math.max(...corners.map(p => p.x)) * scale) + 2 - x,
      h = Math.ceil(Math.max(...corners.map(p => p.y)) * scale) + 2 - y;
    if (![x, y, w, h].every(Number.isSafeInteger) || w < 1 || h < 1 || w * h > 24_000_000)
      throw Error('移入画幅测量超出单画布大小限制，请减少字体或缩小对象');
    return { mark, x, y, w, h };
  });
  if (regions.reduce((pixels, region) => pixels + region.w * region.h, 0) > 256_000_000)
    throw Error('移入画幅测量超出总大小限制，请减少所选标注');
  const bounds: DoodleInkBounds = {};
  for (const { mark, x, y, w, h } of regions) {
    signal?.throwIfAborted();
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${x / scale} ${y / scale} ${w / scale} ${h / scale}">${doodleElements([mark], aspect)}</svg>`;
    const alpha = await sharp(Buffer.from(svg), { limitInputPixels: 24_000_000 })
      .ensureAlpha()
      .extractChannel(3)
      .raw()
      .toBuffer();
    signal?.throwIfAborted();
    let left = w,
      top = h,
      right = -1,
      bottom = -1;
    for (let row = 0; row < h; row++) {
      if (row % 128 === 0) signal?.throwIfAborted();
      for (let column = 0; column < w; column++)
        if (alpha[row * w + column]) {
          left = Math.min(left, column);
          right = Math.max(right, column);
          top = Math.min(top, row);
          bottom = Math.max(bottom, row);
        }
    }
    if (right < 0) throw Error('所选标注没有可见内容，请先修改或删除空标注');
    if (left === 0 || top === 0 || right === w - 1 || bottom === h - 1)
      throw Error('标注碰到测量边界，无法确认完整内容；本次未移动');
    bounds[mark.id!] = {
      x: ((x + left) / width) * 1000,
      y: ((y + top) / height) * 1000,
      width: ((right - left + 1) / width) * 1000,
      height: ((bottom - top + 1) / height) * 1000,
    };
  }
  return bounds;
}

export async function moveNativeDoodlesIntoFrame(
  marks: readonly DoodleMark[],
  ids: readonly string[],
  size: { width: number; height: number },
  signal?: AbortSignal,
) {
  validateDoodleFrameSelection(marks, ids);
  const bounds = await measureUnclippedDoodleInk(
    marks.filter(mark => mark.id && ids.includes(mark.id)),
    size,
    signal,
  );
  return moveDoodlesIntoFrame(marks, ids, bounds, size);
}

export async function applyNativeDoodleActions(
  marks: readonly DoodleMark[],
  actions: z.infer<typeof doodleActionsSchema>,
  size: { width: number; height: number },
  signal?: AbortSignal,
) {
  let next = structuredClone(marks) as DoodleMark[];
  for (const action of doodleActionsSchema.parse(actions)) {
    signal?.throwIfAborted();
    next =
      action.action === 'align'
        ? await alignNativeDoodles(next, action.ids, action.alignment, size, signal)
        : action.action === 'move_into_frame'
          ? await moveNativeDoodlesIntoFrame(next, action.ids, size, signal)
          : patchDoodleMarks(next, [action]);
  }
  return next;
}
