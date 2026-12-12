// https://github.com/openfilm/openfilm/pull/598
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sweep } from './render-resume.mjs';

test('sweep removes abandoned page frames and leaves the active render alone', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'film-pages-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const child = spawnSync(process.execPath, ['-e', '']);
  assert.equal(child.status, 0);
  for (const pid of [child.pid, process.pid]) {
    const folder = mkdtempSync(join(dir, `.pages-${pid}-`));
    copyFileSync(new URL('../library/effects/letterbox/poster.jpg', import.meta.url), join(folder, 'frame.jpg'));
  }
  sweep(dir);
  assert.equal(readdirSync(dir).length, 1);
  assert.ok(readdirSync(dir)[0].startsWith(`.pages-${process.pid}-`));
});
