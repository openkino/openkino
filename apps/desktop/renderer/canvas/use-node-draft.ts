import { useEffect, useInsertionEffect, useMemo, useRef, useState } from "react";
import type { CanvasNode } from "../../../../packages/shared/ipc/types";
import type { Dispatch } from "../App";
import { kindLabels } from "./ui";
import {
  getProjectTextDraft,
  registerProjectDraft,
  retainProjectTextDraft,
  releaseProjectTextDraft,
  serializeProjectDraftWrite,
} from "./draft-registry";

/** Debounced drafts survive selection/unmount; concurrent external edits are never silently overwritten. */
export function useNodeDraft(
  projectId: string,
  node: CanvasNode,
  field: "text" | "prompt" | "title",
  dispatch: Dispatch,
) {
  const key = `${node.id}:${field}`;
  const state = useMemo(
    () => getProjectTextDraft(projectId, key, node[field] ?? ""),
    [projectId, key],
  );
  useInsertionEffect(() => retainProjectTextDraft(projectId, key, state), [projectId, key, state]);
  const [value, setValue] = useState(state.value),
    [conflict, setConflict] = useState(state.conflict),
    [failed, setFailed] = useState(false),
    [reloadFailed, setReloadFailed] = useState(false);
  const alive = useRef(true);
  const latest = useRef({ node, dispatch });
  latest.current = { node, dispatch };
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  state.setWriter((writing, base) =>
    serializeProjectDraftWrite(projectId, async () => {
      // Re-read on every attempt, including retries of unmounted drafts. The
      // revision CAS closes the gap between this read and the native write.
      const current = await window.studio.loadProject();
      if (current.id !== projectId) return false;
      const live = current.nodes.find((item) => item.id === node.id);
      if (!live) {
        state.markConflict();
        return false;
      }
      const remote = live[field] ?? "";
      if (remote !== base) {
        state.receive(remote);
        return false;
      }
      const saved = await latest.current.dispatch(
        {
          type: "patch_node",
          id: node.id,
          patch: { [field]: writing },
        },
        { projectId, revision: current.revision },
      );
      return Boolean(
        saved &&
        saved.id === projectId &&
        saved.nodes.find((item) => item.id === node.id)?.[field] === writing,
      );
    }),
  );
  const flush = async (): Promise<boolean> => {
    clearTimeout(timer.current);
    if (field === "title" && state.dirty)
      state.change(state.value.trim() || kindLabels[node.kind]);
    const saved = await state.flush();
    if (alive.current) setFailed(!saved);
    return saved;
  };
  const flushRef = useRef(flush);
  flushRef.current = flush;
  useEffect(() => {
    state.receive(node[field] ?? "");
  }, [node[field], field, state]);
  useEffect(() => {
    alive.current = true;
    const sync = () => {
      setValue(state.value);
      setConflict(state.conflict);
    };
    const unsubscribe = state.subscribe(sync);
    sync();
    const unregister = registerProjectDraft(projectId, key, () =>
      flushRef.current(),
    );
    return () => {
      alive.current = false;
      unsubscribe();
      clearTimeout(timer.current);
      void flushRef.current().then((saved) => {
        if (saved) {
          unregister();
          releaseProjectTextDraft(projectId, key, state);
        }
        // Failed drafts remain registered and cached. Remounting this node
        // recovers its text; project switches remain blocked until resolved.
      });
    };
  }, [projectId, key, state]);
  const change = (next: string) => {
    setFailed(false);
    setReloadFailed(false);
    state.change(next);
    clearTimeout(timer.current);
    // Preserve title's blur/explicit-save interaction; text and prompts remain debounced.
    if (field !== "title")
      timer.current = setTimeout(() => {
        void flushRef.current();
      }, 350);
  };
  const reload = async () => {
    clearTimeout(timer.current);
    try {
      await state.reload(async () => {
        const current = await window.studio.loadProject();
        if (current.id !== projectId) throw new Error("项目已切换");
        const live = current.nodes.find((item) => item.id === node.id);
        if (!live) throw new Error("节点已移除");
        return live[field] ?? "";
      });
      if (alive.current) {
        setFailed(false);
        setReloadFailed(false);
      }
    } catch {
      if (alive.current) setReloadFailed(true);
    }
  };
  return { value, change, flush, conflict, failed, reloadFailed, reload };
}
