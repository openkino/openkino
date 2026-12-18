import { randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

/** Publish a private per-profile control file without unlinking the previous version. */
export async function writeControlFile(
  target: string,
  contents: string,
  mode: 0o600 | 0o700 = 0o600,
  platform = process.platform,
) {
  const temporary = `${target}.${randomUUID()}.tmp`;
  const file = await fs.open(temporary, 'wx', mode);
  try {
    try {
      await file.writeFile(contents);
    } finally {
      await file.close();
    }
    // On Windows a reader can briefly prevent replacement at startup. Keep
    // the same staged bytes and bound the total backoff to under one second.
    for (let attempt = 0; ; attempt++) {
      try {
        await fs.rename(temporary, target);
        return;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (platform !== 'win32' || attempt >= 6 || !['EPERM', 'EACCES', 'EBUSY'].includes(code ?? '')) throw error;
        await delay(15 * 2 ** attempt);
      }
    }
  } catch (error) {
    await fs.rm(temporary, { force: true });
    throw error;
  }
}
