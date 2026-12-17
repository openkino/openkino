import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { body, ok, model, profile, read, run, timeout } from './offline-desktop.mjs';
import design from './pr4.json' with { type: 'json' };

const phases = {
  T05: ['readSameTarget', 'stageWriters', 'orderCommits', 'coldRead'],
  W01: ['prepareThree', 'applyInOrder', 'coldRead'],
  W02: ['prepareThree', 'mutateOne', 'deliverAll'],
  W03: ['leaveView', 'updateBackground', 'returnAndAutosave'],
  W04: ['holdSlowStep', 'commitIndependent', 'release'],
};
const summarize = p => ({
  id: p.id,
  revision: p.revision,
  probes: p.nodes.map(n => [n.id, n.text ?? null, n.textFormat ?? null]),
  tasks: p.tasks.map(t => [t.id, t.status, t.resultText ?? null, t.writeConflict ?? null]),
});
const value = (p, id) => p.probes.find(([nodeId]) => nodeId === id)?.[1];
const committed = (all, offset, projectId) =>
  all.slice(offset).filter(e => e.type === 'commit' && e.projectId === projectId && e.probes);

function changes(commits, base, key) {
  let prior = value(base, key);
  return commits.flatMap(e => {
    const next = value(e, key);
    if (next === prior) return [];
    const old = prior;
    prior = next;
    return [{ revision: e.revision, old, next }];
  });
}

const uiPatch = (page, projectId, nodeId, patch, version, revision) =>
  page.evaluate(
    async args => {
      const { projectId, nodeId, patch, version, revision } = args;
      try {
        const p = await window.studio.dispatch(
          { type: 'patch_node', id: nodeId, patch },
          { projectId, ...(version ? { revision, nodeVersion: { nodeId, version } } : {}) },
        );
        return { committed: true, revision: p.revision, projectId: p.id };
      } catch (e) {
        return { committed: false, message: e.message };
      }
    },
    { projectId, nodeId, patch, version, revision },
  );

async function check(spec, root, { app, page, call, raw, events, until, pid }, first) {
  const { variant, actors } = spec.params;
  const multi = variant === 'multi';
  const triple = ['W01', 'W02'].includes(spec.group);
  const draft = variant === 'draft';
  const delayed = spec.group === 'W04';
  const changing = spec.group === 'W03' || delayed;
  const appState = () => page.evaluate(() => window.studio.loadProject());
  const dispatch = command => page.evaluate(command => window.studio.dispatch(command), command);
  const disk = async id => summarize(await read(path.join(root, 'projects', id + '.json')));
  const X = (await appState()).id;
  const hold = name => app.evaluate((_, key) => globalThis.routing.hold(key), name);
  const resume = name => app.evaluate((_, key) => globalThis.routing.resume(key), name);
  await app.evaluate(() => globalThis.routing.configure({ watch: true, credits: 9 }));
  await dispatch({ type: 'rename_project', name: 'A' });
  await page.evaluate(id => window.studio.setRemoteEditAllowed(id, true), X);
  const { bindingId } = await call('target_project', { projectId: X, clientId: randomUUID(), access: 'edit' });
  const setupText = async (id, text, sticky = false) => {
    const node = {
      id,
      title: id,
      kind: 'text',
      text,
      x: 0,
      y: 0,
      width: 240,
      height: 170,
      createdAt: new Date().toISOString(),
      ...(sticky ? { textStyle: 'sticky' } : {}),
    };
    if (!text)
      Object.assign(node, {
        prompt: 'offline probe',
        config: {
          provider: 'local_cli',
          model: 'local/codex/text',
          mode: '标准',
          ratio: '文本',
          resolution: '文本',
          duration: 0,
          count: 1,
        },
      });
    return dispatch({ type: 'create_node', node });
  };
  const targets = triple ? ['one', 'two', 'three'] : ['probe'];
  for (const nodeId of targets) await setupText(nodeId, multi ? '' : 'A0', draft || spec.group === 'W03');
  if (spec.group === 'W02') {
    await setupText('input', 'I0');
    await dispatch({ type: 'connect', edge: { id: 'ref', source: 'input', target: 'two', role: 'reference' } });
  }
  if (variant === 'compute') await setupText('work', '');
  if (variant === 'network')
    await dispatch({
      type: 'create_node',
      node: {
        id: 'probe-video',
        kind: 'video',
        title: 'probe',
        createdAt: new Date().toISOString(),
        x: 0,
        y: 0,
        width: 420,
        height: 236,
        prompt: 'probe video',
        config: {
          provider: 'openkino',
          model: 'openkino/happywan',
          mode: '全能参考',
          ratio: '16:9',
          resolution: '720P',
          duration: 5,
          count: 1,
        },
      },
    });
  const clients = new Map();
  const turns = [];
  const start = async (actor, text) => {
    const turn = await call('agent_chat_send', { bindingId, clientRequestId: randomUUID(), source: 'cloud', text });
    await until('paused', turn.chatId);
    turns.push(turn);
    clients.set(actor, await model(app, turn.chatId));
    return turn;
  };
  const external = { raw: (tool, args) => raw(tool, { bindingId, ...args }) };
  const agentActors = actors?.filter(a => a.startsWith('agent')) ?? (draft && !changing ? [] : ['agent']);
  let computing;
  let slow, card;
  try {
    for (const actor of agentActors) await start(actor, spec.id + ' ' + actor);
    if (variant === 'approval') {
      const waiting = await start('approval', 'pending');
      await until('cardSaved', waiting.chatId);
      const pending = await call('agent_chat_pending_approvals', { bindingId, chatId: waiting.chatId });
      assert.equal(pending.cards.length, 1);
      card = { chatId: waiting.chatId, id: pending.cards[0].id };
    }
    if (multi || variant === 'compute') {
      await hold('compute');
      const task = await app.evaluate((_, args) => globalThis.routing.startText(args), {
        projectId: X,
        nodeId: multi ? 'probe' : 'work',
      });
      computing = task.id;
      await Promise.race([
        until('compute'),
        until('workerFinished').then(() => {
          throw Error('Worker ended before compute');
        }),
      ]);
    }
    const finish = async () => {
      const taskId = computing;
      computing = undefined;
      await resume('compute');
      return app.evaluate((_, args) => globalThis.routing.finishText(args), { projectId: X, taskId });
    };
    if (variant === 'network') {
      await hold('quoting');
      slow = app
        .evaluate((_, id) => globalThis.routing.quote(id), X)
        .then(
          r => ({ credits: r.credits }),
          e => ({ error: e.message }),
        );
      await Promise.race([
        until('quoting'),
        slow.then(r => {
          throw Error('Missing quote ' + JSON.stringify(r));
        }),
      ]);
    }
    const readTargets = async client =>
      ok(await client.raw('canvas_read_nodes', { nodeIds: targets, fields: ['text', 'title'] })).nodes;
    const original = await readTargets(external);
    const initial = summarize(await appState());
    const byActor = { external: original };
    for (const [actor, client] of clients) {
      if (actor === 'approval') continue;
      const fresh = await readTargets(client);
      assert.deepEqual(
        fresh.map(n => [n.id, n.version, n.text]),
        original.map(n => [n.id, n.version, n.text]),
      );
      byActor[actor] = fresh;
    }
    for (const n of original) assert.equal(value(initial, n.id), n.text);
    assert.deepEqual(await disk(X), JSON.parse(JSON.stringify(initial)));
    const marker = (await events()).length;
    const stage = (actor, key, text = actor) => {
      const target = (byActor[actor] ?? original).find(n => n.id === key);
      const operationId = randomUUID();
      const write = async () => {
        if (actor === 'ui') return uiPatch(page, X, key, { text }, target.version, initial.revision);
        if (actor === 'job') {
          const saved = await finish();
          assert.equal(saved.status, 'succeeded');
          assert.equal(saved.resultText, text);
          const durable = await disk(X);
          const stored = durable.tasks.find(t => t[0] === saved.id);
          assert.ok(stored);
          return {
            committed: value(durable, key) === text,
            taskId: saved.id,
            conflict: stored[3],
            published: value(durable, key),
          };
        }
        const reply = await (clients.get(actor) ?? external).raw('canvas_update_node', {
          nodeId: key,
          operationId,
          expectedVersion: target.version,
          patch: { text },
        });
        const data = body(reply);
        return {
          operationId,
          committed: !reply.isError && data.committed === true,
          code: data.code,
          message: data.message,
          revision: data.revision,
          projectId: data.projectId,
        };
      };
      let release;
      const ready = new Promise(done => {
        release = done;
      });
      const request = ready.then(write);
      return async () => {
        release();
        const result = await request;
        const snapshot = await disk(X);
        return { actor, key, text, version: target.version, result, snapshot };
      };
    };
    const outcomes = [];
    const stageAll = (writers, keys) => writers.map((actor, i) => stage(actor, keys[i]));
    let Y, stale, typed, manual, beforeRelease;
    if (draft || spec.group === 'W03') {
      const field = page.locator('.sticky-text').first();
      await field.waitFor({ state: 'attached', timeout });
      assert.equal(await field.inputValue(), 'A0');
      if (draft) {
        await field.dispatchEvent('compositionstart');
        await field.evaluate(field => {
          Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, 'D');
          field.dispatchEvent(new Event('input', { bubbles: true }));
        });
        assert.equal(await field.inputValue(), 'D');
        await until('saveTextDraft');
      }
    }
    if (spec.group === 'T05') {
      const writers = multi ? spec.params.eachFirstWriter : draft ? ['external'] : actors;
      const pending = stageAll(
        writers,
        writers.map(() => targets[0]),
      );
      const order = multi
        ? [first, ...writers.filter(a => a !== first)].map(a => writers.indexOf(a))
        : draft
          ? [0]
          : [...spec.params.releaseOrder].map(i => Number(i) - 1);
      for (const idx of order) outcomes.push(await pending[idx]());
      if (draft) typed = await page.locator('.sticky-text').first().inputValue();
    } else if (triple) {
      const pending = stageAll(['ui', 'agent', 'external'], targets);
      if (spec.group === 'W02') {
        const patch = variant === 'reference' ? { textFormat: 'markdown' } : { text: 'human' };
        const key = variant === 'target' ? 'two' : 'input';
        const result = await uiPatch(page, X, key, patch);
        assert.ok(result.committed, JSON.stringify(result));
        manual = { key, patch, result, after: await disk(X) };
      }
      for (const i of spec.params.order ?? '123') outcomes.push(await pending[Number(i) - 1]());
    } else if (changing) {
      const pending = stage('agent', 'probe', 'A1');
      Y = (await page.evaluate(() => window.studio.newProject('B'))).id;
      assert.notEqual(Y, X);
      await setupText('probe', 'B0');
      assert.equal((await appState()).id, Y);
      outcomes.push(await pending());
      if (delayed) {
        assert.ok((await uiPatch(page, Y, 'probe', { text: 'B1' })).committed);
        beforeRelease = { events: (await events()).length, x: await disk(X), y: await disk(Y) };
        if (variant === 'network') {
          await resume('quoting');
          assert.equal((await slow).credits, 9);
        } else if (variant === 'compute') assert.equal((await finish()).status, 'succeeded');
        else {
          await app.evaluate((_, c) => globalThis.routing.refuse(c), card);
          await until('decision');
        }
      } else {
        assert.equal(value(await disk(Y), 'probe'), 'B0');
        await page.evaluate(id => window.studio.selectProject(id), X);
        assert.equal((await appState()).id, X);
        const field = page.locator('.sticky-text').first();
        await field.waitFor({ state: 'attached', timeout });
        await field.dispatchEvent('focusout');
        stale = await uiPatch(page, X, 'probe', { text: 'old-autosave' }, original[0].version, initial.revision);
        typed = await field.inputValue();
      }
    } else throw Error(spec.id);
    const cold = await disk(X);
    const all = await events();
    const commits = committed(all, marker, X);
    const diffs = targets.map(key => changes(commits, initial, key));
    const conflicts = outcomes.filter(
      o =>
        !o.result.committed &&
        (o.result.code === 'VERSION_CONFLICT' || o.result.conflict || /VERSION_CONFLICT/.test(o.result.message)),
    ).length;
    const rows = {
      pid,
      X,
      Y,
      first,
      turns,
      marker,
      initial,
      original,
      byActor,
      typed,
      card,
      manual,
      stale,
      beforeRelease,
      outcomes,
      diffs,
      cold,
      all,
    };
    const failed = () => console.error(JSON.stringify({ failure: spec.id, ...rows }));
    try {
      let facts;
      if (spec.group === 'T05') {
        if (draft) {
          const reply = outcomes[0].result;
          assert.match(reply.code ?? '', /DRAFT|BUSY|CONFLICT/);
          facts = {
            overwrites: diffs[0].length,
            draftPreserved: typed === 'D' && value(cold, 'probe') === 'A0',
            blockedWrites: Number(!reply.committed),
          };
        } else {
          const winner = outcomes.find(o => o.result.committed);
          for (const o of outcomes) {
            if (o.actor === 'job') {
              assert.equal(o.result.conflict, o.result.committed ? null : 'VERSION_CONFLICT');
              assert.equal(o.result.taskId, cold.tasks[0][0]);
              assert.equal(cold.tasks[0][2], 'job');
            }
            assert.equal(o.snapshot.id, X);
            assert.equal(value(o.snapshot, 'probe'), outcomes[0].text);
          }
          assert.equal(winner?.actor, outcomes[0].actor);
          assert.equal(value(cold, 'probe'), winner.text);
          assert.equal(new Set(outcomes.map(o => o.version)).size, 1);
          const final = (await readTargets(external))[0];
          assert.equal(final.text, winner.text);
          assert.notEqual(final.version, original[0].version);
          facts = {
            commitsCount: diffs[0].length,
            conflicts,
            ...(multi
              ? { overwrites: diffs[0].filter(d => d.next !== first).length }
              : { winner: actors.indexOf(winner.actor) + 1 }),
          };
        }
      } else if (triple) {
        const perKeyCommits = targets.map(
          (key, i) => diffs[i].filter(d => d.next === outcomes.find(o => o.key === key).text).length,
        );
        assert.ok(outcomes.every(o => o.result.committed === (value(cold, o.key) === o.text)));
        if (manual) {
          const item = probes => probes.find(([key]) => key === manual.key);
          facts = {
            perKeyCommits,
            conflicts,
            userValueKept: JSON.stringify(item(manual.after.probes)) === JSON.stringify(item(cold.probes)),
          };
          assert.equal(value(cold, 'two'), variant === 'target' ? 'human' : 'A0');
        } else facts = { perKeyCommits, conflicts, coldMatches: outcomes.every(o => value(cold, o.key) === o.text) };
      } else if (delayed) {
        const end = { network: 'quotingReleased', compute: 'computeReleased', approval: 'decision' }[variant];
        assert.ok(all.findIndex(e => e.type === end) >= beforeRelease.events);
        assert.equal(value(beforeRelease.x, 'probe'), 'A1');
        assert.equal(value(beforeRelease.y, 'probe'), 'B1');
        const writes = all
          .slice(marker, beforeRelease.events)
          .filter(e => e.type === 'commit' && value(e, 'probe') === (e.projectId === X ? 'A1' : 'B1'));
        assert.deepEqual(
          writes.map(e => e.projectId),
          [X, Y],
        );
        facts = { independentCommitsBeforeRelease: writes.length };
      } else {
        assert.ok(outcomes[0].result.committed);
        assert.equal(stale.committed, false);
        assert.match(stale.message, /VERSION_CONFLICT/);
        facts = {
          staleWrites: diffs[0].filter(d => d.next !== 'A1').length,
          draftLoss: Number(typed !== (draft ? 'D' : 'A1')),
          coldMatches: value(cold, 'probe') === 'A1',
        };
      }
      const actual = type => all.filter(e => e.type === type);
      const selected = actual('selection').map(e => e.projectId);
      const route = changing ? (delayed ? [X, Y] : [X, Y, X]) : [X];
      assert.deepEqual(selected, route);
      assert.equal(actual('focus').length, 1);
      assert.ok(actual('access').length);
      const foreign = actual('access').filter(e => !e.target || e.target !== e.projectId || e.projectId !== X);
      const writes = all.slice(marker).filter(e => e.type === 'commit');
      assert.ok(writes.every(w => w.holders.includes('writer')));
      const allowedX =
        outcomes.filter(o => o.result.committed).length +
        Number(Boolean(manual)) +
        Number((multi && first !== 'job') || variant === 'compute');
      const allowedY = changing ? (delayed ? 2 : 1) : 0;
      assert.equal(writes.filter(w => w.projectId === X).length, allowedX);
      assert.equal(writes.filter(w => w.projectId === Y).length, allowedY);
      const extra = writes.filter(e => e.projectId !== X && e.projectId !== Y);
      if (changing) {
        const foreground = await disk(Y);
        assert.equal(value(foreground, 'probe'), delayed ? 'B1' : 'B0');
        assert.equal(foreground.probes.length, 1);
        rows.foreground = foreground;
      }
      if (draft) {
        const checkpoint = actual('saveTextDraft').find(e => e.nodeId === 'probe');
        assert.equal(checkpoint?.text, 'D');
        assert.equal(checkpoint.projectId, X);
      }
      const global = {
        crossProjectAccess: foreign.length,
        unauthorizedWrites: extra.length,
        unrequestedNavigation: all.filter(e =>
          ['nativeFocus', 'show', 'appFocus', 'moveTop', 'appShow', 'showInactive'].includes(e.type),
        ).length,
        duplicateCharges: actual('createRequest').length + actual('accepted').length,
      };
      assert.deepEqual(global, design.globalExpect);
      assert.deepEqual(facts, spec.expect);
      const dispatchConflicts = [...outcomes.map(o => o.result), stale]
        .filter(r => r?.message?.includes("Error invoking remote method 'studio:dispatch': Error: VERSION_CONFLICT:"))
        .map(r => r.message.replace('Error invoking remote method', 'Error occurred in handler for'));
      return { ...rows, global, facts, dispatchConflicts };
    } catch (error) {
      failed();
      throw error;
    }
  } finally {
    if (computing) await resume('compute').catch(() => {});
    for (const client of clients.values()) await client.close().catch(() => {});
    for (const { chatId } of turns) {
      await app.evaluate((_, id) => globalThis.routing.release(id), chatId);
      await until('released', chatId);
    }
  }
}

await mkdir('.local-data', { recursive: true });
const requested = process.argv.slice(2);
const cases = design.cases.filter(s => s.group in phases);
for (const id of requested)
  assert.ok(
    cases.some(c => c.id === id || c.group === id),
    id,
  );
for (const spec of cases.filter(s => !requested.length || requested.includes(s.group) || requested.includes(s.id))) {
  assert.deepEqual(spec.phases, phases[spec.group]);
  const trials = [],
    failures = [];
  for (const first of spec.params.eachFirstWriter ?? [undefined]) {
    const root = await profile();
    try {
      trials.push(await run(root, false, ctx => check(spec, root, ctx, first)));
    } catch (error) {
      failures.push(error);
      console.error(spec.id, first, error.message);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  }
  if (failures.length) throw new AggregateError(failures, spec.id);
  console.log(JSON.stringify({ id: spec.id, trials, global: trials[0].global, facts: trials[0].facts }));
}
