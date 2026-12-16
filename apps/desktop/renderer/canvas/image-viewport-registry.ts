import type { ImageViewportCommand } from '../../../../packages/shared/media/image-viewport';
import {
  ImageViewportError,
  type ImageViewportSnapshot,
} from '../../../../packages/shared/media/image-viewport-control';

export interface ImageViewportController {
  editorId: string;
  read(): ImageViewportSnapshot;
  execute(command: ImageViewportCommand): ImageViewportSnapshot | Promise<ImageViewportSnapshot>;
  close(signal: AbortSignal): Promise<{ closed: boolean; code?: string; message?: string }>;
}
let controller: ImageViewportController | undefined;
export function registerImageViewportController(value: ImageViewportController): () => void {
  if (controller && controller !== value) throw new ImageViewportError('EDITOR_OCCUPIED', '另一个图片编辑器仍然打开');
  controller = value;
  return () => {
    if (controller === value) controller = undefined;
  };
}
export function currentImageViewportController() {
  return controller;
}
