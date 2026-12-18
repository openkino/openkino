// One fresh, unfiltered batch per invocation. This runner never issues a merge
// verdict. The protected verifier also requires the existing CI workflow.
import { desktopBlock, isolatedJob } from './desktop-session.mjs';
import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  writeFileSync,
  readFileSync,
  mkdirSync,
  existsSync,
  openSync,
  closeSync,
  renameSync,
  copyFileSync,
  readdirSync,
} from 'node:fs';
import assert from 'node:assert/strict';
import { digest } from './manifest.mjs';
import { localDecision } from './audit.mjs';
import { platforms } from './registry.mjs';
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const sha = git('rev-parse', 'HEAD');
const platform = process.platform + '-' + process.arch;
const suites = platforms[platform];
assert(suites && process.argv.length === 3);
const root = resolve(process.argv[2]),
  out = join(root, 'cert'),
  ci = join(root, 'ci');
mkdirSync(root, { recursive: true });
assert(!readdirSync(root).length, 'Fresh output required');
mkdirSync(ci);
const batch = process.env.ACCEPTANCE_BATCH || randomUUID();
assert.match(batch, /^[\w.-]{6,80}$/);
const env = {
  ...process.env,
  ACCEPTANCE_BATCH: batch,
  ACCEPTANCE_HEAD: process.env.ACCEPTANCE_HEAD || sha,
  ACCEPTANCE_BASE: process.env.ACCEPTANCE_BASE || git('rev-parse', 'origin/main'),
};
for (const k of [
  'OPENKINO_SIGN_IDENTITY',
  'OPENKINO_SIGN_KEYCHAIN',
  'OPENKINO_RELEASE_SIGNING',
  'OPENKINO_BUILD_UPDATE_ZIP',
  'OPENKINO_UPDATE_CHANNEL',
  'OPENKINO_PACKAGE_NAME',
  'OPENKINO_PACKAGE_BUNDLE_ID',
  'OPENKINO_FAST_BUILD',
  'VITE_DEV_SERVER_URL',
  'STUDIO_DATA_DIR',
  'ACCEPTANCE_APP',
])
  delete env[k];
const records = [];
const summary = {
  candidateSha: sha,
  treeSha: git('rev-parse', 'HEAD^{tree}'),
  headSha: env.ACCEPTANCE_HEAD,
  baseSha: env.ACCEPTANCE_BASE,
  platform,
  batchId: batch,
  records,
};
const save = () => writeFileSync(join(root, 'stages.json'), JSON.stringify(summary, null, 2));
const clean = () => {
  assert.equal(git('rev-parse', 'HEAD'), sha);
  assert(!git('status', '--porcelain'), 'Clean source required');
};
clean();
save();

function run(name, command, args, extra = {}) {
  const file = name.replace(':', '-') + '.log',
    log = join(ci, file);
  const fd = openSync(log, 'wx'),
    started = Date.now();
  console.log(new Date(), platform, batch, name);
  const r = spawnSync(command, args, {
    env: { ...env, ...extra },
    stdio: ['ignore', fd, fd],
    shell: process.platform === 'win32' && command === 'pnpm',
  });
  closeSync(fd);
  const status = r.status === 0 ? 'pass' : 'fail';
  records.push({
    name,
    command,
    args,
    started,
    durationMs: Date.now() - started,
    status,
    code: r.status,
    error: r.error?.message,
    log: file,
    digest: digest(readFileSync(log)),
  });
  save();
  console.log(name, status);
  return status === 'pass';
}

for (const target of ['typecheck', 'lint', 'format:check', 'test', 'unit-existing', 'build'])
  if (suites.includes(target))
    run(
      target,
      'pnpm',
      target === 'unit-existing' ? ['test', '--exclude=tests/project-isolation/**'] : ['run', target],
    );
const node = process.execPath;
const ciTest = mode =>
  run(
    mode,
    node,
    ['tests/project-isolation/ci.mjs', mode, process.platform, process.arch],
    mode === 'canvas' ? { OPENKINO_CANVAS_SCREENSHOTS: '1' } : {},
  );
ciTest('native');
ciTest('services');
if (suites.includes('desktop') && !isolatedJob()) {
  // Never spawn a GUI driver or move a staged runtime on a shared host.
  for (const name of ['desktop', 'canvas']) {
    const log = name + '.log';
    writeFileSync(join(ci, log), desktopBlock + '\n', { flag: 'wx' });
    records.push({
      name,
      status: 'blocked',
      code: null,
      log,
      digest: digest(readFileSync(join(ci, log))),
      error: desktopBlock,
    });
    console.log(name, 'blocked', desktopBlock);
  }
  save();
} else if (suites.includes('desktop')) {
  // CI exercises its own Node binary. Never overwrite a staged runtime.
  const staged = resolve('release/node-runtime'),
    saved = join(root, 'package-runtime');
  if (existsSync(staged)) renameSync(staged, saved);
  try {
    ciTest('desktop');
    ciTest('canvas');
  } finally {
    if (existsSync(staged)) renameSync(staged, join(root, 'ci-runtime'));
    if (existsSync(saved)) renameSync(saved, staged);
  }
}
clean();
if (suites.includes('package:desktop')) {
  const dest = join(root, 'package');
  if (run('package:desktop', 'pnpm', ['run', 'package:desktop'], { OPENKINO_PACKAGE_OUT: dest }))
    env.ACCEPTANCE_APP = join(dest, 'OpenKino-darwin-arm64/OpenKino.app');
}
clean();
run('acceptance-build', node, ['scripts/acceptance/build.mjs', out, 'base', 'head', 'head-dev']);
run('acceptance', node, ['scripts/acceptance/run.mjs', out, 'head']);
const dir = join(out, 'head-' + batch);
if (platform === 'darwin-arm64') {
  const fixtures = join(root, 'shared');
  mkdirSync(fixtures);
  for (const file of ['clock.mp4', 'band.png', 'poster.jpg', 'frames.json', 'frames.bin']) {
    const from = file.startsWith('frames.') ? join(dir, 'R01-D10S/cold1') : out;
    if (existsSync(join(from, file))) copyFileSync(join(from, file), join(fixtures, file));
  }
}
clean();
const result = localDecision(dir);
writeFileSync(join(root, 'eligibility.json'), JSON.stringify(result, null, 2));
console.log('Independent promotion required. Local decision', result.decision.allow);
assert.equal(result.decision.allow, false);
assert.equal(result.binding.candidateSha, sha);
assert.equal(result.binding.batchId, batch);
assert.equal(result.records, result.expectedOnHost);
assert(
  !result.missing.length &&
    !result.failures.length &&
    suites.every(s => records.some(r => r.name === s)) &&
    records.every(r => r.status === 'pass'),
  'Incomplete development batch',
);
