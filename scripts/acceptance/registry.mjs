// This module is also loaded, without third-party dependencies, from the
// protected test revision. Do not import candidate code here.
import spec from './cases-v1.json' with { type: 'json' };
import { variants as nestedB, inB } from './variants.mjs';
import { phaseCVariants, inC } from './variants.mjs';
export { spec };
export const layers = { 单元: 'unit', 集成: 'integration', 桌面: 'desktop', GPU: 'gpu' };
export const rendererCases = new Set([
  'R10-DRAFTDEL',
  'R10-QUEUEDEL',
  'R10-CHANGE',
  'R10-PLAIN',
  'R10-STEER',
  'R10-MEDIA',
]);
export const journeys = { BUSY: 1, PLAY: 1, SEND: 2, LEGACY: 2, SWITCH: 1, PACK: 3 };
const contracts = {
  R01: 'checkPaint',
  R02: 'checkB',
  R03: 'checkB',
  R04: 'checkBox',
  R05: 'checkVideo',
  R06: 'checkTurns',
  R07: 'checkReading',
  R08: 'checkB',
  R09: 'checkB',
  R10: 'checkSend',
  R11: 'checkB',
  X01: 'inspectJourney',
  X02: 'decide',
};
const models = ['codex', 'claude', 'antigravity'].map(cli => ({ cli }));
export function expectedVariants(item) {
  const { id, requirement: r, params: p } = item;
  if (inB(id)) return nestedB(item, models);
  if (inC(id)) return phaseCVariants(item);
  if (r === 'R01') {
    if (p.faults) return ['original', 'caret', ...p.faults];
    if (p.pairs) return Array.from({ length: p.pairs }, (_, i) => ['base' + i, 'candidate' + i]).flat();
    return Array.from({ length: p.cycles ?? 1 }, (_, i) => 'cold' + (i + 1));
  }
  if (r === 'R05') {
    if (id === 'R05-TAB') return ['clean', 'delayed', 'zero', 'short', 'timeout'];
    if (id === 'R05-VID') return ['clean', 'export'];
    return id === 'R05-500R1H' ? ['clean', 'fault'] : ['clean'];
  }
  if (r === 'R10') return rendererCases.has(id) ? ['adapter', 'renderer'] : ['adapter'];
  if (r === 'X01') return Array.from({ length: journeys[p.scenario] }, (_, i) => 'boot' + i);
  if (r === 'X02') return [p.fault];
  throw Error('Unregistered case ' + id);
}
export function registration(c, platform) {
  const variants = expectedVariants(c),
    id = c.id;
  const control = spec.detectorControls.some(x => x.parentId === id);
  if (!variants.length || !contracts[c.requirement] || !layers[c.layer]) throw Error('No registered driver ' + id);
  return {
    key: platform + '/' + id,
    id,
    platform,
    arch: platform.split('-')[1],
    params: c.params,
    hardware: c.layer === 'GPU',
    shard: platform + '/' + layers[c.layer],
    variants,
    assertions: [contracts[c.requirement], ...(control ? ['reject:' + id] : [])],
  };
}
const ci = ['lint', 'format:check', 'build', 'unit-existing', 'native', 'services'];
export const platforms = {
  'darwin-arm64': [...ci, 'desktop', 'canvas', 'typecheck', 'test', 'package:desktop'],
  'darwin-x64': [...ci, 'desktop', 'canvas', 'typecheck'],
  'win32-x64': [...ci, 'desktop', 'canvas'],
  'linux-x64': ci,
};
export function inventory() {
  const actual = spec.cases.map(x => x.id);
  if (
    !actual.length ||
    new Set(actual).size !== actual.length ||
    actual.length !== spec.mergePolicy.requiredCaseCount ||
    JSON.stringify(actual.sort()) !== JSON.stringify([...spec.mergePolicy.requiredIds].sort())
  )
    throw Error('Broken inventory');
  const cases = Object.keys(platforms).flatMap(platform =>
    spec.cases
      .filter(
        c => platform === 'darwin-arm64' || (c.layer !== 'GPU' && (c.layer !== '桌面' || platform !== 'linux-x64')),
      )
      .map(c => registration(c, platform)),
  );
  return {
    cases,
    shards: [...new Set(cases.map(c => c.shard))],
    suites: Object.entries(platforms).flatMap(([p, suites]) => suites.map(s => p + '/ci/' + s)),
  };
}
