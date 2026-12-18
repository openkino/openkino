export const inB = id => /^R(02|03|08|09|11)-/.test(id);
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
export const inC = id => /^R0[467]-/.test(id);
export const faults = {
  'R04-R14A': ['no pan', 'target missed'],
  'R06-D1650C': ['old exposed'],
  'R07-NLU': ['reader displaced'],
};
export function phaseCVariants(item) {
  const { id } = item;
  const variants =
    id === 'R04-R14A'
      ? ['clock', 'real']
      : id === 'R04-RATE'
        ? ['60', '120', 'background']
        : id === 'R04-POS'
          ? ['32', '16', '5', 'corner']
          : id === 'R04-PAN'
            ? ['space', 'move', 'pick', 'click']
            : id === 'R07-IMGU'
              ? ['normal', 'above']
              : item.requirement === 'R07' && item.params.action === 'W'
                ? ['normal', 'wider']
                : id === 'R07-SU'
                  ? ['normal', 'delete']
                  : ['normal'];
  return faults[id] ? [...variants, 'fault'] : variants;
}
