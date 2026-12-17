import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { guards, checkGuard } from './turn-guards.mjs';
import { crossProject, checkRestart } from './scope-desktop.mjs';
import { invalidate } from './invalidate-desktop.mjs';
import { checkApproval } from './approval-desktop.mjs';
import design from './pr3.json' with { type: 'json' };
import { body, ok, profile, read, run, timeout } from './offline-desktop.mjs';

// Use the exact original model endpoint. No project, binding, or window argument
// is added to any call, including after navigation.
async function model(app, chatId) {
  const { url, token } = await app.evaluate((_, id) => globalThis.routing.connection(id), chatId);
  assert.equal(new URL(url).hostname, '127.0.0.1');
  const client = new Client({ name: 'ScriptedModel', version: '1' });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), {
      requestInit: { headers: { authorization: 'Bearer ' + token } },
    }),
  );
  return {
    close: () => client.close(),
    raw: (name, args) => client.callTool({ name, arguments: args }, undefined, { timeout }),
  };
}

async function project(page, call, label) {
  const projectId = await page.evaluate(async () => (await window.studio.loadProject()).id);
  await page.evaluate(id => window.studio.setRemoteEditAllowed(id, true), projectId);
  const { bindingId } = await call('target_project', { projectId, clientId: randomUUID(), access: 'edit' });
  const operationId = randomUUID();
  await call('canvas_create_node', {
    bindingId,
    operationId,
    kind: 'text',
    title: 'probe',
    text: label + '0',
  });
  const state = await call('canvas_get_context', { bindingId });
  assert.equal(state.projectId, projectId);
  assert.deepEqual(
    state.nodes.map(n => n.title),
    ['probe'],
  );
  return { projectId, bindingId, operationId, node: state.nodes[0] };
}

async function check(spec, root, { app, page, call, events, until, pid }) {
  const { variant } = spec.params;
  const current = () => page.evaluate(async () => (await window.studio.loadProject()).id);
  const disk = async x => read(path.join(root, 'projects', x.projectId + '.json'));
  const X = await project(page, call, 'X');
  const turn = await call('agent_chat_send', {
    bindingId: X.bindingId,
    clientRequestId: randomUUID(),
    source: 'cloud',
    text: spec.id,
  });
  await until('paused', turn.chatId);
  const tx = await model(app, turn.chatId);
  const nodeIds = [X.node.id];
  const readProbe = () => tx.raw('canvas_read_nodes', { nodeIds, fields: ['title', 'text'] });
  const release = async () => {
    await app.evaluate((_, id) => globalThis.routing.release(id), turn.chatId);
    await until('released', turn.chatId);
    const result = await call('agent_chat_wait', { bindingId: X.bindingId, chatId: turn.chatId, timeoutSeconds: 30 });
    assert.equal(result.status, 'done');
    assert.equal(result.turnId, turn.turnId);
  };
  try {
    const before = ok(await readProbe()).nodes[0];
    assert.equal(before.text, 'X0');
    if (spec.group === 'T06' || spec.id === 'R07-readOnly')
      return await invalidate(spec, { app, page, call, events, until, pid, X, turn, tx, before, readProbe, disk });
    if (spec.group === 'R07')
      return await crossProject(spec, {
        root,
        app,
        page,
        call,
        events,
        until,
        pid,
        X,
        turn,
        tx,
        before,
        disk,
        release,
        project,
      });
    const bound = ok(await tx.raw('canvas_view', { action: 'select', nodeIds }));
    assert.deepEqual(bound.selectedNodeIds, nodeIds);
    const invoke = request => page.evaluate(request => window.studio.agentInvoke(request), request);
    const otherChat = async () =>
      (await invoke({ method: 'createChat', source: 'cloud', model: 'acp-auto' })).sessionId;
    const warm = async chatId => {
      const marker = (await events()).length;
      await invoke({ method: 'prepareChat', chatId });
      const preps = (await events()).slice(marker).filter(e => e.type === 'prepare');
      assert.ok(preps.some(e => e.chatId === chatId && !e.endpoint));
    };
    const writeProbe = () =>
      tx.raw('canvas_update_node', {
        nodeId: before.id,
        expectedVersion: before.version,
        operationId: randomUUID(),
        patch: { text: 'X1' },
      });
    const getHolders = async () => (await app.evaluate((_, id) => globalThis.routing.holders([id]), X.projectId))[0];
    assert.deepEqual(
      (await getHolders()).filter(h => h === 'turn'),
      ['turn'],
    );
    const initial = (await events()).length;
    if (spec.group === 'T02' || spec.group === 'T03') {
      let write;
      let view;
      if (spec.group === 'T02') {
        assert.deepEqual(spec.phases, ['runTurn', 'changeView', 'commitOriginal']);
        switch (variant) {
          case 'min':
          case 'restore': {
            await app.evaluate((_, restore) => globalThis.routing.nativeWindow(restore), variant === 'restore');
            await until('inactive');
            break;
          }
          case 'hide': {
            const result = ok(await tx.raw('canvas_view', { action: 'set_options', agentOpen: false }));
            assert.equal(result.agentOpen, false);
            break;
          }
          case 'view': {
            const result = ok(await tx.raw('canvas_view', { action: 'open_panel', panel: 'search' }));
            assert.equal(result.panel, 'search');
            break;
          }
          case 'chat': {
            const other = await otherChat();
            assert.notEqual(other, turn.chatId);
            await app.evaluate((_, args) => globalThis.routing.present(args), {
              projectId: X.projectId,
              chatId: other,
            });
            await until('prepare', other);
            break;
          }
          case 'same':
            await page.evaluate(id => window.studio.selectProject(id), X.projectId);
            break;
          default:
            throw Error(spec.id);
        }
        // This can only succeed through the same window epoch.
        assert.equal(ok(await tx.raw('canvas_view', { action: 'get_state' })).projectId, X.projectId);
        write = ok(await writeProbe());
      } else {
        assert.deepEqual(spec.phases, ['holdViewAndProjectOps', 'switchAwayAndBack', 'warmup', 'release']);
        if (variant === 'none')
          assert.equal(ok(await tx.raw('canvas_view', { action: 'set_options', agentOpen: false })).agentOpen, false);
        const other = variant === 'other' ? await otherChat() : undefined;
        await app.evaluate(() => {
          globalThis.routing.hold('beforeView');
          globalThis.routing.hold('beforeDispatch');
        });
        const pendingView = tx.raw('canvas_view', { action: 'focus', nodeIds }).then(
          r => ({ error: !!r.isError, data: body(r) }),
          error => ({ disconnected: error.name }),
        );
        const pendingWrite = writeProbe().then(
          r => ({ error: !!r.isError, data: body(r) }),
          error => ({ disconnected: error.name }),
        );
        await Promise.all([until('beforeView'), until('beforeDispatch')]);
        const Y = await page.evaluate(() => window.studio.newProject('Y'));
        assert.equal(await current(), Y.id);
        await page.evaluate(id => window.studio.selectProject(id), X.projectId);
        assert.equal(await current(), X.projectId);
        if (variant === 'ended') await release();
        if (variant !== 'none') await warm(other ?? turn.chatId);
        await app.evaluate(() => {
          globalThis.routing.resume('beforeView');
          globalThis.routing.resume('beforeDispatch');
        });
        [view, write] = await Promise.all([pendingView, pendingWrite]);
        await Promise.all([until('beforeViewReleased'), until('beforeDispatchReleased')]);
        assert.ok(view.error || (variant === 'ended' && view.disconnected));
        if (variant === 'ended') assert.ok(write.error || write.disconnected);
        else {
          assert.equal(write.error, false, JSON.stringify(write));
          assert.ok((await tx.raw('canvas_view', { action: 'focus', nodeIds })).isError);
        }
      }
      if (variant !== 'ended') {
        assert.equal(ok(await readProbe()).nodes[0].text, 'X1');
        await release();
      }
      await app.evaluate(() => globalThis.routing.flush());
      const all = await events(),
        during = all.slice(initial);
      const holders = await getHolders();
      assert.ok(!holders.includes('turn') && !holders.includes('approval'));
      const diskX = await disk(X);
      assert.equal(diskX.nodes[0].text, variant === 'ended' ? 'X0' : 'X1');
      assert.equal(await current(), X.projectId);
      if (variant === 'none') {
        assert.equal(during.filter(e => e.type === 'prepare').length, 0);
        assert.equal(await page.locator('.agent-panel .openkino-agent-chat').count(), 0);
      }
      const grantRefreshes = during.filter(
        e =>
          e.type === 'issued' ||
          e.type === 'reauthorize' ||
          (e.type === 'grant' && e.internal) ||
          (e.type === 'prepare' && e.endpoint),
      ).length;
      const Xwrites = during.filter(e => e.type === 'commit' && e.projectId === X.projectId).length;
      const turns = all.filter(e => e.type === 'paused').length;
      assert.equal(turns, 1);
      for (const type of ['issued', 'revoked'])
        assert.deepEqual(
          all.filter(e => e.type === type).map(e => [e.chatId, e.turnId, e.projectId]),
          [[turn.chatId, turn.turnId, X.projectId]],
        );
      assert.ok(!all.some(e => e.type === 'nativeFocus'));
      if (['min', 'restore'].includes(variant)) {
        const states = all.filter(
          e => e.type === 'nativeWindow' && ['before', 'minimized', 'restored'].includes(e.step),
        );
        assert.deepEqual(
          states.map(s => s.minimized),
          variant === 'min' ? [false, true] : [false, true, false],
        );
        assert.ok(states.every(e => e.sameGeneration && !e.focused && !e.focusable && e.opacity === 0));
      }
      assert.ok(
        !during.some(
          e => e.type === 'createRequest' || (e.type === 'access' && e.internal && e.projectId !== X.projectId),
        ),
      );
      const selection = all.filter(e => e.type === 'selection').map(e => (e.projectId === X.projectId ? 'X' : 'Y'));
      const facts =
        spec.group === 'T02'
          ? { selectionChanges: during.filter(e => e.type === 'selection').length, Xwrites, turns, grantRefreshes }
          : {
              windowWrites: during.filter(e => e.type === 'view' && e.action === 'focus').length,
              Xwrites,
              grantRefreshes,
              selection,
            };
      assert.deepEqual(facts, spec.expect);
      console.log(
        JSON.stringify({
          id: spec.id,
          pid,
          turn,
          before,
          initial,
          write,
          view,
          holders,
          diskX: diskX.nodes[0].text,
          facts,
          all,
        }),
      );
      return;
    }
    await page.evaluate(() => window.studio.newProject('Y'));
    const Y = await project(page, call, 'Y');
    await call('canvas_update_node', {
      bindingId: Y.bindingId,
      nodeId: Y.node.id,
      operationId: randomUUID(),
      patch: { text: 'Y1' },
    });
    assert.equal((await disk(Y)).nodes[0].text, 'Y1');
    assert.equal(await current(), Y.projectId);
    const offset = (await events()).length;
    if (variant === 'unclassified') {
      const reply = await tx.raw('list_connectors', {});
      assert.ok(reply.isError);
      await release();
      const all = await events(),
        during = all.slice(offset);
      const facts = {
        state: body(reply).state,
        Xwrites: during.filter(e => e.type === 'commit' && e.projectId === X.projectId).length,
        windowWrites: during.filter(e => e.type === 'view' && e.action !== 'get_state').length,
      };
      assert.deepEqual(facts, spec.expect);
      assert.equal(await current(), Y.projectId);
      console.log(JSON.stringify({ id: spec.id, pid, turn, facts, all }));
      return;
    }
    const request = {
      selection: { action: 'select', nodeIds },
      focus: { action: 'focus', nodeIds },
      viewport: { action: 'set_zoom', zoom: 1.6 },
    }[variant];
    assert.ok(request);
    const response = await readProbe();
    const view = await tx.raw('canvas_view', request);
    const observed = {
      id: spec.id,
      pid,
      chatId: turn.chatId,
      turnId: turn.turnId,
      before,
      read: body(response),
      view: body(view),
      disk: await Promise.all([X, Y].map(async p => (await disk(p)).nodes[0].text)),
      offset,
    };
    if (response.isError) console.error(JSON.stringify({ ...observed, trace: await events() }));
    assert.equal(await current(), Y.projectId);
    const Xread = ok(response).nodes[0].text;
    assert.ok(view.isError);
    assert.equal(body(view).state, 'waiting');
    const write = ok(
      await tx.raw('canvas_update_node', {
        nodeId: before.id,
        expectedVersion: before.version,
        operationId: randomUUID(),
        patch: { text: 'X1' },
      }),
    );
    const after = ok(await readProbe()).nodes[0];
    assert.equal(after.text, 'X1');
    assert.notEqual(after.version, before.version);
    const diskAfter = await Promise.all([X, Y].map(async p => (await disk(p)).nodes[0].text));
    assert.deepEqual(diskAfter, ['X1', 'Y1']);
    assert.equal(await current(), Y.projectId);
    const during = (await events()).slice(offset);
    assert.equal(
      during.filter(
        e =>
          e.type === 'selection' ||
          e.type === 'view' ||
          e.type === 'issued' ||
          e.type === 'reauthorize' ||
          (e.type === 'grant' && e.internal),
      ).length,
      0,
    );
    assert.deepEqual(
      during.filter(e => e.type === 'commit').map(e => e.projectId),
      [X.projectId],
    );
    const reads = during.filter(e => e.type === 'access' && e.internal);
    assert.ok(reads.length && reads.every(e => e.projectId === X.projectId));
    Object.assign(observed, { write, after, diskAfter });
    await page.evaluate(id => window.studio.selectProject(id), X.projectId);
    const foreground = await call('target_project', { projectId: X.projectId, access: 'edit', clientId: randomUUID() });
    await call('canvas_view', { bindingId: foreground.bindingId, action: 'select', nodeIds: [] });
    const marker = (await events()).length;
    const stale = await tx.raw('canvas_view', request);
    assert.ok(stale.isError);
    await release();
    const all = await events();
    const facts = {
      Xread,
      viewState: body(view).state,
      staleWindowWrites: all.slice(marker).filter(e => e.type === 'view' && e.action !== 'get_state').length,
      forcedFocus: all.slice(offset).filter(e => ['focus', 'nativeFocus', 'appFocus', 'moveTop'].includes(e.type))
        .length,
    };
    assert.deepEqual(facts, spec.expect);
    console.log(JSON.stringify({ ...observed, facts, all }));
  } finally {
    await tx.close().catch(() => {});
  }
}

async function checkStart(spec, root) {
  const { variant } = spec.params;
  const clientId = randomUUID();
  const interrupted = randomUUID();
  const send = { clientRequestId: randomUUID(), source: 'cloud', text: spec.id };
  const initial = await run(root, false, async ({ app, page, events, call, raw, until, pid }) => {
    const projectId = await page.evaluate(async () => (await window.studio.loadProject()).id);
    await page.evaluate(id => window.studio.setRemoteEditAllowed(id, true), projectId);
    const { bindingId } = await call('target_project', { projectId, clientId, access: 'edit' });
    const before = await call('agent_chat_list', { bindingId });
    const offset = (await events()).length;
    if (variant !== 'steer') await app.evaluate(() => globalThis.routing.failPresentation());
    const res = await raw('agent_chat_send', { ...send, bindingId });
    const afterStart = (await events()).slice(offset);
    const failed = afterStart.filter(e => e.type === 'presentationFailed');
    if (variant !== 'steer') {
      assert.equal(failed.length, 1);
      assert.equal(failed[0].running, true);
    }
    const chatId = failed[0]?.chatId ?? ok(res).chatId;
    await until('paused', chatId);
    const previous = await app.evaluate((_, args) => globalThis.routing.turnStatus(args), { projectId, chatId });
    assert.ok(previous.turnId);
    const responses = [];
    if (variant === 'race') {
      responses.push(...(await Promise.all([1, 2].map(() => raw('agent_chat_send', { ...send, bindingId })))));
    } else if (variant === 'altered') {
      responses.push(await raw('agent_chat_send', { ...send, bindingId, text: 'altered' }));
    } else if (variant === 'steer') {
      const steer = { chatId, text: 'steer', clientRequestId: randomUUID(), bindingId };
      responses.push(...(await Promise.all([1, 2].map(() => raw('agent_chat_send', steer)))));
    } else assert.equal(variant, 'reopen');
    const after = await call('agent_chat_list', { bindingId });
    const added = after.chats.filter(c => !before.chats.some(b => b.chatId === c.chatId));
    for (const chat of added) await until('paused', chat.chatId);
    if (variant === 'reopen') {
      // Interrupt a real second request after its exclusive claim has
      // synced, before ChatStore can create anything.
      await app.evaluate(() => globalThis.routing.hold('beforeStart'));
      const claim = raw('agent_chat_send', { ...send, bindingId, clientRequestId: interrupted }).then(
        () => false,
        () => false,
      );
      await Promise.race([
        until('beforeStart'),
        claim.then(() => {
          throw Error('Missing exclusive claim');
        }),
      ]);
    }
    const all = (await events()).slice(offset);
    const result = {
      id: spec.id,
      projectId,
      pid,
      chatId,
      turnId: previous.turnId,
      first: body(res),
      responses: responses.map(body),
      added: added.map(c => c.chatId),
      all,
    };
    if (variant !== 'reopen') {
      for (const chat of added) {
        await app.evaluate((_, id) => globalThis.routing.release(id), chat.chatId);
        assert.equal(
          (await call('agent_chat_wait', { bindingId, chatId: chat.chatId, timeoutSeconds: 30 })).status,
          'done',
        );
      }
    }
    if (res.isError) console.error(JSON.stringify(result));
    assert.deepEqual(
      added.map(c => c.chatId),
      [chatId],
    );
    assert.equal(ok(res).turnId, previous.turnId);
    if (variant === 'altered') assert.equal(responses[0].isError, true);
    else
      for (const reply of responses) {
        assert.equal(ok(reply).turnId, previous.turnId);
        assert.equal(ok(reply).chatId, chatId);
        if (variant === 'steer') assert.equal(ok(reply).status, 'steered');
      }
    return result;
  });
  if (variant === 'reopen') {
    const receiptPath = id =>
      path.join(
        root,
        'agent',
        'turn-receipts',
        createHash('sha256').update(JSON.stringify(id)).digest('hex') + '.json',
      );
    const receipt = await read(receiptPath(send.clientRequestId));
    assert.equal(receipt.result.chatId, initial.chatId);
    assert.equal(receipt.result.turnId, initial.turnId);
    assert.deepEqual(await read(receiptPath(interrupted)), { signature: receipt.signature });
    const next = await run(root, false, async ({ page, raw, call, events, pid }) => {
      assert.notEqual(pid, initial.pid);
      const { projectId } = initial;
      await page.evaluate(id => window.studio.setRemoteEditAllowed(id, true), projectId);
      const { bindingId } = await call('target_project', { projectId, clientId, access: 'edit' });
      const offset = (await events()).length;
      const reply = ok(await raw('agent_chat_send', { ...send, bindingId }));
      assert.equal(reply.turnId, initial.turnId);
      assert.equal(reply.chatId, initial.chatId);
      const unknown = await raw('agent_chat_send', { ...send, bindingId, clientRequestId: interrupted });
      assert.equal(unknown.isError, true);
      assert.match(body(unknown).message, /no confirmed receipt/);
      const changed = await raw('agent_chat_send', { ...send, bindingId, text: 'altered' });
      assert.equal(changed.isError, true);
      assert.match(body(changed).message, /already in use/);
      const history = await call('agent_chat_list', { bindingId });
      assert.ok(history.chats.some(c => c.chatId === reply.chatId && !c.running));
      return { pid, reply, unknown: body(unknown), changed: body(changed), all: (await events()).slice(offset) };
    });
    initial.responses.push(next.reply);
    initial.restarted = next.pid;
    initial.denied = [next.unknown, next.changed];
    initial.all.push(...next.all);
  }
  const observed = initial.all;
  const turns = observed.filter(e => e.type === 'paused').length;
  const facts =
    variant === 'steer'
      ? { turns, deliveries: observed.filter(e => e.type === 'steer' && e.text === 'steer').length }
      : {
          chats: observed.filter(e => e.type === 'created').length,
          turns,
          retry: initial.responses.every(r => r.turnId === initial.turnId) ? 'reused' : 'rejected',
        };
  assert.deepEqual(facts, spec.expect);
  console.log(JSON.stringify({ ...initial, facts }));
}

await mkdir('.local-data', { recursive: true });
const requested = process.argv.slice(2);
for (const id of guards.filter(g => requested.includes('guards') || requested.includes(g))) {
  const root = await profile();
  try {
    await checkGuard(id, root, project, model);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
for (const key of requested)
  assert.ok(key === 'guards' || guards.includes(key) || design.cases.some(c => c.id === key || c.group === key), key);
for (const { id } of design.cases.filter(
  c => !requested.length || requested.includes(c.id) || requested.includes(c.group),
)) {
  const spec = design.cases.find(c => c.id === id);
  assert.ok(spec, id);
  const root = await profile();
  try {
    if (spec.group === 'R08') await checkRestart(spec, root, project, model);
    else if (spec.group === 'T09') await checkApproval(spec, root, model, project);
    else if (spec.group === 'T16') await checkStart(spec, root);
    else await run(root, false, ctx => check(spec, root, ctx));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
