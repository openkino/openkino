// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { AgentComposer } from '../apps/desktop/renderer/agent-chat/AgentComposer';
import { createProject } from '../packages/shared/domain/domain';
import { promptDocumentFromText } from '../packages/shared/media/prompt-document';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('routes ArrowUp to the focused composer and ignores a restore that arrives after a chat switch', async () => {
  const host = document.createElement('div');
  host.className = 'openkino-agent-chat';
  const other = document.createElement('div');
  other.hidden = true;
  other.setAttribute('role', 'listbox');
  document.body.append(host, other);
  const root = createRoot(host);
  const project = createProject('Drafts');
  const actions = { send: vi.fn(), cancel: vi.fn(), resolveApproval: vi.fn(), selectSource: vi.fn(), setMode: vi.fn() };
  let finish!: (value: unknown) => void;
  const invoke = vi.fn(
    () =>
      new Promise(resolve => {
        finish = resolve;
      }),
  );
  vi.stubGlobal('studio', { agentInvoke: invoke });
  const render = (sessionId: string) =>
    act(async () => {
      root.render(
        <AgentComposer
          key={sessionId}
          project={project}
          selection={[]}
          menuContainer={host}
          statusBar={null}
          state={{ sessionId, source: 'codex-local', model: 'test', running: false, messages: [] }}
          actions={actions}
        />,
      );
    });
  const input = () => host.querySelector<HTMLElement>('[role="textbox"]')!;
  const up = (extra: KeyboardEventInit = {}) =>
    act(async () => {
      input().focus();
      input().dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true, ...extra }),
      );
    });
  try {
    await render('first');
    await up({ isComposing: true });
    await up({ shiftKey: true });
    await up({ repeat: true });
    await up({ altKey: true });
    await up({ ctrlKey: true });
    await up({ metaKey: true });
    const write = (text: string) =>
      act(async () => {
        input().textContent = text;
        input().dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }));
      });
    await up({ key: '/' });
    await write('/');
    expect(host.querySelector('[data-testid=agent-slash-menu]')).toBeTruthy();
    await up();
    expect(invoke).not.toHaveBeenCalled();
    await up({ key: 'Escape' });
    expect(host.querySelector('[data-testid=agent-slash-menu]')).toBeNull();
    await write('unsent');
    await up();
    await write('');
    await act(async () => {
      input().dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    });
    await up();
    await act(async () => {
      input().dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }));
    });
    expect(invoke).not.toHaveBeenCalled();
    await up();
    expect(invoke).toHaveBeenCalledExactlyOnceWith({
      method: 'submission',
      intent: 'restore',
      projectId: project.id,
      chatId: 'first',
    });
    await render('next');
    await act(async () =>
      finish({
        draft: promptDocumentFromText('first draft'),
        origin: { scope: 'first', messageId: 'm' },
        separate: [],
        files: [],
        missing: [],
        denied: [],
      }),
    );
    expect(input().textContent).not.toContain('first draft');
    expect(actions.send).not.toHaveBeenCalled();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
    host.remove();
    other.remove();
  }
});
