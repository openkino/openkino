import type { AgentChatState, AgentMessage, AgentTurnOwner } from '../../../../packages/shared/ipc/agent-chat-contract';
import type { SequencedAgentIpcEvent as Event } from '../../../../packages/shared/ipc/agent-ipc';

export function ownerOf(event: Event): AgentTurnOwner | undefined {
  const { turnId, clientRequestId } = event;
  return typeof turnId === 'string' && typeof clientRequestId === 'string' ? { turnId, clientRequestId } : undefined;
}

const key = (owner: AgentTurnOwner) => JSON.stringify([owner.turnId, owner.clientRequestId]);

/** Each listener owns one inbox. A global sequence cutoff would discard the
 * user row when it arrives behind its reply. Parts carry cumulative values. */
export class TurnInbox {
  private readonly users = new Set<string>();

  private readonly messages = new Set<string>();

  private readonly removed = new Set<string>();

  private readonly seen = new Set<string>();

  private readonly latest = new Map<string, number>();

  private readonly ended = new Set<string>();

  private waiting: Event[] = [];

  constructor(private readonly chat: AgentChatState) {
    for (const message of chat.messages) this.remember(message);
  }

  private remember(message: AgentMessage) {
    this.messages.add(message.id);
    const { role, turnId, clientRequestId } = message;
    if (role === 'user' && turnId && clientRequestId) this.users.add(key({ turnId, clientRequestId }));
  }

  receive(event: Event): Event[] {
    if (event.chatId !== undefined && event.chatId !== this.chat.sessionId) return [];
    const id = String(event.eventId ?? event.seq);
    if (this.seen.has(id)) return [];
    this.seen.add(id);
    if (this.seen.size > 1024) this.seen.delete(this.seen.values().next().value!);
    // A single delivery can unlock both the assistant and its pending parts.
    this.waiting.push(event);
    const ready: Event[] = [];
    do {
      const pending: Event[] = [];
      for (const e of this.waiting) {
        const owner = ownerOf(e);
        const msg = e.message as AgentMessage | undefined;
        const mid = msg?.id ?? (e.messageId as string | undefined);
        if (mid && this.removed.has(mid)) continue;
        if (msg?.role === 'assistant' && owner && !this.users.has(key(owner))) {
          pending.push(e);
          continue;
        }
        if (e.type === 'part' && mid && !this.messages.has(mid)) {
          pending.push(e);
          continue;
        }
        const stream = JSON.stringify([e.type, mid, (e.part as { id?: string })?.id]);
        if (e.type !== 'retracted' && (this.latest.get(stream) ?? -1) >= e.seq) continue;
        if (e.type === 'running' && owner) {
          if (e.running && this.ended.has(owner.turnId)) continue;
          if (!e.running) this.ended.add(owner.turnId);
        }
        this.latest.set(stream, e.seq);
        if (msg) this.remember(msg);
        if (e.type === 'retracted') for (const id of e.messageIds as string[]) this.removed.add(id);
        ready.push(e);
      }
      if (this.waiting.length === pending.length) break;
      this.waiting = pending;
    } while (this.waiting.length);
    return ready;
  }
}

export function runningState(state: AgentChatState, event: Event): AgentChatState {
  const activeTurn = ownerOf(event);
  if (!event.running) {
    if (
      activeTurn &&
      ((state.activeTurn && state.activeTurn.turnId !== activeTurn.turnId) ||
        (state.starting && state.starting !== activeTurn.clientRequestId))
    )
      return state;
    return { ...state, running: false, starting: undefined, activeTurn: undefined };
  }
  const pending =
    activeTurn &&
    !state.messages.some(
      m => m.role === 'user' && m.turnId === activeTurn.turnId && m.clientRequestId === activeTurn.clientRequestId,
    );
  return {
    ...state,
    running: true,
    activeTurn,
    starting: pending ? activeTurn.clientRequestId : activeTurn ? undefined : state.starting,
  };
}
