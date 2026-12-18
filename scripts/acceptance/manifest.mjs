import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join, sep } from 'node:path';
export const digest = data => createHash('sha256').update(data).digest('hex');
export const hashFiles = d =>
  Object.fromEntries(
    readdirSync(d, { recursive: true, withFileTypes: true })
      .filter(e => e.isFile())
      .map(e =>
        join(e.parentPath, e.name)
          .slice(d.length + 1)
          .split(sep)
          .join('/'),
      )
      .sort()
      .map(f => [f, digest(readFileSync(join(d, f)))]),
  );

export const sharedInputs = root =>
  Object.fromEntries(
    ['samples.json', 'clock.mp4', 'band.png', 'poster.jpg'].map(name => [name, digest(readFileSync(join(root, name)))]),
  );
export const treeDigest = dir => digest(JSON.stringify(hashFiles(dir)));
