import { useDesktopLanguage } from '../shared-ui/desktop-language';
import { draftError } from './HistoryReview';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AgentChatActions,
  AgentChatState,
  AgentMessage,
  AgentPart,
  AgentSessionModes,
  AgentSessionConfig,
} from '../../../../packages/shared/ipc/agent-chat-contract';
import { LOCAL_AGENT_NAMES } from '../../../../packages/shared/ipc/agent-chat-contract';

import { runningState, TurnInbox } from './turn-inbox';
import { AgentOutbox, handoffDocument, type PendingAgentSend } from './outbox';
export interface AgentPromptQueue {
  items: readonly PendingAgentSend[];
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

export function useAgentChatIpcRuntime(
  projectId: string,
  initialState: AgentChatState,
  onSelectSource: (chat: AgentChatState) => void,
) {
  const zh = useDesktopLanguage()?.locale === 'zh-CN';
  const key = JSON.stringify([projectId, initialState.sessionId, initialState.chatScope]);
  const outbox = useMemo(
    () => new AgentOutbox(projectId, initialState.sessionId, request => window.studio.agentInvoke!(request)),
    [projectId, initialState.sessionId],
  );
  const [state, setState] = useState<AgentChatState>(initialState);
  const [items, setItems] = useState<PendingAgentSend[]>(() => pendingByChat.get(key) ?? []);
  const [paused, setPausedState] = useState(() => pausedByChat.get(key) ?? false);
  const itemsRef = useRef(items);
  const pausedRef = useRef(paused);
  const busy = useRef(Boolean(initialState.running));
  const stopping = useRef(false);
  const staging = useRef(Promise.resolve());
  const steering = useRef(false);

  // Set while this mount awaits its own send, which then settles the turn and drains the queue itself.
  const dispatching = useRef(false);
  const mounted = useRef(true);
  const drainRef = useRef<() => void>(() => undefined);
  useEffect(() => {
    const inbox = new TurnInbox(initialState);
    mounted.current = true;
    void outbox
      .reconcile()
      .then(unknown => {
        if (unknown && mounted.current)
          setState(current => ({
            ...current,
            error: zh
              ? '发送状态待核对，请先检查聊天记录。'
              : 'Unconfirmed request. Check chat history before sending again.',
          }));
      })
      .catch(console.error);
    const unsubscribe = window.studio.onAgentEvent!(state.sessionId, incoming => {
      for (const event of inbox.receive(incoming)) {
        // The main process owns the running state; a chat reopened mid-turn learns it ended only from here.
        if (event.type === 'running') {
          const running = event.running as boolean;
          setState(current => runningState(current, event));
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
            const accepted = message.role === 'user' && message.clientRequestId === current.starting;
            return {
              ...current,
              starting: accepted ? undefined : current.starting,
              messages: [...current.messages, message],
            };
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
      }
    });
    // The first send starts the session itself and shows any failure, so a failed warm-up only leaves the menu shorter.
    window.studio.agentInvoke!({ chatId: state.sessionId, method: 'prepareChat' }).catch(console.error);
    return () => {
      mounted.current = false;
      unsubscribe();
    };
  }, [state.sessionId, outbox]);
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
      pendingByChat.set(key, next);
      setItems(next);
    };
    const writePaused = (next: boolean) => {
      pausedRef.current = next;
      pausedByChat.set(key, next);
      setPausedState(next);
    };
    const without = (id: string) => itemsRef.current.filter(item => item.id !== id);
    const find = (id: string) => itemsRef.current.find(item => item.id === id)!;
    const showError = (error: unknown) => {
      const signIn = /authentication required|auth_required|unauthori[sz]ed|请先登录|401\b/i.test(String(error));
      setState(current => ({
        ...current,
        error: signIn
          ? zh
            ? '请先登录，再发送消息。'
            : 'Sign in required. Please authenticate to send.'
          : draftError(error, zh),
      }));
    };
    const drain = () => {
      if (pausedRef.current || busy.current || steering.current || !mounted.current) return;
      const [next, ...rest] = itemsRef.current;
      if (!next) return;
      writeItems(rest);
      void dispatch(next, true).catch(showError);
    };
    const dispatch = async (item: PendingAgentSend, fromQueue = false) => {
      busy.current = true;
      dispatching.current = true;
      setState(current => ({
        ...current,
        running: true,
        starting: item.id,
        activeTurn: undefined,
        error: undefined,
        failedSend: undefined,
        notice: undefined,
      }));
      let proceed = true;
      try {
        await outbox.deliver(item, 'send');
      } catch (error) {
        const status = await outbox.status(item).catch(() => 'unknown');
        if (status === 'accepted') return;
        if (status === 'unknown') {
          proceed = false;
          writePaused(true);
          showError(error);
          return;
        }
        if (stopping.current) return;
        proceed = false;
        showError(error);
        if (fromQueue || !mounted.current) {
          writeItems([item, ...itemsRef.current]);
          writePaused(true);
          return;
        }
        void outbox.discard(item).catch(console.error);
        throw error;
      } finally {
        busy.current = false;
        dispatching.current = false;
        stopping.current = false;
        setState(current => ({ ...current, running: false, starting: undefined, activeTurn: undefined }));
        if (proceed) drain();
      }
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
        next.splice(to, 0, next.splice(from, 1)[0]);
        writeItems(next);
      },
      remove: id => {
        const item = find(id);
        writeItems(without(id));
        void outbox.discard(item).catch(console.error);
      },
      take: id => {
        const item = find(id);
        writeItems(without(id));
        void outbox.discard(item).catch(console.error);
        return item;
      },
      steer: id => {
        const item = find(id);
        if (!item || steering.current) return;
        const index = itemsRef.current.indexOf(item);
        writeItems(without(id));
        if (!busy.current) {
          void dispatch(item, true).catch(showError);
          return;
        }
        steering.current = true;
        const restore = () =>
          writeItems([
            ...itemsRef.current.slice(0, index),
            { ...item, queued: true },
            ...itemsRef.current.slice(index),
          ]);
        void outbox
          .deliver(item, 'steer')
          .then(
            result => {
              if (result === 'queued') restore();
            },
            async (error: unknown) => {
              const status = await outbox.status(item).catch(() => 'unknown');
              if (status === 'accepted') return;
              if (status === 'absent') restore();
              writePaused(true);
              showError(error);
            },
          )
          .finally(() => {
            steering.current = false;
            drain();
          });
      },
    };
    drainRef.current = drain;
    const actions: AgentChatActions = {
      send: async (text, attachments, references, draft, approved) => {
        const data = {
          id: crypto.randomUUID(),
          text,
          attachments,
          references,
          draft: draft ?? handoffDocument({ text, references }),
        };
        // Serialize admission only. A slow file must not let a later send overtake it.
        const prepared = staging.current.then(() =>
          approved ? { ...approved.draft, handle: approved.handle, route: approved.route } : outbox.stage(data),
        );
        staging.current = prepared.then(
          () => undefined,
          () => undefined,
        );
        const item = await prepared.catch((error: unknown) => {
          showError(error);
          throw error;
        });
        if (approved) {
          const queued = busy.current || steering.current || itemsRef.current.length > 0 || pausedRef.current;
          if (
            !mounted.current ||
            (approved.route === 'send' && queued) ||
            (approved.route === 'queue' && !queued) ||
            (approved.route === 'steer' && (!busy.current || steering.current))
          ) {
            await outbox.discard(item);
            throw Error('review');
          }
          if (approved.route === 'steer') {
            steering.current = true;
            try {
              const status = await outbox.deliver(item, 'steer');
              if (status !== 'accepted') throw Error('route');
              return;
            } catch (error) {
              if ((await outbox.status(item)) === 'absent') {
                await outbox.discard(item);
                throw error;
              }
              showError(error);
              return;
            } finally {
              steering.current = false;
              drain();
            }
          }
        }
        if (busy.current || steering.current || itemsRef.current.length || !mounted.current || pausedRef.current) {
          writeItems([...itemsRef.current, item]);
          drain();
          return;
        }
        await dispatch(item);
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
  }, [invoke, key, outbox, onSelectSource, report, state.sessionId, state.source, zh]);
  return { state, actions, queue: { ...queue, items, paused } };
}
