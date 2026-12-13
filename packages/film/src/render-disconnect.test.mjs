import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BrowserPool } from './browser-pool.mjs';
import { filmHtml } from './film-doc.mjs';
import { launch } from './host.mjs';
import { render } from './render.mjs';

test('browser disconnect stops a real footage render before returning', { timeout: 120_000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'openkino-disconnect-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  copyFileSync(new URL('../library/effects/letterbox/preview.mp4', import.meta.url), join(root, 'footage.mp4'));
  writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ id: 'footage', src: 'footage.mp4', time: [0, 2] }] },
  ] }));
  let browser;
  const pool = new BrowserPool({ start: async () => (browser = await launch()) });
  t.after(() => pool.close());
  let disconnected = false;
  await assert.rejects(render([root], { out: join(root, 'out.mp4'), browsers: pool, workers: 1, straight: false, seekable: false, silent: true, onProgress() {
    if (!disconnected) { disconnected = true; void browser.close(); }
  } }), /browser drawing the page closed|browser has been closed|Target.*closed/i);
  assert.equal(disconnected, true);
  assert.equal(pool.size, 0);
});
