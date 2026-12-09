import { useEffect, useInsertionEffect, useMemo, useRef, useState } from "react";
import type { CanvasNode } from "../../../../packages/shared/ipc/types";
import {
  hasPromptReferences,
  normalizePromptDocument,
  promptDocumentFromText,
  promptDocumentText,
  type PromptDocument,
} from "../../../../packages/shared/media/prompt-document";
import type { Dispatch } from "../App";
import {
  getProjectTextDraft,
  registerProjectDraft,
  retainProjectTextDraft,
  releaseProjectTextDraft,
  serializeProjectDraftWrite,
} from "./draft-registry";

type Snapshot = {
  prompt: string | null;
  promptDocument: PromptDocument | null;
};
const snapshot = (node: CanvasNode): Snapshot => ({
  prompt: node.prompt ?? null,
  promptDocument: node.promptDocument
    ? normalizePromptDocument(node.promptDocument)
    : null,
});
const encode = (value: Snapshot) => JSON.stringify(value);
const decode = (value: string) => JSON.parse(value) as Snapshot;

/** Reuse the retained single-flight draft/barrier machinery, with the entire
 * text + typed document as ONE CAS value. Never write these fields separately. */
export function usePromptDraft(
  projectId: string,
  node: CanvasNode,
  dispatch: Dispatch,
) {
  const key = `${node.id}:prompt-document`;
  const state = useMemo(
    () => getProjectTextDraft(projectId, key, encode(snapshot(node))),
    [projectId, key],
  );
  useInsertionEffect(() => retainProjectTextDraft(projectId, key, state), [projectId, key, state]);
  const [version, update] = useState(0);
  const [failed, setFailed] = useState(false);
  const [reloadFailed, setReloadFailed] = useState(false);
  const latest = useRef({ node, dispatch });
  latest.current = { node, dispatch };
  const alive = useRef(true),
    composing = useRef(false);
  const queuedRemote = useRef<string | undefined>(undefined);
  const receive = (remote: string) => {
    // The browser's uncommitted IME text is not yet in TextDraft. Advancing its
    // clean base now would authorize that old DOM to overwrite a newer agent
    // edit when compositionend eventually arrives.
    if (composing.current) queuedRemote.current = remote;
    else state.receive(remote);
  };
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  state.setWriter((writing, base) =>
    serializeProjectDraftWrite(projectId, async () => {
      const current = await window.studio.loadProject();
      if (current.id !== projectId) return false;
      const live = current.nodes.find((item) => item.id === node.id);
      if (!live) {
        state.markConflict();
        return false;
      }
      const remote = encode(snapshot(live));
      if (remote !== base) {
        receive(remote);
        return false;
      }
      const next = decode(writing);
      const saved = await latest.current.dispatch(
        {
          type: "set_node_prompt",
          nodeId: node.id,
          prompt: next.prompt ?? "",
          promptDocument: next.promptDocument,
          expected: decode(base),
        },
        { projectId, revision: current.revision },
      );
      const result =
        saved?.id === projectId &&
        saved.nodes.find((item) => item.id === node.id);
      return Boolean(result && encode(snapshot(result)) === writing);
    }),
  );
  const flush = async () => {
    clearTimeout(timer.current);
    if (composing.current) return false;
    const saved = await state.flush();
    if (alive.current) setFailed(!saved);
    return saved;
  };
  const flushRef = useRef(flush);
  flushRef.current = flush;
  const remote = encode(snapshot(node));
  useEffect(() => receive(remote), [state, remote]);
  useEffect(() => {
    alive.current = true;
    const unsubscribe = state.subscribe(() => update((value) => value + 1));
    const unregister = registerProjectDraft(projectId, key, () =>
      flushRef.current(),
    );
    return () => {
      alive.current = false;
      unsubscribe();
      clearTimeout(timer.current);
      // PromptEditor captures its transient composition DOM in layout cleanup.
      // Once its owner is unmounted there can be no future compositionend; do
      // not retain a permanently-false barrier with an orphaned IME flag.
      composing.current = false;
      if (queuedRemote.current !== undefined) {
        state.receive(queuedRemote.current);
        queuedRemote.current = undefined;
      }
      void flushRef.current().then((saved) => {
        if (saved) {
          unregister();
          releaseProjectTextDraft(projectId, key, state);
        }
      });
    };
  }, [projectId, key, state]);
  const schedule = () => {
    clearTimeout(timer.current);
    if (!composing.current)
      timer.current = setTimeout(() => {
        void flushRef.current();
      }, 350);
  };
  const value = useMemo(
    () => decode(state.value),
    [state, state.value, version],
  );
  return {
    document:
      value.promptDocument ?? promptDocumentFromText(value.prompt ?? ""),
    prompt: value.prompt ?? "",
    storedDocument: value.promptDocument ?? undefined,
    conflict: state.conflict,
    failed,
    reloadFailed,
    change(document: PromptDocument) {
      if (alive.current) setFailed(false);
      if (alive.current) setReloadFailed(false);
      const normalized = normalizePromptDocument(document);
      state.change(
        encode({
          prompt: promptDocumentText(normalized),
          promptDocument: hasPromptReferences(normalized) ? normalized : null,
        }),
      );
      schedule();
    },
    composition(active: boolean) {
      composing.current = active;
      if (!active && queuedRemote.current !== undefined) {
        state.receive(queuedRemote.current);
        queuedRemote.current = undefined;
      }
      schedule();
    },
    flush,
    async reload() {
      clearTimeout(timer.current);
      if (composing.current) return;
      try {
        await state.reload(async () => {
          const current = await window.studio.loadProject();
          if (current.id !== projectId) throw new Error("项目已切换");
          const live = current.nodes.find((item) => item.id === node.id);
          if (!live) throw new Error("节点已移除");
          return encode(snapshot(live));
        });
        if (alive.current) {
          setFailed(false);
          setReloadFailed(false);
        }
      } catch {
        if (alive.current) setReloadFailed(true);
      }
    },
  };
}
