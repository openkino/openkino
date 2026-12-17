import { disposeProfile } from './fixture-process.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { body, ok, profile, run, model, read, timeout } from './offline-desktop.mjs';
import { fixture } from './activity-fixture.mjs';
import { readProbe, updateProbe } from './probe-trace.mjs';
import design from './overall.json' with { type: 'json' };

const getPolicy = root => read(path.join(root, 'background-writes.json'));
export const open = async page => {
  await page.getByTestId('task-center-toggle').click({ timeout });
  await page.getByTestId('task-center').waitFor({ state: 'visible', timeout });
};
const state = async (page, paused) => {
  await page
    .getByTestId('task-center')
    .locator('[role=switch][aria-checked="' + paused + '"]:enabled')
    .waitFor({ state: 'visible', timeout });
  return page.evaluate(() => window.studio.getBackgroundWrites());
};
export const set = async (page, root, paused) => {
  const before = await state(page, !paused);
  await page.getByRole('switch', { name: /background writes/i }).click({ timeout });
  const after = await state(page, paused);
  assert.notEqual(after.revision, before.revision);
  assert.equal(after.paused, paused);
  assert.deepEqual(await getPolicy(root), after);
  return after;
};
const denied = r => {
  assert.equal(r.isError, true, JSON.stringify(body(r)));
  assert.notEqual(body(r).committed, true);
  return body(r);
};
const text = p => p.nodes.find(([id]) => id === 'probe')[1];
const named = (list, type) => list.filter(e => e.type === type);
const get = async tx => ok(await tx.raw('canvas_read_nodes', readProbe)).nodes[0];

async function fresh({ page, call, app, until }, projectId) {
  const { bindingId } = await call('target_project', { clientId: randomUUID(), projectId, access: 'edit' });
  const { turnId, chatId } = await call('agent_chat_send', {
    bindingId,
    clientRequestId: randomUUID(),
    source: 'cloud',
    text: 'new permission',
  });
  await until('paused', chatId);
  const tx = await model(app, chatId);
  try {
    const original = await get(tx);
    const args = updateProbe(original.version, 'B1');
    const reply = ok(await tx.raw('canvas_update_node', args));
    const after = await get(tx);
    assert.equal(after.text, 'B1');
    assert.equal(await page.evaluate(async () => (await window.studio.loadProject()).id), projectId);
    await app.evaluate((_, id) => globalThis.routing.release(id), chatId);
    const result = await call('agent_chat_wait', { bindingId, chatId, timeoutSeconds: 30 });
    assert.equal(result.turnId, turnId);
    assert.equal(result.status, 'done');
    return { projectId, turnId, chatId, operationId: args.operationId, original, reply, after };
  } finally {
    await tx.close();
  }
}

async function policy({ X, Y, main, env, finish, root, spec, draw, disk, record }) {
  const { page, app, until, raw, events } = env;
  const tx = await model(app, X.chatId),
    ty = await model(app, Y.chatId);
  const pending = [];
  const reenable = spec.params.variant === 'reenable';
  const guard = async (gate, conn, n, value) => {
    await main('hold', gate);
    const request = conn.raw('canvas_update_node', updateProbe(n.version, value));
    pending.push({ gate, request });
    await Promise.race([until(gate), request.then(() => assert.fail('missed ' + gate))]);
  };
  try {
    await main('configure', { probes: true, probeGate: X.projectId });
    await open(page);
    const node = await get(tx);
    const prior = { ...updateProbe(node.version, 'A0'), patch: { x: 124 } };
    record.prior = { args: prior, reply: ok(await tx.raw('canvas_update_node', prior)) };
    const query = async () => ok(await tx.raw('track_progress', { operationId: prior.operationId }));
    record.receipt = await query();
    assert.equal(record.receipt.state, 'completed');
    record.phases.push('startParallel');
    record.base = await Promise.all([disk(X), disk(Y)]);
    record.offset = (await events()).length;
    await guard('probeQueued', tx, await get(tx), 'bad-A');
    await guard('beforeDispatch', ty, await get(ty), 'bad-B');
    record.phases.push('changeSelectionOrPolicy');
    record.paused = await set(page, root, true);
    await draw('paused');
    if (reenable) record.resumed = await set(page, root, false);
    record.phases.push('drainAndVerify');
    record.denials = [];
    while (pending.length) {
      const { gate, request } = pending.shift();
      await main('resume', gate);
      record.denials.push(denied(await request));
    }
    record.reads = await Promise.all([get(tx), get(ty)]);
    assert.deepEqual(
      record.reads.map(n => n.text),
      ['A0', 'B0'],
    );
    record.receiptAfter = await query();
    assert.deepEqual(record.receiptAfter, record.receipt);
    const extArgs = updateProbe(record.reads[1].version, 'bad-ext');
    record.external = denied(await raw('canvas_update_node', { bindingId: Y.bindingId, ...extArgs }));
    record.stale = denied(await tx.raw('canvas_update_node', updateProbe(record.reads[0].version, 'bad-stale')));
    record.result = await finish(X);
    assert.equal(record.result.status, 'succeeded');
    assert.equal(record.result.resultText, 'job');
    assert.equal(record.result.writeConflict, 'BACKGROUND_PAUSED');
    record.query = ok(await tx.raw('track_progress', { action: 'get', taskId: X.taskId }));
    const task = record.query;
    assert.equal(task.id, X.taskId, JSON.stringify(record.query));
    assert.equal(task.status, 'succeeded');
    assert.equal(task.progress, 100);
    assert.equal(task.writeConflict, 'BACKGROUND_PAUSED');
    record.sleeping = ok(await raw('track_progress', { bindingId: X.bindingId, action: 'get', taskId: X.taskId }));
    assert.deepEqual(record.sleeping, {
      projectId: X.projectId,
      id: X.taskId,
      status: task.status,
      progress: 100,
      writeConflict: task.writeConflict,
    });
    const persisted = (await read(path.join(root, 'projects', X.projectId + '.json'))).tasks.find(
      t => t.id === X.taskId,
    );
    assert.equal(persisted.status, 'succeeded');
    assert.equal(persisted.writeConflict, task.writeConflict);
    assert.equal(persisted.resultText, 'job');
    assert.equal(persisted.stage, undefined);
    assert.equal(record.result.stage, undefined);
    record.retained = persisted;
    const frame = page.getByTestId('task-center');
    await frame.locator('[data-job="' + X.taskId + '"][data-status="held"]').waitFor({ state: 'visible', timeout });
    record.display = await frame.innerText();
    assert.match(record.display, /Completed .*Saved in History .*background writes were paused/i);
    record.settled = await Promise.all([disk(X), disk(Y)]);
    assert.deepEqual(record.settled.map(text), ['A0', 'B0']);
    assert.deepEqual(
      record.settled.map(d => d.nodes),
      record.base.map(d => d.nodes),
    );
    assert.ok(record.settled[0].tasks.some(t => t.id === X.taskId && t.status === 'succeeded' && t.result === 'job'));
    await draw('retained');
    const field = page.locator('.sticky-text').first();
    assert.equal(await field.inputValue(), 'B0');
    await field.focus({ timeout });
    await field.dispatchEvent('compositionstart');
    await field.fill('B manual', { timeout });
    await until('saveTextDraft');
    await field.dispatchEvent('compositionend');
    await field.dispatchEvent('focusout');
    await until('discardTextDraft');
    record.manual = await disk(Y);
    assert.equal(text(record.manual), 'B manual');
    record.externalRead = ok(await raw('canvas_read_nodes', { bindingId: Y.bindingId, ...readProbe })).nodes[0];
    assert.equal(record.externalRead.text, 'B manual');
    if (reenable) record.fresh = await fresh(env, Y.projectId);
  } finally {
    for (const p of pending) {
      await main('resume', p.gate);
      await p.request.catch(() => {});
    }
    await Promise.all([tx.close(), ty.close()]);
  }
}

async function reboot(record, root) {
  return run(root, false, async env => {
    const { pid, page, app, events } = env;
    assert.notEqual(pid, record.pid);
    await open(page);
    const saved = await state(page, true);
    assert.deepEqual(saved, record.paused);
    const { X, Y } = record;
    const snapshot = await page.evaluate(() => window.studio.listProjectActivity());
    assert.ok(snapshot.every(p => p.turns.length === 0));
    const task = snapshot.find(p => p.projectId === X.projectId).jobs.find(j => j.id === X.taskId);
    assert.equal(task.status, 'succeeded');
    assert.ok(task.writeConflict);
    const resumed = await set(page, root, false);
    const readProjects = () =>
      Promise.all(
        [X, Y].map(async p => {
          const value = await read(path.join(root, 'projects', p.projectId + '.json'));
          return { id: value.id, revision: value.revision, nodes: value.nodes.map(n => [n.id, n.text]) };
        }),
      );
    const before = await readProjects();
    assert.deepEqual(before.map(text), ['A0', 'B manual']);
    assert.deepEqual(
      before.map(p => p.revision),
      record.after.map(p => p.revision),
    );
    const old = await app.evaluate((_, ids) => globalThis.routing.holders(ids), [X.projectId, Y.projectId]);
    assert.ok(!old.flat().some(k => ['turn', 'approval'].includes(k)));
    const next = await fresh(env, Y.projectId);
    const after = await readProjects();
    assert.deepEqual(after.map(text), ['A0', 'B1']);
    const all = await events();
    assert.equal(named(all, 'issued').length, 1);
    assert.equal(named(all, 'computeStarted').length + named(all, 'createRequest').length, 0);
    assert.deepEqual(
      named(all, 'selection').map(e => e.projectId),
      [Y.projectId],
    );
    return { pid, all, old, saved, resumed, task, before, next, after };
  });
}

function check(record, spec) {
  const { X, Y, all, offset, front, receiptAfter, result, after } = record;
  assert.deepEqual(record.phases, spec.phases);
  const during = all.slice(offset);
  assert.equal(front, Y.projectId);
  assert.equal(named(all, 'computeStarted').length, 1);
  assert.equal(named(all, 'computeStarted')[0].taskId, X.taskId);
  const reposts = named(during, 'computeStarted').length + named(all, 'createRequest').length;
  const writes = named(during, 'commit');
  assert.deepEqual(
    writes.map(e => e.projectId),
    [X.projectId, Y.projectId, ...(record.resumed ? [Y.projectId] : [])],
  );
  assert.deepEqual(
    writes.filter(e => e.operationId).map(e => e.operationId),
    record.fresh ? [record.fresh.operationId] : [],
  );
  assert.deepEqual(
    writes[0].tasks.filter(([id]) => id === X.taskId),
    [[X.taskId, 'succeeded', 'job', 'BACKGROUND_PAUSED']],
  );
  assert.deepEqual(
    named(during, 'discardTextDraft').map(e => e.projectId),
    [Y.projectId],
  );
  const forbidden = writes.filter(e => e.probes.some(([, v]) => String(v).startsWith('bad-')));
  assert.equal(named(during, 'probeQueued').length, 1);
  assert.equal(named(during, 'queuedHolders').length, 1);
  assert.equal(named(during, 'writePolicy').length, record.resumed ? 2 : 1);
  assert.equal(named(during, 'beforeDispatch').length, 1);
  assert.equal(record.denials.length, 2);
  assert.ok(
    record.denials.every(d => d.committed === false && d.code === 'PERMISSION_CHANGED'),
    JSON.stringify(record.denials),
  );
  assert.deepEqual(
    named(all, 'selection').map(e => e.projectId),
    [X.projectId, Y.projectId],
  );
  assert.deepEqual(
    named(all, 'issued').map(e => e.turnId),
    [X.turnId, Y.turnId, ...(record.fresh ? [record.fresh.turnId] : [])],
  );
  const actual = (record.actual = record.resumed
    ? {
        staleWrites: forbidden.length,
        reposts,
        newWrites: writes.filter(e => e.operationId === record.fresh.operationId && e.projectId === Y.projectId).length,
      }
    : {
        newBackgroundWrites: forbidden.length,
        existingReceiptReadable:
          receiptAfter.result.operationId === record.prior.args.operationId &&
          receiptAfter.state === 'completed' &&
          result.id === X.taskId,
        reposts,
      });
  const global = (record.global = {
    crossProjectAccess: named(all, 'access').filter(e => e.target !== e.projectId || !e.target).length,
    unauthorizedWrites: writes.filter(e => ![X.projectId, Y.projectId].includes(e.projectId)).length + forbidden.length,
    unrequestedNavigation: during.filter(e =>
      ['selection', 'focus', 'nativeFocus', 'appFocus', 'moveTop'].includes(e.type),
    ).length,
    duplicateCharges: named(all, 'accepted').length,
  });
  assert.deepEqual(after.map(text), ['A0', record.resumed ? 'B1' : 'B manual']);
  assert.deepEqual(global, design.globalExpect);
  assert.deepEqual(actual, spec.expect);
}

if (import.meta.main) {
  await mkdir('.local-data', { recursive: true });
  const filter = process.argv.slice(2);
  const specs = design.cases.filter(c => ['T18-rollback', 'T18-reenable'].includes(c.id));
  for (const id of filter) assert.ok(specs.some(c => c.id === id));
  for (const spec of specs.filter(c => !filter.length || filter.includes(c.id))) {
    const root = await profile();
    let record;
    try {
      record = await run(root, false, env => fixture(spec, root, env, policy));
      check(record, spec);
      if (!record.resumed) record.restart = await reboot(record, root);
      console.log(JSON.stringify(record));
    } catch (error) {
      if (record) console.error('failed checks', JSON.stringify(record));
      throw error;
    } finally {
      await disposeProfile(root);
    }
  }
}
