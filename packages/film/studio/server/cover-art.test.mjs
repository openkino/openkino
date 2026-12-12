// Regression: https://github.com/openfilm/openfilm/pull/626
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { look } from '../../src/look.mjs';
import { planNleTimeline, probeSource } from './nle.mjs';
import { fcpxmlDocument } from './fcpxml.mjs';
import { jianyingDraft } from './jianying.mjs';

test('real M4A audio with a cover stays audio in inspection, FCPXML and CapCut', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'ok-cover-art-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'rain.m4a');
  const audio = fileURLToPath(new URL('../../library/sounds/rain.m4a', import.meta.url));
  const cover = fileURLToPath(new URL('../../library/effects/letterbox/poster.jpg', import.meta.url));
  execFileSync('ffmpeg', ['-v', 'error', '-i', audio, '-i', cover,
    '-map', '0:a', '-map', '1:v', '-c', 'copy', '-disposition:v:0', 'attached_pic', file]);
  const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', file]));
  assert.equal(probe.streams.find((s) => s.codec_type === 'video').disposition.attached_pic, 1);
  const facts = await probeSource(file);
  assert.equal(facts.hasAudio, true);
  assert.equal(facts.hasVideo, false);
  const plan = planNleTimeline({ stage: { w: 320, h: 180 }, duration: 1, pictures: [], sounds: [
    { id: 'rain', src: 'rain.m4a', path: file, at: 0, from: 0, to: 1, speed: 1, volume: 1, enabled: true, role: 'music', facts, track: 0 },
  ] }, { title: 'Cover', fps: 30, audio: 'clips', media: 'copy', mediaDir: dir });
  const xml = fcpxmlDocument(plan);
  assert.match(xml, /hasAudio="1"/);
  assert.doesNotMatch(xml, /hasVideo="1"/);
  const { info } = jianyingDraft(plan, { name: 'Cover', folder: dir, root: dir });
  assert.equal(info.materials.videos.length, 0);
  assert.equal(info.materials.audios.length, 1);
  const inspected = await look([file, '0']);
  assert.equal(inspected.ok, true, inspected.lines.join('\n'));
  assert.match(inspected.lines.join('\n'), /sound only/);
});
