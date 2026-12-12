import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { bringIn } from './files.mjs';

test('a Windows library folder import copies its footage when a link is refused', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'openkino-library-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const source = join(root, 'source');
  const library = join(root, 'library');
  await mkdir(source);
  await mkdir(library);
  const footage = join(source, 'footage.mp4');
  await copyFile(new URL('../../library/effects/letterbox/preview.mp4', import.meta.url), footage);
  const refused = Object.assign(new Error('link refused'), { code: 'EPERM' });
  const [landed, file] = await bringIn(library, 'saved', [source, footage], 'link', {
    anywhere: true, platform: 'win32', makeLink: async () => { throw refused; },
  });
  assert.deepEqual(await readFile(join(library, file)), await readFile(footage));
  assert.deepEqual(await readFile(join(library, landed, 'footage.mp4')), await readFile(footage));
});
