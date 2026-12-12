import { test } from 'node:test';
import assert from 'node:assert/strict';
import { segmentLine, subtitleEnd } from './subtitle-segments.mjs';

test('Portuguese and Spanish titles stay with the name', () => {
  const cut = (text, endMs) => segmentLine({ text, startMs: 0, endMs }).map((p) => subtitleEnd(p.text));
  assert.deepEqual(cut('A Sra. Silva chegou cedo e a Dra. Souza também.', 6000), ['A Sra. Silva chegou cedo', 'e a Dra. Souza também.']);
  assert.deepEqual(cut('A Profa. Ana explicou tudo.', 4000), ['A Profa. Ana explicou tudo.']);
  assert.deepEqual(cut('O Exmo. Sr. Prefeito falou.', 4000), ['O Exmo. Sr. Prefeito falou.']);
  assert.deepEqual(cut('La Srta. Ruiz llegó.', 4000), ['La Srta. Ruiz llegó.']);
});
