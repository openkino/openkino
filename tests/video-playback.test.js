import { describe, expect, it } from 'vitest';
import spec from '../scripts/acceptance/cases-v1.json';
import { inspectPlayback } from '../scripts/acceptance/playback.mjs';

const fixture = spec.fixtures.视频;

// Start from a nonzero playhead. Tab navigation precedes this trace, and the
// explicit pause + drift check can finish well after the playback deadline.
function trace(elapsed = 2000, increase = 0.3) {
  const start = 5000;
  const at = (t, kind, delta = 0, paused = false) => ({
    t: start + t,
    kind,
    time: 7.5 + delta,
    paused,
    same: true,
    src: 'blob:clock',
    ready: 4,
    trusted: true,
    input: kind === 'click' ? { type: 'keydown', key: ' ', trusted: true, t: start + t - 3 } : undefined,
  });
  return [
    { ...at(0, 'click', 0, true), baseline: 7.5 },
    at(650, 'play'),
    at(651, 'waiting'),
    at(690, 'playing'),
    at(900, 'frame', 0.15),
    at(elapsed, 'frame', increase),
    at(2600, 'click', 0.6),
    at(2601, 'pause', 0.6, true),
    at(3101, 'end', 0.6, true),
  ];
}

describe('video activation clock', () => {
  it.each([
    [1999.9, null],
    [2000, null],
    [2000.1, 'clock'],
    [2400, 'clock'],
  ])('checks the observation at %s ms', (ms, expected) => {
    expect(inspectPlayback(trace(ms), fixture, true)).toBe(expected);
  });

  it('requires a full increase from the pre-action position before the pause click', () => {
    expect(inspectPlayback(trace(1000, 0), fixture, true)).toBe('clock');
    expect(inspectPlayback(trace(1000, 0.299999), fixture, true)).toBe('clock');
    expect(inspectPlayback(trace(1000, 0.3), fixture, true)).toBeNull();
  });

  it('accepts an inclusive pause drift limit and rejects a missing event', () => {
    const rows = trace();
    rows.at(-1).time = rows.at(-2).time + fixture.maxPauseDriftSec;
    expect(inspectPlayback(rows, fixture, true)).toBeNull();
    rows.splice(-2, 1);
    expect(inspectPlayback(rows, fixture, true)).toBe('pause');
  });

  it('requires trusted activation by the requested input device', () => {
    const rows = trace();
    expect(inspectPlayback(rows, fixture)).toBe('activation');
    rows[0].input.trusted = false;
    expect(inspectPlayback(rows, fixture, true)).toBe('activation');
    rows[0].input.trusted = true;
    rows[0].trusted = false;
    expect(inspectPlayback(rows, fixture, true)).toBe('activation');
  });

  it.each([
    [3, { kind: 'waiting' }, 'clock'],
    [4, { kind: 'pause', paused: true }, 'premature pause'],
    [4, { kind: 'error' }, 'media error'],
    [4, { error: 3 }, 'media error'],
    [4, { kind: 'seeking' }, 'unexpected seek'],
    [4, { src: 'blob:other' }, 'changed media'],
    [4, { same: false }, 'changed media'],
    [4, { time: null }, 'lost media'],
    [4, { t: 100 }, 'order'],
    [5, { paused: true }, 'clock'],
    [5, { seeking: true }, 'unexpected seek'],
    [6, { input: undefined }, 'activation'],
    [8, { t: 8100.9 }, 'pause'],
    [8, { time: 8.151 }, 'pause drift'],
  ])('rejects corrupt or interrupted observations at index %i (%j)', (index, mutation, reason) => {
    const rows = trace();
    Object.assign(rows[index], mutation);
    expect(inspectPlayback(rows, fixture, true)).toBe(reason);
  });
});
