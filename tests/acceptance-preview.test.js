import { expect, it } from 'vitest';
import previewReady from '../scripts/acceptance/preview-ready.cjs';

function probe(read) {
  let t = 0;
  const root = {
    querySelector(selector) {
      expect(selector).toBe('[data-testid=agent-preview][open]');
      const state = read(t);
      if (!state) return null;
      return {
        dataset: { attachmentId: state.id ?? 'second' },
        querySelector: () => ({
          complete: state.complete ?? true,
          naturalWidth: state.width ?? 64,
          getClientRects: () => (state.hidden ? [] : [{}]),
        }),
      };
    },
  };
  return previewReady(
    'second',
    root,
    () => t,
    async ms => {
      t += ms;
    },
  );
}

it('waits for an open, decoded image even if the dialog appears after the old screenshot delay', async () => {
  const result = await probe(t => (t < 240 ? null : { complete: t >= 320, hidden: t < 400 }));
  expect(result).toEqual({ status: 'ready', elapsed: 400 });
});

it('rejects a transient wrong attachment even if a later frame would be correct', async () => {
  expect(await probe(t => ({ id: t < 32 ? 'first' : 'second' }))).toEqual({ status: 'wrong attachment', elapsed: 0 });
});

it.each([null, { width: 0 }, { complete: false }, { hidden: true }])(
  'times out when the preview is unavailable (%j)',
  async state => {
    expect(await probe(() => state)).toEqual({ status: 'timeout', elapsed: 2000 });
  },
);
