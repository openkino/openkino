import { imageTransformSchema } from './image-editing';
import { mapDoodleFrame, multiplyDoodleMatrix, type DoodleMark, type DoodleMatrix } from './image-doodle';
import type { NativeAPI } from '../ipc/types';

export type ImageLayerEdit = Parameters<NativeAPI['editImage']>[0];
export const preservesDoodleLayer = (operation: string) =>
  ['crop', 'resize', 'split', 'transform', 'convert'].includes(operation);

/** Original SVG units -> output SVG units. Control points are never clipped. */
export function imageLayerEditMatrix(
  input: ImageLayerEdit,
  old: { width: number; height: number },
  next: { width: number; height: number },
  index = 0,
): DoodleMatrix {
  let pixels: DoodleMatrix = [1, 0, 0, 1, 0, 0];
  if (input.operation === 'crop') pixels = [1, 0, 0, 1, -(input.x ?? 0), -(input.y ?? 0)];
  else if (input.operation === 'split') {
    const grid = input.grid ?? 2,
      x = index % grid,
      y = Math.floor(index / grid);
    pixels = [1, 0, 0, 1, -Math.floor((x * old.width) / grid), -Math.floor((y * old.height) / grid)];
  } else if (input.operation === 'resize') pixels = [next.width / old.width, 0, 0, next.height / old.height, 0, 0];
  else if (input.operation === 'transform') {
    const transform = imageTransformSchema.parse({
      rotation: input.rotation,
      flipHorizontal: input.flipHorizontal,
      flipVertical: input.flipVertical,
    });
    if (transform.rotation === 90) pixels = [0, 1, -1, 0, old.height, 0];
    else if (transform.rotation === 180) pixels = [-1, 0, 0, -1, old.width, old.height];
    else if (transform.rotation === 270) pixels = [0, -1, 1, 0, 0, old.width];
    if (transform.flipHorizontal) pixels = multiplyDoodleMatrix([-1, 0, 0, 1, next.width, 0], pixels);
    if (transform.flipVertical) pixels = multiplyDoodleMatrix([1, 0, 0, -1, 0, next.height], pixels);
  }
  const scale = old.width / next.width;
  return [
    pixels[0] * scale,
    pixels[1] * scale,
    pixels[2] * scale,
    pixels[3] * scale,
    (pixels[4] * 1000) / next.width,
    (pixels[5] * 1000) / next.width,
  ];
}

export function mapImageLayerMarks(
  marks: readonly DoodleMark[],
  input: ImageLayerEdit,
  old: { width: number; height: number },
  next: { width: number; height: number },
  index = 0,
) {
  const matrix = imageLayerEditMatrix(input, old, next, index);
  return marks.map(mark => mapDoodleFrame(mark, matrix, old.height / old.width, next.height / next.width));
}
