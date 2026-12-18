import { expect, it } from 'vitest';
import { TurnInbox, runningState } from '../apps/desktop/renderer/agent-chat/turn-inbox';
import type { AgentChatState, AgentMessage } from '../packages/shared/ipc/agent-chat-contract';

const chat: AgentChatState = { sessionId: 'one', source: 'codex-local', model: 'demo', messages: [], running: false };
const owner = { turnId: 'turn', clientRequestId: 'request' };
const message = (role: AgentMessage['role'], seq: number) => ({
  ...owner,
  seq,
  chatId: chat.sessionId,
  type: 'message',
  eventId: 'event-' + seq,
  message: { id: role, role, ...owner, parts: [], createdAt: 1 },
});
const running = (flag: boolean, seq: number) => ({ ...owner, seq, type: 'running', running: flag });

it('releases a withheld user, reply and cumulative updates in causal order once', () => {
  const inbox = new TurnInbox(chat);
  const update = {
    ...owner,
    seq: 4,
    eventId: 'chunk',
    type: 'part',
    messageId: 'assistant',
    part: { type: 'text', id: 'p', text: 'whole' },
  };
  expect(inbox.receive(update)).toEqual([]);
  expect(inbox.receive(message('assistant', 2))).toEqual([]);
  expect(inbox.receive({ ...message('user', 1), chatId: 'other' })).toEqual([]);
  expect(inbox.receive(message('user', 1)).map(e => e.seq)).toEqual([1, 2, 4]);
  expect(inbox.receive({ ...update, seq: 5 })).toEqual([]);
  expect(inbox.receive({ ...update, seq: 3, eventId: 'older' })).toEqual([]);
});

it('keeps a retracted exchange out of a later retry and ignores repeated starts', () => {
  const inbox = new TurnInbox(chat);
  inbox.receive(running(true, 1));
  inbox.receive(message('assistant', 3));
  inbox.receive({ ...owner, type: 'retracted', messageIds: ['user', 'assistant'], seq: 4 });
  inbox.receive(running(false, 5));
  expect(inbox.receive(message('user', 2))).toEqual([]);
  expect(inbox.receive(running(true, 6))).toEqual([]);
  expect(inbox.receive({ ...running(true, 7), turnId: 'new' })).toHaveLength(1);
});

it('does not treat an untagged historical user as the pending request or let an old end settle a new one', () => {
  const legacy: AgentMessage = { role: 'user', id: 'old', createdAt: 1, parts: [] };
  const state = runningState({ ...chat, messages: [legacy] }, running(true, 1));
  expect(state.starting).toBe(owner.clientRequestId);
  expect(runningState(state, { ...running(false, 2), turnId: 'different' })).toBe(state);
  expect(
    runningState({ ...state, messages: [legacy, message('user', 2).message] }, running(true, 3)).starting,
  ).toBeUndefined();
  expect(runningState(state, running(false, 4))).toMatchObject({
    running: false,
    activeTurn: undefined,
    starting: undefined,
  });
});
