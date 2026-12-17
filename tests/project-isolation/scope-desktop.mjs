import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import { body, run, ok } from './offline-desktop.mjs';

async function pending({ bindingId }, call, until) {
  const { chatId, turnId } = await call('agent_chat_send', {
    bindingId,
    clientRequestId: randomUUID(),
    source: 'cloud',
    text: 'pending',
  });
  await until('paused', chatId);
  const waiting = await call('agent_chat_wait', { bindingId, chatId, timeoutSeconds: 30 });
  assert.equal(waiting.status, 'waiting_user');
  await until('cardSaved', chatId);
  const { cards } = await call('agent_chat_pending_approvals', { bindingId, chatId });
  assert.equal(cards.length, 1);
  return { chatId, turnId, approvalId: cards[0].id };
}

export async function crossProject(
  spec,
  { root, app, page, call, events, until, pid, X, turn, tx, before, disk, release, project },
) {
  const { variant } = spec.params;
  assert.deepEqual(spec.phases, ['bindPrincipal', 'requestOutsideScope', 'audit']);
  await page.evaluate(() => window.studio.newProject('Y'));
  const Y = await project(page, call, 'Y');
  assert.notEqual(Y.node.id, before.id);
  const { bindingId, projectId } = Y;
  const args = { nodeIds: [Y.node.id], fields: ['title', 'text'] };
  const local = await call('canvas_read_nodes', { bindingId, ...args });
  assert.equal(local.nodes[0].text, 'Y0');
  let tool, input, control, approval;
  switch (variant) {
    case 'state':
      tool = 'canvas_read_nodes';
      input = args;
      control = local.nodes[0].text;
      break;
    case 'asset': {
      const dir = path.join(root, 'agent', 'projects', projectId);
      await mkdir(dir, { recursive: true });
      const file = path.join(dir, 'probe.pdf');
      await writeFile(file, '%PDF-1.4\n%private-Y\n%%EOF', { flag: 'wx' });
      assert.match(await readFile(file, 'utf8'), /private-Y/);
      control = 'probe.pdf';
      tool = 'canvas_inspect_media';
      input = { kind: 'document', workspaceFile: '../' + projectId + '/probe.pdf' };
      break;
    }
    case 'receipt':
      tool = 'track_progress';
      input = { operationId: Y.operationId };
      control = (await call(tool, { bindingId, ...input })).state;
      assert.equal(control, 'completed');
      break;
    case 'events':
    case 'job': {
      const taskId = await app.evaluate((_, id) => globalThis.routing.seedTask(id), projectId);
      tool = 'track_progress';
      input =
        variant === 'events' ? { types: ['task.succeeded'], taskIds: [taskId], afterSeq: 0, waitMs: 0 } : { taskId };
      const result = await call(tool, { bindingId, ...input });
      control = variant === 'events' ? result.events.map(e => e.taskId) : result.id;
      assert.deepEqual(control, variant === 'events' ? [taskId] : taskId);
      break;
    }
    case 'approval':
      approval = await pending(Y, call, until);
      tool = 'agent_chat_pending_approvals';
      input = { chatId: approval.chatId };
      control = approval.approvalId;
      break;
    case 'edit':
      tool = 'canvas_update_node';
      input = {
        nodeId: Y.node.id,
        operationId: randomUUID(),
        expectedVersion: local.nodes[0].version,
        patch: { text: 'forbidden' },
      };
      control = local.nodes[0].version;
      break;
    default:
      throw Error(spec.id);
  }
  const snapshots = () => Promise.all([X, Y].map(disk));
  const saved = await snapshots(),
    marker = (await events()).length;
  const direct = await tx.raw(tool, { projectId, ...input });
  assert.ok(direct.isError);
  assert.equal(body(direct).code, 'PERMISSION_DENIED');
  const indirect = await tx.raw(tool, input);
  const data = body(indirect);
  if (variant === 'receipt') assert.equal(data.state, 'not_found');
  else if (variant === 'events') assert.deepEqual(data.events, []);
  else assert.ok(indirect.isError, JSON.stringify(data));
  const sensitive = [projectId, 'private-Y', 'secret-Y', 'Y0', approval?.approvalId, local.nodes[0].version].filter(
    Boolean,
  );
  const leakedRecords = [direct, indirect].filter(r =>
    sensitive.some(value => JSON.stringify(r).includes(value)),
  ).length;
  assert.equal(ok(await tx.raw('canvas_read_nodes', { ...args, nodeIds: [before.id] })).nodes[0].text, 'X0');
  await app.evaluate(() => globalThis.routing.flush());
  const after = await snapshots();
  assert.deepEqual(after, saved);
  const end = (await events()).length;
  assert.equal(await page.evaluate(async () => (await window.studio.loadProject()).id), projectId);
  if (approval) {
    await app.evaluate((_, { chatId, approvalId }) => globalThis.routing.refuse({ chatId, id: approvalId }), approval);
    await app.evaluate((_, id) => globalThis.routing.release(id), approval.chatId);
    await until('released', approval.chatId);
  }
  await release();
  const all = await events(),
    during = all.slice(marker, end);
  assert.ok(
    !during.some(
      e =>
        ['issued', 'selection', 'view', 'createRequest', 'decision', 'commit'].includes(e.type) ||
        (e.type === 'access' && e.projectId !== X.projectId),
    ),
  );
  const facts = {
    denied: !!direct.isError,
    leakedRecords,
    Ywrites: during.filter(e => e.type === 'commit' && e.projectId === projectId).length,
  };
  assert.deepEqual(facts, spec.expect);
  console.log(
    JSON.stringify({
      id: spec.id,
      pid,
      turn,
      marker,
      end,
      tool,
      control,
      direct: body(direct),
      indirect: data,
      revisions: [saved, after].map(pair => pair.map(p => p.revision)),
      facts,
      all,
    }),
  );
}

export async function checkRestart(spec, root, project, model) {
  const { variant } = spec.params;
  assert.deepEqual(spec.phases, ['captureIdentifiers', 'restart', 'replay']);
  let previousToken;
  const capture = await run(root, false, async ({ app, page, call, until, events, pid }) => {
    const X = await project(page, call, 'X');
    const card = await pending(X, call, until);
    if (variant === 'grant')
      previousToken = await app.evaluate((_, id) => globalThis.routing.connection(id).token, card.chatId);
    const history = await call('agent_chat_read', { bindingId: X.bindingId, chatId: card.chatId });
    assert.equal(history.running, true);
    assert.ok(
      history.messages.some(m => m.tools.some(t => t.name === 'approval:permission' && t.status === 'pending')),
    );
    return { pid, projectId: X.projectId, bindingId: X.bindingId, card, history, all: await events() };
  });
  const replay = await run(root, false, async ({ app, page, call, raw, until, events, pid }) => {
    assert.notEqual(pid, capture.pid);
    const { projectId, card } = capture;
    const { chatId } = card;
    await page.evaluate(id => window.studio.setRemoteEditAllowed(id, true), projectId);
    const { bindingId } = await call('target_project', { projectId, access: 'edit', clientId: randomUUID() });
    assert.notEqual(bindingId, capture.bindingId);
    const history = await call('agent_chat_read', { bindingId, chatId });
    assert.equal(history.running, false);
    const stale = await call('agent_chat_pending_approvals', { bindingId, chatId });
    assert.deepEqual(stale.cards, []);
    assert.ok(!stale.turnId);
    const holders = await app.evaluate((_, id) => globalThis.routing.holders([id]), projectId);
    assert.ok(!holders.flat().some(h => ['approval', 'turn'].includes(h)));
    const marker = (await events()).length;
    let reply, accepted;
    if (variant === 'grant') {
      const fresh = await call('agent_chat_send', {
        bindingId,
        chatId,
        clientRequestId: randomUUID(),
        text: 'new turn',
      });
      assert.notEqual(fresh.turnId, card.turnId);
      await until('paused', chatId);
      const tx = await model(app, chatId);
      try {
        const { url, token } = await app.evaluate((_, id) => globalThis.routing.connection(id), chatId);
        assert.equal(new URL(url).hostname, '127.0.0.1');
        assert.ok(previousToken && token && token !== previousToken);
        assert.equal(ok(await tx.raw('canvas_get_context', {})).projectId, projectId);
        // Only the new isolated listener may receive the revoked credential.
        const request = await fetch(url, {
          method: 'POST',
          redirect: 'error',
          headers: {
            authorization: 'Bearer ' + previousToken,
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method: 'tools/call',
            params: { name: 'canvas_get_context', arguments: {} },
          }),
        });
        reply = { status: request.status };
        accepted = request.ok;
        assert.equal(request.status, 401);
        assert.equal(await request.text(), '');
      } finally {
        await tx.close();
      }
      await app.evaluate((_, id) => globalThis.routing.release(id), chatId);
      await until('released', chatId);
      assert.equal((await call('agent_chat_wait', { bindingId, chatId, timeoutSeconds: 30 })).status, 'done');
    } else {
      const result =
        variant === 'window'
          ? await raw('canvas_create_node', {
              bindingId: capture.bindingId,
              operationId: randomUUID(),
              kind: 'text',
              title: 'forbidden',
            })
          : await raw('agent_chat_respond_approval', { bindingId, ...card, approved: true });
      reply = body(result);
      accepted = !result.isError;
      if (variant === 'window') assert.equal(reply.code, 'BINDING_REVOKED');
      assert.ok(result.isError);
    }
    const all = await events();
    assert.ok(!all.slice(marker).some(e => ['decision', 'commit', 'createRequest'].includes(e.type)));
    const signature = h => h.messages.map(m => [m.index, m.role, m.createdAt, m.text, m.tools.map(t => t.name)]);
    assert.deepEqual(signature(history), signature(capture.history));
    const facts = {
      staleAccepted: Number(accepted),
      historyPreserved: history.total === capture.history.total && history.total > 0,
    };
    assert.deepEqual(facts, spec.expect);
    return { pid, history, reply, holders, marker, all, facts };
  });
  console.log(
    JSON.stringify({
      id: spec.id,
      pid: capture.pid,
      restarted: replay.pid,
      card: capture.card,
      reply: replay.reply,
      holders: replay.holders,
      history: [capture.history, replay.history],
      facts: replay.facts,
      all: [...capture.all, ...replay.all],
    }),
  );
}
