// Manual calibration only. Review the synthetic direct-open images before versioning masks.
import sharp from 'sharp';
import { deflateSync } from 'node:zlib';
import { writeFileSync } from 'node:fs';
const [idle1, idle2, typing2] = process.argv.slice(2);
const masks = {};
for (const [key, file, d] of [
  ['idle1', idle1, 1],
  ['idle2', idle2, 2],
  ['typing2', typing2, 2],
]) {
  const { data, info } = await sharp(file).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  if (info.width !== 385 * d || info.height !== 949 * d) throw Error('Invalid panel');
  const mask = Buffer.alloc(data.length / 3);
  for (let i = 0; i < mask.length; i++) {
    const x = (i % info.width) / d,
      y = Math.floor(i / info.width) / d;
    if (
      (x > 12 && x < 365 && y > 104 && y < 732 && data[i * 3 + 1] >= 152) ||
      (y > 65 && y < 88 && x > 15 && x < 213 && data[i * 3 + 1] >= 156) ||
      (y > 893 && y < 932 && x > 18 && x < 371 && data[i * 3 + 1] >= 120)
    )
      mask[i] = 1;
  }
  masks[key] = deflateSync(mask, { level: 9 }).toString('base64');
}
writeFileSync(new URL('ink.json', import.meta.url), JSON.stringify(masks, null, 2) + '\n');
