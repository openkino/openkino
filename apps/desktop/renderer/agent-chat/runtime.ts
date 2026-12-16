import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AgentAttachment,
  AgentChatActions,
  AgentChatState,
  AgentMessage,
  AgentPart,
  AgentSessionModes,
  AgentSessionConfig,
  AgentUserReference,
} from '../../../../packages/shared/ipc/agent-chat-contract';
import { LOCAL_AGENT_NAMES } from '../../../../packages/shared/ipc/agent-chat-contract';

/** A send waiting in the renderer's queue for the running turn to finish. */
export interface PendingAgentSend {
  id: string;
  text: string;
  attachments?: AgentAttachment[];
  references?: AgentUserReference[];
  draft?: unknown;
}
export interface AgentPromptQueue {
  items: readonly PendingAgentSend[];
  /** False when the source can only start new turns, so jumping the queue means stopping the current one. */
  steerable: boolean;
  paused: boolean;
  setPaused(paused: boolean): void;
  reorder(fromId: string, toId: string): void;
  steer(id: string): void;
  remove(id: string): void;
  take(id: string): PendingAgentSend;
}

// Queues belong to the conversation, rather than the mounted panel. Switching
// chats remounts this hook, so keep the pending sends by stable session id.
const pendingByChat = new Map<string, PendingAgentSend[]>();
const pausedByChat = new Map<string, boolean>();

export function useAgentChatIpcRuntime(initialState: AgentChatState, onSelectSource: (chat: AgentChatState) => void) {
  const [state, setState] = useState<AgentChatState>(initialState);
  const [items, setItems] = useState<PendingAgentSend[]>(() => pendingByChat.get(initialState.sessionId) ?? []);
  const [paused, setPausedState] = useState(() => pausedByChat.get(initialState.sessionId) ?? false);
  const itemsRef = useRef(items);
  const pausedRef = useRef(paused);
  const busy = useRef(false);
  const stopping = useRef(false);
  const jumping = useRef(false);
  const lastSeq = useRef(0);
  // Set while this mount awaits its own send, which then settles the turn and drains the queue itself.
  const dispatching = useRef(false);
  const mounted = useRef(true);
  const drainRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    lastSeq.current = 0;
    mounted.current = true;
    const unsubscribe = window.studio.onAgentEvent!(state.sessionId, event => {
      if (event.seq <= lastSeq.current) return;
      lastSeq.current = event.seq;
      // The main process owns the running state; a chat reopened mid-turn learns it ended only from here.
      if (event.type === 'running') {
        const running = event.running as boolean;
        setState(current => ({ ...current, running }));
        if (!dispatching.current) {
          busy.current = running;
          if (!running) drainRef.current();
        }
      }
      if (event.type === 'message')
        setState(current => {
          const message = event.message as AgentMessage;
          if (current.messages.some(item => item.id === message.id))
            return { ...current, messages: current.messages.map(item => (item.id === message.id ? message : item)) };
          return { ...current, messages: [...current.messages, message] };
        });
      if (event.type === 'retracted')
        setState(current => ({
          ...current,
          messages: current.messages.filter(message => !(event.messageIds as string[]).includes(message.id)),
        }));
      if (event.type === 'modes') setState(current => ({ ...current, modes: event.modes as AgentSessionModes }));
      if (event.type === 'config') setState(current => ({ ...current, config: event.config as AgentSessionConfig }));
      if (event.type === 'plan') setState(current => ({ ...current, plan: event.plan as AgentChatState['plan'] }));
      if (event.type === 'stalled')
        setState(current => ({ ...current, stalled: event.stalled as AgentChatState['stalled'] }));
      if (event.type === 'elicitation')
        setState(current => ({ ...current, elicitation: event.elicitation as AgentChatState['elicitation'] }));
      // A part the message does not have yet is a new one, appended in stream order.
      if (event.type === 'part')
        setState(current => ({
          ...current,
          messages: current.messages.map(message => {
            if (message.id !== event.messageId) return message;
            const id = (event.part as AgentPart & { id: string }).id;
            return {
              ...message,
              parts: message.parts.some(part => 'id' in part && part.id === id)
                ? message.parts.map(part => ('id' in part && part.id === id ? (event.part as AgentPart) : part))
                : [...message.parts, event.part as AgentPart],
            };
          }),
        }));
    });
    // The first send starts the session itself and shows any failure, so a failed warm-up only leaves the menu shorter.
    window.studio.agentInvoke!({ chatId: state.sessionId, method: 'prepareChat' }).catch(console.error);
    return () => {
      mounted.current = false;
      unsubscribe();
    };
  }, [state.sessionId]);
  const invoke = useCallback(
    (request: import('../../../../packages/shared/ipc/agent-ipc').AgentIpcRequest) =>
      window.studio.agentInvoke!(request),
    [],
  );
  // Errors from the main process are shown in the panel banner with their original message.
  const report = useCallback(
    (error: unknown) =>
      setState(current => ({
        ...current,
        running: false,
        error: error instanceof Error ? error.message : String(error),
      })),
    [],
  );
  const { actions, queue } = useMemo(() => {
    const writeItems = (next: PendingAgentSend[]) => {
      itemsRef.current = next;
      pendingByChat.set(state.sessionId, next);
      setItems(next);
    };
    const writePaused = (next: boolean) => {
      pausedRef.current = next;
      pausedByChat.set(state.sessionId, next);
      setPausedState(next);
    };
    const without = (id: string) => itemsRef.current.filter(item => item.id !== id);
    const find = (id: string) => itemsRef.current.find(item => item.id === id)!;
    const drain = (force = false) => {
      // A queue jump is the user's explicit send, so it runs even while the queue is paused.
      if (pausedRef.current && !force && !jumping.current) return;
      jumping.current = false;
      const [next, ...rest] = itemsRef.current;
      if (!next) return;
      writeItems(rest);
      // A failure is already on the error card with this send as its retry.
      void dispatch(next.text, next.attachments, next.references).catch(() => undefined);
    };
    const dispatch = async (text: string, attachments?: AgentAttachment[], references?: AgentUserReference[]) => {
      busy.current = true;
      dispatching.current = true;
      setState(current => ({ ...current, running: true, error: undefined, failedSend: undefined, notice: undefined }));
      try {
        await invoke({ chatId: state.sessionId, method: 'send', text, attachments, references });
      } catch (error) {
        busy.current = false;
        dispatching.current = false;
        setState(current => ({
          ...current,
          running: false,
          error: error instanceof Error ? error.message : String(error),
          failedSend: { text, attachments, references },
        }));
        // Stop can end a turn with an abort error; the queue carries on, but a real failure holds it for the user.
        if (stopping.current) {
          stopping.current = false;
          if (mounted.current) drain();
        }
        throw error;
      }
      busy.current = false;
      dispatching.current = false;
      stopping.current = false;
      setState(current => ({ ...current, running: false }));
      // A mount the user switched away from leaves the queue to the reopened chat, which drains on the running event.
      if (mounted.current) drain();
    };
    const stop = async () => {
      stopping.current = true;
      await invoke({ chatId: state.sessionId, method: 'cancel' }).catch(report);
    };
    const queue: AgentPromptQueue = {
      items: [],
      steerable: state.source !== 'cloud',
      paused: false,
      setPaused: next => {
        writePaused(next);
        if (!next && !busy.current) drain();
      },
      reorder: (fromId, toId) => {
        if (fromId === toId) return;
        const from = itemsRef.current.findIndex(item => item.id === fromId);
        const to = itemsRef.current.findIndex(item => item.id === toId);
        const next = [...itemsRef.current];
        next.splice(to, 0, next.splice(from, 1)[0]!);
        writeItems(next);
      },
      remove: id => writeItems(without(id)),
      take: id => {
        const item = find(id);
        writeItems(without(id));
        return item;
      },
      steer: id => {
        const item = find(id);
        if (!busy.current) {
          writeItems(without(id));
          void dispatch(item.text, item.attachments, item.references).catch(() => undefined);
          return;
        }
        // Steering carries text only, so a send with files jumps the queue instead.
        if (state.source === 'cloud' || item.attachments?.length) {
          writeItems([item, ...without(id)]);
          jumping.current = true;
          void stop();
          return;
        }
        writeItems(without(id));
        const putBack = () => writeItems([item, ...itemsRef.current]);
        void Promise.resolve(
          invoke({ chatId: state.sessionId, method: 'steer', text: item.text, references: item.references }),
        ).then(
          accepted => {
            if (accepted) return;
            putBack();
            if (!busy.current) drain(true);
          },
          (error: unknown) => {
            putBack();
            setState(current => ({ ...current, error: error instanceof Error ? error.message : String(error) }));
          },
        );
      },
    };
    drainRef.current = drain;
    const actions: AgentChatActions = {
      send: async (text, attachments, references, draft) => {
        if (busy.current || (pausedRef.current && itemsRef.current.length > 0)) {
          writeItems([...itemsRef.current, { id: crypto.randomUUID(), text, attachments, references, draft }]);
          return;
        }
        await dispatch(text, attachments, references);
      },
      cancel: stop,
      resolveApproval: async (id, approved, always, feedback) => {
        await invoke({ chatId: state.sessionId, method: 'resolveApproval', id, approved, always, feedback }).catch(
          report,
        );
      },
      respondToElicitation: async (id, answer) => {
        await invoke({ chatId: state.sessionId, method: 'respondToElicitation', id, answer }).then(
          () => setState(current => ({ ...current, elicitation: undefined })),
          report,
        );
      },
      pickElicitationFiles: async (id, field, uploadedPaths) =>
        (await invoke({
          chatId: state.sessionId,
          method: 'pickElicitationFiles',
          id,
          field,
          uploadedPaths,
        })) as import('../../../../packages/shared/ipc/agent-chat-contract').AgentFormOption[],
      selectSource: async (source, model) => {
        await invoke({ chatId: state.sessionId, method: 'selectSource', source, model }).then(
          next => onSelectSource(next as AgentChatState),
          report,
        );
      },
      // A rejected mode leaves any running turn alone, so it does not go through report.
      setMode: async modeId => {
        await invoke({ chatId: state.sessionId, method: 'setMode', modeId }).catch((error: unknown) =>
          setState(current => ({ ...current, error: error instanceof Error ? error.message : String(error) })),
        );
      },
      // The card shows this failure itself, so it does not go through report. A finished login resolves the auth error the card was for, so the card goes and a notice says so.
      // Switching account from the model menu has no card, so the notice carries its progress and failure (a card, when shown, hides the notice).
      signIn: async switchAccount => {
        const name = LOCAL_AGENT_NAMES[state.source as keyof typeof LOCAL_AGENT_NAMES];
        setState(current => ({
          ...current,
          notice: `${name} 正在${switchAccount ? '切换账号' : '登录'}：请在打开的浏览器窗口里完成登录`,
        }));
        try {
          await invoke({ chatId: state.sessionId, method: 'signIn', ...(switchAccount ? { switchAccount } : {}) });
        } catch (error) {
          setState(current => ({
            ...current,
            notice: `${name} ${switchAccount ? '切换账号' : '登录'}没有完成：${error instanceof Error ? error.message : String(error)}`,
          }));
          throw error;
        }
        setState(current => ({ ...current, error: undefined, notice: `${name} 已登录，发送输入框里的消息即可继续` }));
      },
      setConfigOption: async (id, value) => {
        try {
          await invoke({ chatId: state.sessionId, method: 'setConfigOption', id, value });
          return true;
        } catch (error: unknown) {
          setState(current => ({ ...current, error: error instanceof Error ? error.message : String(error) }));
          return false;
        }
      },
    };
    return { actions, queue };
  }, [invoke, onSelectSource, report, state.sessionId, state.source]);
  return { state, actions, queue: { ...queue, items, paused } };
}
