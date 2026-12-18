// Provide non-Mac workers with the same synthetic movie and a fresh mask
// reference. This is fixture generation only. No result is exported.
import { requireIsolatedJob } from './desktop-session.mjs';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { desktop, spec } from './desktop.mjs';
import { hashFiles } from './manifest.mjs';
import { maskReference } from './pixels.mjs';
requireIsolatedJob();
const dir = resolve(process.argv[2]),
  root = join(dir, 'prepare'),
  out = join(dir, 'shared');
mkdirSync(out, { recursive: true });
execFileSync(process.execPath, ['scripts/acceptance/build.mjs', root, 'head'], { stdio: 'inherit' });
for (const file of ['clock.mp4', 'band.png', 'poster.jpg']) copyFileSync(join(root, file), join(out, file));
const source = join(root, 'clean');
desktop(root, 'head', source, maskReference(spec));
for (const file of ['frames.bin', 'frames.json']) copyFileSync(join(source, file), join(out, file));
const { ref } = JSON.parse(readFileSync(join(root, 'head/revision.json')));
writeFileSync(
  join(out, 'reference.json'),
  JSON.stringify({ ref, batch: process.env.ACCEPTANCE_BATCH, files: hashFiles(out) }),
);
