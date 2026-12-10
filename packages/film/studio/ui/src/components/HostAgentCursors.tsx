import { useCallback } from 'react';
/* OpenKino's own cursor overlay (the canvas shows the same one): one implementation, anchored here on timeline clips. */
import { AgentCursors, restingPoint, type AgentCursorEvent } from '../../../../../../apps/desktop/renderer/agent-chat/AgentCursors';
import type { StudioHost } from '../lib/host';
import { useT } from '../i18n';

const TIMELINE = 'timeline';
/** A clip's cursor rests on the clip as the timeline draws it; a call that names no drawn clip points at the timeline. */
const anchor = (target: string) => restingPoint(
  (target === TIMELINE ? null : document.querySelector(`[data-clip-id="${CSS.escape(target)}"]`)) ?? document.querySelector('[data-timeline]'),
);

/** The host app's outside Agents, each a named cursor that flies to the clip its latest call works on. */
export function HostAgentCursors({ activity }: { activity: NonNullable<StudioHost['agentActivity']> }) {
  const t = useT();
  const subscribe = useCallback((listener: (event: AgentCursorEvent) => void) => activity.subscribe(({ bindingId, clientName, clipIds }) =>
    listener({ bindingId, clientName, target: clipIds[0] ?? TIMELINE })), [activity]);
  return <AgentCursors subscribe={subscribe} anchor={anchor} unnamed={t('agentCursor.unnamed')} />;
}
