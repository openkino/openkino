// Regression: https://github.com/openfilm/openfilm/pull/578
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import { filmHtml } from '../../src/film-doc.mjs';
import { writeMarkers } from './markers.mjs';
import { createExports } from './exports.mjs';

function project(t) {
  const root = mkdtempSync(join(tmpdir(), 'ok-otio-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  copyFileSync(new URL('../../library/effects/letterbox/preview.mp4', import.meta.url), join(root, 'footage.mp4'));
  copyFileSync(new URL('../../library/sounds/rain.m4a', import.meta.url), join(root, 'rain.m4a'));
  writeFileSync(join(root, 'film.html'), filmHtml({ stage: { w: 320, h: 180 }, tracks: [
    { clips: [{ id: 'footage', src: 'footage.mp4', time: [0, 1] }] },
    { clips: [{ id: 'rain', src: 'rain.m4a', time: [0, 1] }] },
  ] }));
  return root;
}

test('OTIO preserves cuts, markers and relative media paths in a portable export', async (t) => {
  const root = project(t);
  await writeMarkers(root, [{ id: 'cue', name: 'Start rain', t: 0.5, color: 'blue' }]);
  const film = { id: 'otio', name: 'Cut', path: root };
  const jobs = createExports();
  t.after(() => jobs.stopAll());
  const job = jobs.start(film, { kind: 'nle', format: 'otio', media: 'copy', audio: 'clips', fps: 30 }, { folder: join(root, 'out') });
  let current;
  do {
    await setTimeout(20);
    current = jobs.list(film.id).find((item) => item.id === job.id);
  } while (current.status === 'running' || current.status === 'queued');
  assert.equal(current.status, 'done', current.error);
  const path = current.outputs[0];
  assert.match(path, /\.otio$/);
  const doc = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(doc.tracks.markers[0].marked_range.start_time.value, 15);
  assert.deepEqual(doc.tracks.children.map((track) => track.kind), ['Video', 'Audio']);
  for (const { children: [clip] } of doc.tracks.children) {
    const duration = clip.source_range.duration;
    assert.equal(duration.value / duration.rate, 1);
    const ref = clip.media_references.MAIN.target_url;
    assert.match(ref, /^media[\\/]/);
    assert.ok(existsSync(join(path, '..', ref)));
  }
});
