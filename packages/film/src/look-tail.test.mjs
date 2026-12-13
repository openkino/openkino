import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { look } from './look.mjs';

test('media sheet stays inside a video track shorter than its audio', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ok-look-tail-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'tail.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-t', '0.4', '-i', fileURLToPath(new URL('../library/effects/letterbox/preview.mp4', import.meta.url)),
    '-t', '1', '-i', fileURLToPath(new URL('../library/sounds/rain.m4a', import.meta.url)),
    '-map', '0:v', '-map', '1:a', '-c', 'copy', file]);
  const result = await look([file], { count: 4 });
  assert.equal(result.ok, true, result.lines.join('\n'));
  assert.ok(readFileSync(result.files[0]).length > 0);
});
