import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateRawSync, inflateSync } from 'node:zlib';
import paint from '../scripts/acceptance/paint.cjs';
import limits from '../scripts/acceptance/desktop-deadline.cjs';
import { controls, maskReference } from '../scripts/acceptance/pixels.mjs';

const load = name => JSON.parse(readFileSync(new URL('../scripts/acceptance/' + name, import.meta.url)));
const spec = load('cases-v1.json');
const direct = spec.cases.find(c => c.id === 'R01-D10S');
const faults = spec.cases.find(c => c.id === 'R01-MASK').params.faults;
const fixture = spec.fixtures[direct.fixture];
const mask = inflateSync(Buffer.from(load('ink.json').idle2, 'base64'));
const hosted = inflateSync(Buffer.from(load('ink-25G342-2x.json'), 'base64'));
let dir;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mask-capture-'));
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  rmSync(dir, { recursive: true, force: true });
});

// Exercise the real capture driver with no Electron process or OS input.
// A slow surface can exceed the 95s action budget in the full typing loop.
function fakeCapture(id, delay = 600) {
  const meta = {};
  const step = ms => vi.advanceTimersByTime(ms);
  const expire = vi.fn();
  const beginDrain = limits.desktopDeadline(expire);
  const small = { toBitmap: () => Buffer.alloc(4), toPNG: () => Buffer.alloc(0) };
  const raw = Buffer.alloc(mask.length * 4);
  for (let i = 0; i < mask.length; i++)
    raw[4 * i + 1] = i % 770 === 0 || i % 770 === 761 || mask[i] || hosted[i] ? 255 : 18;
  const png = vi.fn(() => {
    step(delay);
    return { toBitmap: () => raw };
  });
  const w = {
    capturePage: vi.fn(() => {
      step(delay);
      return small;
    }),
    beginFrameSubscription: vi.fn(),
    endFrameSubscription: vi.fn(),
  };
  const c = vi.fn();
  const contentTracing = {
    startRecording: vi.fn(),
    stopRecording: vi.fn(async path => writeFileSync(path, '{"traceEvents":[]}')),
  };
  const drive = () =>
    paint({
      test: { id, fixture, params: direct.params },
      dir,
      w,
      c,
      contentTracing,
      beginDrain,
      png,
      wait: step,
      run: () => ({}),
      layers: () => [],
      dump: (file, value) => {
        meta[file] = value;
        if (file === 'frames.json') writeFileSync(join(dir, file), JSON.stringify(value));
      },
    });
  return { drive, meta, c, w, contentTracing, expire, png };
}

it('prepares only the first idle frame for the secondary mask checks', async () => {
  const source = maskReference(spec);
  expect(source.params).toEqual(direct.params);
  expect(source.fixture).toBe(direct.fixture);
  expect(spec.cases.some(c => c.id === source.id)).toBe(false);
  const { drive, meta, w, c, contentTracing, expire, png } = fakeCapture(source.id);
  await drive();
  expect(expire).not.toHaveBeenCalled();
  expect(png).toHaveBeenCalledTimes(1);
  expect(w.beginFrameSubscription).not.toHaveBeenCalled();
  expect(c).not.toHaveBeenCalled();
  expect(contentTracing.startRecording).not.toHaveBeenCalled();
  expect(meta['frames.json']).toHaveLength(1);
  const [first] = meta['frames.json'];
  const data = readFileSync(join(dir, 'frames.bin'));
  expect(data.length).toBe(first.len);
  expect(inflateRawSync(data)).toHaveLength(770 * 1898);
  expect(meta['points.json']).toBeUndefined();
  expect(first.renderer).toMatch(/^[^/]+\/[^/]+\/[^/]+\//);
  const result = controls(dir, fixture, faults);
  expect(result.original.failures).toEqual([]);
  expect(result.caret.failures).toEqual([]);
  for (const key of faults) expect(result[key].failures.length).toBeGreaterThan(0);
});

it('keeps the full measured path and all three cold starts in the test plan', async () => {
  const { drive, meta, c, w, contentTracing, expire } = fakeCapture(direct.id, 10);
  await drive();
  expect(direct.params.cycles).toBe(3);
  expect(expire).not.toHaveBeenCalled();
  expect(w.capturePage).toHaveBeenCalledTimes(174);
  expect(meta['points.json']).toHaveLength(174);
  expect(contentTracing.stopRecording).toHaveBeenCalledOnce();
  expect(c).toHaveBeenCalled();
});

it('keeps enforcing the action deadline on a slow measured run', async () => {
  const { drive, expire } = fakeCapture(direct.id);
  await expect(drive()).rejects.toThrow('Invalid trace drain boundary');
  expect(expire).toHaveBeenCalledExactlyOnceWith('actions');
});

it('rejects a partial first frame without picking a later frame', async () => {
  const { drive, meta, png } = fakeCapture(maskReference(spec).id);
  png.mockReturnValueOnce({ toBitmap: () => Buffer.alloc(4) });
  await expect(drive()).rejects.toThrow('Incomplete mask reference');
  expect(png).toHaveBeenCalledOnce();
  expect(meta['frames.json']).toBeUndefined();
});
