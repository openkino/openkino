import { expect, it } from 'vitest';
import { mkdtempSync, mkdirSync, realpathSync, writeFileSync, readFileSync, rmSync, linkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import revoke from '../scripts/acceptance/unreadable.cjs';

it('denies actual reads of only the isolated fixture and restores the original file', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kino-access-')));
  const profile = join(root, 'profile');
  const file = join(profile, 'image.png');
  const other = join(root, 'image.png');
  try {
    mkdirSync(profile);
    for (const path of [file, other]) writeFileSync(path, 'fixture');
    expect(() => revoke(profile, other)).toThrow(/Unexpected attachment/);
    const restore = revoke(profile, file);
    try {
      expect(() => readFileSync(file)).toThrow(expect.objectContaining({ code: 'EACCES' }));
      expect(readFileSync(other, 'utf8')).toBe('fixture');
    } finally {
      restore();
    }
    expect(readFileSync(file, 'utf8')).toBe('fixture');
    linkSync(file, join(profile, 'copy.png'));
    expect(() => revoke(profile, file)).toThrow(/Unexpected attachment/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
