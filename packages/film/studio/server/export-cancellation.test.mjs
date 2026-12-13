// Regression: https://github.com/openfilm/openfilm/pull/637
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { filmHtml } from '../../src/film-doc.mjs';
import { layersOf, straight, straightPlan } from '../../src/direct.mjs';
import { ffmpeg, open } from '../../src/shared.mjs';
import { replaceFile } from './atomic.mjs';
import { createExports } from './exports.mjs';

function project(t) {
  const root = mkdtempSync(join(tmpdir(), 'ok-cancel-export-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  copyFileSync(new URL('../../library/effects/letterbox/preview.mp4', import.meta.url), join(root, 'footage.mp4'));
  copyFileSync(new URL('../../library/sounds/rain.m4a', import.meta.url), join(root, 'rain.m4a'));
  writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ id: 'footage', src: 'footage.mp4', time: [0, 1] }] },
    { clips: [{ id: 'rain', src: 'rain.m4a', time: [0, 1] }] },
  ] }));
  return root;
}

test('a cancelled atomic publish leaves real footage staged, never published', async (t) => {
  const root = project(t);
  const out = join(root, 'published.mp4');
  const abort = new AbortController();
  const reason = new Error('cancel this publication');
  abort.abort(reason);
  await assert.rejects(replaceFile(join(root, 'footage.mp4'), out, abort.signal), (error) => error === reason);
  assert.equal(existsSync(out), false);
  assert.equal(existsSync(join(root, 'footage.mp4')), true);
});

test('direct rendering already cancelled does not launch an encoder', { timeout: 60_000 }, async (t) => {
  const root = project(t);
  const session = await open(root);
  t.after(() => session.close());
  const layers = await layersOf(session.film, root, 'film.html');
  assert.ok(layers);
  const plan = straightPlan(layers, 0, 30, 30, 1);
  assert.ok(plan);
  const abort = new AbortController();
  const reason = new Error('cancel before encoding');
  abort.abort(reason);
  const out = join(root, 'direct.mp4');
  await assert.rejects(straight(plan, out, { size: { w: 320, h: 180 }, rate: { fps: 30, num: 30, den: 1 },
    ground: layers.ground, format: { video: ['-c:v', 'libx264'], pix: 'format=yuv420p' }, signal: abort.signal }), (error) => error === reason);
  assert.equal(existsSync(out), false);
});

test('cancelling ffmpeg reading real footage waits for process exit', async (t) => {
  const root = project(t);
  const abort = new AbortController();
  const run = ffmpeg(['-stream_loop', '-1', '-re', '-i', join(root, 'footage.mp4'), '-f', 'null', '-'], { signal: abort.signal });
  abort.abort();
  await assert.rejects(run.done, /cancelled/);
  assert.ok(run.proc.exitCode !== null || run.proc.signalCode !== null);
});

test('a cancelled real film leaves no partial output and exports again as H.264/AAC', { timeout: 120_000 }, async (t) => {
  const root = project(t);
  let cancelled = false;
  const exports = createExports({ onChange(job) {
    if (!cancelled && job.status === 'running' && job.out) {
      cancelled = true;
      exports.cancel(job.id);
    }
  } });
  t.after(() => exports.stopAll());
  const film = { id: 'cancel-real', name: 'Cancel real', path: root };
  const folder = join(root, 'exports');
  const ask = { kind: 'video', codec: 'h264', hardware: false, fps: 30, shortEdge: 180 };
  const ended = async (id) => {
    for (;;) {
      const job = exports.list(film.id).find((item) => item.id === id);
      if (['done', 'failed', 'cancelled'].includes(job.status)) return job;
      await setTimeout(20);
    }
  };
  const first = await ended(exports.start(film, ask, { folder }).id);
  assert.equal(first.status, 'cancelled', first.error);
  assert.deepEqual(readdirSync(folder), []);
  const completed = await ended(exports.start(film, ask, { folder }).id);
  assert.equal(completed.status, 'done', completed.error);
  assert.ok(!readdirSync(folder).some((name) => name.includes('.partial-')));
  const streams = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', completed.outputs[0]])).streams;
  assert.equal(streams.find((s) => s.codec_type === 'video').codec_name, 'h264');
  assert.equal(streams.find((s) => s.codec_type === 'audio').codec_name, 'aac');
  execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-i', completed.outputs[0], '-f', 'null', '-']);
});
