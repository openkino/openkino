import sharp from 'sharp';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
export const previous = '7070f4fbca8559da93f7a3a4d8654b6eb0c11420';
export { inB, variants } from './variants.mjs';
export const modelCase = id => /^R(03|11)-/.test(id);
export async function materialize(root, { colors, sizePx: [width, height], sameNames }) {
  const files = [];
  for (const [i, format] of ['png', 'png', 'jpeg', 'gif', 'webp', 'png'].entries()) {
    const background = colors[i] ?? ['#8844dd', '#227722', '#fba322', '#9911ba'][i - 2];
    const bytes = await sharp({ create: { width, height, channels: 3, background } })
      .toFormat(format)
      .toBuffer();
    files.push({
      name: sameNames[i] ?? 'image.' + format,
      mimeType: 'image/' + format,
      data: bytes.toString('base64'),
      hash: createHash('sha256').update(bytes).digest('hex'),
    });
  }
  writeFileSync(join(root, 'samples.json'), JSON.stringify(files));
}
export function fixtureReferences(refs, variant) {
  return ['en', 'denied', 'custom'].includes(variant)
    ? { ...refs, nodeIds: ['text-d944889a-d034-4c84-923e-f8232aa17c21', 'text-955378d5-ebb4-4172-87d8-2644df298c29'] }
    : refs;
}
