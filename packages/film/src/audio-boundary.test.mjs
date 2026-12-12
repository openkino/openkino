// Regression: https://github.com/openfilm/openfilm/pull/624
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { audioClips, mix, mixGraph, open } from './shared.mjs';
import { filmHtml } from './film-doc.mjs';
import { selectionClips } from './render-ranges.mjs';

function project(t) {
  const dir = mkdtempSync(join(tmpdir(), 'ok-audio-boundary-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  copyFileSync(new URL('../library/sounds/rain.m4a', import.meta.url), join(dir, 'rain.m4a'));
  return dir;
}

test('real audio at a range boundary drops rounding residue and retains a 1 ms sound', async (t) => {
  const dir = project(t);
  const sounds = [
    { src: 'rain.m4a', at: 0.1, from: 0, to: 0.2 },
    { src: 'rain.m4a', at: 0.3, from: 0, to: 0.001 },
  ];
  const clipped = audioClips(dir, 'film.html', sounds, 0.3);
  assert.deepEqual(clipped.map(({ from, to }) => [from, to]), [[0, 0.001]]);
  const selected = selectionClips(audioClips(dir, 'film.html', sounds, 0), [{ from: 0.3, to: 0.8 }]);
  assert.equal(selected.length, 1);
  assert.ok(Math.abs(selected[0].to - 0.001) < 1e-12);
  const out = join(dir, 'range.wav');
  await mix(selected, 0.5, out, ['-c:a', 'pcm_s16le']);
  const seconds = Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out]));
  assert.equal(seconds, 0.5);
  execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-i', out, '-f', 'null', '-']);
});

test('real audio seeks smaller than a microsecond use decimal ffmpeg times', async (t) => {
  const dir = project(t);
  const clips = [{ file: join(dir, 'rain.m4a'), at: 0, from: 1e-7, to: 0.1, volume: 1, speed: 1 }];
  const { inputs } = mixGraph(clips, 0.1);
  assert.equal(inputs[inputs.indexOf('-ss') + 1], '0.000000');
  assert.equal(inputs[inputs.indexOf('-t') + 1], '0.100000');
  await mix(clips, 0.1, join(dir, 'decimal.wav'), ['-c:a', 'pcm_s16le']);
});

test('nested film audio excludes the sound ending on its source cut', { timeout: 60_000 }, async (t) => {
  const dir = project(t);
  mkdirSync(join(dir, 'part'));
  writeFileSync(join(dir, 'part', 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [
    { id: 'ending', src: '../rain.m4a', at: 0.1, time: [0, 0.2] },
    { id: 'next', src: '../rain.m4a', at: 0.3, time: [0, 0.5] },
  ] }] }));
  writeFileSync(join(dir, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [{ clips: [
    { id: 'part', src: 'part/film.html', time: [0.3, 0.8] },
  ] }] }));
  const session = await open(dir);
  t.after(() => session.close());
  const sounds = await session.film.page.evaluate(() => window.__filmSounds());
  assert.deepEqual(sounds.map(({ clip }) => clip), ['part/next']);
});
