import { useDesktopCopy } from '../shared-ui/desktop-language';
import { useState } from 'react';
import { ArrowRight, Clapperboard, Eye, Mic, MonitorPlay, PanelRightClose, Scissors } from 'lucide-react';
import openkinoMark from '../../../../assets/brand/openkino-mark.svg';
import type { AgentChatActions, AgentChatState } from '../../../../packages/shared/ipc/agent-chat-contract';
import type { Project } from '../../../../packages/shared/ipc/types';
import { AgentChatSwitcher, type AgentChatList } from './AgentChatSwitcher';
import { AgentComposer, type AgentRequestHandoff } from './AgentComposer';
import { AgentModelMenu } from './AgentModelMenu';
import { ReferenceAccessContext, useReferenceAccess } from './reference-access';
import { AgentMessageList } from './AgentMessageList';
import type { AgentPromptQueue } from './runtime';
import { AGENT_SOURCE_OPTIONS, type AgentSourceOption } from '../../../../packages/shared/ipc/agent-source-options';
import { AgentHalo } from './agent-presence/AgentPresence';
import './agent-chat.css';

/** Same order and icons as the Home skill shortcuts the starters mirror. */
const starterIcons = [Mic, MonitorPlay, Scissors, Clapperboard];

function EmptyAgentState({ onPromptSelect }: { onPromptSelect(prompt: string): void }) {
  const copy = useDesktopCopy();
  return (
    <div className='openkino-agent-empty-state'>
      <img className='openkino-agent-empty-mark' src={openkinoMark} alt='' aria-hidden='true' />
      <h1>{copy.agentGreeting}</h1>
      <div className='openkino-agent-starters'>
        {copy.agentStarters.map(([title, prompt], index) => {
          const Icon = starterIcons[index];
          return (
            <button type='button' key={title} title={prompt} onClick={() => onPromptSelect(prompt)}>
              <Icon aria-hidden='true' />
              <span>{title}</span>
              <ArrowRight aria-hidden='true' />
            </button>
          );
        })}
      </div>
    </div>
  );
}

export interface AgentChatPanelProps {
  state: AgentChatState;
  actions: AgentChatActions;
  project: Project;
  selection: readonly string[];
  /** Sends waiting behind the running turn, shown above the composer. */
  queue?: AgentPromptQueue;
  sourceOptions?: readonly AgentSourceOption[];
  chatList: AgentChatList;
  handoff?: AgentRequestHandoff;
  onLocate?: (nodeId: string) => void;
  /** Title of the node open over the canvas (editor, media preview or text document), shown as the chat's context. */
  viewingName?: string;
  /** Increments when a native shortcut asks for the composer. */
  focusRequest?: number;
  onCollapse?: () => void;
  onPlatformSignIn?: () => void;
}

export function AgentChatPanel({
  state,
  actions,
  project,
  selection,
  queue,
  sourceOptions,
  chatList,
  handoff,
  onLocate,
  viewingName,
  focusRequest,
  onCollapse,
  onPlatformSignIn,
}: AgentChatPanelProps) {
  const referenceAccess = useReferenceAccess(project, state);
  const resolvedSourceOptions = sourceOptions ?? AGENT_SOURCE_OPTIONS;
  const copy = useDesktopCopy();
  // Menus portal into the panel so they keep its theme tokens and count as focus inside it.
  const [panel, setPanel] = useState<HTMLElement | null>(null);
  const [prefill, setPrefill] = useState<string>();

  return (
    <aside
      ref={setPanel}
      className='openkino-agent-chat'
      data-running={state.running}
      data-testid='agent-panel'
      aria-label={copy.agentPanel}
    >
      <header className='openkino-agent-chat-header'>
        <div className='openkino-agent-chat-header-row'>
          <AgentChatSwitcher state={state} list={chatList} container={panel} />
          {onCollapse && (
            <button
              type='button'
              className='openkino-agent-collapse'
              aria-label={copy.agentCollapse}
              title={copy.agentCollapseShortcut}
              onClick={onCollapse}
            >
              <PanelRightClose />
            </button>
          )}
        </div>
        {viewingName && (
          <span className='openkino-agent-chat-context' title={copy.viewing(viewingName)}>
            <Eye size={14} aria-hidden='true' />
            <span>{copy.viewing(viewingName)}</span>
          </span>
        )}
        <span className='openkino-agent-sr-only' data-testid='agent-session' data-session-id={state.sessionId}>
          {state.sessionId}
        </span>
      </header>

      <ReferenceAccessContext.Provider value={referenceAccess}>
        <AgentMessageList
          state={state}
          actions={actions}
          project={project}
          onLocate={onLocate}
          onPlatformSignIn={onPlatformSignIn}
          empty={<EmptyAgentState onPromptSelect={setPrefill} />}
        />

        <AgentComposer
          state={state}
          actions={actions}
          project={project}
          selection={selection}
          queue={queue}
          handoff={handoff}
          prefill={prefill}
          focusRequest={focusRequest}
          menuContainer={panel}
          statusBar={
            <AgentModelMenu state={state} actions={actions} sourceOptions={resolvedSourceOptions} container={panel} />
          }
        />
      </ReferenceAccessContext.Provider>
      {/* Portaled: the panel is display:none while collapsed but the turn keeps running. */}
      <AgentHalo running={state.running} />
    </aside>
  );
}
