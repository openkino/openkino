import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChatStore } from '../apps/desktop/main/agent/chat-store';
import { createAgentChatService } from '../apps/desktop/main/agent/ipc-hub';
import { desktopControlTools } from '../apps/desktop/main/agent/desktop-control';
import {
  DEFAULT_EXTERNAL_APPROVAL_POLICY,
  ExternalApprovalSettings,
  externalApprovalRefusal,
  summarizeApproval,
  summarizeForm,
} from '../apps/desktop/main/agent/external-approvals';
import { buildTurnWebhookPayload, type AgentTurnEvent } from '../apps/desktop/main/agent/turn-webhook';
import type { ExternalApprovalPolicy } from '../packages/shared/ipc/external-approvals';
import type { PaymentApproval } from '../packages/shared/ipc/payment-approval';

const tempDirs: string[] = [];

async function tempDir() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'openkino-external-approvals-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length) await fs.rm(tempDirs.pop()!, { recursive: true, force: true });
});

const payment = (overrides: Partial<PaymentApproval> = {}): PaymentApproval => ({
  projectId: 'proj-1',
  anchorNodeId: 'node-a',
  heading: 'Generate 2 videos',
  items: [
    {
      nodeId: 'node-a',
      title: 'Shot 1',
      kind: 'video',
      model: 'Seedance',
      endpoint: 'seedance-pro',
      effect: 'video',
      parameters: '5s',
      count: 1,
      credits: 40,
    },
    {
      nodeId: 'node-b',
      title: 'Shot 2',
      kind: 'video',
      model: 'Seedance',
      endpoint: 'seedance-pro',
      effect: 'video',
      parameters: '5s',
      count: 1,
      credits: 40,
    },
  ],
  totalCredits: 80,
  unpricedCount: 0,
  note: 'Charged on submit',
  ...overrides,
});
const on = (overrides: Partial<ExternalApprovalPolicy> = {}): ExternalApprovalPolicy => ({
  nonPaid: true,
  paid: true,
  maxCreditsPerCard: 100,
  ...overrides,
});

describe('card summaries', () => {
  it('describes a payment card with its quote, items and nodes', () => {
    expect(summarizeApproval({ id: 'c1', kind: 'payment', payload: payment() })).toMatchObject({
      id: 'c1',
      kind: 'payment',
      paid: true,
      credits: 80,
      unpricedCount: 0,
      title: 'Generate 2 videos',
      nodeIds: ['node-a', 'node-b'],
      items: [{ nodeId: 'node-a', credits: 40 }, { nodeId: 'node-b' }],
      respondable: true,
    });
    // A partial total is not the cost of approving.
    const partial = summarizeApproval({ id: 'c2', kind: 'payment', payload: payment({ unpricedCount: 1 }) });
    expect(partial.credits).toBeUndefined();
  });

  it('treats a permission card as paid when it is marked or says it costs money', () => {
    const marked = summarizeApproval({
      id: 'p1',
      kind: 'permission',
      payload: { toolName: '', title: '批准图片生成（可能产生费用）', paid: { credits: 12 } },
    });
    expect(marked).toMatchObject({ kind: 'permission', paid: true, credits: 12 });
    const worded = summarizeApproval({
      id: 'p2',
      kind: 'permission',
      payload: { toolName: '', title: '批准音乐生成（可能产生费用）' },
    });
    expect(worded).toMatchObject({ paid: true });
    expect(worded.credits).toBeUndefined();
    const free = summarizeApproval({
      id: 'p3',
      kind: 'permission',
      payload: { toolName: '', title: '允许修改画布', target: '{}' },
    });
    expect(free).toMatchObject({ paid: false, title: '允许修改画布' });
  });

  it('lists forms as not respondable', () => {
    expect(
      summarizeForm('f1', {
        message: 'Pick a style',
        requestedSchema: { type: 'object', properties: { style: { type: 'string' } } },
      }),
    ).toEqual({ id: 'f1', kind: 'form', paid: false, title: 'Pick a style', fields: ['style'], respondable: false });
  });
});

describe('external approval policy', () => {
  const free = summarizeApproval({ id: 'p', kind: 'permission', payload: { toolName: '', title: '允许修改画布' } });
  const paid = summarizeApproval({ id: 'c', kind: 'payment', payload: payment() });

  it('refuses everything by default, with a reason', () => {
    expect(externalApprovalRefusal(free, true, DEFAULT_EXTERNAL_APPROVAL_POLICY)).toMatch(/not turned this on/);
    expect(externalApprovalRefusal(paid, false, DEFAULT_EXTERNAL_APPROVAL_POLICY)).toMatch(/not turned this on/);
  });

  it('keeps non-paid and paid switches separate', () => {
    expect(externalApprovalRefusal(free, true, on({ paid: false }))).toBeUndefined();
    expect(externalApprovalRefusal(paid, true, on({ paid: false }))).toMatch(/may not answer paid cards/);
    expect(externalApprovalRefusal(free, true, on({ nonPaid: false }))).toMatch(/non-paid cards are off/);
    expect(externalApprovalRefusal(paid, true, on({ nonPaid: false }))).toBeUndefined();
  });

  it('holds paid approvals to a complete quote within the per-card limit', () => {
    expect(externalApprovalRefusal(paid, true, on({ maxCreditsPerCard: 80 }))).toBeUndefined();
    expect(externalApprovalRefusal(paid, true, on({ maxCreditsPerCard: 79 }))).toMatch(/80 credits, above the 79/);
    const unpriced = summarizeApproval({ id: 'u', kind: 'payment', payload: payment({ unpricedCount: 1 }) });
    expect(externalApprovalRefusal(unpriced, true, on())).toMatch(/no complete platform quote/);
    // Refusing spends nothing.
    expect(externalApprovalRefusal(paid, false, on({ maxCreditsPerCard: 0 }))).toBeUndefined();
  });

  it('never answers forms', () => {
    expect(externalApprovalRefusal(summarizeForm('f', undefined), false, on())).toMatch(/Forms are answered/);
  });
});

describe('external approval settings', () => {
  it('defaults off, validates and persists', async () => {
    const root = await tempDir();
    const file = path.join(root, 'agent', 'external-approvals.json');
    const settings = new ExternalApprovalSettings(file);
    expect(await settings.load()).toEqual({ nonPaid: false, paid: false, maxCreditsPerCard: 0 });
    expect(await settings.save({ nonPaid: true })).toEqual({ nonPaid: true, paid: false, maxCreditsPerCard: 0 });
    expect(await settings.save({ paid: true, maxCreditsPerCard: 50.7 })).toEqual({
      nonPaid: true,
      paid: true,
      maxCreditsPerCard: 50,
    });
    await expect(settings.save({ maxCreditsPerCard: -1 })).rejects.toThrow(/between 0/);
    await expect(settings.save({ paid: 'yes' })).rejects.toThrow(/switch/);
    expect(await new ExternalApprovalSettings(file).load()).toEqual({
      nonPaid: true,
      paid: true,
      maxCreditsPerCard: 50,
    });
  });
});

describe('MCP tools', () => {
  it('adds the pending and respond tools beside the other agent_chat tools', () => {
    const names = desktopControlTools({
      implicit: false,
      agentChats: true,
      desktopLanguage: false,
      openView: false,
    }).map(tool => tool.name);
    expect(names).toEqual(expect.arrayContaining(['agent_chat_pending_approvals', 'agent_chat_respond_approval']));
    const respond = desktopControlTools({
      implicit: false,
      agentChats: true,
      desktopLanguage: false,
      openView: false,
    }).find(tool => tool.name === 'agent_chat_respond_approval')!;
    expect(respond.inputSchema.required).toEqual(expect.arrayContaining(['chatId', 'approvalId', 'approved']));
  });
});

describe('answering cards through the chat service', () => {
  async function blockedChat(
    policy: ExternalApprovalPolicy,
    ask: (requestApproval: ReturnType<typeof createAgentChatService>['requestApproval']) => Promise<unknown>,
    onTurnEvent?: (event: AgentTurnEvent) => void,
  ) {
    const root = await tempDir();
    const chats = new ChatStore(root);
    const decisions: unknown[] = [];
    const service = createAgentChatService({
      chats,
      currentProjectId: () => 'proj-1',
      turnContext: async () => ({}),
      externalApprovalPolicy: () => policy,
      onTurnEvent,
      createRuntime: (projectId, source) => ({
        source,
        startTurn: async (chatId, text) => {
          await chats.appendMessage(projectId, chatId, {
            id: 'u1',
            role: 'user',
            createdAt: Date.now(),
            parts: [{ type: 'text', text }],
          });
          await chats.appendMessage(projectId, chatId, {
            id: 'a1',
            role: 'assistant',
            createdAt: Date.now(),
            parts: [{ type: 'text', text: 'Need approval' }],
          });
          await service.runWithChatTurn(projectId, chatId, async () => {
            decisions.push(await ask(service.requestApproval).catch((error: Error) => error.message));
          });
        },
        cancel: async () => {},
        dispose: async () => {},
      }),
    });
    const chat = await service.handlers.createChat('cloud', 'openkiro');
    const sent = service.handlers.send(chat.sessionId, 'go');
    let cards: Awaited<ReturnType<typeof service.external.pendingApprovals>>['cards'] = [];
    await vi.waitFor(async () => {
      cards = (await service.external.pendingApprovals('proj-1', chat.sessionId)).cards;
      expect(cards).toHaveLength(1);
    });
    return { service, chats, chatId: chat.sessionId, sent, decisions, card: cards[0] };
  }

  const client = { clientId: '8d6f1c4e-55a4-4bb6-9a37-2a0b1f9c3e10', clientName: 'Orca reviewer' };

  it('refuses when the user has not turned it on, and leaves the card pending', async () => {
    const { service, chatId, card, sent } = await blockedChat(DEFAULT_EXTERNAL_APPROVAL_POLICY, request =>
      request('proj-1', 'permission', { toolName: '', title: '允许修改画布' }),
    );
    expect(card).toMatchObject({ kind: 'permission', paid: false, approvable: false });
    await expect(
      service.external.respondApproval('proj-1', chatId, { approvalId: card.id, approved: true }, client),
    ).rejects.toThrow(/not turned this on/);
    expect((await service.external.pendingApprovals('proj-1', chatId)).cards).toHaveLength(1);
    await service.handlers.cancel(chatId);
    await Promise.resolve(sent).catch(() => {});
  });

  it("approves like the user's click and records which client answered", async () => {
    const { service, chats, chatId, card, sent, decisions } = await blockedChat(on({ paid: false }), request =>
      request('proj-1', 'permission', { toolName: '', title: '允许修改画布' }),
    );
    expect(card.approvable).toBe(true);
    expect(
      await service.external.respondApproval('proj-1', chatId, { approvalId: card.id, approved: true }, client),
    ).toMatchObject({ state: 'approved', kind: 'permission', paid: false, decidedBy: client });
    await sent;
    expect(decisions).toEqual([true]);
    const part = (await chats.state('proj-1', chatId)).messages
      .flatMap(message => message.parts)
      .find(item => item.type === 'approval');
    expect(part).toMatchObject({ state: 'approved', decidedBy: client });
    await expect(
      service.external.respondApproval('proj-1', chatId, { approvalId: card.id, approved: true }, client),
    ).rejects.toThrow(/不在此对话的待处理列表中/);
  });

  it('refuses a paid card above the per-card limit but lets it be refused', async () => {
    const { service, chatId, card, sent, decisions } = await blockedChat(on({ maxCreditsPerCard: 50 }), request =>
      request('proj-1', 'payment', payment()),
    );
    expect(card).toMatchObject({ kind: 'payment', paid: true, credits: 80, approvable: false });
    await expect(
      service.external.respondApproval('proj-1', chatId, { approvalId: card.id, approved: true }, client),
    ).rejects.toThrow(/80 credits, above the 50-credit limit/);
    await service.external.respondApproval(
      'proj-1',
      chatId,
      { approvalId: card.id, approved: false, feedback: 'Use one shot' },
      client,
    );
    await sent;
    expect(decisions).toEqual([expect.stringContaining('Use one shot')]);
  });

  it('puts the waiting cards in the waiting_user webhook event', async () => {
    const events: AgentTurnEvent[] = [];
    const { service, chatId, sent } = await blockedChat(
      on(),
      request => request('proj-1', 'payment', payment()),
      event => events.push(event),
    );
    await vi.waitFor(() => expect(events.some(event => event.event === 'waiting_user')).toBe(true));
    const payload = buildTurnWebhookPayload(
      events.find(event => event.event === 'waiting_user')!,
      'Film',
    );
    expect(payload.cards).toEqual([
      {
        id: expect.any(String),
        kind: 'payment',
        paid: true,
        credits: 80,
        title: 'Generate 2 videos',
        respondable: true,
      },
    ]);
    await service.handlers.cancel(chatId);
    await Promise.resolve(sent).catch(() => {});
  });
});

describe('ApprovalBridge', () => {
  it('records an answer that arrives before the card is written', async () => {
    const { ApprovalBridge } = await import('../apps/desktop/main/agent/approval-bridge');
    let finishWrite!: () => void;
    const order: string[] = [];
    const bridge = new ApprovalBridge({
      appendPart: () =>
        new Promise<void>(resolve => {
          finishWrite = () => {
            order.push('written');
            resolve();
          };
        }),
      updatePart: (_chatId, _id, update) => {
        order.push(`updated:${update.state}:${update.decidedBy?.clientId}`);
      },
    });
    const decision = bridge.request('chat', 'permission', { toolName: '', title: '允许修改画布' });
    const [card] = bridge.pendingIn('chat');
    bridge.resolve(card.id, true, false, undefined, { clientId: 'client-1' });
    expect(await decision).toBe(true);
    expect(order).toEqual([]);
    finishWrite();
    await vi.waitFor(() => expect(order).toEqual(['written', 'updated:approved:client-1']));
  });
});
