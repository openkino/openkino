// Separate the Vitest partition from the opt-in real desktop entrypoints.
// Both commands verify observed results, including dynamically generated tests.
import { requireIsolatedJob } from '../../scripts/acceptance/desktop-session.mjs';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { constants, promises as fs } from 'node:fs';
import { machine } from 'node:os';
import path from 'node:path';
import { disposeProfile, profileEnv } from './fixture-process.js';
import connections from './pr1.json' with { type: 'json' };
import runtime from './pr2.json' with { type: 'json' };
import writes from './pr4.json' with { type: 'json' };
import jobs from './pr5.json' with { type: 'json' };
import overall from './overall.json' with { type: 'json' };

const node = process.execPath;
const directory = 'tests/project-isolation';
const read = async file => JSON.parse(await fs.readFile(file, 'utf8'));
const probes = ['T01-a', 'T01-b', 'T01-c', 'T01-d'];
const rounds = probes.flatMap(id => Array.from({ length: 5 }, (_, i) => [id, i + 1]));
const inventory = {
  'background-policy': 6,
  connection: 11,
  durable: 13,
  jobs: 65,
  'probe-service': 26,
  runtime: 21,
  'turn-security': 15,
  'write-queue': 4,
};

function host(platform, arch) {
  const target = platform + '-' + arch;
  assert.ok(['linux-x64', 'win32-x64', 'darwin-arm64', 'darwin-x64'].includes(target), target);
  assert.equal(process.platform, platform);
  assert.equal(process.arch, arch);
  const cpu = machine().toLowerCase();
  assert.ok(arch === 'arm64' ? cpu === 'arm64' : ['x86_64', 'amd64'].includes(cpu), cpu);
  if (process.env.GITHUB_ACTIONS === 'true') {
    assert.equal(process.env.RUNNER_OS, { darwin: 'macOS', linux: 'Linux', win32: 'Windows' }[platform]);
    assert.equal(process.env.RUNNER_ARCH, arch.toUpperCase());
  }
  if (platform === 'darwin') {
    const sysctl = name => execFileSync('/usr/sbin/sysctl', ['-in', name], { encoding: 'utf8' }).trim();
    assert.notEqual(sysctl('sysctl.proc_translated'), '1', 'Rosetta');
    assert.equal(sysctl('hw.optional.arm64') === '1', arch === 'arm64');
    if (arch === 'x64') assert.match(sysctl('machdep.cpu.brand_string'), /Intel/i);
  }
  if (platform === 'win32')
    assert.equal(process.env.PROCESSOR_ARCHITEW6432 || process.env.PROCESSOR_ARCHITECTURE, 'AMD64');
  console.log({ target, cpu, runner: process.env.RUNNER_ARCH, node: process.version });
  return target;
}

export function checkServices(report) {
  assert.equal(report.success, true);
  const results = new Map();
  for (const file of report.testResults) {
    assert.equal(file.status, 'passed', file.name);
    const key = path.basename(file.name, '.test.js');
    assert.ok(!results.has(key), key);
    const names = file.assertionResults.map(t => {
      assert.equal(t.status, 'passed', t.fullName);
      return t.fullName;
    });
    assert.equal(new Set(names).size, names.length, key);
    assert.equal(names.length, inventory[key], key);
    results.set(key, names);
  }
  assert.deepEqual([...results.keys()].sort(), Object.keys(inventory).sort());
  const required = {
    connection: connections.cases.filter(c => c.group === 'T08'),
    durable: writes.cases.filter(c => c.group.startsWith('D')),
    jobs: jobs.cases,
    runtime: runtime.cases,
  };
  for (const [key, cases] of Object.entries(required)) {
    for (const { id, title } of cases) {
      const name = key === 'jobs' ? id : id + ' ' + title;
      assert.ok(results.get(key).includes(name), name);
    }
  }
  for (const [id, round] of rounds) {
    const name = id + ' service ' + round;
    assert.ok(results.get('probe-service').includes(name), name);
  }
  const count = Object.values(inventory).reduce((a, b) => a + b);
  assert.equal(report.numPassedTests, count);
  assert.equal(report.numTotalTests, count);
  console.log({ passed: count, inventory });
}

async function services() {
  const root = await fs.mkdtemp(path.resolve('.local-data/ci-'));
  try {
    const file = path.join(root, 'vitest.json');
    execFileSync(
      node,
      [
        path.resolve('node_modules/vitest/vitest.mjs'),
        'run',
        directory + '/',
        '--reporter=verbose',
        '--reporter=json',
        '--outputFile.json=' + file,
      ],
      {
        env: { PATH: process.env.PATH, ...profileEnv(root) },
        stdio: 'inherit',
      },
    );
    checkServices(await read(file));
  } finally {
    await disposeProfile(root);
  }
}

async function native(target) {
  assert.notEqual(process.env.OPENKINO_FAST_BUILD, '1');
  for (const file of ['main', 'preload', 'canvas-query-worker', 'media-analysis-worker']) {
    execFileSync(node, ['--check', 'dist-electron/' + file + '.cjs']);
  }
  // Verify both native npm dependencies used by the Windows staging script.
  const { createCanvas } = await import('@napi-rs/canvas');
  const { default: sharp } = await import('sharp');
  const canvas = createCanvas(4, 4);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fd4522';
  ctx.fillRect(0, 0, 4, 4);
  const bytes = await sharp(canvas.toBuffer('image/png')).ensureAlpha().raw().toBuffer();
  assert.deepEqual([...bytes.subarray(0, 4)], [253, 69, 34, 255]);
  console.log('Parsed main, preload and workers, decoded native canvas pixels with sharp', sharp.versions.sharp);
  const media = path.resolve('.local-data/test-media');
  assert.equal((await read(path.join(media, 'manifest.json'))).target, target);
  for (const tool of ['ffmpeg', 'ffprobe']) {
    const file = tool + (process.platform === 'win32' ? '.exe' : '');
    const banner = execFileSync(path.join(media, 'bin', file), ['-version'], { encoding: 'utf8' }).split('\n')[0];
    assert.ok(banner.startsWith(tool + ' version '));
    console.log(banner);
  }
  if (process.platform === 'darwin') {
    const helpers = ['power', 'vision', 'cutout', 'local-video', 'local-person-video', 'vt-video'].map(
      n => 'openkino-' + n,
    );
    for (const name of [...helpers, 'composition-kernels.node']) {
      const file = path.resolve('dist-electron/native', name);
      execFileSync('/usr/bin/lipo', [file, '-verify_arch', process.arch === 'arm64' ? 'arm64' : 'x86_64']);
      console.log('Verified', name, process.arch);
    }
  }
}

function checkExits(runtime, cleanup, version) {
  assert.deepEqual(
    cleanup.map(r => r.pid),
    runtime.map(r => r.pid),
  );
  for (const { pid } of runtime) assert.ok(Number.isInteger(pid) && pid > 0);
  for (const r of runtime)
    assert.deepEqual(r, { pid: r.pid, platform: process.platform, arch: process.arch, version, packaged: false });
  for (const r of cleanup) assert.deepEqual(r, { pid: r.pid, code: 0, signal: null, forced: false });
}

export function checkDesktop(lines, expected, version) {
  const runtime = lines.filter(e => e.runtime).map(e => e.runtime);
  const cleanup = lines.filter(e => e.cleanup).map(e => e.cleanup);
  const records = lines.filter(e => e.id);
  assert.deepEqual(
    records.map(e => [e.id, e.round]),
    expected,
  );
  const pids = records.flatMap(e => (e.id === 'T18-rollback' ? [e.pid, e.restart.pid] : [e.pid]));
  assert.deepEqual(
    runtime.map(e => e.pid),
    pids,
  );
  checkExits(runtime, cleanup, version);
  for (const e of records) {
    assert.deepEqual(e.global, overall.globalExpect);
    console.log(
      JSON.stringify({
        id: e.id,
        round: e.round,
        pid: e.pid,
        restart: e.restart?.pid,
        actual: e.actual,
        global: e.global,
      }),
    );
  }
  console.log('Electron', version, process.arch, 'clean exits', pids.length);
}

async function desktop(canvas = false) {
  requireIsolatedJob();
  assert.ok(['darwin', 'win32'].includes(process.platform));
  const dest = path.resolve('release/node-runtime', path.basename(node));
  await fs.mkdir(path.dirname(dest), { recursive: true });
  try {
    await fs.copyFile(node, dest, constants.COPYFILE_EXCL);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    assert.ok(
      (await fs.readFile(node)).equals(await fs.readFile(dest)),
      'Use a clean checkout for the test Node runtime',
    );
  }
  const version = (await read('package.json')).devDependencies.electron;
  if (canvas) {
    const suites = [
      [
        'canvas-placement',
        [
          'double',
          'right',
          'sticky',
          'reduced',
          'keyboard',
          'toolbar',
          'upperFirst',
          'lowerFirst',
          'overlay',
          'agent',
          'explicit',
          'late',
          'bottom',
          'narrow',
          'narrowShort',
          'interrupted',
          'modal',
          'duplicate',
          'blockedCorners',
          'tallSelection',
        ],
        1,
      ],
      ['canvas-slots', ['slots-2', 'slots-1', 'slots-3', 'slots-123'], 3],
    ];
    for (const [name, expected, launches] of suites) {
      const data = execFileSync(node, [directory + '/' + name + '.mjs'], {
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'inherit'],
        env: { ...process.env, OPENKINO_TEST_EVIDENCE: '1' },
      });
      const lines = data
        .trim()
        .split(/\r?\n/)
        .map(row => JSON.parse(row));
      const passed = lines.filter(row => row.passed).map(row => row.passed);
      assert.deepEqual(passed, expected);
      const runtimes = lines.filter(row => row.runtime).map(row => row.runtime);
      assert.equal(runtimes.length, launches * expected.length);
      checkExits(
        runtimes,
        lines.filter(row => row.cleanup).map(row => row.cleanup),
        version,
      );
      console.log(
        JSON.stringify({
          name,
          passed,
          launches: runtimes.length,
          version,
          platform: process.platform,
          arch: process.arch,
        }),
      );
    }
    return;
  }
  const execute = (name, ids, expected) => {
    const data = execFileSync(node, [directory + '/' + name + '-desktop.mjs', ...ids], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
      maxBuffer: 16 * 1024 * 1024,
      env: { ...process.env, OPENKINO_TEST_EVIDENCE: '1', OPENKINO_ACTIVITY_SCREENSHOTS: '' },
    });
    checkDesktop(
      data
        .trim()
        .split(/\r?\n/)
        .map(s => JSON.parse(s)),
      expected,
      version,
    );
  };
  execute('probe', [...probes, 'T01-queued'], [...rounds, ['T01-queued', 1]]);
  const policy = ['T18-rollback', 'T18-reenable'];
  execute(
    'pause',
    policy,
    policy.map(id => [id, undefined]),
  );
}

if (import.meta.main) {
  const [mode, platform, arch] = process.argv.slice(2);
  const target = host(platform, arch);
  await fs.mkdir('.local-data', { recursive: true });
  if (mode === 'services') await services();
  else if (mode === 'native') await native(target);
  else if (mode === 'desktop') await desktop();
  else if (mode === 'canvas') await desktop(true);
  else assert.fail('Expected services, native, desktop or canvas');
}
