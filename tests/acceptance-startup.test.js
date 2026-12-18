import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import createEndpoint from '../scripts/acceptance/phase-c-main.cjs';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

function open(scenario, delayMs) {
  const o = { ipc: [], wire: [] };
  const rt = { startupCancelled: false };
  const chan = createEndpoint({ test: { params: { scenario, delayMs } }, o });
  const task = chan.session(rt, 'chat', {});
  const events = () => o.adapter.map(e => e.kind);
  return { o, rt, chan, task, events };
}

it('holds startup for a slow interrupt and leaves cancellation to the runtime', async () => {
  const { o, rt, task, events } = open('STOP');
  await vi.advanceTimersByTimeAsync(1800);
  expect(events()).toEqual(['start']);
  o.ipc.push({ method: 'cancel' });
  rt.startupCancelled = true;
  await vi.advanceTimersByTimeAsync(10);
  await task;
  expect(events()).toEqual(['start', 'resume']);
  expect(rt.session).toBeUndefined();
});

it('waits for both real stages and the rendered queue before releasing a slow startup', async () => {
  const { o, rt, chan, task, events } = open('QUEUE');
  o.ipc.push({ intent: 'stage' }, { intent: 'stage' });
  await vi.advanceTimersByTimeAsync(3000);
  expect(events()).toEqual(['start']);
  chan.queued();
  await vi.advanceTimersByTimeAsync(10);
  await task;
  expect(events()).toEqual(['start', 'queue-visible', 'resume']);
  expect(rt.session.sessionId).toBe('offline');
});

it.each(['QUEUE', 'STOP'])('fails closed if the %s action never arrives', async scenario => {
  const { chan, task, events } = open(scenario);
  if (scenario === 'QUEUE') chan.queued();
  await Promise.all([expect(task).rejects.toThrow('Missing startup action'), vi.advanceTimersByTimeAsync(7000)]);
  expect(events()).not.toContain('resume');
});

it('does not extend the fixed-latency cases', async () => {
  const { task, events } = open('SLOW', 120);
  await vi.advanceTimersByTimeAsync(119);
  expect(events()).toEqual(['start']);
  await vi.advanceTimersByTimeAsync(1);
  await task;
  expect(events()).toEqual(['start', 'resume']);
});
