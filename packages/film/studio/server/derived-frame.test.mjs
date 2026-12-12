import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { frame, probe } from './derived.mjs';

test('a thumbnail in the audio tail shows the last video frame', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'film-tail-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const asset = (name) => fileURLToPath(new URL('../../library/' + name, import.meta.url));
  execFileSync('ffmpeg', ['-v', 'error', '-t', '1', '-i', asset('effects/letterbox/preview.mp4'),
    '-t', '1.2', '-i', asset('sounds/rain.m4a'), '-map', '0:v', '-map', '1:a', '-c', 'copy', join(root, 'tail.mp4')]);
  const facts = await probe(root, 'tail.mp4');
  assert.ok(facts.duration > 1.1);
  const jpeg = await frame(root, 'tail.mp4', 1100, 160);
  assert.equal(jpeg.readUInt16BE(), 0xffd8);
});
