import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatStore } from '../apps/desktop/main/agent/chat-store';
import { createAgentChatService } from '../apps/desktop/main/agent/ipc-hub';
import type { AgentRuntime } from '../apps/desktop/main/agent/runtime';
import {
  TURN_WEBHOOK_REPLY_LIMIT,
  TurnWebhookSettings,
  buildTurnWebhookPayload,
  createTurnWebhookNotifier,
  type AgentTurnEvent,
} from '../apps/desktop/main/agent/turn-webhook';
import { LocalCipher } from '../apps/desktop/main/app/local-cipher';

const tempDirs: string[] = [];

async function tempDir() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'openkino-turn-webhook-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  vi.useRealTimers();
  while (tempDirs.length) await fs.rm(tempDirs.pop()!, { recursive: true, force: true });
});

const event = (overrides: Partial<AgentTurnEvent> = {}): AgentTurnEvent => ({
  event: 'turn_finished',
  status: 'done',
  projectId: 'proj-1',
  chatId: 'chat-1',
  turnId: 'turn-1',
  source: 'cloud',
  model: 'openkiro',
  startedAt: Date.UTC(2026, 11, 16, 8, 0, 0),
  endedAt: Date.UTC(2026, 11, 16, 8, 1, 0),
  reply: 'Done.',
  ...overrides,
});

const flush = async (rounds = 10) => {
  for (let i = 0; i < rounds; i++) await new Promise(resolve => setImmediate(resolve));
};

/** A chat service whose runtime writes one assistant reply and then runs `body`. */
async function serviceWith(
  body: (context: Parameters<AgentRuntime['startTurn']>[2], chats: ChatStore, chatId: string) => Promise<void>,
  onTurnEvent: (event: AgentTurnEvent) => void,
) {
  const root = await tempDir();
  const chats = new ChatStore(root);
  const service = createAgentChatService({
    chats,
    currentProjectId: () => 'proj-1',
    turnContext: async () => ({}),
    onTurnEvent,
    createRuntime: (projectId, source) => ({
      source,
      startTurn: async (chatId, text, context) => {
        await chats.appendMessage(projectId, chatId, {
          id: `u-${text}`,
          role: 'user',
          createdAt: Date.now(),
          parts: [{ type: 'text', text }],
        });
        await chats.appendMessage(projectId, chatId, {
          id: `a-${text}`,
          role: 'assistant',
          createdAt: Date.now(),
          parts: [{ type: 'text', text: `reply to ${text}` }],
        });
        await body(context, chats, chatId);
      },
      cancel: async () => {},
      dispose: async () => {},
    }),
  });
  const chat = await service.handlers.createChat('cloud', 'openkiro');
  return { service, chats, chatId: chat.sessionId };
}

describe('turn webhook payload', () => {
  it('carries the turn identity, ISO times and the reply trimmed to about 500 characters', () => {
    const long = '镜'.repeat(TURN_WEBHOOK_REPLY_LIMIT + 20);
    const payload = buildTurnWebhookPayload(
      event({ reply: `  ${long}  ` }),
      'My film',
      Date.UTC(2026, 11, 16, 8, 1, 1),
    );
    expect(payload).toEqual({
      event: 'turn_finished',
      status: 'done',
      projectId: 'proj-1',
      projectName: 'My film',
      chatId: 'chat-1',
      turnId: 'turn-1',
      source: 'cloud',
      model: 'openkiro',
      timestamp: '2026-12-16T08:01:01.000Z',
      startedAt: '2026-12-16T08:00:00.000Z',
      endedAt: '2026-12-16T08:01:00.000Z',
      reply: '镜'.repeat(TURN_WEBHOOK_REPLY_LIMIT),
      replyTruncated: true,
    });
    const short = buildTurnWebhookPayload(
      event({ event: 'waiting_user', status: 'waiting_user', endedAt: undefined }),
      undefined,
    );
    expect(short).not.toHaveProperty('endedAt');
    expect(short).not.toHaveProperty('projectName');
    expect(short.replyTruncated).toBe(false);
  });
});

describe('turn webhook settings', () => {
  it('is off by default, seals the URL on disk and never reports it back', async () => {
    const root = await tempDir();
    const cipher = new LocalCipher(path.join(root, 'local.key'));
    const file = path.join(root, 'agent', 'turn-webhook.json');
    const settings = new TurnWebhookSettings(file, cipher);
    expect(await settings.load()).toEqual({ enabled: false, configured: false });
    expect(settings.target()).toBeUndefined();

    const url = 'https://hooks.example.com/openkino?token=secret-token';
    expect(await settings.save({ url })).toEqual({ enabled: false, configured: true });
    expect(settings.target()).toBeUndefined();
    expect(await settings.save({ enabled: true })).toEqual({ enabled: true, configured: true });
    expect(settings.target()).toBe(url);
    expect(await fs.readFile(file, 'utf8')).not.toContain('secret-token');

    const reloaded = new TurnWebhookSettings(file, cipher);
    expect(await reloaded.load()).toEqual({ enabled: true, configured: true });
    expect(reloaded.target()).toBe(url);

    await expect(settings.save({ url: 'file:///etc/passwd' })).rejects.toThrow('http or https');
    await expect(settings.save({ url: 'secret-token-only' })).rejects.toThrow(/^Webhook URL is not a valid URL$/);
    expect(await settings.save({ url: '' })).toEqual({ enabled: true, configured: false });
    expect(settings.target()).toBeUndefined();
  });

  it('treats an unreadable sealed URL as unset', async () => {
    const root = await tempDir();
    const file = path.join(root, 'turn-webhook.json');
    await fs.writeFile(file, JSON.stringify({ enabled: true, url: randomBytes(40).toString('base64') }));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const settings = new TurnWebhookSettings(file, new LocalCipher(path.join(root, 'local.key')));
    expect(await settings.load()).toEqual({ enabled: true, configured: false });
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});

describe('turn webhook notifier', () => {
  const ok = () => new Response(null, { status: 204 });

  it('posts the JSON payload and sends nothing while off', async () => {
    const fetchMock = vi.fn(async () => ok());
    const settings: { target?: string } = {};
    const notify = createTurnWebhookNotifier({
      target: () => settings.target,
      projectName: () => 'My film',
      fetch: fetchMock,
      retryDelaysMs: [],
    });
    notify(event());
    await flush();
    expect(fetchMock).not.toHaveBeenCalled();

    settings.target = 'http://127.0.0.1:9/hook';
    notify(event());
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(settings.target);
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('content-type')).toBe('application/json');
    expect(JSON.parse(init.body as string)).toMatchObject({ event: 'turn_finished', projectName: 'My film' });
  });

  it('retries a failing endpoint, then warns once without the URL', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(new TypeError('fetch failed: getaddrinfo ENOTFOUND hooks.example.com'))
      .mockResolvedValueOnce(new Response('nope', { status: 503 }))
      .mockResolvedValueOnce(new Response('nope', { status: 502 }));
    const warn = vi.fn();
    const notify = createTurnWebhookNotifier({
      target: () => 'https://hooks.example.com/secret-path',
      fetch: fetchMock,
      retryDelaysMs: [1, 1],
      warn,
    });
    notify(event());
    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(warn.mock.calls[0][0]).toContain('HTTP 502');
    expect(warn.mock.calls[0][0]).not.toMatch(/example|secret/);
  });

  it('does not retry a permanent client error', async () => {
    const fetchMock = vi.fn(async () => new Response(null, { status: 404 }));
    const warn = vi.fn();
    const notify = createTurnWebhookNotifier({
      target: () => 'https://hooks.example.com/x',
      fetch: fetchMock,
      retryDelaysMs: [1, 1],
      warn,
    });
    notify(event());
    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('returns before the request finishes', () => {
    const fetchMock = vi.fn(() => new Promise<Response>(() => {}));
    const notify = createTurnWebhookNotifier({
      target: () => 'https://hooks.example.com/x',
      fetch: fetchMock,
    });
    expect(notify(event())).toBeUndefined();
  });
});

describe('chat service turn events', () => {
  it("reports one turn_finished per turn with the turn's last assistant reply", async () => {
    const events: AgentTurnEvent[] = [];
    const { service, chatId } = await serviceWith(
      async () => {},
      e => events.push(e),
    );
    await service.handlers.send(chatId, 'first');
    await service.handlers.send(chatId, 'second');
    await vi.waitFor(() => expect(events).toHaveLength(2));
    expect(events[1]).toMatchObject({
      event: 'turn_finished',
      status: 'done',
      projectId: 'proj-1',
      chatId,
      source: 'cloud',
      model: 'openkiro',
      reply: 'reply to second',
    });
    expect(events[0].turnId).not.toBe(events[1].turnId);
    expect(events[1].endedAt).toBeGreaterThanOrEqual(events[1].startedAt);
  });

  it('reports failed turns', async () => {
    const events: AgentTurnEvent[] = [];
    const { service, chatId } = await serviceWith(
      async () => {
        throw new Error('model exploded');
      },
      e => events.push(e),
    );
    await expect(service.handlers.send(chatId, 'go')).rejects.toThrow('model exploded');
    await vi.waitFor(() => expect(events.map(e => [e.event, e.status])).toEqual([['turn_finished', 'failed']]));
  });

  it('reports a stopped turn once, as stopped', async () => {
    const events: AgentTurnEvent[] = [];
    let release!: () => void;
    const { service, chatId } = await serviceWith(
      () => new Promise<void>(resolve => (release = resolve)),
      e => events.push(e),
    );
    const sent = service.handlers.send(chatId, 'go');
    await vi.waitFor(() => expect(release).toBeTypeOf('function'));
    await service.handlers.cancel(chatId);
    release();
    await Promise.resolve(sent).catch(() => {});
    await vi.waitFor(() => expect(events.map(e => e.status)).toEqual(['stopped']));
  });

  it('reports waiting_user once per waiting stretch, then the turn end', async () => {
    const events: AgentTurnEvent[] = [];
    let release!: () => void;
    const { service, chatId } = await serviceWith(
      async context => {
        void context?.requestElicitation?.({
          message: 'Pick one',
          requestedSchema: { type: 'object', properties: {} },
        });
        await new Promise<void>(resolve => (release = resolve));
      },
      e => events.push(e),
    );
    const sent = service.handlers.send(chatId, 'go');
    await vi.waitFor(() => expect(events).toHaveLength(1));
    expect(events[0]).toMatchObject({ event: 'waiting_user', status: 'waiting_user', reply: 'reply to go' });
    expect(events[0]).not.toHaveProperty('endedAt');
    release();
    await sent;
    await vi.waitFor(() => expect(events.map(e => e.event)).toEqual(['waiting_user', 'turn_finished']));
    expect(events[1].turnId).toBe(events[0].turnId);
  });

  it("keeps the turn's outcome when the observer throws", async () => {
    const { service, chatId } = await serviceWith(
      async () => {},
      () => {
        throw new Error('observer broke');
      },
    );
    await expect(service.handlers.send(chatId, 'go')).resolves.toBeUndefined();
    await flush();
  });

  it('does not delay the turn while the webhook endpoint hangs', async () => {
    const fetchMock = vi.fn(() => new Promise<Response>(() => {}));
    const notify = createTurnWebhookNotifier({
      target: () => 'https://hooks.example.com/x',
      fetch: fetchMock,
    });
    const { service, chatId } = await serviceWith(async () => {}, notify);
    await expect(service.handlers.send(chatId, 'go')).resolves.toBeUndefined();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
  });
});
