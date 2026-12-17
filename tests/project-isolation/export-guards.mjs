// Admit a publication from an explicit desktop confirmation. Invalidate
// the decision after admission, either before importing or at the last
// asynchronous operation before ProjectStore replaces the primary file.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { editProjectFilm } from '../../packages/film/studio/server/film.mjs';
import { open, set } from './pause-desktop.mjs';
import { profile, run, body } from './offline-desktop.mjs';
import { movie, ops, proofFiles, rows, versions, setupBrowser } from './export-fixture.mjs';
import { create, active, alternate, bind, disk, dir, film } from './export-project.mjs';

async function pause({ app, until }, name, invoke, at) {
  await app.evaluate((_, name) => globalThis.routing.hold(name), name);
  const pending = invoke();
  try {
    await Promise.race([
      until(name),
      pending.then(result => assert.fail('Missed ' + name + ' ' + JSON.stringify(result))),
    ]);
    await at();
  } finally {
    await app.evaluate((_, name) => globalThis.routing.resume(name), name);
    await pending.catch(() => {});
  }
  return pending;
}

async function build(root, env) {
  const { page, call, raw, events, pid } = env;
  const X = await create(root, env, 'X');
  const { projectId, nodeId, bindingId } = X;
  const before = await call('read_edit', { bindingId, editNodeId: nodeId });
  const edit = await call('apply_edit', {
    bindingId,
    editNodeId: nodeId,
    base: before.rev,
    ops,
    operationId: randomUUID(),
  });
  assert.equal(edit.committed, true);
  const request = { projectId, nodeId, exportId: randomUUID(), base: edit.rev };
  const early = await pause(
    env,
    'exportBuilt',
    () => raw('export_edit', { bindingId, editNodeId: nodeId, operationId: request.exportId, base: edit.rev }),
    async () => {
      assert.deepEqual(rows(await disk(root, X)), []);
      assert.equal((await proofFiles(root))[0].status, 'built');
    },
  );
  assert.ok(early.isError);
  const [marker] = await proofFiles(root);
  const artifact = await movie(root, path.join(root, 'export-builds', marker.key, 'artifact' + marker.artifact.ext));
  assert.equal(artifact.sha256, marker.artifact.sha256);
  assert.equal(marker.status, 'built');
  const renders = (await events()).filter(e => e.type === 'render');
  assert.equal(renders.length, 1);
  const requested = (await events()).filter(e => e.type === 'publicationRequested');
  assert.equal(requested.length, 1);
  assert.deepEqual(rows(await disk(root, X)), []);
  await page.evaluate(() => window.studio.newProject('Y'));
  const Y = await create(root, env, 'Y');
  return { pid, X, Y, request, marker, artifact, renders, requested, early: body(early).code };
}

async function interrupt(root, env, saved, id) {
  const { X, Y, request, marker } = saved;
  const { page, app, events, call, pid } = env;
  assert.notEqual(saved.pid, pid);
  assert.equal(await active(page), Y.projectId);
  const { bindingId } = await bind(call, Y.projectId);
  const selected = async () => (await call('canvas_view', { bindingId, action: 'get_state' })).selectedNodeIds;
  await call('canvas_view', { bindingId, action: 'select', nodeIds: [Y.nodeId] });
  assert.deepEqual(await selected(), [Y.nodeId]);
  const at = (await events()).length;
  const before = await disk(root, X);
  const foreign = await disk(root, Y);
  const invoke = action =>
    page.evaluate(
      async r => {
        try {
          return await window.studio.videoEditor(r);
        } catch (e) {
          return { error: e.message };
        }
      },
      { action, ...request },
    );
  assert.equal((await invoke('inspect_export')).status, 'built');
  await app.evaluate((_, recovery) => globalThis.routing.configure({ recovery }), {
    ...request,
    digest: marker.artifact.sha256,
    choices: ['publish'],
  });
  const gate = id === 'replace' ? 'afterExportConfirmation' : 'beforeExportCommit';
  let changed;
  const result = await pause(
    env,
    gate,
    () => invoke('resume_export'),
    async () => {
      const during = (await events()).slice(at);
      assert.deepEqual(
        during.filter(e => e.type === 'exportDecision').map(e => e.choice),
        ['publish'],
      );
      assert.equal(during.filter(e => e.type === 'publicationRequested').length, 1);
      assert.deepEqual(await disk(root, X), before);
      if (id === 'policy') {
        await open(page);
        const paused = await set(page, root, true);
        const resumed = await set(page, root, false);
        changed = { paused, resumed };
      } else if (id === 'logout') {
        const logout = await page.evaluate(() => window.studio.platformAuth({ action: 'logout' }));
        assert.equal(logout.authenticated, false);
        assert.ok((await events()).some(e => e.type === 'signedOut'));
        changed = logout;
      } else if (id === 'replace') {
        await app.evaluate((_, id) => globalThis.routing.recreate(id), X.projectId);
        assert.equal(await app.evaluate(() => globalThis.routing.restored()), true);
        changed = await app.evaluate((_, id) => globalThis.routing.instance(id), X.projectId);
        assert.ok(changed);
        assert.equal(before.jobInstance, marker.instance);
        assert.notEqual(changed, before.jobInstance);
      } else {
        assert.equal(id, 'revision');
        await editProjectFilm(dir(root, X), request.base, [{ op: 'stage', w: 240, h: 240 }]);
        changed = (await film(root, X)).rev;
        assert.notEqual(changed, request.base);
      }
    },
  );
  assert.match(
    result.error,
    id === 'policy'
      ? /Background writes paused/
      : id === 'logout'
        ? /local account changed/
        : id === 'replace'
          ? /instance has changed/
          : /timeline or its media changed/,
  );
  const after = await disk(root, X);
  assert.deepEqual(rows(after), []);
  if (id !== 'replace') assert.deepEqual(after, before);
  if (id === 'revision') assert.equal((await film(root, X)).rev, changed);
  const query = await invoke('inspect_export');
  assert.equal(query.status, ['revision', 'policy'].includes(id) ? 'conflict' : 'unknown');
  assert.equal(query.assetId, undefined);
  assert.equal(await active(page), Y.projectId);
  assert.deepEqual(await selected(), [Y.nodeId]);
  assert.deepEqual(await disk(root, Y), foreign);
  const during = (await events()).slice(at);
  assert.deepEqual(
    during.filter(e =>
      ['render', 'publicationReturned', 'selection', 'focus', 'nativeFocus', 'show', 'createRequest'].includes(e.type),
    ),
    [],
  );
  const writes = during.filter(e => e.type === 'commit' && e.outputs.length);
  const counts = {
    requests: saved.requested.length + during.filter(e => e.type === 'publicationRequested').length,
    writes: writes.length,
    versions: versions(after).length,
  };
  assert.deepEqual(counts, { requests: 2, writes: 0, versions: 0 });
  return {
    id: 'expired-' + id,
    pid,
    saved,
    gate,
    changed,
    result,
    query,
    during,
    counts,
    mainErrors: env.mainErrors,
    dispatchConflicts: [
      result.error
        .replace('Error invoking remote method', 'Error occurred in handler for')
        .replace(': Error: ', id === 'replace' ? ': Error: ' : ': ToolRecoveryError: '),
    ],
  };
}

await mkdir('.local-data', { recursive: true });
for (const id of ['logout', 'replace', 'revision', 'policy']) {
  if (process.argv.length > 2 && !process.argv.slice(2).includes(id)) continue;
  const root = await profile();
  const host = test =>
    run(root, false, async env => {
      await env.app.evaluate(() => globalThis.routing.startStudio());
      try {
        return await test(env);
      } finally {
        await env.app.evaluate(() => globalThis.routing.stopStudio());
      }
    });
  try {
    await setupBrowser(root);
    const saved = await host(env => build(root, env));
    if (id === 'logout') await alternate(root, saved, 'built');
    const result = await host(env => interrupt(root, env, saved, id));
    console.log(JSON.stringify({ ...result, passed: true }));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
