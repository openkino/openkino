import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import limits from '../scripts/acceptance/desktop-deadline.cjs';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it('preserves the original deadline for application work', () => {
  const expire = vi.fn();
  const drain = limits.desktopDeadline(expire);
  vi.advanceTimersByTime(95000);
  expect(expire).toHaveBeenCalledExactlyOnceWith('actions');
  expect(drain).toThrow(/boundary/);
  expect(limits.processLimit(false)).toBe(100000);
});

it('allows a slow trace writer after the measured frames, exactly once', () => {
  const expire = vi.fn();
  const drain = limits.desktopDeadline(expire);
  vi.advanceTimersByTime(17000);
  drain();
  vi.advanceTimersByTime(80000);
  expect(expire).not.toHaveBeenCalled();
  expect(drain).toThrow(/boundary/);
  vi.advanceTimersByTime(40000);
  expect(expire).toHaveBeenCalledExactlyOnceWith('trace');
  expect(limits.processLimit(true)).toBe(220000);
});

it('rejects an already overdue action even when its timer cannot fire', () => {
  const drain = limits.desktopDeadline(vi.fn());
  const clock = vi.spyOn(performance, 'now').mockReturnValue(1000000);
  try {
    expect(drain).toThrow(/boundary/);
  } finally {
    clock.mockRestore();
  }
});
