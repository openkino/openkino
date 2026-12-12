import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hasAlpha } from './seekable.mjs';
import { probeSource } from '../studio/server/nle.mjs';

test('remuxed transparent WebM retains its alpha metadata', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ok-alpha-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const original = join(dir, 'original.webm'), remux = join(dir, 'remux.webm');
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=black@0:s=64x64:r=2:d=1,format=yuva420p,drawbox=x=16:y=16:w=32:h=32:color=white@1:t=fill:replace=1', '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', original]);
  execFileSync('ffmpeg', ['-v', 'error', '-i', original, '-c', 'copy', remux]);
  const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', remux]));
  assert.equal(info.streams[0].tags.ALPHA_MODE, '1');
  assert.equal(hasAlpha(info.streams[0]), true);
  assert.equal((await probeSource(remux)).alpha, true);
});
