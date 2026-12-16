import { useLayoutEffect, useRef } from "react";
import type { Viewport } from "../../../../packages/shared/ipc/types";
import { registerProjectDraft } from "./draft-registry";
import { FrameUpdate } from "./frame-update";

/** Coalesce native input without losing deltas or deferring a close-time save. */
export function useCanvasViewport(projectId: string, viewport: Viewport, publish: (next: Viewport) => void) {
  const latest = useRef(viewport);
  const source = useRef({ projectId, viewport });
  const callback = useRef(publish);
  callback.current = publish;
  const ownPublications = useRef(new WeakSet<Viewport>());
  const queue = useRef<FrameUpdate<{ projectId: string; viewport: Viewport }>>(undefined);
  if (!queue.current)
    queue.current = new FrameUpdate(value => {
      if (source.current.projectId === value.projectId) {
        ownPublications.current.add(value.viewport);
        callback.current(value.viewport);
      }
    });
  const previous = source.current;
  // Unrelated selection/provider renders must not reset unpainted wheel deltas.
  if (previous.projectId !== projectId) {
    ownPublications.current = new WeakSet();
    queue.current.cancel();
    latest.current = viewport;
  } else if (previous.viewport !== viewport && !ownPublications.current.has(viewport)) {
    // An explicit fit/reset supersedes queued input. A delayed acknowledgement
    // of our *own* paint must not erase newer deltas received in the meantime.
    queue.current.cancel();
    latest.current = viewport;
  }
  source.current = { projectId, viewport };
  useLayoutEffect(() => {
    const unregister = registerProjectDraft(projectId, "canvas:viewport", async () => {
      queue.current!.flush();
      return true;
    });
    return () => {
      queue.current!.cancel();
      unregister();
    };
  }, [projectId]);
  return {
    latest,
    schedule(next: Viewport) {
      latest.current = next;
      queue.current!.schedule({ projectId, viewport: next });
    },
    flush: () => queue.current!.flush(),
  };
}
