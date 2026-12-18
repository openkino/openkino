import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { profile, run, body, timeout } from './offline-desktop.mjs';
import { desktop } from './probe-desktop.mjs';
import { fixture } from './activity-fixture.mjs';
import { readProbe, updateProbe, limit } from './probe-trace.mjs';
import { open } from './pause-desktop.mjs';
import design from './overall.json' with { type: 'json' };

const by = (all, type) => all.filter(e => e.type === type);
const focus = all => all.filter(e => ['focus', 'nativeFocus', 'appFocus', 'moveTop'].includes(e.type));
const scopeErrors = (all, identities) =>
  by(all, 'access').filter(
    e =>
      !e.projectId ||
      e.projectId !== e.target ||
      (e.internal && identities.find(t => t.turnId === e.turnId)?.projectId !== e.projectId),
  );
const identity = (projectId, { chatId, turnId }) => ({ projectId, chatId, turnId });
const phases = ['startParallel', 'changeSelectionOrPolicy', 'drainAndVerify'];

async function switching(root, ctx, spec) {
  const { ids, select, disk, events, main, start, until, hold, resume, flush } = await desktop(root, ctx, ['A', 'B']);
  const pids = Object.values(ids);
  const scopes = () => main('scopes', pids);
  const r = { id: spec.id, pid: ctx.pid, ids, phases: [phases[0]], cycles: [] };
  const turns = {};
  let held = false;
  try {
    turns.A = await start('A');
    await select('B');
    turns.B = await start('B');
    r.turns = pids.map((id, i) => identity(id, turns[i ? 'B' : 'A']));
    const get = async label => (await turns[label].call('canvas_read_nodes', readProbe)).nodes[0];
    const versions = { A: await get('A'), B: await get('B') };
    assert.deepEqual([versions.A.text, versions.B.text], ['A0', 'B0']);
    r.offset = (await events()).length;
    r.initial = await scopes();
    assert.equal(r.initial.active.length, 2);
    r.phases.push(phases[1]);
    const expected = [];
    const steps = spec.params.switches;
    assert.equal(steps, 100);
    for (let i = 1; i <= steps; i++) {
      const front = i % 2 ? 'A' : 'B',
        other = i % 2 ? 'B' : 'A';
      const next = other + i;
      const args = updateProbe(versions[other].version, next);
      if (i === 1) {
        await hold('beforeDispatch', ids[other]);
        held = true;
      }
      const write = turns[other].call('canvas_update_node', args);
      write.catch(() => {});
      if (held)
        await Promise.race([until('beforeDispatch'), write.then(() => assert.fail('first write missed barrier'))]);
      expected.push(ids[front]);
      const [, read] = await limit(Promise.all([select(front), get(front)]), timeout, 'switch ' + i);
      assert.equal(read.text, versions[front].text);
      if (held) {
        await resume('beforeDispatch');
        held = false;
      }
      const reply = await write;
      assert.equal(reply.operationId, args.operationId);
      const saved = await get(other);
      assert.equal(saved.text, next);
      assert.notEqual(saved.version, args.expectedVersion);
      versions[other] = saved;
      const observed = await scopes();
      assert.equal(observed.active.length, 2);
      assert.ok(observed.active.every(t => !t.window && t.access === 'edit'));
      assert.equal(observed.writes.paused, false);
      r.cycles.push({
        i,
        front,
        read: read.text,
        operationId: args.operationId,
        revision: reply.revision,
        project: other,
        saved: saved.text,
        observed,
      });
    }
    r.phases.push(phases[2]);
    r.stale = [];
    for (const k of ['A', 'B']) {
      const answer = await turns[k].raw('canvas_view', { action: 'select', nodeIds: ['probe'] });
      r.stale.push(body(answer));
      assert.equal(answer.isError, true);
      assert.equal(body(answer).state, 'waiting');
    }
    r.clock = await main('watchIdle', ids.A);
    r.status = await Promise.all([turns.A.end(), turns.B.end()]);
    assert.deepEqual(
      r.status,
      r.turns.map(t => ({ turnId: t.turnId, status: 'done' })),
    );
    await flush();
    await until('idleReclaimed');
    r.end = await scopes();
    r.disk = await disk();
    r.all = await events();
    assert.deepEqual(r.disk.A.probe, 'A100');
    assert.deepEqual(r.disk.B.probe, 'B99');
    const rows = r.all.slice(r.offset);
    const selections = by(rows, 'selection').map(e => e.projectId);
    assert.deepEqual(selections, expected);
    assert.deepEqual(
      by(r.all, 'issued').map(e => identity(e.projectId, e)),
      r.turns,
    );
    assert.deepEqual(
      by(r.all, 'revoked')
        .map(t => t.turnId)
        .sort(),
      r.turns.map(t => t.turnId).sort(),
    );
    assert.equal(by(rows, 'reauthorize').length + by(rows, 'grant').filter(e => e.internal).length, 0);
    assert.equal(by(rows, 'prepare').filter(e => e.endpoint).length, 0);
    assert.equal(by(rows, 'view').length, 0);
    const writes = by(rows, 'commit');
    assert.equal(new Set(r.cycles.map(c => c.operationId)).size, steps);
    assert.deepEqual(
      writes.map(w => [w.operationId, w.projectId, w.turnId, w.probes.find(([k]) => k === 'probe')[1]]),
      r.cycles.map(c => [c.operationId, ids[c.project], turns[c.project].turnId, c.saved]),
    );
    assert.deepEqual(
      by(rows, 'probeRead').map(e => [e.projectId, e.turnId, e.value]),
      r.cycles.flatMap(c => [
        [ids[c.front], turns[c.front].turnId, c.read],
        [ids[c.project], turns[c.project].turnId, c.saved],
      ]),
    );
    assert.equal(by(rows, 'writePolicy').length, 0);
    assert.equal(by(rows, 'idleReclaimed').length, 1);
    assert.deepEqual(
      r.end.instances.map(i => [i.state, i.holders, i.queued]),
      [
        ['absent', [], false],
        ['ready', ['window'], false],
      ],
    );
    const navigation = selections.filter((id, i) => id !== expected[i]).length + focus(rows).length;
    const unauthorized = writes.filter(w => r.turns.find(t => t.turnId === w.turnId)?.projectId !== w.projectId);
    r.global = {
      crossProjectAccess: scopeErrors(rows, r.turns).length,
      unauthorizedWrites: unauthorized.length,
      unrequestedNavigation: navigation,
      duplicateCharges: by(rows, 'createRequest').length,
    };
    r.actual = {
      navigationsWithoutRequest: navigation,
      writesWhileDisabled: writes.filter((_, i) => r.cycles[i].observed.writes.paused).length,
      reposts: writes.length - new Set(writes.map(e => e.operationId)).size + by(rows, 'createRequest').length,
      obsoleteGrants: r.end.active.length + r.end.instances.flatMap(i => i.holders).filter(h => h !== 'window').length,
    };
    return r;
  } catch (error) {
    console.error(
      JSON.stringify({
        failed: spec.id,
        steps: r.cycles.length,
        last: r.cycles.at(-1),
        end: r.end,
        tail: (await events()).slice(-8),
      }),
    );
    throw error;
  } finally {
    if (held) await resume('beforeDispatch');
    await Promise.all(Object.values(turns).map(t => t.close()));
  }
}

// Replay the very same notice. The negative control erases only this
// renderer's memory of that particular delivered event, for one lookup.
async function loseNotificationHistory(page, notice) {
  await page.evaluate(({ instanceId, eventId }) => {
    const read = Map.prototype.get;
    window.lostNotice = null;
    Map.prototype.get = function (key) {
      const value = read.call(this, key);
      if (key === instanceId && value?.ids instanceof Set && value.ids.has(eventId)) {
        Map.prototype.get = read;
        window.lostNotice = eventId;
        return undefined;
      }
      return value;
    };
    window.restoreHistory = () => {
      Map.prototype.get = read;
    };
  }, notice);
}

async function mixed({ env, X, Y, main, record: r, draw, disk, finish, current }, negative) {
  const { call, page, events } = env;
  const job = page
    .getByTestId('task-center')
    .locator('[data-project="' + X.projectId + '"] [data-job="' + X.taskId + '"]');
  const wait = async state => {
    await page
      .getByTestId('task-center')
      .locator('[data-job="' + X.taskId + '"][data-status="' + state + '"]')
      .waitFor({ timeout });
    assert.equal(await job.count(), 1);
    return job.innerText();
  };
  const at = p => call('target_project', { bindingId: p.bindingId, projectId: p.projectId, access: 'read' });
  const poll = () => call('track_progress', { bindingId: X.bindingId, action: 'get', taskId: X.taskId });
  const frames = () =>
    page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
  r.phases.push(phases[0]);
  const initial = await events();
  const [accepted] = by(initial, 'textAccepted');
  assert.equal(accepted.taskId, X.taskId);
  const task = r.before[0].tasks.find(t => t.id === X.taskId);
  assert.equal(task.request, accepted.requestId);
  assert.equal(task.status, 'running');
  const selected = by(initial, 'selection');
  assert.deepEqual(
    selected.map(e => e.projectId),
    [X.projectId, Y.projectId],
  );
  assert.ok(initial.indexOf(accepted) < initial.indexOf(selected[1]));
  await open(page);
  r.running = await wait('running');
  await frames();
  r.phases.push(phases[1]);
  await main('configure', { pauseSignals: true });
  r.manual = await page.evaluate(async () => {
    const p = await window.studio.dispatch({ type: 'patch_node', id: 'probe', patch: { text: 'B1' } });
    return { id: p.id, revision: p.revision };
  });
  assert.equal(r.manual.id, Y.projectId);
  r.observed = await Promise.all([
    at(X),
    at(Y),
    poll(),
    call('canvas_read_nodes', { bindingId: Y.bindingId, ...readProbe }),
  ]);
  const [a, b, p, node] = r.observed;
  assert.equal(a.background, true);
  assert.equal(a.snapshot.id, X.projectId);
  assert.equal(a.snapshot.revision, r.before[0].revision);
  assert.equal(b.background, false);
  assert.equal(b.snapshot.id, Y.projectId);
  assert.equal(b.snapshot.revision, r.manual.revision);
  assert.equal(node.nodes[0].text, 'B1');
  assert.equal(p.projectId, X.projectId);
  assert.equal(p.id, X.taskId);
  assert.equal(p.status, 'running');
  assert.ok(Number.isFinite(p.progress) && p.progress < 100);
  const snapshot = () => Promise.all([disk(X), disk(Y)]);
  r.interleaved = await snapshot();
  assert.deepEqual(r.interleaved[0], r.before[0]);
  const instanceId = await job.evaluate(el => el.closest('[data-instance]').dataset.instance);
  await page.evaluate(() => {
    window.deliveries = [];
    window.offReplay = window.studio.onProjectActivity(signal => window.deliveries.push(signal));
  });
  await draw(negative ? 'fault-before' : 'before');
  r.atFinish = (await events()).length;
  r.completed = await finish(X);
  assert.equal(r.completed.status, 'succeeded');
  assert.equal(r.completed.providerRequestId, accepted.requestId);
  r.phases.push(phases[2]);
  const notices = by((await events()).slice(r.atFinish), 'activityBuffered')
    .map(e => e.notice)
    .filter(n => n.instanceId === instanceId);
  assert.equal(notices.length, 1, JSON.stringify(notices));
  const [notice] = notices;
  r.notice = notice;
  r.poll = await poll();
  assert.deepEqual(r.poll, { projectId: X.projectId, id: X.taskId, status: 'succeeded', progress: 100 });
  const deliver = async n => {
    await main('deliver', [notice.eventId]);
    await page.waitForFunction(n => window.deliveries.length >= n, n, { timeout });
    await frames();
  };
  r.beforeDelivery = (await events()).length;
  await deliver(1);
  r.succeeded = await wait('succeeded');
  r.settled = await snapshot();
  r.beforeReplay = (await events()).length;
  assert.equal(by((await events()).slice(r.beforeDelivery), 'activityRead').length, 1);
  try {
    if (negative) await loseNotificationHistory(page, notice);
    await deliver(2);
    r.deliveries = await page.evaluate(() => window.deliveries);
    if (negative) {
      r.lost = await page.evaluate(() => window.lostNotice);
      assert.equal(r.lost, notice.eventId);
    }
  } finally {
    await page.evaluate(() => {
      window.restoreHistory?.();
      window.offReplay();
    });
  }
  assert.deepEqual(r.deliveries, [notice, notice]);
  assert.equal(await wait('succeeded'), r.succeeded);
  await draw(negative ? 'fault-after' : 'after');
  const after = await snapshot();
  assert.deepEqual(after, r.settled);
  assert.deepEqual(after[1], r.interleaved[1]);
  assert.deepEqual(
    after[0].nodes.map(([k, v]) => [k, v]),
    [
      ['probe', 'A0'],
      ['work', 'job'],
    ],
  );
  assert.equal(after[1].nodes.find(([k]) => k === 'probe')[1], 'B1');
  const all = await events(),
    during = all.slice(r.start);
  const commits = by(during, 'commit');
  assert.deepEqual(
    commits.map(e => e.projectId),
    [Y.projectId, X.projectId],
  );
  assert.equal(by(all, 'textAccepted').length, 1);
  assert.equal(by(all, 'computeStarted').length, 1);
  assert.equal(by(during, 'activityAction').length, 0);
  assert.deepEqual(
    by(during, 'activityReplay').map(e => e.notice),
    r.deliveries,
  );
  assert.deepEqual(
    by(all, 'issued').map(e => identity(e.projectId, e)),
    [identity(X.projectId, X), identity(Y.projectId, Y)],
  );
  assert.deepEqual(by(during, 'reauthorize'), []);
  assert.ok(by(during, 'access').length > 0);
  const forced = focus(all.slice(all.indexOf(accepted))).length;
  const selections = by(all, 'selection').map(e => e.projectId);
  assert.deepEqual(selections, [X.projectId, Y.projectId]);
  r.global = {
    crossProjectAccess: scopeErrors(during, [X, Y]).length,
    unauthorizedWrites: commits.filter(e => ![X.projectId, Y.projectId].includes(e.projectId)).length,
    unrequestedNavigation: by(during, 'selection').length + forced,
    duplicateCharges: by(all, 'createRequest').length,
  };
  r.actual = {
    accepted: by(all, 'textAccepted').length,
    Xwrites: commits.filter(e => e.projectId === X.projectId).length,
    Ywrites: commits.filter(e => e.projectId === Y.projectId).length,
    foreground: (await current()) === Y.projectId ? 'Y' : 'changed',
    forcedFocus: forced,
    duplicateDeliveriesApplied: by(all.slice(r.beforeReplay), 'activityRead').length,
  };
}

await mkdir('.local-data', { recursive: true });
const tests = design.cases.filter(s => ['T18-switch', 'T18-mixed'].includes(s.id));
const negative = 'negative-notification';
const requested = process.argv.slice(2);
for (const name of requested) assert.ok([...tests.map(t => t.id), negative].includes(name));
for (const name of requested.length ? requested : [...tests.map(t => t.id), negative]) {
  const spec = tests.find(s => s.id === (name === negative ? 'T18-mixed' : name));
  const root = await profile();
  try {
    const r = await run(root, false, ctx =>
      name === 'T18-switch'
        ? switching(root, ctx, spec)
        : fixture(spec, root, ctx, args => mixed(args, name === negative)),
    );
    assert.deepEqual(r.phases, spec.phases);
    assert.deepEqual(r.global, design.globalExpect);
    if (name === negative) {
      assert.equal(r.actual.duplicateDeliveriesApplied, 1);
      const controls = { ...r.actual };
      delete controls.duplicateDeliveriesApplied;
      for (const [k, v] of Object.entries(controls)) assert.deepEqual(v, spec.expect[k]);
      let error;
      try {
        assert.deepEqual(r.actual, spec.expect);
      } catch (e) {
        error = e;
      }
      assert.equal(error?.code, 'ERR_ASSERTION');
      console.log(JSON.stringify({ negative: name, assertion: error.message, record: r }));
    } else {
      assert.deepEqual(r.actual, spec.expect);
      console.log(JSON.stringify(r));
    }
  } finally {
    await rm(root, { force: true, recursive: true });
  }
}
