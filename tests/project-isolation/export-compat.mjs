import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import path from 'node:path';
import { profile, run, body } from './offline-desktop.mjs';
import { movie, ops, counts, image, proofFiles, rows, setupBrowser } from './export-fixture.mjs';
import { create, dir, disk } from './export-project.mjs';

async function compatibility(root, env) {
  const { app, page, call, events, pid, until, raw } = env;
  await app.evaluate(() => globalThis.routing.startStudio());
  const hold = path.join(root, 'hold-render');
  let pending;
  try {
    const X = await create(root, { page, call }, 'X');
    const { nodeId, bindingId } = X;
    const read = () => call('read_edit', { bindingId });
    const initial = await read();
    const apply = (base, ops) =>
      call('apply_edit', { bindingId, editNodeId: nodeId, base, ops, operationId: randomUUID() });
    const first = await apply(initial.rev, ops);
    const start = (await events()).length;
    await writeFile(hold, '1', { flag: 'wx' });
    const send = (args = {}) => call('export_edit', { bindingId, ...args });
    pending = Promise.all([send(), send()]);
    await Promise.race([
      Promise.all([until('secondExport'), until('renderActive')]),
      pending.then(() => assert.fail('No overlap')),
    ]);
    const during = (await read()).exportReceipt;
    assert.equal(during.status, 'rendering');
    const [row] = await proofFiles(root);
    assert.equal(row.status, 'rendering');
    const active = (await events()).slice(start).filter(e => e.type === 'renderActive');
    assert.ok(active.length > 0 && active.every(e => e.jobId === row.jobId));
    await rm(hold);
    const both = await pending;
    assert.ok(both.every(r => r.exportId === during.exportId && r.committed));
    assert.equal(both.filter(r => !r.duplicate).length, 1);
    const after = await read();
    const duplicate = await send({ base: first.rev, operationId: during.exportId });
    assert.equal(duplicate.duplicate, true);
    assert.equal(duplicate.assetId, after.exportReceipt.assetId);
    const old = await disk(root, X);
    assert.deepEqual(counts((await events()).slice(start), old), { requests: 1, writes: 1, versions: 1 });
    // Replace bytes at the original path without changing film.html.
    await image(dir(root, X), '#22dd77');
    const changed = await raw('export_edit', { bindingId });
    assert.equal(changed.isError, true);
    assert.equal(body(changed).code, 'VERSION_CONFLICT');
    assert.deepEqual((await read()).exportReceipt, after.exportReceipt);
    assert.deepEqual(await disk(root, X), old);
    await image(dir(root, X));
    const explicit = await send({ base: first.rev, operationId: randomUUID() });
    assert.notEqual(explicit.exportId, during.exportId);
    assert.equal(explicit.duplicate, false);
    assert.deepEqual((await read()).exportReceipt, after.exportReceipt);
    const second = await apply(first.rev, [{ op: 'track', track: 0, field: 'locked', value: true }]);
    assert.notEqual(second.rev, first.rev);
    assert.equal((await read()).exportReceipt, undefined);
    const next = await send();
    assert.equal(next.revision, 'timeline:v2:' + second.rev);
    assert.notEqual(next.exportId, during.exportId);
    assert.notEqual(next.exportId, explicit.exportId);
    const final = (await read()).exportReceipt;
    assert.equal(final.exportId, next.exportId);
    const history = (await call('read_edit', { bindingId, exportId: during.exportId })).exportReceipt;
    assert.deepEqual(history, after.exportReceipt);
    const saved = await disk(root, X);
    const timeline = (await events()).slice(start);
    const renders = timeline.filter(e => e.type === 'render');
    assert.deepEqual(
      renders.map(r => r.rev),
      [first.rev, first.rev, second.rev],
    );
    const ledger = counts(timeline, saved);
    assert.deepEqual(ledger, { requests: 3, writes: 3, versions: 3 });
    const movies = [];
    for (const record of rows(saved)) movies.push(await movie(root, saved.assets[record.assetId].path));
    assert.equal(movies.length, 3);
    return {
      id: 'legacy-compat',
      pid,
      during,
      jobId: row.jobId,
      both,
      duplicate,
      changed: body(changed).code,
      explicit,
      final,
      history,
      renders,
      counts: ledger,
      movies,
    };
  } finally {
    await rm(hold, { force: true });
    await pending?.catch(() => {});
    await app.evaluate(() => globalThis.routing.stopStudio());
  }
}

await mkdir('.local-data', { recursive: true });
const root = await profile();
try {
  await setupBrowser(root);
  const data = await run(root, false, env => compatibility(root, env));
  console.log(JSON.stringify({ ...data, passed: true }));
} finally {
  await rm(root, { force: true, recursive: true });
}
