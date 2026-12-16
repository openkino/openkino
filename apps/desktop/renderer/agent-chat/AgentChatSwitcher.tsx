import { useEffect, useId, useRef, useState } from 'react';
import * as Menu from '@radix-ui/react-dropdown-menu';
import { ChevronDown, Pencil, SquarePen, Trash2 } from 'lucide-react';
import type { AgentChatState } from '../../../../packages/shared/ipc/agent-chat-contract';
import { desktopAgentMenuCopy } from '../../../../packages/shared/i18n/desktop-agent-menu-copy';
import { useDesktopCopy, useDesktopLanguage } from '../shared-ui/desktop-language';

export interface AgentChatList {
  chats: AgentChatState[];
  defaultSource?: AgentChatState['source'];
  defaultModel?: string;
  refresh(): void | Promise<void>;
  select(chatId: string): void | Promise<void>;
  create(source: AgentChatState['source'], model: string): void | Promise<void>;
  rename?(chatId: string, title: string): void | Promise<void>;
  delete?(chatId: string): void | Promise<void>;
}

const DAY_MS = 86_400_000;
const CHAT_AGE_ORDER = ['undated', 'today', 'yesterday', 'previous-7-days', 'earlier'] as const;
export type AgentChatAge = (typeof CHAT_AGE_ORDER)[number];

export function agentChatTitle(chat: AgentChatState, newChat = desktopAgentMenuCopy('zh-CN').untitledChat): string {
  const custom = chat.title?.trim();
  if (custom) return custom;
  const firstUser = chat.messages.find(message => message.role === 'user');
  const text = firstUser?.parts
    .flatMap(part => (part.type === 'text' ? [part.text] : []))
    .join(' ')
    .trim();
  return text || newChat;
}

export function agentChatUpdatedAt(chat: AgentChatState): number {
  return chat.messages.at(-1)?.createdAt ?? chat.createdAt ?? 0;
}

function startOfLocalDay(time: number): number {
  const day = new Date(time);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
}

export function agentChatAge(updatedAt: number, now: number): AgentChatAge {
  if (!updatedAt) return 'undated';
  const days = Math.round((startOfLocalDay(now) - startOfLocalDay(updatedAt)) / DAY_MS);
  if (days <= 0) return 'today';
  if (days === 1) return 'yesterday';
  if (days <= 7) return 'previous-7-days';
  return 'earlier';
}

export function groupAgentChatsByAge(
  chats: readonly AgentChatState[],
  now: number,
): { age: AgentChatAge; rows: AgentChatState[] }[] {
  const byAge = new Map<AgentChatAge, AgentChatState[]>();
  const newestFirst = [...chats].sort((a, b) => agentChatUpdatedAt(b) - agentChatUpdatedAt(a));
  for (const chat of newestFirst) {
    const age = agentChatAge(agentChatUpdatedAt(chat), now);
    const rows = byAge.get(age);
    if (rows) rows.push(chat);
    else byAge.set(age, [chat]);
  }
  return CHAT_AGE_ORDER.flatMap(age => {
    const rows = byAge.get(age);
    return rows ? [{ age, rows }] : [];
  });
}

export function adjacentAgentChatId(
  chats: readonly AgentChatState[],
  currentSessionId: string,
  step: 1 | -1,
  now: number,
): string | undefined {
  const order = groupAgentChatsByAge(chats, now).flatMap(group => group.rows);
  const index = order.findIndex(chat => chat.sessionId === currentSessionId);
  if (order.length < 2 || index < 0) return undefined;
  return order[(index + step + order.length) % order.length]!.sessionId;
}

function visibleChats(chats: readonly AgentChatState[], current: AgentChatState): AgentChatState[] {
  const merged = chats.some(chat => chat.sessionId === current.sessionId)
    ? chats.map(chat => (chat.sessionId === current.sessionId ? { ...chat, ...current } : chat))
    : [current, ...chats];
  return merged.filter(
    chat => chat.messages.length > 0 || Boolean(chat.title?.trim()) || chat.sessionId === current.sessionId,
  );
}

export function AgentChatSwitcher({
  state,
  list,
  container,
}: {
  state: AgentChatState;
  list: AgentChatList;
  container: HTMLElement | null;
}) {
  const copy = useDesktopCopy();
  const menuCopy = desktopAgentMenuCopy(useDesktopLanguage()?.locale ?? 'en');
  const [openedAt, setOpenedAt] = useState<number | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const groupId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const rows = visibleChats(list.chats, state);
  const groups = groupAgentChatsByAge(rows, openedAt ?? Date.now());
  const create = () => void list.create(list.defaultSource ?? state.source, list.defaultModel ?? state.model);
  const remove = (chatId: string) => void list.delete?.(chatId);
  const startRename = (chat: AgentChatState) => {
    setRenamingId(chat.sessionId);
    setRenameDraft(agentChatTitle(chat, menuCopy.untitledChat));
  };
  const commitRename = (chatId: string) => {
    const trimmed = renameDraft.trim();
    setRenamingId(null);
    if (trimmed) void list.rename?.(chatId, trimmed);
  };

  useEffect(() => {
    if (!renamingId) return;
    renameInputRef.current?.focus();
    renameInputRef.current?.select();
  }, [renamingId]);

  // Capture phase: PromptEditor stops keyboard events from bubbling. The panel stays mounted while hidden.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || !trigger.current!.checkVisibility()) return;
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 't') {
        // Yield Cmd/Ctrl+T to the active built-in browser unless focus is explicitly inside the Agent panel.
        const browserVisible = Boolean(document.querySelector('.app-browser'));
        const inAgentPanel = Boolean(
          document.activeElement?.closest('.agent-panel, .openkino-agent-chat, [data-testid="agent-panel"]'),
        );
        if (browserVisible && !inAgentPanel) return;
        event.preventDefault();
        create();
        return;
      }
      if (event.ctrlKey && !event.metaKey && !event.altKey && event.key === 'Tab') {
        event.preventDefault();
        const step: 1 | -1 = event.shiftKey ? -1 : 1;
        const nextId = adjacentAgentChatId(rows, state.sessionId, step, Date.now());
        if (nextId) void list.select(nextId);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  });

  const revealCurrent = (node: HTMLElement | null) => {
    node?.scrollIntoView?.({ block: 'nearest' });
  };

  return (
    <div className='openkino-agent-switcher' data-chat-selector=''>
      <Menu.Root
        modal={false}
        open={openedAt !== null}
        onOpenChange={open => {
          setOpenedAt(open ? Date.now() : null);
          if (!open) setRenamingId(null);
          if (open) void list.refresh();
        }}
      >
        <Menu.Trigger asChild>
          <button
            ref={trigger}
            type='button'
            className='openkino-agent-switcher-trigger'
            data-testid='agent-chat-switcher'
          >
            <span className='openkino-agent-chat-title'>{agentChatTitle(state, menuCopy.untitledChat)}</span>
            <span
              className='openkino-agent-chat-dot'
              data-testid='agent-status'
              data-running={state.running}
              aria-hidden='true'
            />
            <ChevronDown aria-hidden='true' />
          </button>
        </Menu.Trigger>
        <Menu.Portal container={container}>
          <Menu.Content
            className='openkino-agent-menu openkino-agent-chat-menu'
            data-testid='agent-chat-list'
            align='start'
            sideOffset={4}
            collisionPadding={8}
            collisionBoundary={container ?? undefined}
          >
            <div className='openkino-agent-chat-menu-rows'>
              {groups.map(({ age, rows: groupRows }) => {
                const heading = menuCopy.chatAge[age];
                const headingId = `${groupId}-${age}`;
                return (
                  <Menu.Group key={age} data-chat-age={age} aria-labelledby={heading ? headingId : undefined}>
                    {heading && (
                      <Menu.Label
                        id={headingId}
                        className='openkino-agent-menu-label'
                        data-testid='agent-chat-group-label'
                      >
                        {heading}
                      </Menu.Label>
                    )}
                    {groupRows.map(chat => {
                      const active = chat.sessionId === state.sessionId;
                      const busy = chat.sessionId === state.sessionId ? state.running : chat.running;
                      const name = agentChatTitle(chat, menuCopy.untitledChat);
                      const isRenaming = renamingId === chat.sessionId;
                      return (
                        <div
                          key={chat.sessionId}
                          className='openkino-agent-chat-row'
                          data-active={active}
                          data-running={busy}
                        >
                          {isRenaming ? (
                            <input
                              ref={renameInputRef}
                              type='text'
                              className='openkino-agent-chat-rename-input'
                              data-testid='agent-chat-rename-input'
                              data-chat-id={chat.sessionId}
                              value={renameDraft}
                              aria-label={menuCopy.renameChat}
                              onChange={event => setRenameDraft(event.target.value)}
                              onKeyDown={event => {
                                event.stopPropagation();
                                if (event.key === 'Enter') {
                                  event.preventDefault();
                                  commitRename(chat.sessionId);
                                } else if (event.key === 'Escape') {
                                  event.preventDefault();
                                  setRenamingId(null);
                                }
                              }}
                              onBlur={() => commitRename(chat.sessionId)}
                            />
                          ) : (
                            <Menu.Item
                              ref={active ? revealCurrent : undefined}
                              className='openkino-agent-menu-item openkino-agent-chat-row-item'
                              data-chat-id={chat.sessionId}
                              data-active={active}
                              aria-current={active ? 'true' : undefined}
                              textValue={name}
                              onSelect={() => void list.select(chat.sessionId)}
                              onKeyDown={event => {
                                if (event.key === 'Delete' && !busy) {
                                  event.preventDefault();
                                  remove(chat.sessionId);
                                } else if (event.key === 'F2') {
                                  event.preventDefault();
                                  startRename(chat);
                                }
                              }}
                            >
                              <span className='openkino-agent-menu-label-text'>{name}</span>
                              {busy && (
                                <span
                                  className='openkino-agent-chat-row-activity'
                                  data-testid='agent-chat-row-status'
                                  data-chat-activity='working'
                                >
                                  <span className='openkino-agent-chat-dot' data-running='true' aria-hidden='true' />
                                  <span>{copy.running}</span>
                                </span>
                              )}
                            </Menu.Item>
                          )}
                          {!isRenaming && (
                            <span className='openkino-agent-chat-row-actions'>
                              <button
                                type='button'
                                className='openkino-agent-chat-row-more'
                                data-testid='agent-chat-rename'
                                data-chat-id={chat.sessionId}
                                title={menuCopy.rename}
                                aria-label={menuCopy.rename}
                                onClick={event => {
                                  event.preventDefault();
                                  event.stopPropagation();
                                  startRename(chat);
                                }}
                              >
                                <Pencil aria-hidden='true' />
                              </button>
                              <button
                                type='button'
                                className='openkino-agent-chat-row-more openkino-agent-menu-item-destructive'
                                data-testid='agent-chat-delete'
                                data-chat-id={chat.sessionId}
                                title={menuCopy.delete}
                                aria-label={menuCopy.delete}
                                disabled={busy}
                                onClick={event => {
                                  event.preventDefault();
                                  event.stopPropagation();
                                  if (!busy) remove(chat.sessionId);
                                }}
                              >
                                <Trash2 aria-hidden='true' />
                              </button>
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </Menu.Group>
                );
              })}
            </div>
          </Menu.Content>
        </Menu.Portal>
      </Menu.Root>
      <button
        type='button'
        className='openkino-agent-new-chat'
        data-testid='agent-new-chat'
        aria-label={copy.newChat}
        title={copy.newChat}
        onClick={create}
      >
        <SquarePen aria-hidden='true' />
      </button>
    </div>
  );
}
