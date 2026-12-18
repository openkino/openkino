import { expect, it } from 'vitest';
import {
  mkdtempSync,
  mkdirSync,
  realpathSync,
  writeFileSync,
  readFileSync,
  rmSync,
  linkSync,
  symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import access from '../scripts/acceptance/unreadable.cjs';

const { revoke, denied } = access;

it('distinguishes Windows permission errors from unrelated filesystem failures', () => {
  expect(denied({ code: 'EACCES' })).toBe(true);
  expect(denied({ code: 'EPERM' })).toBe(process.platform === 'win32');
  for (const code of ['ENOENT', 'EIO', 'EINVAL', undefined]) expect(denied({ code })).toBe(false);
});

it('denies actual reads of only the isolated fixture and restores the original file', () => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), 'kino-access-')));
  const profile = join(root, 'profile');
  const file = join(profile, 'image.png');
  const other = join(root, 'image.png');
  try {
    mkdirSync(profile);
    for (const path of [file, other]) writeFileSync(path, 'fixture');
    expect(() => revoke(profile, other)).toThrow(/Unexpected attachment/);
    const alias = join(profile, 'alias');
    const outside = join(root, 'outside');
    mkdirSync(outside);
    writeFileSync(join(outside, 'alias.png'), 'untouched');
    symlinkSync(outside, alias, process.platform === 'win32' ? 'junction' : 'dir');
    expect(() => revoke(profile, join(alias, 'alias.png'))).toThrow(/Unexpected attachment/);
    expect(readFileSync(join(outside, 'alias.png'), 'utf8')).toBe('untouched');
    const restore = revoke(profile, file);
    try {
      expect(() => readFileSync(file)).toThrow(
        expect.objectContaining({
          code: expect.stringMatching(process.platform === 'win32' ? /^(EPERM|EACCES)$/ : /^EACCES$/),
        }),
      );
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
