import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hasAlpha } from './seekable.mjs';
import { probeSource } from '../studio/server/nle.mjs';

test('remuxed transparent WebM retains its alpha metadata', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ok-alpha-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const original = join(dir, 'original.webm'), remux = join(dir, 'remux.webm');
  execFileSync('ffmpeg', ['-v', 'error', '-i', fileURLToPath(new URL('../library/effects/letterbox/preview.mp4', import.meta.url)), '-vf', 'format=yuva420p,drawbox=x=0:y=0:w=64:h=64:color=black@0:t=fill:replace=1', '-t', '1', '-an', '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', original]);
  execFileSync('ffmpeg', ['-v', 'error', '-i', original, '-c', 'copy', remux]);
  const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', remux]));
  assert.equal(info.streams[0].tags.ALPHA_MODE, '1');
  assert.equal(hasAlpha(info.streams[0]), true);
  assert.equal((await probeSource(remux)).alpha, true);
});
