import type { Bounds } from '../../../../packages/shared/domain/geometry';
import { FrameUpdate } from './frame-update';

/** Pointer paint stays outside React's media-node tree; only membership changes
 * require a selection update. Keep the latest rectangle once per paint. */
export class MarqueePreview {
  private element?: HTMLDivElement;

  private frame: FrameUpdate<Bounds>;

  constructor(
    host: () => HTMLElement | null,
    request?: (callback: FrameRequestCallback) => number,
    cancel?: (id: number) => void,
  ) {
    this.frame = new FrameUpdate(
      rect => {
        const parent = host();
        if (!parent) return;
        if (!this.element) {
          this.element = document.createElement('div');
          this.element.className = 'selection-box';
          parent.append(this.element);
        }
        Object.assign(this.element.style, {
          left: `${rect.x}px`,
          top: `${rect.y}px`,
          width: `${rect.width}px`,
          height: `${rect.height}px`,
        });
      },
      request,
      cancel,
    );
  }

  schedule(rect: Bounds) {
    this.frame.schedule(rect);
  }

  paint(rect: Bounds) {
    this.frame.schedule(rect);
    this.frame.flush();
  }

  clear() {
    this.frame.cancel();
    this.element?.remove();
    this.element = undefined;
  }
}
