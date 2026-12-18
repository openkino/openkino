import { join } from 'node:path';
import { board, checkBox } from './marquee-check.mjs';
import { checkTurns } from './turns-check.mjs';
import { checkReading } from './reading-check.mjs';
export const inC = id => /^R0[467]-/.test(id);
const faults = {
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
export function inputC(item, variant, spec) {
  const phaseB = item.requirement !== 'R04';
  return {
    variant,
    phaseB,
    refs: spec.fixtures.引用,
    ...(phaseB ? {} : { board: board(item, variant, spec.fixtures.选区, spec.environment.viewportCssPx) }),
  };
}
export function inspectC(item, variant, spec, target, read) {
  const frames = read(target, 'frames');
  const env = read(target, 'env');
  const inputs = inputC(item, variant, spec);
  const host = inputs.phaseB ? read(target, 'host') : null;
  const log = read(target, 'actions');
  const f = spec.fixtures[item.fixture];
  const errors = new Set();
  const check = (ok, key) => {
    if (!ok) errors.add(key);
  };
  check(
    env.gpu.gpu_compositing === 'enabled' &&
      env.gpu.rasterization === 'enabled' &&
      !env.blocked.length &&
      !env.errors.length,
    'environment',
  );
  check(frames.length > 0 && frames.every((r, i) => !i || r.t >= frames[i - 1].t), 'timestamps');
  const ctx = { item, variant, frames, log, check, inputs, host, f };
  const result = { R04: checkBox, R06: checkTurns, R07: checkReading }[item.requirement](ctx);
  return { variant, frames: frames.length, ...result, failures: [...errors] };
}
export function runC({ item, control, spec, windowRun, observed, errors, read, save, name }) {
  for (const v of phaseCVariants(item)) {
    try {
      const target = windowRun(v, name, inputC(item, v, spec));
      const row = inspectC(item, v, spec, target, read);
      observed.push(row);
      if (v === 'fault') {
        const caught = row.failures;
        save(join(target, 'fault.json'), { control, caught });
        if (
          !control ||
          !faults[item.id].every(k => caught.includes(k)) ||
          caught.includes('environment') ||
          !row.injected
        )
          errors.push('missed fault');
      } else errors.push(...row.failures.map(k => v + ' ' + k));
    } catch (e) {
      errors.push(v + ' ' + e.message);
    }
  }
  if (item.id === 'R04-RATE' && !(Math.abs(observed[0]?.distance / observed[1]?.distance - 1) <= 0.02))
    errors.push('refresh drift');
  if (
    item.id === 'R04-POS' &&
    !(observed[0]?.distance === 0 && observed[2]?.distance > observed[1]?.distance && observed[1]?.distance > 0)
  )
    errors.push('progressive speed');
}
