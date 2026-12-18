import { useEffect, useRef, useState } from 'react';
import type { Project, ProviderSettings } from '../../../../packages/shared/ipc/types';
import { clearAgentEntry, type AgentEntryRequest } from '../home/home-onboarding';
import { AgentChatPanel } from './AgentChatPanel';
import type { AgentChatState } from '../../../../packages/shared/ipc/agent-chat-contract';
import type { AgentChatList } from './AgentChatSwitcher';
import type { AgentComposerRequest, AgentRequestHandoff } from './AgentComposer';
import { useAgentChatIpcRuntime } from './runtime';
import {
  AGENT_SOURCE_OPTIONS,
  resolveDefaultAgentSelection,
} from '../../../../packages/shared/ipc/agent-source-options';
import { AgentPanelResizer } from './AgentPanelResizer';
import type { HomeAgentModel } from '../home/home-models';

export interface AgentCreationRequest {
  id: string;
  projectId: string;
  title: string;
  prompt: string;
  submit?: boolean;
  append?: boolean;
  nodeIds?: string[];
}

const lastActivity = (chat: AgentChatState) => chat.messages.at(-1)?.createdAt ?? chat.createdAt ?? 0;
const listChats = async () =>
  ((await window.studio.agentInvoke!({ method: 'listChats' })) as AgentChatState[]).sort(
    (a, b) => lastActivity(b) - lastActivity(a),
  );
const createChat = async (source: AgentChatState['source'], model: string) =>
  (await window.studio.agentInvoke!({
    method: 'createChat',
    source: model === 'external-form' ? defaultSource.source : source,
    model: model === 'external-form' ? defaultSource.models[0].id : model,
  })) as AgentChatState;
const renameChat = async (chatId: string, title: string) =>
  (await window.studio.agentInvoke!({ chatId, method: 'renameChat', title })) as AgentChatState;
const deleteChat = async (chatId: string) => {
  await window.studio.agentInvoke!({ chatId, method: 'deleteChat' });
};
const defaultSource = AGENT_SOURCE_OPTIONS[0];

/** A home task opens its own chat with the home-selected model; otherwise the
 * project's most recent chat, and a project without chats gets a new OpenKino Cloud chat
 * (matching Home's default so Windows & fresh installs never error on a missing local CLI). */
async function openChat(
  model?: HomeAgentModel,
  settings?: ProviderSettings,
): Promise<{ current: AgentChatState; all: AgentChatState[] }> {
  if (model) {
    const created = await createChat(model.source, model.model);
    return { current: created, all: await listChats() };
  }
  const all = await listChats();
  if (all[0]) return { current: all[0], all };
  const fallback = resolveDefaultAgentSelection(settings);
  const created = await createChat(fallback.source, fallback.model);
  return { current: created, all: [created] };
}

export function AgentPanel({
  project,
  settings,
  selection,
  visible = true,
  warmWhileHidden = false,
  entryRequest,
  homeModel,
  creationRequest,
  onCreationPrepared,
  onLocate,
  viewingName,
  focusRequest,
  onCollapse,
  onPlatformSignIn,
  onRunningChange,
}: {
  project: Project;
  settings?: ProviderSettings;
  selection: string[];
  visible?: boolean;
  warmWhileHidden?: boolean;
  entryRequest?: AgentEntryRequest;
  creationRequest?: AgentCreationRequest;
  /** Set while a home task creates its project, which can mount this panel before its entry arrives. */
  homeModel?: HomeAgentModel;
  onCreationPrepared?: (id: string) => void;
  viewingName?: string;
  focusRequest?: number;
  onLocate?: (nodeId: string) => void;
  onCollapse?: () => void;
  onPlatformSignIn?: () => void;
  /** The shown chat's turn state, for the Agent presence outside this panel (editor halo, canvas cursor). */
  onRunningChange?: (running: boolean) => void;
}) {
  // A project opened with a collapsed panel needs no chat adapter. Once
  // mounted, keep its subscription and queue through hide/show as before.
  const [opened, setOpened] = useState(visible || warmWhileHidden);
  useEffect(() => {
    if (visible || warmWhileHidden) setOpened(true);
  }, [visible, warmWhileHidden]);
  const [chat, setChat] = useState<AgentChatState>();
  const [chats, setChats] = useState<AgentChatState[]>([]);
  const [loadError, setLoadError] = useState<string>();
  const [retryCount, setRetryCount] = useState(0);
  useEffect(
    () =>
      window.studio.onAgentShowChat?.((projectId, next) => {
        if (projectId === project.id) {
          setLoadError(undefined);
          setChat(next);
          void listChats()
            .then(setChats)
            .catch(() => undefined);
        }
      }),
    [project.id],
  );
  // A task restored after a restart was not sent; it is not replayed or surfaced.
  useEffect(() => {
    if (entryRequest?.recovered) clearAgentEntry(entryRequest.projectId, entryRequest.id);
  }, [entryRequest?.id]);
  // Kept here, above the per-chat key, so switching chats cannot replay a request.
  const claimed = useRef(new Set<string>());
  const creation = creationRequest?.projectId === project.id ? creationRequest : undefined;
  const entry =
    entryRequest && !entryRequest.recovered && entryRequest.projectId === project.id ? entryRequest : undefined;
  // The home-selected model picks the chat a new home-task project opens with.
  useEffect(() => {
    let active = true;
    setChat(undefined);
    setLoadError(undefined);
    void openChat(entry?.model ?? homeModel, settings).then(
      ({ current, all }) => {
        if (active) {
          setChat(current);
          setChats(all);
        }
      },
      error => {
        if (active) setLoadError(error instanceof Error ? error.message : String(error));
      },
    );
    return () => {
      active = false;
    };
  }, [project.id, retryCount]);
  const request: AgentComposerRequest | undefined = !visible
    ? undefined
    : creation
      ? {
          id: creation.id,
          text: creation.prompt,
          submit: creation.submit === true,
          append: creation.append,
          references: creation.nodeIds?.map(nodeId => ({ nodeId })),
        }
      : entry && { id: entry.id, text: entry.text, submit: entry.submit };
  const handoff: AgentRequestHandoff | undefined = request && {
    request,
    claim: id => {
      if (claimed.current.has(id)) return false;
      claimed.current.add(id);
      return true;
    },
    handled: (id, sent) => {
      if (creation?.id === id) onCreationPrepared?.(id);
      else if (sent) clearAgentEntry(project.id, id);
    },
  };
  const configuredAgent = resolveDefaultAgentSelection(settings);
  const chatList: AgentChatList = {
    chats,
    defaultSource: configuredAgent.source,
    defaultModel: configuredAgent.model,
    refresh: async () => setChats(await listChats()),
    // The list snapshot can be older than the chat's stream, so re-read before opening it.
    select: async chatId => {
      const next = await listChats();
      setChats(next);
      const selected = next.find(item => item.sessionId === chatId) ?? next[0];
      if (selected) setChat(selected);
    },
    create: async (source, model) => {
      const created = await createChat(source, model);
      setChat(created);
      setChats(prev => [created, ...prev.filter(item => item.sessionId !== created.sessionId)]);
    },
    rename: async (chatId, title) => {
      const updated = await renameChat(chatId, title);
      setChats(prev => prev.map(item => (item.sessionId === chatId ? { ...item, title: updated.title } : item)));
      setChat(current => (current?.sessionId === chatId ? { ...current, title: updated.title } : current));
    },
    delete: async chatId => {
      await deleteChat(chatId);
      const remaining = await listChats();
      setChats(remaining);
      if (chat?.sessionId === chatId) {
        const next = remaining[0] ?? (await createChat(chat.source, chat.model));
        setChat(next);
        if (!remaining[0]) setChats([next]);
      }
    },
  };
  // Notices about a chat stay quiet only while a focused window visibly shows it.
  useEffect(
    () => (visible && chat ? window.studio.showAgentChat!(chat.sessionId) : undefined),
    [visible, chat?.sessionId],
  );
  // Stays mounted while hidden: the chat state lives in the runtime hook and must survive Cmd+J and home.
  return (
    <div className='agent-panel' style={visible ? undefined : { display: 'none' }}>
      <AgentPanelResizer />
      {/* A switch keeps the chat and its history but changes the agent behind it: a fresh mount drops the old agent's modes and settings. */}
      {chat && opened && (
        <ConnectedAgentChat
          key={`${project.id}:${chat.chatScope}:${chat.sessionId}:${chat.source}:${chat.model}`}
          initialState={chat}
          onSelectSource={setChat}
          project={project}
          selection={selection}
          chatList={chatList}
          handoff={handoff}
          onLocate={onLocate}
          viewingName={viewingName}
          focusRequest={focusRequest}
          onCollapse={onCollapse}
          onPlatformSignIn={onPlatformSignIn}
          onRunningChange={onRunningChange}
        />
      )}
      {!chat && loadError && (
        <div
          className='openkino-agent-chat'
          data-testid='agent-panel'
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 12,
            padding: 24,
            textAlign: 'center',
          }}
        >
          <p style={{ margin: 0, opacity: 0.85, fontSize: 13 }}>Agent 面板加载失败：{loadError}</p>
          <button
            type='button'
            onClick={() => setRetryCount(n => n + 1)}
            style={{ padding: '6px 14px', borderRadius: 8, cursor: 'pointer' }}
          >
            重试
          </button>
        </div>
      )}
    </div>
  );
}

function ConnectedAgentChat({
  initialState,
  onSelectSource,
  project,
  selection,
  chatList,
  handoff,
  onLocate,
  viewingName,
  focusRequest,
  onCollapse,
  onPlatformSignIn,
  onRunningChange,
}: {
  initialState: AgentChatState;
  onSelectSource: (chat: AgentChatState) => void;
  project: Project;
  selection: string[];
  chatList: AgentChatList;
  handoff?: AgentRequestHandoff;
  onLocate?: (nodeId: string) => void;
  viewingName?: string;
  focusRequest?: number;
  onCollapse?: () => void;
  onPlatformSignIn?: () => void;
  onRunningChange?: (running: boolean) => void;
}) {
  const { state, actions, queue } = useAgentChatIpcRuntime(project.id, initialState, onSelectSource);
  useEffect(() => {
    onRunningChange?.(state.running);
  }, [state.running]);
  useEffect(() => () => onRunningChange?.(false), []);
  const mergedState =
    initialState.title !== undefined && initialState.title !== state.title
      ? { ...state, title: initialState.title }
      : state;
  return (
    <AgentChatPanel
      state={mergedState}
      actions={actions}
      queue={queue}
      project={project}
      selection={selection}
      chatList={chatList}
      handoff={handoff}
      onLocate={onLocate}
      viewingName={viewingName}
      focusRequest={focusRequest}
      onCollapse={onCollapse}
      onPlatformSignIn={onPlatformSignIn}
    />
  );
}
