import { createConnection } from 'node:net';
import { randomUUID } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { readProjectFilm } from '../../packages/film/studio/server/film.mjs';
import { profile, read, run, model, ok, body } from './offline-desktop.mjs';

async function check(root, { app, page, events, call, until, pid }, scenario) {
  const state = () => page.evaluate(() => window.studio.loadProject());
  const edit = request => page.evaluate(req => window.studio.videoEditor(req), request);

  async function create(label) {
    const projectId = (await state()).id;
    await page.evaluate(id => window.studio.setRemoteEditAllowed(id, true), projectId);
    const { bindingId } = await call('target_project', { projectId, clientId: randomUUID(), access: 'edit' });
    const { nodeId } = await edit({ action: 'create_empty', projectId, x: 100, y: 100 });
    await page.evaluate(id => window.studio.dispatch({ type: 'patch_node', id, patch: { title: 'probe' } }), nodeId);
    const document = () => read(path.join(root, 'projects', projectId + '.json'));
    const node = (await document()).nodes.find(n => n.id === nodeId);
    assert.equal(node.title, 'probe');
    const film = () => readProjectFilm(path.join(root, 'films', node.edit.projectId));
    const set = ratio => edit({ action: 'set_ratio', projectId, nodeId, ratio });
    await set(label === 'X' ? '16:9' : '3:4');
    return { projectId, bindingId, nodeId, film, set, document };
  }

  let tx;
  try {
    await app.evaluate(() => globalThis.routing.startStudio());
    const X = await create('X');
    const turn = await call('agent_chat_send', {
      bindingId: X.bindingId,
      clientRequestId: randomUUID(),
      source: 'cloud',
      text: 'timeline',
    });
    await until('paused', turn.chatId);
    tx = await model(app, turn.chatId);
    const editNodeId = X.nodeId;
    if (scenario !== 'bound') {
      // No implicit connection has been used yet. Hold the original turn,
      // navigate and save a real Y edit before its first tool request.
      const identity = { projectId: X.projectId, chatId: turn.chatId, turnId: turn.turnId };
      const fromDisk = await X.film();
      await page.evaluate(() => window.studio.newProject('Y'));
      const Y = await create('Y');
      const y = await Y.film();
      assert.notEqual(fromDisk.rev, y.rev);
      const view = () => call('canvas_view', { bindingId: Y.bindingId, action: 'get_state' });
      await call('canvas_view', { bindingId: Y.bindingId, action: 'select', nodeIds: [Y.nodeId] });
      assert.deepEqual((await view()).selectedNodeIds, [Y.nodeId]);
      const previous = await events();
      assert.deepEqual(
        previous.filter(e => e.type === 'grant' && e.internal),
        [],
      );
      assert.deepEqual(
        previous.filter(e => e.type === 'issued'),
        [{ type: 'issued', ...identity }],
      );
      let endpoint;
      if (scenario === 'none')
        endpoint = { port: await app.evaluate((_, id) => globalThis.routing.observeEndpoint(id), turn.chatId) };
      if (scenario !== 'first') {
        await app.evaluate((_, args) => globalThis.routing.restrict(args), { identity, access: scenario });
        if (scenario === 'none') {
          await Promise.all([until('revoked', turn.chatId), until('endpointClosed', turn.chatId)]);
          const closed = (await events()).filter(e => e.type === 'endpointClosed');
          assert.deepEqual(closed, [
            { type: 'endpointClosed', chatId: turn.chatId, port: endpoint.port, listening: false },
          ]);
          endpoint.listening = closed[0].listening;
          endpoint.probe = await new Promise((resolve, reject) => {
            const socket = createConnection({ host: '127.0.0.1', port: endpoint.port });
            socket.once('connect', () => {
              socket.destroy();
              reject(Error('Revoked endpoint still accepts connections'));
            });
            socket.once('error', error => resolve(error.code));
            socket.setTimeout(5000, () => {
              socket.destroy();
              reject(Error('Endpoint probe timed out'));
            });
          });
          assert.equal(endpoint.probe, 'ECONNREFUSED');
        }
      }
      const callOriginal = async (name, args) =>
        tx.raw(name, args).then(
          r => ({ error: Boolean(r.isError), ...body(r) }),
          error => ({ closed: error.name }),
        );
      const result = await callOriginal('read_edit', { editNodeId });
      const args = {
        editNodeId,
        operationId: randomUUID(),
        base: fromDisk.rev,
        ops: [{ op: 'stage', w: 1100, h: 660 }],
      };
      const write = await callOriginal('apply_edit', args);
      const later = await X.film();
      const during = (await events()).slice(previous.length);
      const connections = during.filter(e => e.type === 'grant' && e.internal);
      const accesses = during.filter(e => e.type === 'access' && e.internal);
      const publishes = during.filter(e => e.type === 'timelineRename');
      console.log(
        JSON.stringify({
          scenario,
          pid,
          identity,
          endpoint,
          connections,
          accesses,
          publishes,
          read: result.rev ?? result.code ?? result.closed,
          write,
          after: later.rev,
        }),
      );
      if (scenario === 'none') {
        assert.ok(result.closed || result.code === 'BINDING_REVOKED');
        assert.ok(write.closed || write.code === 'BINDING_REVOKED');
        assert.deepEqual(accesses, []);
        assert.deepEqual(connections, []);
      } else {
        assert.equal(result.rev, fromDisk.rev);
        assert.equal(result.editorSelection, undefined);
        assert.ok(accesses.length && accesses.every(e => e.projectId === X.projectId));
        assert.deepEqual(connections, [
          { type: 'grant', access: scenario === 'first' ? 'edit' : 'read', internal: true, projectId: X.projectId },
        ]);
      }
      if (scenario === 'first') {
        assert.equal(write.committed, true);
        assert.equal(later.rev, write.rev);
        assert.equal(later.doc.stage.w, 1100);
        assert.equal(later.doc.stage.h, 660);
        assert.equal(publishes.length, 1);
      } else {
        if (scenario === 'read') assert.equal(write.code, 'PERMISSION_CHANGED');
        assert.equal(later.text, fromDisk.text);
        assert.deepEqual(publishes, []);
        assert.equal(
          during.some(e => e.type === 'commit' && e.projectId === X.projectId),
          false,
        );
      }
      assert.deepEqual(
        during.filter(e =>
          ['focus', 'show', 'nativeFocus', 'selection', 'view', 'issued', 'reauthorize'].includes(e.type),
        ),
        [],
      );
      assert.equal((await state()).id, Y.projectId);
      assert.equal((await Y.film()).text, y.text);
      assert.deepEqual((await view()).selectedNodeIds, [Y.nodeId]);
      await app.evaluate((_, id) => globalThis.routing.release(id), turn.chatId);
      await until('released', turn.chatId);
      assert.equal(
        (await call('agent_chat_wait', { bindingId: X.bindingId, chatId: turn.chatId, timeoutSeconds: 30 })).turnId,
        turn.turnId,
      );
      return;
    }
    // Exercise the existing bearer before navigation. First-time transport
    // creation is lazy and must be distinguished from a later re-binding.
    const probe = ok(await tx.raw('canvas_read_nodes', { nodeIds: [editNodeId], fields: ['title'] }));
    assert.equal(probe.nodes[0].title, 'probe');
    const grants = (await events()).filter(e => e.type === 'grant' && e.internal);
    assert.deepEqual(
      grants.map(e => e.projectId),
      [X.projectId],
    );
    const initial = ok(await tx.raw('read_edit', { editNodeId }));
    const command = () => ({
      editNodeId,
      operationId: randomUUID(),
      base: initial.rev,
      ops: [{ op: 'stage', w: 640, h: 400 }],
    });
    const lock = locked =>
      page.evaluate(({ id, locked }) => window.studio.dispatch({ type: 'patch_node', id, patch: { locked } }), {
        id: editNodeId,
        locked,
      });
    await lock(true);
    const locked = body(await tx.raw('apply_edit', command()));
    assert.equal(locked.code, 'VERSION_CONFLICT');
    assert.match(locked.message, /locked/);
    await lock(false);
    await edit({
      action: 'open',
      projectId: X.projectId,
      nodeId: editNodeId,
      bounds: { x: 0, y: 0, width: 1400, height: 840 },
    });
    const field = action => app.evaluate((_, action) => globalThis.routing.studioField(action), action);
    const typed = await field('type');
    assert.deepEqual(typed, { width: '1440', draft: true, focused: true });
    const draft = body(await tx.raw('apply_edit', command()));
    assert.equal(draft.code, 'VERSION_CONFLICT');
    assert.match(draft.message, /unsaved draft/);
    assert.deepEqual(await field('read'), typed);
    assert.equal((await X.film()).rev, initial.rev);
    const cancelled = await field('cancel');
    assert.deepEqual(cancelled, { width: '1920', draft: false, focused: false });
    await edit({ action: 'hide' });
    await X.set('1:1');
    const before = await X.film();
    assert.notEqual(before.rev, initial.rev);
    const manual = body(await tx.raw('apply_edit', command()));
    assert.equal(manual.code, 'VERSION_CONFLICT');
    assert.equal((await X.film()).text, before.text);
    console.log(JSON.stringify({ pid, locked, draft, typed, cancelled, manual }));
    await page.evaluate(() => window.studio.newProject('Y'));
    const Y = await create('Y');
    const y = await Y.film();
    assert.notEqual(before.rev, y.rev);
    const selection = async () =>
      (await call('canvas_view', { bindingId: Y.bindingId, action: 'get_state' })).selectedNodeIds;
    await call('canvas_view', { bindingId: Y.bindingId, action: 'select', nodeIds: [Y.nodeId] });
    assert.deepEqual(await selection(), [Y.nodeId]);
    const offset = (await events()).length;
    const response = await tx.raw('read_edit', { editNodeId });
    console.log(
      JSON.stringify({ pid, turn, X: before.rev, Y: y.rev, read: body(response).rev, error: body(response).code }),
    );
    const film = ok(response);
    assert.equal(film.rev, before.rev);
    assert.equal(film.editorSelection, undefined);
    const args = { editNodeId, operationId: randomUUID(), base: film.rev, ops: [{ op: 'stage', w: 1024, h: 720 }] };
    const result = ok(await tx.raw('apply_edit', args));
    const saved = await X.film();
    assert.equal(result.rev, saved.rev);
    assert.equal(result.committed, true);
    assert.equal(saved.doc.stage.w, 1024);
    assert.equal(saved.doc.stage.h, 720);
    assert.equal((await X.document()).nodes.find(n => n.id === editNodeId).edit.timelineFingerprint, saved.rev);
    const retry = ok(await tx.raw('apply_edit', args));
    assert.equal(retry.rev, result.rev);
    assert.equal(retry.replayed, true);
    const lookup = ok(await tx.raw('read_edit', { editNodeId, operationId: args.operationId }));
    assert.deepEqual(lookup.receipt, { operationId: args.operationId, committed: true, rev: saved.rev });
    const changed = await tx.raw('apply_edit', { ...args, ops: [{ op: 'stage', w: 640, h: 480 }] });
    assert.equal(body(changed).code, 'VERSION_CONFLICT');
    const stale = await tx.raw('apply_edit', { ...args, operationId: randomUUID() });
    assert.equal(body(stale).code, 'VERSION_CONFLICT');
    const hidden = await tx.raw('read_edit', {});
    assert.equal(body(hidden).state, 'waiting');
    assert.equal((await Y.film()).text, y.text);
    assert.equal((await X.film()).text, saved.text);
    assert.equal((await state()).id, Y.projectId);
    await app.evaluate(() => globalThis.routing.hold('timelineStaged'));
    const pending = tx.raw('apply_edit', { ...command(), base: saved.rev }).then(
      reply => body(reply),
      error => ({ closed: error.name }),
    );
    await Promise.race([
      until('timelineStaged'),
      pending.then(value => {
        throw Error('Publication gate missed ' + JSON.stringify(value));
      }),
    ]);
    const identity = { projectId: X.projectId, turnId: turn.turnId, chatId: turn.chatId };
    await app.evaluate((_, identity) => globalThis.routing.restrict({ identity, access: 'read' }), identity);
    await app.evaluate(() => globalThis.routing.resume('timelineStaged'));
    const revoked = await pending;
    assert.equal(revoked.code, 'PERMISSION_CHANGED');
    assert.equal(revoked.committed, false);
    assert.equal((await X.film()).text, saved.text);
    assert.equal((await Y.film()).text, y.text);
    const during = (await events()).slice(offset);
    assert.deepEqual(
      during.filter(e => e.type === 'timelineReceipt').map(e => e.committed),
      [false, true, false],
    );
    assert.equal(during.filter(e => e.type === 'timelineRename').length, 1);
    assert.ok(during.filter(e => e.type === 'access' && e.internal).every(e => e.projectId === X.projectId));
    assert.deepEqual(
      during.filter(
        e =>
          ['focus', 'nativeFocus', 'show', 'selection', 'view', 'issued', 'reauthorize'].includes(e.type) ||
          (e.type === 'grant' && e.internal),
      ),
      [],
    );
    assert.deepEqual(await selection(), [Y.nodeId]);
    await app.evaluate((_, id) => globalThis.routing.release(id), turn.chatId);
    await until('released', turn.chatId);
    const end = await call('agent_chat_wait', { bindingId: X.bindingId, chatId: turn.chatId, timeoutSeconds: 30 });
    assert.equal(end.turnId, turn.turnId);
    assert.equal(end.status, 'done');
    await app.evaluate((_, id) => globalThis.routing.recreate(id), X.projectId);
    assert.equal(await app.evaluate(() => globalThis.routing.restored()), true);
    assert.equal((await X.film()).text, saved.text);
    assert.equal((await state()).id, Y.projectId);
    console.log(
      JSON.stringify({
        pid,
        turn,
        revoked,
        after: saved.rev,
        stage: saved.doc.stage,
        retry,
        stale: body(stale),
        selection: await selection(),
        during,
      }),
    );
  } finally {
    await tx?.close();
    await app.evaluate(() => globalThis.routing.stopStudio());
    assert.ok((await events()).some(e => e.type === 'studioExit'));
  }
}

await mkdir('.local-data', { recursive: true });
const scenarios = ['bound', 'first', 'read', 'none'];
for (const scenario of process.argv.length > 2 ? process.argv.slice(2) : scenarios) {
  assert.ok(scenarios.includes(scenario));
  const root = await profile();
  try {
    await run(root, false, env => check(root, env, scenario));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
