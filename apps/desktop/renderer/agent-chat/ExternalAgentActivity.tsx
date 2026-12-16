import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AgentCursors, restingPoint, type AgentCursorEvent } from './AgentCursors';
import { LoaderCircle } from 'lucide-react';
import type { ExternalAgentActivityEvent } from '../../../../packages/shared/ipc/types';
import { connectedExternalAgents } from '../../../../packages/shared/ipc/external-agent';
import { useExternalAgentConnectionStatus, useNow } from './ExternalAgentIndicator';
import { toolNameLabel } from '../../../../packages/shared/ipc/agent-tool-activity';
import { useDesktopLanguage, useDesktopMessage } from '../shared-ui/desktop-language';
import '../canvas/external-agent-activity.css';

const ActivityContext = createContext({ projectId: '', connected: false, touched: {} as Record<string, number> });
const LineContext = createContext<{
  latest?: ExternalAgentActivityEvent;
  running: boolean;
  onLocate: (nodeId: string) => unknown;
}>({ running: false, onLocate: () => undefined });
export function useExternalAgentNodeActivity(projectId: string, nodeId: string) {
  const value = useContext(ActivityContext);
  return {
    connected: value.projectId === projectId && value.connected,
    touched: value.projectId === projectId && nodeId in value.touched,
  };
}

/** A canvas node's cursor rests inside its card. */
const nodeAnchor = (nodeId: string) =>
  restingPoint(document.querySelector(`.node[data-node-id="${CSS.escape(nodeId)}"]`));

/** Activity is transient; connection truth remains the existing host-owned bindings. */
export function ExternalAgentActivity({
  projectId,
  onLocate,
  children,
}: {
  projectId: string;
  onLocate: (nodeId: string) => unknown;
  children?: ReactNode;
}) {
  const status = useExternalAgentConnectionStatus();
  const [latest, setLatest] = useState<ExternalAgentActivityEvent>();
  const [touched, setTouched] = useState<Record<string, number>>({});
  const [running, setRunning] = useState(false);
  const pending = useRef(new Map<string, number>());
  const windowId = useRef(status?.currentWindowId);
  windowId.current = status?.currentWindowId;
  const t = useDesktopMessage();
  const cursorListeners = useRef(new Set<(event: AgentCursorEvent) => void>());
  const subscribeCursors = useCallback((listener: (event: AgentCursorEvent) => void) => {
    cursorListeners.current.add(listener);
    return () => {
      cursorListeners.current.delete(listener);
    };
  }, []);
  useEffect(() => {
    setLatest(undefined);
    setTouched({});
    setRunning(false);
    pending.current.clear();
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    const unsubscribe = window.studio?.onExternalAgentActivity?.(event => {
      if (event.projectId !== projectId || (windowId.current !== undefined && event.windowId !== windowId.current))
        return;
      setLatest(event);
      for (const listener of cursorListeners.current)
        listener({ bindingId: event.bindingId, clientName: event.clientName, target: event.nodeIds[0] });
      const key = `${event.bindingId}:${event.tool}`;
      const count = pending.current.get(key) ?? 0;
      if (event.phase === 'start') pending.current.set(key, count + 1);
      else if (count > 1) pending.current.set(key, count - 1);
      else pending.current.delete(key);
      setRunning(pending.current.size > 0);
      for (const id of event.nodeIds) {
        clearTimeout(timers.get(id));
        setTouched(previous => ({ ...previous, [id]: Date.now() }));
        timers.set(
          id,
          setTimeout(() => {
            setTouched(previous => {
              const next = { ...previous };
              delete next[id];
              return next;
            });
            timers.delete(id);
          }, 2500),
        );
      }
    });
    return () => {
      unsubscribe?.();
      for (const timer of timers.values()) clearTimeout(timer);
    };
  }, [projectId]);
  const connected = connectedExternalAgents(status).some(binding => binding.projectId === projectId);
  const context = useMemo(() => ({ projectId, connected, touched }), [projectId, connected, touched]);
  const line = useMemo(() => ({ latest, running, onLocate }), [latest, running, onLocate]);
  return (
    <ActivityContext.Provider value={context}>
      <LineContext.Provider value={line}>
        {children}
        <AgentCursors subscribe={subscribeCursors} anchor={nodeAnchor} unnamed={t('externalActivity.name')} />
      </LineContext.Provider>
    </ActivityContext.Provider>
  );
}

/** The latest external Agent step, as the last segment of the canvas view toolbar.
 * Its clock re-renders only this line, not the context consumed by every node. */
export function ExternalAgentActivityLine() {
  const t = useDesktopMessage();
  const locale = useDesktopLanguage()?.locale ?? 'en';
  const { latest, running, onLocate } = useContext(LineContext);
  useNow(1000);
  const elapsed = latest ? Math.max(0, Date.now() - Date.parse(latest.at)) : 0;
  const visible = latest && (running || elapsed < 60_000);
  return (
    <>
      {visible && (
        <button
          type='button'
          className='external-agent-activity'
          data-fading={(!running && elapsed >= 59_000) || undefined}
          aria-label={t('externalActivity.locate')}
          disabled={!latest.nodeIds[0]}
          onClick={() => {
            if (latest.nodeIds[0]) void onLocate(latest.nodeIds[0]);
          }}
        >
          {running ? (
            <LoaderCircle size={13} className='spin' aria-label={t('externalActivity.running')} />
          ) : (
            <span className='external-agent-activity-dot' aria-hidden='true'>
              ●
            </span>
          )}
          <span>
            {latest.clientName || t('externalActivity.name')} ·{' '}
            {latest.tool === 'canvas_command'
              ? t('externalActivity.editCanvas')
              : latest.tool === 'canvas_batch'
                ? t('externalActivity.batchEdit')
                : toolNameLabel(latest.tool, locale)}{' '}
            · {t('externalActivity.age', { seconds: Math.floor(elapsed / 1000) })}
            {latest.ok === false &&
              ` · ${t(latest.code === 'APPROVAL_DENIED' ? 'externalActivity.denied' : 'externalActivity.incomplete')}`}
          </span>
        </button>
      )}
    </>
  );
}
