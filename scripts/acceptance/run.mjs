import { requireIsolatedJob } from './desktop-session.mjs';
import { journey } from './journey.mjs';
import { checkJourneys } from './journey-check.mjs';
import { packageProof } from './package-proof.mjs';
import { exerciseGate } from './gate-controls.mjs';
import { registration, inventory, rendererCases } from './registry.mjs';
import { releasePolicyDigest } from './policy.mjs';
import { isDeepStrictEqual as same } from 'node:util';
import { platform, arch, release, cpus } from 'node:os';
import { inspectPlayback } from './playback.mjs';
import { inC, runC } from './phase-c.mjs';
import { createRequire } from 'node:module';
import { previous, variants, inB, fixtureReferences } from './phase-b.mjs';
import { checkB, injectB } from './phase-b-check.mjs';
import { randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { checkSubtitles } from './subtitle.mjs';
import { spec, desktop, beforeSubtitleFix } from './desktop.mjs';
import { checkComposer, checkSend, checkPaint, checkVideo, read } from './check.mjs';
import { controls } from './pixels.mjs';
import { driveSend } from './send.mjs';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
import { digest, hashFiles, sharedInputs, treeDigest } from './manifest.mjs';
const save = (file, data) => writeFileSync(file, JSON.stringify(data, null, 2) + '\n');
const [out, name, ...filter] = process.argv.slice(2);
const root = resolve(out),
  performanceBaseSha = spec.diagnosticBaseline,
  baseSha = process.env.ACCEPTANCE_BASE || git('rev-parse', 'origin/main'),
  checkout = git('rev-parse', 'HEAD'),
  headSha = process.env.ACCEPTANCE_HEAD || checkout,
  candidateSha =
    name === 'previous'
      ? previous
      : name === 'base'
        ? performanceBaseSha
        : name === 'prior'
          ? beforeSubtitleFix
          : checkout;
const target = platform() + '-' + arch();
const treeSha = git('rev-parse', candidateSha + '^{tree}');
if (![baseSha, headSha, candidateSha].every(s => /^[0-9a-f]{40}$/.test(s))) throw Error('Invalid revision');
if (name === 'head' && !filter.length && git('status', '--porcelain')) throw Error('Full run requires a clean tree');

const buildId = read(join(root, name), 'revision').buildId;
const build = read(root, 'build');
if (
  build.id !== buildId ||
  build.suite !== treeDigest(resolve('scripts/acceptance')) ||
  JSON.stringify(build.inputs) !== JSON.stringify(sharedInputs(root))
)
  throw Error('Build manifest or inputs changed');
const useB = name === 'previous' || (name === 'head' && (!filter.length || filter.some(inB)));
for (const [bundle, expected] of [
  ['base', performanceBaseSha],
  [name, candidateSha],
  ...(useB ? [[name + '-dev', candidateSha]] : []),
]) {
  const source = read(join(root, bundle), 'revision');
  if (
    !buildId ||
    build.bundles[bundle] !== treeDigest(join(root, bundle)) ||
    source.buildId !== buildId ||
    source.ref !== expected ||
    source.suite !== git('rev-parse', 'HEAD:scripts/acceptance') ||
    git('status', '--porcelain', '--', 'scripts/acceptance')
  )
    throw Error('Rebuild from a committed test and product tree');
}
const suite = hashFiles(resolve('scripts/acceptance'));
if (
  !['base', 'previous', 'prior', 'head'].includes(name) ||
  suite['cases-v1.json'] !== '642c0abf9404839e66c108edee3d8030ca440fd6b964f260315a942e4b61bbe6'
)
  throw Error('Unreviewed suite or version');
const assigned = new Set(
  inventory()
    .cases.filter(x => x.platform === target)
    .map(x => x.id),
);
const cases = spec.cases.filter(c => assigned.has(c.id));
if (
  !assigned.size ||
  new Set(cases.map(c => c.id)).size !== assigned.size ||
  filter.some(f => !cases.find(c => c.id === f))
)
  throw Error('case registration');
// A shard that asks for the pixel fault also owns a fresh clean reference.
const selected = new Set(filter);
if (target === 'darwin-arm64' && selected.has('R01-MASK')) selected.add('R01-D10S');
const batchId = process.env.ACCEPTANCE_BATCH || randomUUID();
if (!/^[a-zA-Z0-9_.-]{6,80}$/.test(batchId)) throw Error('Invalid batch identifier');
const app = process.env.ACCEPTANCE_APP;
const requiresPack = cases.some(c => c.requirement === 'X01' && (!filter.length || selected.has(c.id)));
let proof, packageError;
if (requiresPack)
  try {
    if (!app || name !== 'head') throw Error('Missing production package');
    proof = packageProof(app, candidateSha);
  } catch (error) {
    packageError = error.message;
  }
const dir = join(root, name + '-' + batchId);
mkdirSync(dir);
const artifacts = {
  package: proof,
  ...hashFiles(join(root, name)),
  ...(useB
    ? { dev: hashFiles(join(root, name + '-dev')), samples: digest(readFileSync(join(root, 'samples.json'))) }
    : {}),
  video: digest(readFileSync(join(root, 'clock.mp4'))),
  band: digest(readFileSync(join(root, 'band.png'))),
  base: hashFiles(join(root, 'base')),
};
const common = {
  baseSha,
  performanceBaseSha,
  treeSha,
  platform: target,
  planDigest: suite['cases-v1.json'],
  policyDigest: releasePolicyDigest(resolve('.')),
  buildId,
  manifestDigest: digest(readFileSync(join(root, 'build.json'))),
  headSha,
  candidateSha,
  batchId,
  environment: {
    ...spec.environment,
    os:
      platform() !== 'darwin'
        ? platform() + ' ' + release()
        : execFileSync('sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim(),
    arch: process.arch,
    power:
      platform() !== 'darwin'
        ? []
        : execFileSync('pmset', ['-g', 'custom'], { encoding: 'utf8' })
            .split('\n')
            .filter(x => x.includes('powermode') || x.includes('Power')),
    cpu:
      platform() !== 'darwin'
        ? cpus()[0].model
        : execFileSync('sysctl', ['-n', 'machdep.cpu.brand_string'], { encoding: 'utf8' }).trim(),
  },
  artifactDigest: digest(JSON.stringify(artifacts)),
  suiteDigest: digest(JSON.stringify(suite)),
};
save(join(dir, 'batch.json'), {
  ...common,
  artifacts,
  suite,
  filter,
  packageError,
  resolved: cases.filter(c => !filter.length || selected.has(c.id)).map(c => c.id),
});
const results = [];
console.log(dir);
const median = a => [...a].sort((a, b) => a - b)[Math.floor(a.length / 2)];
for (const item of cases.filter(c => !filter.length || selected.has(c.id))) {
  const { id, params: p, requirement: r } = item;
  const folder = join(dir, id),
    start = Date.now(),
    observed = [],
    errors = [],
    completed = [];
  mkdirSync(folder);
  let blocked = false;
  const control = spec.detectorControls.find(c => c.parentId === id);
  const check = (ok, k) => {
    if (!ok) errors.push(k);
  };
  const windowRun = (label, n = name, extras) => {
    const target = join(folder, label);
    desktop(root, n, target, item, extras);
    completed.push(label);
    const env = read(target, 'env');
    check(
      !env.errors.length &&
        env.locale === (extras?.locale ?? spec.environment.locale) &&
        JSON.stringify(env.viewport) === JSON.stringify(spec.environment.viewportCssPx),
      'window',
    );
    return target;
  };
  try {
    // Run the offline transport even when its required renderer observation
    // is unavailable. A partial observation can never pass a desktop case.
    if (r !== 'X02' && r !== 'R10' && !(id === 'R01-MASK' && target !== 'darwin-arm64')) requireIsolatedJob();
    if (r === 'X01') {
      if (packageError) throw Error(packageError);
      await journey(root, folder, item, app);
      const details = await checkJourneys(folder, item);
      observed.push(details);
      errors.push(...details.errors);
      for (let j = 0; j < details.boots; j++) completed.push('boot' + j);
    } else if (r === 'X02') {
      const verdict = exerciseGate(item, spec, folder);
      observed.push(verdict);
      check(verdict.ok, 'incorrect decision');
      completed.push(p.fault);
    } else if (inC(id)) {
      runC({ item, control, spec, windowRun, observed, errors, read, save, name });
    } else if (inB(id)) {
      const models = createRequire(import.meta.url)(join(root, name, 'agent.cjs')).LOCAL_TEXT_MODELS;
      for (const v of variants(item, models)) {
        const locale =
          v === 'en' || v === 'custom' || p.lang === 'en' || (v === 'deny' && id === 'R09-RACE') ? 'en' : 'zh-CN';
        const target = windowRun(v, id.includes('DEV') ? name + '-dev' : name, {
          phaseB: true,
          refs: fixtureReferences(spec.fixtures.引用, v),
          variant: v,
          locale,
        });
        const host = read(target, 'host'),
          ui = read(target, 'ui');
        const failures = checkB(item, v, host, ui);
        const row = {
          variant: v,
          locale,
          failures,
          requests: host.wire.length,
          before: host.snapshots.find(q => q.tag === 'initial').requests,
          writes: host.writes.length,
          jobs: host.jobs.length,
          tags: ui.map(q => q.tag),
        };
        observed.push(row);
        errors.push(...failures.map(e => v + ' ' + e));
        if (control) {
          const injected = injectB(item, v, host, ui);
          save(join(target, 'fault.json'), injected);
          row.caught = injected.caught;
          check(injected.caught.includes(injected.reason), 'fault ' + id);
        }
      }
    } else if (r === 'R01') {
      if (p.faults) {
        const source =
          target === 'darwin-arm64' ? join(dir, 'R01-D10S', 'cold1') : process.env.ACCEPTANCE_MASK_REFERENCE;
        const o = controls(source, spec.fixtures[item.fixture], p.faults);
        observed.push(o);
        completed.push(...Object.keys(o));
        check(
          p.faults.every(k => o[k].failures.length) &&
            o['half-line'].failures.includes('body') &&
            !o.original.failures.length &&
            !o.caret.failures.length,
          'mask',
        );
      } else if (p.pairs) {
        const a = [],
          b = [];
        for (let i = 0; i < p.pairs; i++)
          for (const [label, n, series] of [
            ['base', 'base', a],
            ['candidate', name, b],
          ]) {
            const o = checkPaint(item, windowRun(label + i, n));
            observed.push({ label, i, ...o });
            series.push(o.p95);
            if (label === 'candidate') errors.push(...o.errors);
            else check(!o.errors.some(e => !['budget', 'pixels'].includes(e)), 'baseline measurement');
          }
        const ratio = median(b) / median(a);
        observed.push({ ratio });
        check(ratio <= item.assertions.p95RatioMax, 'performance');
      } else {
        for (let i = 1; i <= (p.cycles ?? 1); i++) {
          const o = checkPaint(item, windowRun('cold' + i));
          observed.push(o);
          errors.push(...o.errors);
        }
        if (p.cycles)
          check(observed.reduce((a, v) => a + v.samples, 0) === item.assertions.completeSamples, 'incomplete');
      }
    } else if (r === 'R05') {
      const f = spec.fixtures.视频;
      const clean = windowRun('clean');
      const normal = read(clean, 'video');
      if (p.width || id === 'R05-VID') {
        const subtitles = await checkSubtitles(root, clean, normal);
        save(join(clean, 'subtitles.json'), subtitles);
        errors.push(...subtitles.errors);
      }
      errors.push(...checkVideo(item, normal));
      if (id === 'R05-VID' || (p.selected && p.width < 500)) {
        const preview = read(clean, 'preview');
        const failure = inspectPlayback(read(clean, 'preview-playback'), f);
        if (failure) errors.push('preview ' + failure);
        check(
          preview.source &&
            preview.rect[2] > normal[0].player[2] &&
            preview.size.join(',') === '640,360' &&
            preview.controls &&
            preview.buttons[0].hits[0] === true &&
            preview.time >= f.minimumTimeIncreaseSec &&
            preview.paused,
          'preview playback',
        );
      }
      if (id === 'R05-VID') {
        const target = windowRun('export', name, { exportCard: true });
        const card = read(target, 'export');
        const failure = inspectPlayback(read(target, 'playback'), f);
        if (failure) errors.push('export ' + failure);
        check(
          card.size.join(',') === '640,360' &&
            card.fit === 'contain' &&
            card.duration === 15 &&
            card.paused &&
            card.time >= f.minimumTimeIncreaseSec &&
            card.events.length === 2 &&
            JSON.stringify(card.rect) === JSON.stringify(card.box),
          'edit playback',
        );
      }
      observed.push(normal);
      if (id === 'R05-TAB') {
        for (const [variant, playbackFault] of [
          ['delayed', 650],
          ['zero', 'zero'],
          ['short', 'short'],
          ['timeout', 2400],
        ]) {
          const target = windowRun(variant, name, { playbackFault });
          const video = read(target, 'video');
          const caught = checkVideo(item, video);
          const trace = video.find(s => s.playback).playback;
          const first = trace[0];
          const injection = trace.find(x => x.kind === 'injected');
          const peak = Math.max(...trace.map(x => x.time)) - first.baseline;
          observed.push({ variant, playbackFault, caught, peak });
          check(injection?.fault === playbackFault && trace.some(x => x.kind === 'frame'), variant + ' injection');
          if (variant === 'delayed') {
            check(
              !caught.length && trace.find(x => x.kind === 'play')?.t - first.t >= playbackFault,
              'delayed playback',
            );
          } else {
            const expected = variant === 'short' ? ['clock', 'premature pause'] : ['clock'];
            check(
              JSON.stringify(caught) === JSON.stringify(expected) &&
                video.at(-1).tag === 'spacePlay' &&
                trace.at(-1).t - first.t >= f.playWaitMs &&
                (variant === 'short'
                  ? peak > 0 && peak < f.minimumTimeIncreaseSec && trace.some(x => x.kind === 'playing')
                  : peak === 0 &&
                    (variant === 'zero'
                      ? trace.some(x => x.kind === 'playing' && x.rate === 0)
                      : !trace.some(x => x.kind === 'play' && x.t - first.t <= f.playWaitMs))),
              variant + ' playback',
            );
          }
        }
      }
      if (control) {
        const fault = read(windowRun('fault', name, { inject: true }), 'video'),
          caught = checkVideo(item, fault);
        observed.push({ caught });
        check(caught.includes('target') && caught.includes('clock'), 'overlay');
      }
    } else if (r === 'R10') {
      const normal = await driveSend(root, name, item);
      observed.push(normal);
      errors.push(...checkSend(item, normal));
      completed.push('adapter');
      if (control) {
        const fault = structuredClone(normal);
        fault.wire[1].prompt = fault.wire[1].prompt.replace(/<user_references>[^]*?<\/user_references>/, '');
        fault.wire[1].ids = [];
        const caught = checkSend(item, fault);
        observed.push({ fault, caught });
        check(caught.includes('adapter ids'), 'steer control');
      }
      if (rendererCases.has(id)) {
        const ui = read(
          windowRun('renderer', name, { refs: spec.fixtures.引用, files: spec.fixtures.附件 }),
          'composer',
        );
        errors.push(...checkComposer(item, ui));
      }
    } else throw Error('Missing driver');
  } catch (e) {
    blocked = e.code === 'DESKTOP_BLOCKED' && !errors.length;
    errors.push(e.message);
    if (!blocked) console.error(e);
  }
  const contract = registration(item, target);
  check(same([...completed].sort(), [...contract.variants].sort()), 'incomplete variants');
  check(observed.length > 0, 'empty');
  save(join(folder, 'observed.json'), { item, control, observed, errors });
  const files = hashFiles(folder);
  save(join(folder, 'files.json'), files);
  const row = {
    ...common,
    caseId: id,
    key: contract.key,
    shard: contract.shard,
    variants: completed,
    assertions: errors.length ? [] : contract.assertions,
    variant: p,
    observed: observed.map(o =>
      o.frames
        ? o
        : o.wire
          ? { requests: o.wire.length, ids: o.wire.map(x => x.ids) }
          : (o.caught ?? o.length ?? Object.keys(o)),
    ),
    errors,
    status: blocked || (packageError && r === 'X01') ? 'blocked' : errors.length ? 'fail' : 'pass',
    durationMs: Date.now() - start,
    evidenceUri: id + '/files.json',
    evidenceSha256: digest(readFileSync(join(folder, 'files.json'))),
  };
  if (spec.resultFields.some(k => row[k] === undefined)) throw Error('Incomplete result');
  save(join(folder, 'result.json'), row);
  results.push(row);
  save(join(dir, 'index.json'), results);
  console.log(id, row.status, errors, row.durationMs);
}
if (
  treeDigest(resolve('scripts/acceptance')) !== build.suite ||
  git('rev-parse', 'HEAD') !== checkout ||
  (proof && !same(proof, packageProof(app, candidateSha))) ||
  (!filter.length && !!git('status', '--porcelain')) ||
  releasePolicyDigest(resolve('.')) !== common.policyDigest ||
  digest(readFileSync(join(root, 'build.json'))) !== common.manifestDigest ||
  [name, 'base', ...(useB ? [name + '-dev'] : [])].some(
    bundle => build.bundles[bundle] !== treeDigest(join(root, bundle)),
  ) ||
  JSON.stringify(build.inputs) !== JSON.stringify(sharedInputs(root))
)
  throw Error('Build changed during replay');
if (results.some(r => r.errors.length) || (!filter.length && results.length !== cases.length)) process.exitCode = 1;
