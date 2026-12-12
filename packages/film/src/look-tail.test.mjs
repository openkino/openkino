import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { look } from './look.mjs';

test('media sheet stays inside a video track shorter than its audio', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ok-look-tail-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'tail.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=64x64:r=25:d=0.4', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-map', '0:v', '-map', '1:a', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', file]);
  const result = await look([file], { count: 4 });
  assert.equal(result.ok, true, result.lines.join('\n'));
  assert.ok(readFileSync(result.files[0]).length > 0);
});
