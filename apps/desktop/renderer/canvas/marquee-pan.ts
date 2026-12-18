import type { Viewport } from '../../../../packages/shared/ipc/types';
import { worldToScreen } from '../../../../packages/shared/domain/geometry';

type Point = { x: number; y: number };
export type Marquee = {
  start: Point;
  anchor: Point;
  original: string[];
  additive: string[];
  pointer: { clientX: number; clientY: number };
  time?: number;
  frame?: number;
};

const ramp = (distance: number) => Math.max(0, 1 - distance / 32) ** 2;

/** Work in CSS pixels. A stationary pointer can become an edge pointer
 * when the dock is resized, so sample the surface again on every paint. */
export function marqueeFrame(
  drag: Marquee,
  viewport: Viewport,
  surface: Pick<DOMRect, 'left' | 'top' | 'right' | 'bottom'>,
  railRight: number,
  elapsed: number,
) {
  const left = Math.min(surface.right, Math.max(surface.left, railRight));
  const x = Math.max(left, Math.min(drag.pointer.clientX, surface.right));
  const y = Math.max(surface.top, Math.min(drag.pointer.clientY, surface.bottom));
  const dx = ramp(x - left) - ramp(surface.right - x);
  const dy = ramp(y - surface.top) - ramp(surface.bottom - y);
  const scale = (720 * Math.min(32, Math.max(0, elapsed))) / (1000 * Math.max(1, Math.hypot(dx, dy)));
  const camera =
    scale && (dx || dy) ? { ...viewport, x: viewport.x + dx * scale, y: viewport.y + dy * scale } : viewport;
  const start = worldToScreen(drag.anchor, camera);
  const point = { x: x - surface.left, y: y - surface.top };
  return {
    camera,
    start,
    point,
    box: {
      x: Math.min(start.x, point.x),
      y: Math.min(start.y, point.y),
      width: Math.abs(start.x - point.x),
      height: Math.abs(start.y - point.y),
    },
  };
}

export function stopMarquee(drag: Marquee) {
  if (drag.frame !== undefined) cancelAnimationFrame(drag.frame);
  drag.frame = undefined;
}
