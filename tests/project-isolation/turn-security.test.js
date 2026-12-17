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
