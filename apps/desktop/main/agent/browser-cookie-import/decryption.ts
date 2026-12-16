// Adapted from Orca. Copyright (c) 2026 Lovecast Inc. MIT; see third_party/orca/LICENSE.
import { execFile } from 'node:child_process';
import { createDecipheriv, createHash, pbkdf2Sync } from 'node:crypto';
import { promisify } from 'node:util';

export async function readKey(service: string, account: string): Promise<Buffer> {
  if (process.platform !== 'darwin') throw new Error('暂仅支持在 macOS 上导入系统浏览器 Cookie');
  const { stdout } = await promisify(execFile)(
    'security',
    ['find-generic-password', '-s', service, '-a', account, '-w'],
    { timeout: 30_000 },
  );
  return pbkdf2Sync(stdout.trim(), 'saltysalt', 1003, 16, 'sha1');
}

export function decryptValue(encrypted: Buffer, key: Buffer, host: string): Buffer | null {
  if (encrypted.subarray(0, 3).toString() !== 'v10') return null;
  try {
    const decipher = createDecipheriv('aes-128-cbc', key, Buffer.alloc(16, ' '));
    const value = Buffer.concat([decipher.update(encrypted.subarray(3)), decipher.final()]);
    const hash = createHash('sha256').update(host).digest();
    const prefix = value.subarray(0, 32);
    const nonPrintable = [...prefix].filter(byte => byte < 0x20 || byte > 0x7e).length;
    return (value.length >= 32 && prefix.equals(hash)) || (value.length > 32 && nonPrintable >= 8)
      ? value.subarray(32)
      : value;
  } catch {
    // An individual external cookie may have an invalid key or ciphertext.
    return null;
  }
}
