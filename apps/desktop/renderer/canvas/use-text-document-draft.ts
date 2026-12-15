import { useEffect, useInsertionEffect, useMemo, useRef, useState } from "react";
import type { CanvasNode } from "../../../../packages/shared/ipc/types";
import { assertNoteWritable } from "../../../../packages/shared/domain/sticky-notes";
import type { Dispatch } from "../App";
import {
  getProjectTextDraft,
  registerProjectDraft,
  releaseProjectTextDraft,
  retainProjectTextDraft,
  serializeProjectDraftWrite,
} from "./draft-registry";

type Snapshot = { text: string; textFormat?: CanvasNode["textFormat"] };
const snapshot = (node: CanvasNode): Snapshot => ({
  text: node.text ?? "",
  ...(node.textFormat ? { textFormat: node.textFormat } : {}),
});
const encode = (value: Snapshot) => JSON.stringify(value);
const decode = (value: string) => JSON.parse(value) as Snapshot;

/** Body and interpretation are one retained draft and one revision-checked command.
 * Appearance is deliberately separate, so a theme change cannot overwrite typing. */
export function useTextDocumentDraft(projectId: string, node: CanvasNode, dispatch: Dispatch) {
  const key = `${node.id}:text-document`;
  const state = useMemo(() => getProjectTextDraft(projectId, key, encode(snapshot(node))), [projectId, key]);
  useInsertionEffect(() => retainProjectTextDraft(projectId, key, state), [projectId, key, state]);
  const [version, update] = useState(0),
    [failed, setFailed] = useState(false),
    [reloadFailed, setReloadFailed] = useState(false);
  const latest = useRef({ node, dispatch });
  latest.current = { node, dispatch };
  const alive = useRef(true),
    composing = useRef(false),
    queuedRemote = useRef<string | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const receive = (remote: string) => {
    if (composing.current) queuedRemote.current = remote;
    else state.receive(remote);
  };
  state.setWriter((writing, base) =>
    serializeProjectDraftWrite(projectId, async () => {
      const current = await window.studio.loadProject();
      if (current.id !== projectId) return false;
      const live = current.nodes.find(item => item.id === node.id);
      if (!live) {
        state.markConflict();
        return false;
      }
      assertNoteWritable(current, node.id);
      const remote = encode(snapshot(live));
      if (remote !== base) {
        receive(remote);
        return false;
      }
      const next = decode(writing);
      const saved = await latest.current.dispatch(
        { type: "patch_node", id: node.id, patch: next },
        { projectId, revision: current.revision },
      );
      const result = saved?.id === projectId && saved.nodes.find(item => item.id === node.id);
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
  const remote = useMemo(() => encode(snapshot(node)), [node.text, node.textFormat]);
  useEffect(() => receive(remote), [state, remote]);
  useEffect(() => {
    alive.current = true;
    const unsubscribe = state.subscribe(() => update(value => value + 1));
    const unregister = registerProjectDraft(projectId, key, () => flushRef.current());
    return () => {
      alive.current = false;
      unsubscribe();
      clearTimeout(timer.current);
      composing.current = false;
      if (queuedRemote.current !== undefined) {
        state.receive(queuedRemote.current);
        queuedRemote.current = undefined;
      }
      void flushRef.current().then(saved => {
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
  const change = (patch: Partial<Snapshot>) => {
    if (alive.current) {
      setFailed(false);
      setReloadFailed(false);
    }
    state.change(encode({ ...decode(state.value), ...patch }));
    schedule();
  };
  const value = useMemo(() => decode(state.value), [state, state.value, version]);
  return {
    value: value.text,
    format: value.textFormat ?? "plain",
    conflict: state.conflict,
    failed,
    reloadFailed,
    change: (text: string) => change({ text }),
    changeFormat: (textFormat: NonNullable<CanvasNode["textFormat"]>) => change({ textFormat }),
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
          if (current.id !== projectId) throw Error("项目已切换");
          const live = current.nodes.find(item => item.id === node.id);
          if (!live) throw Error("节点已移除");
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
