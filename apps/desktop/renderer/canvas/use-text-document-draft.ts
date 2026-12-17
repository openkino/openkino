import { useEffect, useInsertionEffect, useMemo, useRef, useState } from 'react';
import type { CanvasNode } from '../../../../packages/shared/ipc/types';
import { assertNoteWritable } from '../../../../packages/shared/domain/sticky-notes';
import type { Dispatch } from '../App';
import {
  type TextDraft,
  draftTarget,
  getProjectTextDraft,
  registerProjectDraft,
  releaseProjectTextDraft,
  retainProjectTextDraft,
  serializeProjectDraftWrite,
} from './draft-registry';

type Snapshot = { text: string; textFormat?: CanvasNode['textFormat'] };
const snapshot = (node: CanvasNode): Snapshot => ({
  text: node.text ?? '',
  ...(node.textFormat ? { textFormat: node.textFormat } : {}),
});
const encode = (value: Snapshot) => JSON.stringify(value);
const decode = (value: string) => JSON.parse(value) as Snapshot;

// Acknowledged recovery copies are separate from document edits. Keep the
// CAS token and write order with the retained draft across React remounts.
class Recovery {
  private id: string | null = null;

  private queue: Promise<void> = Promise.resolve();

  private failed = false;

  constructor(
    private projectId: string,
    private nodeId: string,
    private state: TextDraft,
  ) {}

  private send(action: () => Promise<void>, fail: () => void) {
    this.queue = this.queue.then(action).then(
      () => {
        this.failed = false;
      },
      () => {
        this.failed = true;
        fail();
      },
    );
    return this.queue;
  }

  private async discard() {
    if (!this.id) return;
    await window.studio.textDraft?.({
      projectId: this.projectId,
      nodeId: this.nodeId,
      action: 'discard',
      expectedId: this.id,
    });
    this.id = null;
  }

  restore(fail: () => void) {
    return this.send(async () => {
      const saved = await window.studio.textDraft?.({ action: 'read', projectId: this.projectId, nodeId: this.nodeId });
      if (!saved) return;
      if (saved.id !== this.id && this.state.dirty && encode(saved.value) !== this.state.value) {
        this.state.markConflict();
        throw Error('Another window has a different draft.');
      }
      this.id = saved.id;
      if (!this.state.dirty && encode(saved.value) === this.state.remote) {
        await this.discard();
        return;
      }
      this.state.restore(encode(saved.base), encode(saved.value));
    }, fail);
  }

  checkpoint(fail: () => void) {
    const { base, value, dirty } = this.state;
    return this.send(async () => {
      if (!dirty) return this.discard();
      const saved = await window.studio.textDraft?.({
        projectId: this.projectId,
        nodeId: this.nodeId,
        action: 'save',
        expectedId: this.id,
        draft: { base: decode(base), value: decode(value) },
      });
      if (!saved) throw Error('Draft save was not confirmed');
      this.id = saved.id;
    }, fail);
  }

  async ready() {
    await this.queue;
    return !this.failed;
  }
}
const recoveries = new WeakMap<TextDraft, Recovery>();

function recoveryFor(projectId: string, node: CanvasNode, state: TextDraft) {
  if (node.kind !== 'text' || !window.studio.textDraft) return;
  let recovery = recoveries.get(state);
  if (!recovery) {
    recovery = new Recovery(projectId, node.id, state);
    recoveries.set(state, recovery);
  }
  return recovery;
}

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
  const recovery = recoveryFor(projectId, node, state);
  const fail = () => {
    if (alive.current) setFailed(true);
  };
  state.setWriter((writing, base) =>
    serializeProjectDraftWrite(projectId, async () => {
      if (recovery && !(await recovery.ready())) return false;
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
        { type: 'patch_node', id: node.id, patch: next },
        await draftTarget(current, live),
      );
      const result = saved?.id === projectId && saved.nodes.find(item => item.id === node.id);
      return Boolean(result && encode(snapshot(result)) === writing);
    }),
  );
  const flush = async () => {
    clearTimeout(timer.current);
    if (composing.current) return false;
    if (recovery && state.dirty && !(await recovery.ready())) await recovery.checkpoint(fail);
    const dirty = state.dirty;
    const saved = await state.flush();
    if (dirty && saved && recovery && !state.dirty) await recovery.checkpoint(fail);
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
    void recovery?.restore(fail);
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
  }, [projectId, key, state, recovery]);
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
    void recovery?.checkpoint(fail);
    schedule();
  };
  const value = useMemo(() => decode(state.value), [state, state.value, version]);
  return {
    value: value.text,
    format: value.textFormat ?? 'plain',
    conflict: state.conflict,
    failed,
    reloadFailed,
    change: (text: string) => change({ text }),
    changeFormat: (textFormat: NonNullable<CanvasNode['textFormat']>) => change({ textFormat }),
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
          if (current.id !== projectId) throw Error('项目已切换');
          const live = current.nodes.find(item => item.id === node.id);
          if (!live) throw Error('节点已移除');
          return encode(snapshot(live));
        });
        if (!state.dirty) await recovery?.checkpoint(fail);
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
