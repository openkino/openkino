import { createContext, useEffect, useMemo, useReducer, useState } from 'react';
import type { AgentChatState } from '../../../../packages/shared/ipc/agent-chat-contract';
import type { ReferenceAccess } from '../../../../packages/shared/ipc/agent-submission';
import type { Project } from '../../../../packages/shared/ipc/types';

const empty = new Set<string>();
export const ReferenceAccessContext = createContext({
  pending: false,
  denied: empty,
  refresh: () => {},
});

/** One view per mounted chat, shared by the editor, history and their portals.
 * Never join a new canvas version to an earlier per-node access decision. */
export function useReferenceAccess(
  { id: projectId, revision }: Project,
  { chatScope: scope, sessionId: chatId }: AgentChatState,
) {
  const [generation, refresh] = useReducer(n => n + 1, 0);
  const [snapshot, setSnapshot] = useState<ReferenceAccess & { generation: number }>();
  const current = snapshot?.scope === scope && snapshot?.generation === generation ? snapshot : undefined;
  // Hosts without a per-node predicate grant access at project scope. They
  // don't need a round trip on every viewport edit.
  const version = current?.projectWide ? undefined : revision;
  const valid = current && (current.projectWide || current.revision === version) ? current : undefined;

  useEffect(() => {
    if (!scope || valid) return;
    let active = true;
    void window.studio.agentInvoke!({ method: 'submission', intent: 'referenceAccess', projectId, chatId, scope })
      .then(result => {
        const view = result as ReferenceAccess | undefined;
        if (active && view?.scope === scope && (view.projectWide || view.revision === version))
          setSnapshot({ ...view, generation });
      })
      .catch(() => {
        // Keep just the historical label until we can verify this scope again.
      });
    return () => {
      active = false;
    };
  }, [scope, projectId, chatId, version, generation, valid]);

  return useMemo(
    () => ({
      pending: !!scope && !valid,
      denied: valid ? new Set(valid.denied) : empty,
      refresh,
    }),
    [scope, valid],
  );
}
