import sharp from 'sharp';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const destination = fileURLToPath(new URL('../../assets/brand', import.meta.url));
// Read once: the normalized 1024px PNG is written back over the same file.
const source = await readFile(join(destination, 'openkino-icon.png'));
await mkdir(destination, { recursive: true });
const metadata = await sharp(source).metadata();
if (!metadata.hasAlpha || metadata.width !== metadata.height) {
  throw new Error('Expected a square icon with transparent corners');
}
await sharp(source).resize(1024, 1024).png().toFile(join(destination, 'openkino-icon.png'));
// A PNG-backed ICO retains the same artwork and alpha on Windows.
const png = await sharp(source).resize(256, 256).png().toBuffer();
const header = Buffer.alloc(22);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(1, 4);
header.writeUInt16LE(1, 10);
header.writeUInt16LE(32, 12);
header.writeUInt32LE(png.length, 14);
header.writeUInt32LE(22, 18);
await writeFile(join(destination, 'openkino-icon.ico'), Buffer.concat([header, png]));
if (process.platform === 'darwin') {
  const temporary = await mkdtemp(join(tmpdir(), 'openkino-icons-'));
  try {
    const iconset = join(temporary, 'openkino.iconset');
    await mkdir(iconset);
    for (const size of [16, 32, 128, 256, 512]) {
      for (const scale of [1, 2]) {
        await sharp(source)
          .resize(size * scale, size * scale)
          .png()
          .toFile(join(iconset, `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`));
      }
    }
    const output = join(temporary, 'openkino.icns');
    execFileSync('/usr/bin/iconutil', ['-c', 'icns', iconset, '-o', output]);
    await copyFile(output, join(destination, 'openkino-icon.icns'));
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}
console.log(`Desktop icons written to ${destination}`);
