import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { filmHtml } from './film-doc.mjs';
import { render } from './render.mjs';

for (const [codec, encoder] of [['av1', 'libsvtav1'], ['vp9', 'libvpx-vp9']]) {
  test(`${codec} footage retains a color adjustment in rendered output`, { timeout: 120_000 }, async (t) => {
    const root = mkdtempSync(join(tmpdir(), `ok-${codec}-render-`));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const source = join(root, 'source.webm');
    const options = codec === 'av1' ? ['-preset', '12', '-svtav1-params', 'lp=2'] : [];
    execFileSync('ffmpeg', ['-v', 'error', '-i', fileURLToPath(new URL('../library/effects/letterbox/preview.mp4', import.meta.url)), '-t', '1', '-vf', 'scale=160:90,fps=5', '-an', '-c:v', encoder, ...options, source], { stdio: 'pipe' });
    const html = filmHtml({ stage: { w: 160, h: 90 }, tracks: [{ clips: [{ id: 'clip', src: 'source.webm', time: [0, 1] }] }] });
    writeFileSync(join(root, 'film.html'), html.replace('<video id="clip"', '<video style="filter: brightness(0.35)" id="clip"'));
    const out = join(root, 'out.mp4');
    await render([root], { out, fps: 5, workers: 1, hardware: false });
    const pixel = execFileSync('ffmpeg', ['-v', 'error', '-i', out, '-vf', 'scale=1:1,format=rgb24', '-frames:v', '1', '-f', 'rawvideo', '-']);
    assert.equal(pixel.length, 3);
    const original = execFileSync('ffmpeg', ['-v', 'error', '-i', source, '-vf', 'scale=1:1,format=rgb24', '-frames:v', '1', '-f', 'rawvideo', '-']);
    for (const [i, channel] of pixel.entries()) assert.ok(Math.abs(channel - original[i] * 0.35) < 20, `${codec} adjusted channel ${channel}`);
    execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-i', out, '-f', 'null', '-']);
  });
}
