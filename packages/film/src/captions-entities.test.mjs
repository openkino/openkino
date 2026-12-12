import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cueNodes, cuePlain, readVtt } from './captions.mjs';

test('WebVTT preserves invalid numeric entities and prototype names in text and annotations', () => {
  const vtt = readVtt('WEBVTT\n\n00:00:00.000 --> 00:00:02.000\n&#x110000; &#99999999; &constructor; &#x41; &#128512;\n');
  assert.equal(cuePlain(vtt.cues[0].text), '&#x110000; &#99999999; &constructor; A 😀');
  const nodes = cueNodes('<v &constructor;>&#x110000;</v>');
  assert.equal(nodes[0].annotation, '&constructor;');
  assert.deepEqual(nodes[0].children, [{ type: 'text', text: '&#x110000;', t: null }]);
});
