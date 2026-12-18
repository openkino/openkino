import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ProjectStore } from '../../apps/desktop/main/canvas/storage';
import { ChatStore } from '../../apps/desktop/main/agent/chat-store';
import { AcpRuntime } from '../../apps/desktop/main/agent/acp-runtime';
import { ApprovalBridge } from '../../apps/desktop/main/agent/approval-bridge';
import { ProjectTurn } from '../../apps/desktop/main/agent/project-turn';
import { createConnectorService } from '../../apps/desktop/main/agent/connectors';
import { createNode } from '../../packages/shared/domain/domain';

let root, store, chats, projectId, chatId;
const turns = [];

function admit() {
  const turn = new ProjectTurn(store.runtimes, { projectId, chatId, turnId: randomUUID() }, () => undefined);
  turns.push(turn);
  return turn;
}

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'turn-security-'));
  store = new ProjectStore(root);
  await store.initialize();
  projectId = store.current.id;
  chats = new ChatStore(root);
  chatId = (await chats.createChat(projectId, 'cloud', 'acp-auto')).sessionId;
});
afterEach(async () => {
  for (const turn of turns.splice(0)) turn.revoke();
  vi.restoreAllMocks();
  await store.flush();
  await rm(root, { recursive: true, force: true });
});
it.each(['warm', 'startup', 'transcript'])('blocks the ACP prompt after revocation during %s', async phase => {
  const runtime = new AcpRuntime(chats, projectId, 'acp-auto', 'pi');
  const grant = admit();
  await grant.ready();
  const held = Promise.withResolvers(),
    release = Promise.withResolvers();
  const pause = async () => {
    held.resolve();
    await release.promise;
  };
  const prompt = vi.fn(() => {
    throw Error('No model should run');
  });
  // Script only the native ACP session. Exercise AcpRuntime.startTurn, prepare,
  // handoff and transcript writes with the real ChatStore, without any CLI.
  const starts = vi.spyOn(runtime, 'startSession').mockImplementation(async (_, context) => {
    await (phase === 'transcript' ? Promise.resolve() : pause());
    runtime.sessionToken = context.mcpToken;
    runtime.session = { prompt, dispose: vi.fn() };
  });
  if (phase === 'transcript') {
    const append = chats.appendMessage.bind(chats);
    vi.spyOn(chats, 'appendMessage').mockImplementation(async (...args) => {
      const message = await append(...args);
      if (message.role === 'assistant') await pause();
      return message;
    });
  }
  const warm = phase === 'warm' ? runtime.prepare(chatId) : undefined;
  const started = runtime.startTurn(chatId, 'probe', { mcpToken: randomUUID(), assertTurn: () => grant.assert() });
  await held.promise;
  await runtime.prepare(chatId);
  grant.revoke();
  release.resolve();
  await warm;
  await expect(started).rejects.toThrow(/lost access/);
  expect(prompt).not.toHaveBeenCalled();
  expect(starts).toHaveBeenCalledTimes(1);
  expect((await chats.state(projectId, chatId)).messages).toEqual([]);
  await runtime.dispose();
});
it('does not consume an approval revoked before the transcript was durable', async () => {
  const grant = admit();
  await grant.ready();
  const saved = Promise.withResolvers();
  const updatePart = vi.fn();
  const bridge = new ApprovalBridge({ appendPart: () => saved.promise, updatePart });
  const request = bridge.request(
    chatId,
    'permission',
    { title: 'probe', toolName: 'probe' },
    { turnId: grant.identity.turnId, validate: () => grant.assert(true) },
  );
  const [{ id }] = bridge.pendingIn(chatId);
  expect(() => bridge.resolve(id, true)).toThrow(/turn-bound/);
  const answer = bridge.decide(chatId, id, true);
  grant.revoke();
  saved.resolve();
  await expect(answer).rejects.toThrow(/lost access/);
  expect(updatePart).not.toHaveBeenCalled();
  bridge.cancelChat(chatId);
  await expect(request).rejects.toThrow(/cancelled/);
});
it('expires the loopback connector session before a new turn in the same chat', async () => {
  const turn = admit();
  await turn.ready();
  const proxyFetch = vi.fn(async () => Response.json({ ok: true }));
  const approve = vi.fn();
  const proxy = createConnectorService({
    root,
    fetch: proxyFetch,
    approve,
    openBrowser: vi.fn(),
    connectors: [
      { id: 'tapnow', url: 'https://offline.invalid/mcp', name: 'probe', homepage: 'https://offline.invalid' },
    ],
    crypt: { decryptString: data => data.toString(), encryptString: text => Buffer.from(text) },
  });
  await writeFile(path.join(root, 'tapnow.grant'), JSON.stringify({ tokens: { access_token: 'synthetic' } }));
  const request = async server => {
    expect(new URL(server.url).hostname).toBe('127.0.0.1');
    const response = await fetch(server.url, {
      method: 'POST',
      headers: server.headers,
      body: JSON.stringify({ method: 'initialize' }),
      redirect: 'error',
    });
    await response.text();
    return response.status;
  };
  try {
    const [old] = await proxy.sessionServers(turn);
    expect(await request(old)).toBe(200);
    turn.revoke();
    const next = admit();
    await next.ready();
    const [fresh] = await proxy.sessionServers(next);
    expect(await request(old)).toBe(403);
    expect(await request(fresh)).toBe(200);
    expect(proxyFetch).toHaveBeenCalledTimes(2);
    expect(approve).not.toHaveBeenCalled();
  } finally {
    await proxy.close();
  }
});
it('limits status recording to the admitted task and its original instance', async () => {
  const node = createNode('text'),
    now = new Date().toISOString();
  const task = {
    id: 'probe',
    nodeId: node.id,
    kind: 'text',
    prompt: 'probe',
    config: node.config,
    createdAt: now,
    updatedAt: now,
    status: 'running',
    progress: 20,
    referenceAssetIds: [],
    resultAssetIds: [],
  };
  await store.dispatch({ type: 'create_node', node }, projectId);
  await store.dispatch({ type: 'set_task', task }, projectId);
  const other = await store.create('Y');
  const turn = admit();
  await turn.ready();
  await turn.run(store, true, async () => {
    turn.revoke();
    await expect(store.recordTaskProgress(projectId, task.id, { prompt: 'tamper' })).rejects.toThrow(/status update/);
    await expect(store.recordTaskProgress(other.id, task.id, { status: 'interrupted' })).rejects.toThrow(/instance/);
    await store.recordTaskProgress(projectId, task.id, { status: 'interrupted' });
    await store.trashProject(projectId, () => {});
    await store.restoreProject(projectId);
    await expect(store.recordTaskProgress(projectId, task.id, { providerRequestId: 'late' })).rejects.toThrow(
      /instance/,
    );
  });
  const saved = store.get(projectId).tasks[0];
  expect(saved.prompt).toBe('probe');
  expect(saved.providerRequestId).toBeUndefined();
  expect(saved.status).toBe('interrupted');
});

it('keeps cancelled cards inert when the next turn in the same chat receives edit access', async () => {
  const saved = Promise.withResolvers();
  const bridge = new ApprovalBridge({
    appendPart: (id, part) =>
      chats.appendMessage(projectId, id, { id: part.id, role: 'assistant', createdAt: Date.now(), parts: [part] }),
    async updatePart(id, partId, update) {
      await chats.updatePart(projectId, id, partId, partId, update);
      if (update.state === 'cancelled') saved.resolve();
    },
  });
  const payment = {
    projectId,
    anchorNodeId: 'probe',
    heading: 'probe',
    items: [],
    totalCredits: 9,
    unpricedCount: 0,
    note: '',
  };
  const ask = (turn, check) =>
    bridge.request(chatId, 'payment', payment, {
      turnId: turn.identity.turnId,
      validate: () => turn.assert(true),
      payment: check,
    });
  const original = admit();
  await original.ready();
  const checking = Promise.withResolvers(),
    release = Promise.withResolvers();
  const bindDecision = vi.fn();
  const pending = ask(original, {
    refresh: () => {
      checking.resolve();
      return release.promise;
    },
    bindDecision,
  });
  const [{ id }] = bridge.pendingIn(chatId);
  const answer = bridge.decide(chatId, id, true, { turnId: original.identity.turnId });
  await checking.promise;
  original.restrictToRead();
  bridge.cancelForAccess(chatId, original.identity.turnId);
  await expect(pending).rejects.toMatchObject({ code: 'PERMISSION_CHANGED' });
  await saved.promise;
  expect(bridge.waitingFor(chatId)).toBe(0);
  original.revoke();
  const fresh = admit();
  await fresh.ready();
  const refresh = vi.fn().mockRejectedValueOnce(Error('Price changed')).mockResolvedValueOnce(undefined);
  const requested = ask(fresh, { refresh, bindDecision });
  const [next] = bridge.pendingIn(chatId);
  expect(next.id).not.toBe(id);
  const turnId = fresh.identity.turnId;
  release.resolve();
  await expect(answer).rejects.toThrow(/cancelled/);
  await expect(bridge.decide(chatId, id, true, { turnId })).rejects.toThrow(/No pending/);
  await expect(bridge.decide(chatId, next.id, true, { turnId: original.identity.turnId })).rejects.toThrow(
    /No pending/,
  );
  expect(refresh).not.toHaveBeenCalled();
  await expect(bridge.decide(chatId, next.id, true, { turnId })).rejects.toThrow(/Price changed/);
  expect(bindDecision).not.toHaveBeenCalled();
  expect(bridge.waitingFor(chatId)).toBe(1);
  await bridge.decide(chatId, next.id, true, { turnId });
  expect(await requested).toBe(true);
  expect(bindDecision).toHaveBeenCalledTimes(1);
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(bridge.waitingFor(chatId)).toBe(0);
  const history = await new ChatStore(root).state(projectId, chatId);
  expect(history.messages.flatMap(m => m.parts)).toMatchObject([
    { id, state: 'cancelled', cancellationReason: 'access_changed' },
    { id: next.id, state: 'approved' },
  ]);
});

// Hold the real transcript append, not the caller. An answer may reach any
// of the three IPC routes while the first decision is still being written.
for (const binding of ['legacy', 'turn']) {
  it.each(['saved', 'failed', 'actor', 'cancel'])(
    'gates ' + binding + ' approval on its transcript (%s)',
    async variant => {
      const grant = admit();
      await grant.ready();
      const entered = Promise.withResolvers();
      const release = Promise.withResolvers();
      const cancelled = Promise.withResolvers();
      const record = chats.appendRecord.bind(chats);
      let writes = 0;
      vi.spyOn(chats, 'appendRecord').mockImplementation(async (...args) => {
        const part = args[2].part;
        if (part?.state === 'approved' && ++writes === 1) {
          entered.resolve();
          await release.promise;
          if (variant === 'failed') throw Error('Transcript unavailable');
        }
        await record(...args);
        if (part?.state === 'cancelled') cancelled.resolve();
      });
      const bridge = new ApprovalBridge({
        appendPart: (chat, part) =>
          chats.appendMessage(projectId, chat, {
            id: part.id,
            role: 'assistant',
            createdAt: Date.now(),
            parts: [part],
          }),
        updatePart: (chat, id, update) => chats.updatePart(projectId, chat, id, id, update),
      });
      const bound = binding === 'turn';
      const bindDecision = vi.fn();
      const owner = bound
        ? {
            turnId: grant.identity.turnId,
            validate: () => grant.assert(true),
            payment: { refresh: async () => {}, bindDecision },
          }
        : undefined;
      const trace = [];
      const request = bridge
        .request(chatId, 'payment', { projectId, heading: 'probe', totalCredits: 2, items: [] }, owner)
        .then(
          ok => trace.push(ok ? 'submit' : 'deny'),
          e => trace.push('abort:' + e.message),
        );
      const [{ id }] = bridge.pendingIn(chatId);
      let allowed = true;
      const actor = {
        decidedBy: { clientId: 'delegate' },
        validate: () => {
          if (!allowed) throw Error('Delegate revoked');
        },
      };
      const answer = bridge.decide(chatId, id, true, actor).then(
        () => trace.push('reply'),
        e => trace.push('error:' + e.message),
      );
      await entered.promise;
      await expect(bridge.decide(chatId, id, true, actor)).rejects.toThrow();
      const state = async store => (await store.state(projectId, chatId)).messages.flatMap(m => m.parts)[0];
      const paused = { events: [...trace], binds: bindDecision.mock.calls.length, card: (await state(chats)).state };
      if (variant === 'actor') allowed = false;
      if (variant === 'cancel') {
        grant.restrictToRead();
        if (bound) bridge.cancelForAccess(chatId, grant.identity.turnId);
        else bridge.cancelChat(chatId);
      }
      release.resolve();
      await answer;
      const beforeRetry = [...trace];
      const binds = bindDecision.mock.calls.length;
      if (variant === 'actor' && bridge.waitingFor(chatId)) {
        expect(await state(new ChatStore(root))).toMatchObject({ id, state: 'pending' });
        await bridge.decide(chatId, id, true, { decidedBy: { clientId: 'original' } });
      }
      await request;
      if (variant === 'cancel' && trace.some(s => s.startsWith('abort:'))) await cancelled.promise;
      const cold = await state(new ChatStore(root));
      if (process.env.OPENKINO_TEST_EVIDENCE === '1')
        console.log(
          JSON.stringify({ approvalSave: binding, variant, paused, beforeRetry, trace, binds, writes, cold }),
        );
      expect(paused).toEqual({ events: [], binds: 0, card: 'pending' });
      expect(bridge.waitingFor(chatId)).toBe(0);
      expect(writes).toBe(variant === 'actor' ? 2 : 1);
      expect(bindDecision).toHaveBeenCalledTimes(bound && ['saved', 'actor'].includes(variant) ? 1 : 0);
      if (variant === 'saved') {
        expect(trace.sort()).toEqual(['reply', 'submit']);
        expect(cold).toMatchObject({ state: 'approved', decidedBy: { clientId: 'delegate' } });
      } else {
        expect(binds).toBe(0);
        expect(beforeRetry).not.toContain('reply');
        expect(beforeRetry).not.toContain('submit');
        expect(beforeRetry.some(s => s.startsWith('error:'))).toBe(true);
        if (variant === 'actor') {
          expect(trace.filter(s => s === 'submit')).toHaveLength(1);
          expect(cold).toMatchObject({ state: 'approved', decidedBy: { clientId: 'original' } });
        } else {
          expect(trace.some(s => s.startsWith('abort:'))).toBe(true);
          expect(cold.state).not.toBe('approved');
          if (variant === 'cancel') expect(cold.state).toBe('cancelled');
        }
      }
      await expect(bridge.decide(chatId, id, true)).rejects.toThrow(/No pending/);
    },
  );
}
