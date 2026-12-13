import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { captionText, filmCaptions } from './captions.mjs';
import { filmHtml } from '../../src/film-doc.mjs';

test('short Portuguese transcripts preserve um while English hesitations are removed', async () => {
  for (const line of ['Tenho um cachorro e um gato.', 'Comprei um presente para minha mãe.', 'Foi um dia incrível.', 'Vou fazer um bolo hoje.', 'Quero um café, por favor.', 'Obrigado por um ano incrível.', 'Vocês querem um café?']) assert.equal(captionText(line), line);
  assert.equal(captionText('Um, I went pro.'), 'I went pro.');
  assert.equal(captionText('Um, so we start at eight.'), 'so we start at eight.');
  const root = await mkdtemp(join(tmpdir(), 'openkino-subtitles-'));
  try {
    await mkdir(join(root, 'assets'));
    await copyFile(new URL('../../library/sounds/rain.m4a', import.meta.url), join(root, 'assets/vo.m4a'));
    await writeFile(join(root, 'film.html'), filmHtml({ stage: { w: 1920, h: 1080 }, tracks: [{ clips: [{ id: 'vo', src: 'assets/vo.m4a' }] }] }));
    await writeFile(join(root, 'assets/vo.vtt'), 'WEBVTT\n\n00:00:00.000 --> 00:00:02.000\nTenho um cachorro e um gato.\n');
    assert.deepEqual((await filmCaptions(root)).cues.map((cue) => cue.text), ['Tenho um cachorro e um gato.']);
  } finally { await rm(root, { recursive: true, force: true }); }
});
