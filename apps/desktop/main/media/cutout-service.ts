import { NativeCutout, type ForegroundMask } from './native-cutout';
import { compositeCutout } from './cutout-composite';
import { paintCutoutMask } from './cutout-mask';
import {
  cutoutEditSchema,
  patchCutoutStrokes,
  type CutoutEdit,
  type CutoutLayer,
} from '../../../../packages/shared/media/image-cutout';
const nativeLane = new NativeCutout();

export class CutoutService {
  constructor(private native: Pick<NativeCutout, 'generate'> = nativeLane) {}

  async render(
    source: Buffer,
    edit: CutoutEdit,
    previous?: { layer: CutoutLayer; mask: Buffer },
    signal?: AbortSignal,
  ) {
    const request = cutoutEditSchema.parse(edit);
    if (request.previewId) throw Error('请通过共享编辑服务采用预览');
    const strokes = request.strokeActions
      ? patchCutoutStrokes(previous?.layer.strokes ?? [], request.strokeActions)
      : (request.strokes ?? previous?.layer.strokes ?? []);
    signal?.throwIfAborted();
    const reuse =
      previous &&
      (!request.instances ||
        (request.instances.length === previous.layer.selected.length &&
          request.instances.every(id => previous.layer.selected.includes(id))));
    const inference: Pick<ForegroundMask, 'method' | 'mask' | 'instances' | 'selected'> = reuse
      ? {
          method: previous.layer.method,
          mask: previous.mask,
          instances: previous.layer.instances,
          selected: previous.layer.selected,
        }
      : await this.native.generate(source, request.instances, signal);
    const refinement = {
      edgeShift: 0,
      feather: 0,
      decontaminate: 0,
      ...(!previous ? { preserveTexture: true } : {}),
      ...previous?.layer.refinement,
      ...request.refinement,
    };
    const paintedMask = await paintCutoutMask(inference.mask, strokes, signal);
    const result = await compositeCutout(source, paintedMask, refinement, signal);
    return {
      ...result,
      originalMask: inference.mask,
      reusedMask: Boolean(reuse),
      layer: {
        version: 1 as const,
        method: inference.method,
        instances: inference.instances,
        selected: inference.selected,
        strokes,
        refinement,
      },
    };
  }
}
