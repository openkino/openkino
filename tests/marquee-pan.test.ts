import { expect, it } from 'vitest';
import { marqueeFrame, type Marquee } from '../apps/desktop/renderer/canvas/marquee-pan';

const camera = { x: 140, y: -7, zoom: 0.14 };
const surface = { left: 0, top: 46, right: 1127, bottom: 949 };

function drag(clientX: number, clientY = 720): Marquee {
  return {
    start: { x: 280, y: 273 },
    anchor: { x: 1000, y: 2000 },
    pointer: { clientX, clientY },
    original: [],
    additive: [],
  };
}

it('samples dock bounds anew, clamps an outside pointer and reprojects the same world origin', () => {
  const hold = drag(950);
  expect(marqueeFrame(hold, camera, surface, 56, 16).camera).toBe(camera);
  const next = marqueeFrame(hold, camera, { ...surface, right: 920 }, 56, 16);
  expect(next.point).toEqual({ x: 920, y: 674 });
  expect(next.camera.x).toBeCloseTo(128.48);
  expect(next.start.x).toBeCloseTo(268.48);
  expect(next.start.y).toBeCloseTo(273);
});
it('caps a resumed diagonal frame without changing its direction', () => {
  const next = marqueeFrame(drag(-12, 0), camera, surface, 56, 2800);
  expect(next.point).toEqual({ x: 56, y: 0 });
  const dx = next.camera.x - camera.x;
  const dy = next.camera.y - camera.y;
  expect(dx).toBeCloseTo(dy);
  expect(Math.hypot(dx, dy)).toBeCloseTo(23.04);
});
