import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import { profile, run, body } from './offline-desktop.mjs';
import { movie, ops, proofFiles, rows, counts, setupBrowser } from './export-fixture.mjs';
import { alternate, create, active, bind, disk, film } from './export-project.mjs';

async function legacy(root, { page, call, raw, events, app, pid }) {
  await app.evaluate(() => globalThis.routing.startStudio());
  try {
    const X = await create(root, { page, call }, 'X');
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
    const offset = (await events()).length;
    // Original protocol without a revision, operation ID or named target.
    const result = await call('export_edit', { bindingId });
    const { exportId } = result;
    assert.ok(exportId);
    const args = { editNodeId: nodeId, operationId: exportId };
    const retry = await call('export_edit', { bindingId, ...args });
    assert.equal(retry.duplicate, true);
    assert.equal(retry.assetId, result.assetId);
    const different = await raw('export_edit', { bindingId, ...args, base: before.rev });
    assert.equal(different.isError, true);
    assert.equal(body(different).code, 'VERSION_CONFLICT');
    const other = await bind(call, projectId);
    const read = await call('read_edit', { bindingId: other.bindingId, editNodeId: nodeId, exportId });
    assert.deepEqual(read.exportReceipt, { exportId, status: 'unknown' });
    const impersonate = await raw('export_edit', { bindingId: other.bindingId, ...args });
    assert.equal(impersonate.isError, true);
    assert.equal(body(impersonate).code, 'VERSION_CONFLICT');
    const request = { projectId, nodeId, exportId, base: edit.rev };
    const project = await disk(root, X);
    const media = await movie(root, project.assets[result.assetId].path);
    await page.evaluate(
      ({ projectId, nodeId }) => window.studio.videoEditor({ action: 'set_ratio', projectId, nodeId, ratio: '1:1' }),
      { projectId, nodeId },
    );
    const changed = await film(root, X);
    assert.notEqual(changed.rev, edit.rev);
    assert.equal(changed.doc.stage.w, changed.doc.stage.h);
    const observed = (await events()).slice(offset);
    const renders = observed.filter(e => e.type === 'render');
    const publications = observed.filter(e => e.type === 'publicationReturned');
    assert.equal(renders.length, 1);
    assert.equal(publications.length, 1);
    assert.deepEqual(
      observed.filter(e => ['createRequest', 'focus', 'selection', 'nativeFocus', 'show'].includes(e.type)),
      [],
    );
    await page.evaluate(() => window.studio.newProject('Y'));
    const Y = await create(root, { page, call }, 'Y');
    const saved = await disk(root, X);
    const ledger = counts(observed, saved);
    assert.deepEqual(ledger, { requests: 1, writes: 1, versions: 1 });
    const outputs = rows(saved);
    assert.equal(outputs.length, 1);
    assert.equal(outputs[0].assetId, result.assetId);
    return {
      id: 'legacy',
      counts: ledger,
      pid,
      X,
      Y,
      exportId,
      request,
      result,
      retry,
      other: read.exportReceipt,
      media,
      renders,
      publications,
      manual: changed.rev,
      outputs,
    };
  } finally {
    await app.evaluate(() => globalThis.routing.stopStudio());
  }
}

async function inspect(root, saved, { app, page, events, pid }) {
  await app.evaluate(() => globalThis.routing.startStudio());
  try {
    const { X, Y, request } = saved;
    assert.notEqual(pid, saved.pid);
    assert.equal(await active(page), Y.projectId);
    const offset = (await events()).length;
    const before = await disk(root, X);
    assert.equal(before.nodes.find(n => n.id === X.nodeId).edit.timelineFingerprint, saved.manual);
    assert.equal((await film(root, X)).rev, saved.manual);
    const marker = await proofFiles(root);
    const call = action => page.evaluate(r => window.studio.videoEditor(r), { ...request, action });
    const receipts = await Promise.all([call('inspect_export'), call('resume_export'), call('resume_export')]);
    for (const answer of receipts) {
      assert.equal(answer.status, 'published');
      assert.equal(answer.committed, true);
      assert.equal(answer.assetId, saved.result.assetId);
      assert.equal(answer.revision, 'timeline:v2:' + request.base);
    }
    assert.equal(await active(page), Y.projectId);
    assert.deepEqual(await disk(root, X), before);
    assert.deepEqual(await proofFiles(root), marker);
    assert.equal((await film(root, X)).rev, saved.manual);
    const during = (await events()).slice(offset);
    assert.ok(during.some(e => e.tool === 'resume_export' && e.projectId === X.projectId));
    assert.deepEqual(
      during.filter(e =>
        [
          'commit',
          'exportDecision',
          'render',
          'publicationRequested',
          'selection',
          'focus',
          'nativeFocus',
          'show',
          'createRequest',
          'timelineRename',
        ].includes(e.type),
      ),
      [],
    );
    const ledger = counts(during, await disk(root, X));
    assert.deepEqual(ledger, { requests: 0, writes: 0, versions: 1 });
    return {
      id: 'manual-after-publication',
      counts: ledger,
      pid,
      receipts,
      manual: saved.manual,
      during,
    };
  } finally {
    await app.evaluate(() => globalThis.routing.stopStudio());
  }
}

await mkdir('.local-data', { recursive: true });
const root = await profile();
try {
  await setupBrowser(root);
  const saved = await run(root, false, env => legacy(root, env));
  console.log(JSON.stringify({ ...saved, passed: true }));
  await alternate(root, saved, 'published');
  const after = await run(root, false, env => inspect(root, saved, env));
  console.log(JSON.stringify({ ...after, passed: true }));
} finally {
  await rm(root, { recursive: true, force: true });
}
