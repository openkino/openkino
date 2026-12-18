import { it, expect, vi, afterEach } from 'vitest';
import presentation from '../scripts/acceptance/presentation.cjs';
const { assertViewport, viewportOverride, staticFrame } = presentation;
const viewport = [1512, 949];
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('only uses spare native pixels and requires an exact renderer viewport and scale', () => {
  expect(viewportOverride('win32', viewport, viewport, 2)).toBeNull();
  expect(viewportOverride('win32', [1512, 950], viewport, 2)).toEqual({
    width: 1512,
    height: 949,
    deviceScaleFactor: 2,
    mobile: false,
  });
  for (const size of [
    [504, 342],
    [1511, 950],
    [1513, 948],
  ]) {
    expect(() => viewportOverride('win32', size, viewport, 2)).toThrow(/client area/);
  }
  expect(() => viewportOverride('darwin', [1512, 950], viewport, 2)).toThrow(/client area/);
  for (const env of [
    { viewport: [1512, 950], dpr: 2 },
    { viewport, dpr: 1 },
  ]) {
    expect(() => assertViewport(env, viewport, 2)).toThrow(/renderer dimensions/);
  }
  assertViewport({ viewport, dpr: 2 }, viewport, 2);
});

it('drains an old surface and waits for repaint independently of image content', async () => {
  const log = [];
  const w = { capturePage: async () => log.push('read'), invalidate: () => log.push('invalidate') };
  vi.stubGlobal('requestAnimationFrame', f => {
    log.push('frame');
    f();
  });
  await staticFrame(w, f => f());
  expect(log).toEqual(['read', 'invalidate', 'frame', 'frame']);
});

it('fails a stalled compositor instead of accepting its last screenshot', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('requestAnimationFrame', vi.fn());
  const w = { capturePage: vi.fn(), invalidate: vi.fn() };
  await Promise.all([
    expect(staticFrame(w, f => f())).rejects.toThrow('No animation frame'),
    vi.advanceTimersByTimeAsync(2000),
  ]);
});
