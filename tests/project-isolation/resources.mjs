// Build the real main-process services once. Each scenario owns a child,
// profile and JS heap. Only this test child can force garbage collection.
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { disposeProfile, profileEnv } from './fixture-process.js';
import design from './overall.json' with { type: 'json' };

const cases = design.cases.filter(
  c => c.group === 'S02' && (process.argv.length === 2 || process.argv.slice(2).includes(c.id)),
);
assert.ok(cases.length);
const bundle = await build({
  entryPoints: ['tests/project-isolation/resource-child.js'],
  write: false,
  platform: 'node',
  target: 'node22',
  bundle: true,
  packages: 'external',
  format: 'cjs',
  define: { 'import.meta.env.DEV': 'false', __OPENKINO_DISTRIBUTION__: 'false', __STUDIO_NATIVE_BUILD__: '{}' },
});
const failures = [];
for (const spec of cases) {
  const root = await mkdtemp(path.join(tmpdir(), 'runtime-load-'));
  const script = path.join(root, 'resource.cjs');
  const read = async () => JSON.parse(await readFile(path.join(root, 'trace.json'), 'utf8'));
  try {
    await writeFile(script, bundle.outputFiles[0].contents);
    await promisify(execFile)(process.execPath, ['--expose-gc', script, root, spec.id], {
      env: { ...profileEnv(root), PATH: process.env.PATH, NODE_PATH: path.resolve('node_modules') },
      windowsHide: true,
      timeout: design.fixture.deadlineMs.integration * (5 + (spec.params.batches ?? 1) * 3),
    });
    const trace = await read();
    assert.equal(trace.id, spec.id);
    assert.deepEqual(trace.phases, spec.phases);
    assert.deepEqual(trace.actual, spec.expect);
    assert.deepEqual(trace.global, design.globalExpect);
    console.log(JSON.stringify({ ...trace, passed: true }));
  } catch (e) {
    console.error(JSON.stringify({ ...(await read().catch(() => ({ id: spec.id }))), passed: false }), e);
    failures.push(spec.id);
  } finally {
    await disposeProfile(root);
  }
}
assert.deepEqual(failures, []);
