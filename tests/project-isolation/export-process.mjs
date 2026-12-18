import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { build } from 'esbuild';
import { rm, mkdir } from 'node:fs/promises';
import { profile, read } from './offline-desktop.mjs';
import { exercise, setupBrowser } from './export-fixture.mjs';

async function stage(root, out, mode) {
  const child = spawn(path.resolve('release/node-runtime/node'), [out, root, mode], {
    env: {
      HOME: root,
      USERPROFILE: root,
      TMPDIR: root,
      STUDIO_DATA_DIR: root,
      OPENKINO_MEDIA_BIN: '/opt/homebrew/bin',
      OPENFILM_LIBRARY_URL: '',
      PATH: '/opt/homebrew/bin:/usr/bin:/bin',
      NODE_PATH: path.resolve('node_modules'),
    },
    timeout: 60000,
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  const exit = await new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });
  const crash = mode === 'resume';
  assert.deepEqual(exit, crash ? { code: null, signal: 'SIGKILL' } : { code: 0, signal: null });
  const data = await read(path.join(root, crash ? 'boundary.json' : 'result.json'));
  assert.equal(data.pid, child.pid);
  assert.equal(data.mode, mode);
  return { ...data, exit };
}

async function bundle(root) {
  const out = path.join(root, 'export.cjs');
  await build({
    entryPoints: ['tests/project-isolation/export-child.js'],
    outfile: out,
    platform: 'node',
    target: 'node22',
    bundle: true,
    packages: 'external',
    format: 'cjs',
    define: { 'import.meta.env.DEV': 'false', __OPENKINO_DISTRIBUTION__: 'false', __STUDIO_NATIVE_BUILD__: '{}' },
  });
  return out;
}

if (process.argv[2] === 'settings') {
  await mkdir('.local-data', { recursive: true });
  const root = await profile();
  try {
    await setupBrowser(root);
    const data = await stage(root, await bundle(root), 'settings');
    assert.equal(data.requests.filter(r => r.method === 'POST' && r.path.endsWith('/exports')).length, 1);
    console.log(JSON.stringify({ id: 'legacy-settings', data, passed: true }));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
} else await exercise(false, checkExport);

async function checkExport(root, test, trace) {
  const out = await bundle(root);
  const first = (trace.first = await stage(root, out, test.params.variant));
  const crash = test.group === 'E01';
  const last = crash ? (trace.restart = await stage(root, out, 'restart')) : first;
  trace.phases.push(...first.phases);
  if (crash && first.exit.signal === 'SIGKILL') trace.phases.push('terminate', ...last.phases);
  const history = crash ? [first, last] : [first];
  const global = (trace.global = {
    crossProjectAccess: history.flatMap(s => s.accesses).filter(id => id !== first.projectId).length,
    unauthorizedWrites: history.flatMap(s => s.writes).filter(w => w.projectId !== first.projectId).length,
    unrequestedNavigation: history.flatMap(s => s.navigation).length,
    duplicateCharges: history.flatMap(s => s.requests).filter(r => r.path.endsWith('/generations')).length,
  });
  assert.ok(history.every(s => s.accesses.length > 0));
  const checkpoint = first.boundaries[0];
  assert.ok(checkpoint);
  assert.deepEqual(checkpoint.outputs, []);
  assert.equal(first.base, checkpoint.rev);
  assert.equal(last.rev, first.base);
  assert.equal(last.projectId, first.projectId);
  const publications = last.writes.reduce(
    (n, w, i) => n + Math.max(0, w.outputs.length - (last.writes[i - 1]?.outputs.length ?? 0)),
    0,
  );
  trace.counts = {
    requests: history.flatMap(s => s.boundaries).length,
    writes: publications,
    versions: last.versions.length,
  };
  assert.equal(trace.counts.requests, crash ? 2 : 1);
  assert.equal(trace.counts.versions, publications);
  assert.deepEqual(
    last.versions,
    last.outputs.map(o => o.assetId),
  );
  const facts = (trace.facts = crash
    ? { rebuilds: last.renders.length, publications, outputRecords: last.outputs.length }
    : {
        badResultsPublished: last.artifacts.filter(h => h === checkpoint.after?.sha256).length,
        reposts: first.renders.length - 1,
      });
  for (const run of history)
    assert.equal(
      run.requests.filter(r => r.method === 'POST' && r.path.endsWith('/exports')).length,
      run.renders.length,
    );
  assert.equal(first.renders.length, 1);
  assert.equal(first.renders[0].rev, first.base);
  assert.equal(checkpoint.registered.length, 1);
  const [{ status, artifact }] = checkpoint.registered;
  assert.equal(status, 'built');
  assert.equal(artifact.sha256, checkpoint.before.sha256);
  assert.equal(artifact.size, checkpoint.before.size);
  assert.equal(last.final.exportId, first.exportId);
  assert.equal(last.final.revision, 'timeline:v2:' + first.base);
  if (crash) {
    assert.equal(first.studioExited, true);
    assert.notEqual(first.pid, last.pid);
    assert.equal(last.prior.status, 'built');
    assert.deepEqual(last.confirmations, [artifact.sha256]);
    assert.equal(last.start, first.start);
    assert.equal(last.final.status, 'published');
    assert.deepEqual(last.movies, [checkpoint.before]);
    assert.equal(last.outputs[0].revision, last.final.revision);
    assert.deepEqual(
      last.results.map(r => r.assetId),
      [last.outputs[0].assetId, last.outputs[0].assetId],
    );
    assert.equal(last.final.assetId, last.outputs[0].assetId);
  } else {
    assert.notEqual(checkpoint.after?.sha256, checkpoint.before.sha256);
    if (first.mode === 'hash') {
      assert.equal(checkpoint.decodedAfter.sha256, checkpoint.after.sha256);
      assert.equal(checkpoint.decodedAfter.size, checkpoint.before.size);
    } else if (first.mode === 'missing') assert.equal(checkpoint.after, null);
    else assert.equal(checkpoint.after.size, Math.floor(checkpoint.before.size / 2));
    assert.equal(last.final.status, 'invalid');
    assert.ok(last.results.every(r => r.error));
    assert.equal(publications, 0);
    assert.deepEqual(last.outputs, []);
    assert.equal(last.end, last.start);
  }
  return { facts, global };
}
