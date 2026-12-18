import sharp from 'sharp';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
export const previous = '7070f4fbca8559da93f7a3a4d8654b6eb0c11420';
export const inB = id => /^R(02|03|08|09|11)-/.test(id);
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
export function variants(item, models) {
  const p = item.params;
  if (item.id === 'R02-F11') return ['normal', 'caption'];
  if (item.id === 'R08-ONE') return ['normal', 'compose', 'only'];
  if (item.id === 'R09-REF') return ['normal', 'denied'];
  if (item.id === 'R11-CHECK') return ['normal', 'en', 'custom'];
  if (p.status || ['R09-REPAIR', 'R09-REPLACE', 'R09-OLD', 'R09-MISS'].includes(item.id)) return ['normal', 'en'];
  if (['R03-CON', 'R03-ERR', 'R11-STALE'].includes(item.id)) return ['normal', 'en'];
  if (/^R08-(ONE|MANY|SAME|REPEAT)$/.test(item.id)) return ['normal', 'compose'];
  if (item.id === 'R09-RACE')
    return ['delete', 'deny', 'node', 'nodeCancel', 'nodeLate', 'nodeImage', 'afterStage', 'beforeAdapter'];
  if (item.id === 'R09-EDIT')
    return ['text', 'reference', 'cancel', 'chat', 'scope', 'revision', 'intent', 'request', 'token', 'digest', 'send'];
  if (item.id === 'R09-IME') return ['ime', 'text', 'menu', 'file', 'late'];
  if (item.id === 'R09-QUEUE') return ['queue', 'steer', 'approvedQueue', 'approvedSteer', 'changedQueue'];
  if (item.id === 'R09-SCOPE') return ['chat', 'account', 'project'];
  if (item.id === 'R09-ENTER') return ['normal', 'plain', 'edited'];
  if (item.id === 'R02-FILE') return ['link', 'outside', 'directory', 'message'];
  if (p.cli === 'remainingTextCLIs') {
    const rest = models.filter(m => !['codex', 'claude'].includes(m.cli)).map(m => m.cli);
    if (!rest.length) throw Error('Missing remaining text CLI');
    return rest;
  }
  return [p.cli?.toLowerCase() ?? 'normal'];
}
