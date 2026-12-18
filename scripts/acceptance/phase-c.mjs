import { join } from 'node:path';
import { board, checkBox } from './marquee-check.mjs';
import { checkTurns } from './turns-check.mjs';
import { checkReading } from './reading-check.mjs';
import { faults, phaseCVariants } from './variants.mjs';
export { inC, phaseCVariants } from './variants.mjs';
export function inputC(item, variant, spec) {
  const phaseB = item.requirement !== 'R04';
  return {
    variant,
    phaseB,
    refs: spec.fixtures.引用,
    ...(phaseB ? {} : { board: board(item, variant, spec.fixtures.选区, spec.environment.viewportCssPx) }),
  };
}
// The reference Mac remains hardware-only. A secondary VM can prove
// interaction semantics, never a GPU case or the reference performance.
export function interactionRenderer(item, spec, env, platform = process.platform + '-' + process.arch) {
  const { viewportCssPx, dpr } = spec.environment;
  if (
    env.dpr !== dpr ||
    JSON.stringify(env.viewport) !== JSON.stringify(viewportCssPx) ||
    !Array.isArray(env.errors) ||
    env.errors.length ||
    !Array.isArray(env.blocked) ||
    env.blocked.length
  )
    return null;
  const modes = [env.gpu?.gpu_compositing, env.gpu?.rasterization];
  if (modes.every(m => m === 'enabled')) return 'accelerated';
  if (
    ['darwin-x64', 'linux-x64', 'win32-x64'].includes(platform) &&
    ['单元', '集成', '桌面'].includes(item.layer) &&
    modes.every(m => m === 'disabled_software')
  )
    return 'software';
  return null;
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
  const renderer = interactionRenderer(item, spec, env);
  check(renderer, 'environment');
  check(frames.length > 0 && frames.every((r, i) => !i || r.t >= frames[i - 1].t), 'timestamps');
  const ctx = { item, variant, frames, log, check, inputs, host, f };
  const result = { R04: checkBox, R06: checkTurns, R07: checkReading }[item.requirement](ctx);
  return { variant, renderer, frames: frames.length, ...result, failures: [...errors] };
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
