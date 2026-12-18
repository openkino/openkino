import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { isDeepStrictEqual } from 'node:util';
import { fixture } from './activity-fixture.mjs';
import { profile, run, timeout } from './offline-desktop.mjs';
import design from './pr7.json' with { type: 'json' };

const named = (events, type) => events.filter(e => e.type === type);
const panel = page => page.getByTestId('task-center');
const section = (page, p) => panel(page).locator('[data-project="' + p.projectId + '"]');
const snapshot = page =>
  panel(page).evaluate(el =>
    [...el.querySelectorAll('[data-project]')].map(p => ({
      ...p.dataset,
      title: p.querySelector('h3').textContent,
      turns: [...p.querySelectorAll('[data-turn]')].map(t => ({
        ...t.dataset,
        text: t.innerText,
        cards: [...t.querySelectorAll('[data-approval]')].map(c => c.dataset.approval),
        actions: [...t.querySelectorAll('[data-action]')].map(b => b.dataset.action),
      })),
      jobs: [...p.querySelectorAll('[data-job]')].map(j => ({
        ...j.dataset,
        text: j.innerText,
        actions: [...j.querySelectorAll('[data-action]')].map(b => b.dataset.action),
      })),
    })),
  );
const waitFor = (part, selector) => part.locator(selector).waitFor({ state: 'visible', timeout });
const status = (page, p, kind, id, state) =>
  waitFor(section(page, p), '[data-' + kind + '="' + id + '"][data-status="' + state + '"]');
const click = (page, p, action) =>
  section(page, p)
    .locator('[data-action="' + action + '"]')
    .click({ timeout });
const open = async (page, ...projects) => {
  await page.getByTestId('task-center-toggle').click({ timeout });
  for (const p of projects) await waitFor(section(page, p), '[data-turn="' + p.turnId + '"]');
};
const frame = page =>
  page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))));
const dataFor = (list, p) => list.find(item => item.project === p.projectId);

async function taskCenter({ spec, env, X, Y, main, draw, view, disk, waiting, end, payment, record }) {
  const { page, until, events } = env;
  const v = spec.params.variant;
  record.phases.push('showY');
  await draw('draft');
  await open(page, X, Y);
  await waitFor(section(page, X), '[data-approval="' + record.payment.id + '"]');
  for (const p of [X, Y]) await status(page, p, 'job', p.taskId, 'running');
  record.initial = await snapshot(page);
  assert.equal(record.initial.length, 2);
  for (const [index, p] of [X, Y].entries()) {
    const project = dataFor(record.initial, p);
    assert.ok(project.title.startsWith(record.before[index].name));
    const [turn] = project.turns;
    assert.equal(turn.chat, p.chatId);
    assert.equal(turn.turn, p.turnId);
    assert.equal(turn.status, p === X ? 'waiting_user' : 'running');
    assert.deepEqual(turn.actions, p === X ? ['stop', 'deny', 'approve'] : ['stop']);
    assert.deepEqual(turn.cards, p === X ? [record.payment.id] : []);
    assert.equal(project.jobs[0].job, p.taskId);
    assert.deepEqual(project.jobs[0].actions, ['cancel']);
  }
  assert.match(dataFor(record.initial, X).turns[0].text, /9 credits/);
  assert.deepEqual(await view(Y), record.view);
  assert.deepEqual(await Promise.all([disk(X), disk(Y)]), record.before);
  await draw('before');
  const inspect = (await events()).slice(record.start);
  assert.ok(named(inspect, 'activityRead').length);
  assert.deepEqual(
    inspect.filter(e => ['activityAction', 'decision', 'createRequest', 'commit', 'revoked'].includes(e.type)),
    [],
  );
  record.phases.push('inspectAndActOnX');
  if (v !== 'list') {
    await click(page, X, v);
    await until('activityActed');
  }
  if (v === 'approve') {
    record.response = await payment;
    assert.equal(record.response.error, false);
    await until('accepted');
    const id = record.response.data.task.id;
    // The offline gateway accepts the request then returns a terminal failure.
    const task = await main('finishText', { taskId: id, projectId: X.projectId });
    assert.equal(task.status, 'failed');
    await status(page, X, 'turn', X.turnId, 'running');
    await status(page, X, 'job', id, 'failed');
  } else if (v === 'stop') {
    await until('revoked', X.chatId);
    await until('decision', X.chatId);
    record.turnAfterStop = await end(X);
    assert.equal(record.turnAfterStop, 'stopped');
    await status(page, X, 'turn', X.turnId, 'stopped');
  } else if (v === 'cancel') {
    await status(page, X, 'job', X.taskId, 'cancelled');
  } else assert.equal(v, 'list');
  if (['list', 'cancel'].includes(v)) {
    // A dormant MCP binding gets only the original compact fields. The
    // native read must still carry the identical full card and fingerprint.
    const { id, kind, credits, paid, approvable } = record.payment;
    record.dormant = await waiting(X);
    assert.deepEqual(record.dormant, { id, kind, credits, paid, approvable });
    const original = named(inspect, 'activityRead')
      .at(-1)
      .snapshot.find(p => p.projectId === X.projectId).turns[0].cards;
    const current = (await page.evaluate(() => window.studio.listProjectActivity())).find(
      p => p.projectId === X.projectId,
    ).turns[0].cards;
    assert.ok(original[0].fingerprint);
    assert.equal(original[0].id, id);
    assert.deepEqual(current, original);
  }
  record.phases.push('compareBoth');
  record.states = await Promise.all([X, Y].map(p => main('turnStatus', p)));
  await frame(page);
  record.final = await snapshot(page);
  await draw('after');
}

function checkUI(r) {
  const { X, Y, view, viewAfter, before, after, initial, final } = r;
  const during = r.all.slice(r.start);
  const requested = named(during, 'activityAction');
  const acted = named(during, 'activityActed');
  const v = r.variant;
  assert.equal(requested.length, v === 'list' ? 0 : 1);
  assert.deepEqual(
    acted,
    requested.map(e => ({ ...e, type: 'activityActed' })),
  );
  for (const action of acted) {
    assert.equal(action.projectId, X.projectId);
    assert.equal(action.instanceId, dataFor(initial, X).instance);
    if (action.action === 'cancel') assert.equal(action.taskId, X.taskId);
    else {
      assert.equal(action.chatId, X.chatId);
      assert.equal(action.turnId, X.turnId);
      if (action.action === 'approve') assert.equal(action.approvalId, r.payment.id);
    }
  }
  assert.deepEqual(named(during, 'activityRefused'), []);
  assert.equal(r.payment.approvable, false);
  assert.deepEqual(dataFor(final, Y), dataFor(initial, Y));
  assert.equal(r.states[1].status, 'running');
  assert.equal(r.states[1].turnId, Y.turnId);
  assert.equal(r.states[0].turnId, X.turnId);
  const first = dataFor(final, X);
  const [turn] = first.turns;
  assert.equal(turn.turn, X.turnId);
  const status = { approve: 'running', cancel: 'waiting_user', list: 'waiting_user', stop: 'stopped' }[v];
  assert.equal(turn.status, status);
  assert.equal(r.states[0].status, status);
  assert.deepEqual(turn.cards, status === 'waiting_user' ? [r.payment.id] : []);
  assert.deepEqual(
    turn.actions,
    status === 'waiting_user' ? ['stop', 'deny', 'approve'] : v === 'stop' ? [] : ['stop'],
  );
  const state = { approve: 'approved', cancel: 'pending', list: 'pending', stop: 'cancelled' }[v];
  assert.deepEqual(after[0].cards, [{ id: r.payment.id, kind: 'payment', state }]);
  const decisions = named(during, 'decision');
  assert.deepEqual(
    decisions.map(e => [e.projectId, e.chatId, e.partId, e.state]),
    state === 'pending' ? [] : [[X.projectId, X.chatId, r.payment.id, state]],
  );
  const activeJob = first.jobs.find(j => j.job === X.taskId);
  assert.equal(activeJob.status, v === 'cancel' ? 'cancelled' : 'running');
  assert.equal(after[0].tasks.find(t => t.id === X.taskId).status, activeJob.status);
  assert.deepEqual(activeJob.actions, v === 'cancel' ? [] : ['cancel']);
  assert.equal(after[0].tasks.length, v === 'approve' ? 2 : 1);
  assert.equal(named(during, 'worker').length, Number(v === 'approve'));
  assert.equal(named(during, 'accepted').length, Number(v === 'approve'));
  assert.equal(named(during, 'createRequest').length, Number(v === 'approve'));
  if (v === 'approve') {
    const [accepted] = named(during, 'accepted');
    assert.equal(accepted.credits, r.payment.credits);
    assert.equal(accepted.operation, named(during, 'createRequest')[0].operation);
    assert.equal(named(during, 'worker')[0].taskId, r.response.data.task.id);
    assert.equal(after[0].tasks.find(t => t.id === r.response.data.task.id).status, 'failed');
    assert.ok(during.indexOf(decisions[0]) < during.indexOf(accepted));
  }
  if (v === 'list') assert.deepEqual(after, before);
  assert.deepEqual(viewAfter, view);
  assert.deepEqual(r.blurs, []);
  assert.deepEqual(after[1], before[1]);
  const changes = after.filter((p, i) => p.projectId === Y.projectId && !isDeepStrictEqual(p, before[i]));
  return {
    Xaction: acted[0]?.action ?? 'none',
    Ychanges: changes.length + named(during, 'commit').filter(e => e.projectId === Y.projectId).length,
    draftPreserved: viewAfter.saved === view.saved && viewAfter.field.value === view.field.value,
    forcedFocus: r.blurs.length + named(during, 'focus').length,
  };
}

// Observe the actual renderer and preload subscription independently of
// the service. Keep all transitions, including ones between assertions.
async function observePanel(page) {
  await panel(page).evaluate(el => {
    const trace = (window.observedActivity = { origin: performance.timeOrigin, transitions: [], deliveries: [] });
    const append = () => {
      const next = [...el.querySelectorAll('[data-turn]')].map(t => ({
        ...t.dataset,
        instance: t.closest('[data-instance]').dataset.instance,
        approvals: [...t.querySelectorAll('[data-approval]')].map(c => c.dataset.approval),
      }));
      if (JSON.stringify(trace.transitions.at(-1)) !== JSON.stringify(next)) trace.transitions.push(next);
    };
    const observer = new MutationObserver(append);
    observer.observe(el, { childList: true, subtree: true, attributes: true });
    append();
    window.offActivity = window.studio.onProjectActivity(signal => trace.deliveries.push(signal));
  });
}

async function notifications({ spec, env, X, Y, main, draw, disk, refuse, end, finish, record, current }) {
  const v = spec.params.variant;
  const { page, events, call } = env;
  const instances = new Map();
  const since = async type => named((await events()).slice(record.bufferedAt), type);
  const deliver = async (...signals) => {
    assert.ok(signals.length && signals.every(n => n.eventId));
    await main(
      'deliver',
      signals.map(n => n.eventId),
    );
    await frame(page);
  };
  const take = () => page.evaluate(() => window.observedActivity);
  const reload = async () => {
    record.clients.push(await take());
    await page.reload({ waitUntil: 'domcontentloaded', timeout });
    await page.getByTestId('canvas').waitFor({ state: 'attached', timeout });
    await open(page, X, Y);
    assert.equal(await current(), Y.projectId);
    await observePanel(page);
    const next = await take();
    assert.notEqual(next.origin, record.clients.at(-1).origin);
    await draw('reconnected');
  };
  const refresh = async () => {
    await page.getByTestId('task-refresh').click({ timeout });
    await frame(page);
  };
  const turnState = (p, state) => status(page, p, 'turn', p.turnId, state);
  const webhook = async (p, card) => {
    const message = (await since('webhook')).find(
      e => e.turnId === p.turnId && (card ? e.ids.includes(card.id) : e.event === 'turn_finished'),
    );
    assert.ok(message && message.instanceId === instances.get(p));
    const signal = (await since('activitySignal')).find(e => e.notice?.eventId === message.eventId)?.notice;
    assert.deepEqual(signal, { instanceId: message.instanceId, eventId: message.eventId, sequence: message.sequence });
    return signal;
  };
  record.phases.push('subscribe');
  record.clients = [];
  await open(page, X, Y);
  await frame(page);
  record.initial = await snapshot(page);
  for (const p of [X, Y]) {
    const project = dataFor(record.initial, p);
    assert.equal(project.turns[0].turn, p.turnId);
    assert.equal(project.turns[0].status, 'running');
    instances.set(p, project.instance);
  }
  assert.notEqual(instances.get(X), instances.get(Y));
  await observePanel(page);
  await draw('subscribed');
  record.bufferedAt = (await events()).length;
  record.phases.push('reorderOrDrop');
  if (['later', 'off'].includes(v)) {
    record.ended = await end(X);
    await turnState(X, 'done');
    await status(page, X, 'job', X.taskId, 'running');
    record.first = await snapshot(page);
    record.firstDisk = await disk(X);
    await draw('turn-completed');
    const done = await finish(X);
    record.completed = { id: done.id, status: done.status, result: done.resultText };
    record.query = await call('track_progress', { bindingId: X.bindingId, action: 'get', taskIds: [X.taskId] });
    record.phases.push('reconcile');
    await status(page, X, 'job', X.taskId, 'succeeded');
  } else {
    await main('configure', { pauseSignals: true });
    if (v === 'collision') {
      assert.equal(await end(X), 'done');
      const a = await webhook(X);
      await deliver(a);
      await turnState(X, 'done');
      await turnState(Y, 'running');
      record.first = await snapshot(page);
      assert.equal(await end(Y), 'done');
      const b = await webhook(Y);
      assert.equal(a.sequence, b.sequence);
      assert.notEqual(a.eventId, b.eventId);
      await deliver(b, a, b);
      await turnState(Y, 'done');
      await draw('both-completed');
      record.phases.push('reconcile');
      await reload();
      await deliver(b, a, b, a);
      await turnState(X, 'done');
      await turnState(Y, 'done');
    } else {
      assert.ok(['repeat', 'missing', 'delayed', 'reverse', 'restart'].includes(v));
      const signals = [];
      record.waits = [];
      record.waitViews = [];
      for (let i = 0; i < 2; i++) {
        const wait = await refuse(X, async card => {
          const notice = await webhook(X, card);
          signals.push(notice);
          if (v === 'repeat' || v === 'restart' || (v === 'delayed' && i === 1)) {
            await deliver(notice);
            await waitFor(section(page, X), '[data-approval="' + card.id + '"]');
            if (v === 'repeat') {
              const reads = (await since('activityRead')).length;
              await deliver(notice, notice);
              assert.equal((await since('activityRead')).length, reads);
            }
            const view = await snapshot(page);
            const turn = dataFor(view, X).turns[0];
            assert.equal(turn.status, 'waiting_user');
            assert.equal(Number(turn.waits), i + 1);
            assert.deepEqual(turn.cards, [card.id]);
            record.waitViews.push(view);
            await draw('wait-' + (i + 1));
          }
        });
        record.waits.push(wait);
        if (i === 0 && v === 'restart') await reload();
      }
      assert.notEqual(record.waits[0].id, record.waits[1].id);
      assert.equal(await end(X), 'done');
      const last = await webhook(X);
      const [first, second] = signals;
      record.phases.push('reconcile');
      if (v === 'missing') {
        // Neither the waits nor the terminal event reached this consumer.
        const stale = await snapshot(page);
        assert.equal(dataFor(stale, X).turns[0].status, 'running');
        record.beforeRefresh = stale;
        await refresh();
      } else if (v === 'reverse') await deliver(last, second, first);
      else await deliver(last);
      await turnState(X, 'done');
      if (v === 'delayed') {
        await draw('before-delayed');
        await deliver(first);
      }
      if (v === 'restart' || v === 'repeat') await deliver(first, second, last);
      await frame(page);
    }
    await main('configure', { pauseSignals: false });
  }
  await draw('reconciled');
  record.final = await snapshot(page);
  record.clients.push(await take());
  record.reconciled = await page.evaluate(() => window.studio.listProjectActivity());
}

function checkEvents(r) {
  const { X, Y, initial, final, clients, variant: v } = r;
  const during = r.all.slice(r.bufferedAt);
  const signals = named(during, 'activitySignal').map(e => e.notice);
  const sent = named(during, 'webhook');
  const delivered = clients.flatMap(c => c.deliveries);
  const reads = named(during, 'activityRead');
  assert.ok(signals.length && reads.length);
  const x = dataFor(final, X);
  const y = dataFor(final, Y);
  const authorized = new Set(initial.map(p => p.instance));
  assert.equal(authorized.size, 2);
  const foreign = delivered.filter(n => !authorized.has(n.instanceId));
  for (const n of delivered) {
    assert.deepEqual(Object.keys(n).sort(), ['eventId', 'instanceId', 'sequence']);
    assert.ok(signals.some(s => isDeepStrictEqual(n, s)));
  }
  assert.deepEqual(
    delivered,
    during.filter(e => e.type === 'activityReplay' || e.type === 'activityDelivery').map(e => e.notice),
  );
  assert.equal(new Set(signals.map(s => s.eventId)).size, signals.length);
  for (const p of [X, Y]) {
    const panel = dataFor(final, p);
    const project = r.reconciled.find(s => s.projectId === p.projectId);
    assert.equal(project.instanceId, panel.instance);
    assert.equal(project.sequence, Number(panel.sequence));
    assert.equal(panel.instance, dataFor(initial, p).instance);
    assert.equal(panel.turns[0].turn, p.turnId);
    assert.equal(panel.turns[0].status, project.turns[0].status);
    const local = signals.filter(e => e.instanceId === panel.instance);
    local.forEach((n, i) => assert.equal(n.sequence, Number(dataFor(initial, p).sequence) + 1 + i));
  }
  assert.equal(x.turns[0].status, 'done');
  assert.deepEqual(x.turns[0].actions, []);
  assert.deepEqual(x.turns[0].cards, []);
  assert.deepEqual(r.after[1], r.before[1]);
  const changes = p =>
    clients
      .flatMap(c => c.transitions.flatMap(states => states.filter(t => t.turn === p.turnId)))
      .map(s => s.status)
      .filter((value, index, all) => all[index - 1] !== value);
  const turns = changes(X);
  const done = turns.indexOf('done');
  assert.ok(done > 0);
  const stateRegressions = turns.slice(done + 1).filter(t => t !== 'done').length;
  const implicitActions = during.filter(e =>
    ['activityAction', 'activityActed', 'createRequest', 'accepted', 'worker', 'steer', 'issued', 'selection'].includes(
      e.type,
    ),
  ).length;
  assert.equal(implicitActions, 0);
  assert.equal(stateRegressions, 0);
  assert.equal(foreign.length, 0);
  assert.equal(clients.length, ['restart', 'collision'].includes(v) ? 2 : 1);
  const replay = delivered.map(e => e.eventId);
  if (v === 'collision') {
    assert.equal(y.turns[0].status, 'done');
    const [a, b] = sent;
    assert.equal(sent.length, 2);
    assert.deepEqual([a.projectId, b.projectId], [X.projectId, Y.projectId]);
    assert.equal(a.sequence, b.sequence);
    assert.notEqual(a.instanceId, b.instanceId);
    assert.notEqual(a.eventId, b.eventId);
    assert.deepEqual(
      replay,
      [a, b, a, b, b, a, b, a].map(e => e.eventId),
    );
    assert.deepEqual(changes(Y), ['running', 'done']);
    assert.deepEqual(turns, ['running', 'done']);
    assert.equal(dataFor(r.first, Y).turns[0].status, 'running');
    assert.equal(dataFor(r.first, X).turns[0].status, 'done');
    return {
      appliedX: turns.filter(s => s === 'done').length,
      appliedY: changes(Y).filter(s => s === 'done').length,
      foreignDeliveries: foreign.length,
    };
  }
  assert.deepEqual(y, dataFor(initial, Y));
  if (['later', 'off'].includes(v)) {
    assert.equal(r.ended, 'done');
    assert.equal(r.firstDisk.tasks[0].id, X.taskId);
    assert.equal(r.firstDisk.tasks[0].status, 'running');
    assert.deepEqual(r.completed, { id: X.taskId, status: 'succeeded', result: 'job' });
    assert.equal(r.after[0].tasks[0].status, 'succeeded');
    assert.equal(r.after[0].tasks[0].result, 'job');
    assert.equal(r.after[0].nodes.find(n => n[0] === 'work')[1], 'job');
    assert.equal(r.query.projectId, X.projectId);
    assert.equal(r.query.tasks[0].id, X.taskId);
    assert.equal(r.query.tasks[0].status, 'succeeded');
    const first = dataFor(r.first, X);
    assert.equal(first.jobs[0].job, X.taskId);
    assert.equal(x.jobs[0].job, X.taskId);
    assert.equal(x.jobs[0].status, 'succeeded');
    assert.ok(delivered.length >= 2);
    const normalize = state => (['done', 'succeeded'].includes(state) ? 'completed' : state);
    if (v === 'off') {
      assert.equal(r.webhook.enabled, false);
      return { externalEvents: named(r.all, 'webhook').length, queryState: normalize(r.query.tasks[0].status) };
    }
    assert.deepEqual(
      sent.map(e => e.event),
      ['turn_finished'],
    );
    return {
      turnAtFirst: normalize(first.turns[0].status),
      jobAtFirst: first.jobs[0].status,
      jobAtEnd: normalize(x.jobs[0].status),
    };
  }
  const ids = r.waits.map(w => w.id);
  assert.deepEqual(
    sent.map(e => e.event),
    ['waiting_user', 'waiting_user', 'turn_finished'],
  );
  assert.ok(sent.every(e => e.turnId === X.turnId && e.chatId === X.chatId && e.projectId === X.projectId));
  assert.deepEqual(
    sent.flatMap(e => e.ids),
    ids,
  );
  assert.deepEqual(
    r.after[0].cards,
    ids.map(id => ({ id, kind: 'permission', state: 'denied' })),
  );
  assert.deepEqual(
    named(during, 'decision').map(e => [e.partId, e.state]),
    ids.map(id => [id, 'denied']),
  );
  const [a, b, c] = sent.map(e => e.eventId);
  assert.deepEqual(
    replay,
    {
      repeat: [a, a, a, b, b, b, c, a, b, c],
      missing: [],
      reverse: [c, b, a],
      delayed: [b, c, a],
      restart: [a, b, c, a, b, c],
    }[v],
  );
  const observed = r.reconciled.find(p => p.projectId === X.projectId).turns[0].waitIds;
  assert.deepEqual(observed, [a, b]);
  assert.equal(Number(x.turns[0].waits), observed.length);
  assert.equal(r.waitViews.length, { repeat: 2, missing: 0, reverse: 0, delayed: 1, restart: 2 }[v]);
  return { uniqueWaits: new Set(observed).size, stateRegressions, implicitActions };
}

function globalEvidence(record) {
  const { all, X, Y, variant } = record;
  const during = all.slice(record.start);
  const access = named(all, 'access');
  assert.ok(access.length && access.every(e => e.projectId && e.target));
  const crossProjectAccess = access.filter(
    e => e.projectId !== e.target || (e.internal && e.projectId !== X.projectId),
  ).length;
  const selected = named(all, 'selection').map(e => e.projectId);
  assert.deepEqual(selected, [X.projectId, Y.projectId]);
  assert.equal(record.front, Y.projectId);
  assert.equal(named(all, 'focus').length, 1);
  const unrequestedNavigation =
    all.filter(e => ['moveTop', 'appFocus', 'appShow', 'show', 'showInactive', 'nativeFocus'].includes(e.type)).length +
    during.filter(e => ['selection', 'focus', 'window'].includes(e.type)).length;
  const commits = named(during, 'commit');
  assert.ok(named(all, 'commit').every(e => e.holders.includes('writer')));
  const allowed =
    variant === 'approve'
      ? record.response.data.task.id
      : ['later', 'off', 'cancel'].includes(variant)
        ? X.taskId
        : undefined;
  if (allowed) assert.ok(commits.length);
  const prior = all.slice(0, record.start).findLast(e => e.type === 'commit' && e.projectId === X.projectId);
  const unrelated = commit => commit.taskDigests.filter(([taskId]) => taskId !== allowed);
  assert.equal(prior.revision, record.before[0].revision);
  // One atomic publication advances the document twice on text success
  // (patch_node and set_task). Assert both commands' effects in that one write.
  const textSuccess = ['later', 'off'].includes(variant);
  if (textSuccess) {
    assert.equal(commits.length, 1);
    assert.deepEqual(commits[0].probes, [
      ['probe', 'A0', undefined],
      ['work', 'job', undefined],
    ]);
    assert.deepEqual(commits[0].tasks, [[X.taskId, 'succeeded', 'job', undefined]]);
    assert.notEqual(commits[0].content, prior.content);
  }
  const unauthorizedWrites = commits.filter(
    (e, index) =>
      !allowed ||
      e.projectId !== X.projectId ||
      e.revision !== prior.revision + index + 1 + Number(textSuccess) ||
      !e.taskDigests.some(([id]) => id === allowed) ||
      !isDeepStrictEqual(unrelated(e), unrelated(prior)) ||
      (!['later', 'off'].includes(variant) && e.content !== prior.content),
  ).length;
  assert.equal(record.after[0].revision, prior.revision + commits.length + Number(textSuccess));
  const duplicateCharges =
    Math.max(0, named(all, 'createRequest').length - Number(variant === 'approve')) +
    Math.max(0, named(all, 'accepted').length - Number(variant === 'approve'));
  return { crossProjectAccess, unauthorizedWrites, unrequestedNavigation, duplicateCharges };
}

await mkdir('.local-data', { recursive: true });
const cases = design.cases.filter(c => process.argv.length === 2 || process.argv.slice(2).includes(c.id));
assert.ok(cases.length > 0);
const failures = [];
for (const test of cases) {
  const root = await profile();
  let r;
  try {
    r = await run(root, false, env => fixture(test, root, env, test.group === 'U01' ? taskCenter : notifications));
    r.actual = test.group === 'U01' ? checkUI(r) : checkEvents(r);
    r.global = globalEvidence(r);
    assert.deepEqual(r.phases, test.phases);
    assert.deepEqual(r.global, design.globalExpect);
    assert.deepEqual(r.actual, test.expect);
    console.log(JSON.stringify({ ...r, passed: true }));
  } catch (error) {
    if (r) console.log(JSON.stringify({ ...r, passed: false }));
    console.error(test.id, error);
    failures.push(test.id);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
assert.deepEqual(failures, []);
