import type { Project, CanvasNode } from '../../../../packages/shared/ipc/types';
import { canvasNodeSnapshot } from '../../../../packages/shared/domain/canvas-node-snapshot';
import type { CanvasEditPreparation } from '../../../../packages/shared/domain/canvas-edit-preparation';

type Flush = () => Promise<boolean>;
interface Entry {
  flush: Flush;
  pending?: Promise<boolean>;
}
const projects = new Map<string, Map<string, Entry>>();
const states = new Map<string, Map<string, TextDraft>>();
const owners = new WeakMap<TextDraft, number>();
const writeQueues = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();
const changed = () => {
  for (const listener of listeners) listener();
};

/** Serialize our own read/compare/write pairs within a project, so several dirty
 * fields flushed together do not invalidate each other's revision CAS.
 */
export function serializeProjectDraftWrite<T>(projectId: string, write: () => Promise<T>): Promise<T> {
  const previous = writeQueues.get(projectId) ?? Promise.resolve();
  const result = previous.then(write);
  const settled = result.then(
    () => undefined,
    () => undefined,
  );
  writeQueues.set(projectId, settled);
  void settled.then(() => {
    if (writeQueues.get(projectId) === settled) writeQueues.delete(projectId);
  });
  return result;
}

export function subscribeDraftChanges(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function hasProjectDrafts(projectId: string): boolean {
  return hasProjectDraftsExcept(projectId);
}

function hasProjectDraftsExcept(projectId: string, excluded?: Entry): boolean {
  return (
    [...(states.get(projectId)?.values() ?? [])].some(state => state.dirty || state.pending) ||
    [...(projects.get(projectId)?.values() ?? [])].some(entry => entry !== excluded && Boolean(entry.pending))
  );
}

/** Registration survives an unmounted component until its caller confirms a clean flush.
 * The returned cleanup only removes this registration, not a newer remount's entry.
 */
export function registerProjectDraft(projectId: string, key: string, flush: Flush): () => void {
  let entries = projects.get(projectId);
  if (!entries) projects.set(projectId, (entries = new Map()));
  const entry: Entry = { flush };
  const previous = entries.get(key);
  entries.set(key, entry);
  if (previous?.pending) changed();
  return () => {
    if (entries.get(key) !== entry) return;
    entries.delete(key);
    if (!entries.size) projects.delete(projectId);
    // Merely disconnecting a clean Activity's save callback changes neither
    // dirty text nor pending-save status. Broadcasting here wakes every prompt
    // observer for every hidden node, despite all snapshots being unchanged.
    if (entry.pending) changed();
  };
}

function flushEntry(entry: Entry): Promise<boolean> {
  if (entry.pending) return entry.pending;
  const pending = Promise.resolve()
    .then(entry.flush)
    .then(
      result => result === true,
      () => false,
    );
  entry.pending = pending;
  changed();
  void pending.finally(() => {
    if (entry.pending === pending) entry.pending = undefined;
    changed();
  });
  return pending;
}

/** A timeout blocks switching; it does not pretend to cancel a native write.
 * Future calls still join the original operation, never submit duplicate writes.
 */
export async function flushProjectDrafts(projectId: string, timeoutMs = 30_000): Promise<boolean> {
  return (await flushProjectDraftEntries(projectId, timeoutMs)) === 'ready';
}

/** Agent writes need to distinguish a still-running save from a rejected draft.
 * Keep joining pending entries so retrying preparation never duplicates a save. */
export async function prepareProjectDraftsForAgentWrite(
  projectId: string,
  annotationOperationId?: string,
  timeoutMs = 12_000,
): Promise<CanvasEditPreparation> {
  if (annotationOperationId && !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,159}$/.test(annotationOperationId)) return 'drafts';
  const excluded = annotationOperationId
    ? projects.get(projectId)?.get('image-editor-apply:' + annotationOperationId)
    : undefined;
  return flushProjectDraftEntries(projectId, timeoutMs, excluded);
}

/** Main supplies this identity only for the native annotation write that owns
 * this barrier. Navigation and every other write retain the full barrier. */
export async function flushProjectDraftsForAnnotationSave(
  projectId: string,
  operationId: string,
  timeoutMs = 12_000,
): Promise<boolean> {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,159}$/.test(operationId)) return false;
  const excluded = projects.get(projectId)?.get('image-editor-apply:' + operationId);
  // Other windows receive the preparation request too. With no matching owner
  // they receive no exemption and must flush every draft normally.
  return (await flushProjectDraftEntries(projectId, timeoutMs, excluded)) === 'ready';
}

/** Reference picking must retain its own explicit-Finish element draft. Only
 * this exact registration is excluded; text states and every other editor/native
 * operation retain the normal save barrier. A replacement registration under the
 * same key is a different owner and is not excluded while awaiting another save.
 */
export async function flushProjectDraftsForElementPicker(
  projectId: string,
  elementId: string,
  timeoutMs = 30_000,
): Promise<boolean> {
  if (
    !/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,159}$/.test(elementId) ||
    ['constructor', 'prototype', '__proto__'].includes(elementId)
  )
    return false;
  const excluded = projects.get(projectId)?.get('element-editor:' + elementId);
  if (!excluded) return false;
  return (await flushProjectDraftEntries(projectId, timeoutMs, excluded)) === 'ready';
}

async function flushProjectDraftEntries(
  projectId: string,
  timeoutMs: number,
  excluded?: Entry,
): Promise<CanvasEditPreparation> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > 30_000) return 'drafts';
  const observed = new Set<Entry>();
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const entries = [...(projects.get(projectId)?.values() ?? [])].filter(
      entry => entry !== excluded && !observed.has(entry),
    );
    if (!entries.length) return hasProjectDraftsExcept(projectId, excluded) ? 'drafts' : 'ready';
    entries.forEach(entry => observed.add(entry));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const complete = Promise.all(entries.map(flushEntry)).then((results): CanvasEditPreparation =>
      results.every(Boolean) ? 'ready' : 'drafts',
    );
    const result = await Promise.race([
      complete,
      new Promise<CanvasEditPreparation>(resolve => {
        timer = setTimeout(() => resolve('busy'), Math.max(1, deadline - Date.now()));
      }),
    ]);
    clearTimeout(timer);
    if (result !== 'ready') return result;
    if (Date.now() >= deadline) return 'busy';
    // Include drafts mounted while another save was in flight.
  }
}

/** Retained state is scoped by project and node field. A failed unmount can remount
 * the same object with its unsaved text intact, rather than silently replacing it.
 */
export class TextDraft {
  value: string;

  base: string;

  remote: string;

  dirty = false;

  conflict = false;

  private flight?: Promise<boolean>;

  private writer: (value: string, base: string) => Promise<boolean> = async () => false;

  private subscribers = new Set<() => void>();

  private writing?: string;

  private editVersion = 0;

  private reloadVersion = 0;

  constructor(initial: string) {
    this.value = this.base = this.remote = initial;
  }

  get pending(): boolean {
    return Boolean(this.flight);
  }

  subscribe(listener: () => void): () => void {
    this.subscribers.add(listener);
    return () => {
      this.subscribers.delete(listener);
    };
  }

  private emit() {
    for (const listener of this.subscribers) listener();
    changed();
  }

  setWriter(writer: (value: string, base: string) => Promise<boolean>): void {
    this.writer = writer;
  }

  change(value: string): void {
    this.editVersion++;
    this.value = value;
    this.dirty = value !== this.base || (this.writing !== undefined && value !== this.writing);
    if (!this.dirty) this.conflict = false;
    this.emit();
  }

  /** Recovery reads can finish after a keystroke or another window's save. */
  restore(base: string, value: string): void {
    if (this.dirty || this.pending || this.editVersion || this.remote === value) return;
    this.base = base;
    this.value = value;
    this.dirty = value !== base;
    this.conflict = this.dirty && base !== this.remote;
    this.emit();
  }

  markConflict(): void {
    this.conflict = true;
    this.emit();
  }

  receive(remote: string): void {
    if (remote === this.remote) return;
    this.remote = remote;
    if (remote === this.writing) {
      this.base = remote;
      this.dirty = this.value !== remote;
      this.conflict = false;
    } else if (!this.dirty) {
      this.value = this.base = remote;
      this.conflict = false;
    } else this.conflict = remote !== this.base;
    this.emit();
  }

  flush(): Promise<boolean> {
    if (this.flight) return this.flight;
    if (!this.dirty) return Promise.resolve(true);
    const operation = Promise.resolve().then(async () => {
      while (this.dirty) {
        if (this.conflict || this.remote !== this.base) {
          this.conflict = true;
          this.emit();
          return false;
        }
        const writing = this.value;
        const base = this.base;
        this.writing = writing;
        let saved = false;
        try {
          saved = await this.writer(writing, base);
        } catch {
          /* Keep the draft available for retry. */
        }
        this.writing = undefined;
        if (!saved) {
          this.emit();
          return false;
        }
        if (this.remote !== base && this.remote !== writing) {
          if (this.dirty) this.conflict = true;
          this.emit();
          return !this.dirty;
        }
        this.base = this.remote = writing;
        this.dirty = this.value !== writing;
        this.conflict = false;
        this.emit();
        // If the user typed while the native save was pending, persist that newer
        // text before resolving the switch barrier rather than resolving early.
      }
      return true;
    });
    this.flight = operation;
    this.emit();
    void operation.finally(() => {
      if (this.flight === operation) this.flight = undefined;
      this.emit();
    });
    return operation;
  }

  async reload(remote: () => string | Promise<string>): Promise<void> {
    // Explicit discard never races a still-running save of the old draft.
    const request = ++this.reloadVersion;
    const editVersion = this.editVersion;
    if (this.flight) await this.flight;
    const latest = await remote();
    // A slow native read cannot discard typing made after the reload click, or
    // overwrite a newer reload that returned first.
    if (request !== this.reloadVersion || editVersion !== this.editVersion) return;
    this.value = this.base = this.remote = latest;
    this.dirty = false;
    this.conflict = false;
    this.emit();
  }
}

export function getProjectTextDraft(projectId: string, key: string, initial: string): TextDraft {
  let entries = states.get(projectId);
  if (!entries) states.set(projectId, (entries = new Map()));
  let state = entries.get(key);
  if (!state) entries.set(key, (state = new TextDraft(initial)));
  return state;
}

/** Read without registering a second writer or creating an editor draft. */
export function peekProjectTextDraft(projectId: string, key: string): TextDraft | undefined {
  return states.get(projectId)?.get(key);
}

/** An Activity disconnects ordinary effects while retaining the editor's hook
 * state. Keep its cached draft until the owner's actual deletion so reveal and
 * save/status readers continue to observe the same object. Acquire in an
 * insertion effect, whose lifetime is not disconnected by Activity hiding. */
export function retainProjectTextDraft(projectId: string, key: string, state: TextDraft): () => void {
  owners.set(state, (owners.get(state) ?? 0) + 1);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const remaining = (owners.get(state) ?? 1) - 1;
    if (remaining) owners.set(state, remaining);
    else owners.delete(state);
    releaseProjectTextDraft(projectId, key, state);
  };
}

export function releaseProjectTextDraft(projectId: string, key: string, state: TextDraft): void {
  if (owners.has(state)) return;
  if (projects.get(projectId)?.has(key)) return;
  const entries = states.get(projectId);
  if (state.dirty || state.pending || entries?.get(key) !== state) return;
  entries.delete(key);
  if (!entries.size) states.delete(projectId);
  changed();
}

// Keep revision for older desktop hosts. Current hosts can admit an unrelated
// document edit that arrived between the renderer's read and the queued CAS.
export async function draftTarget(project: Project, node: CanvasNode) {
  if (!globalThis.crypto?.subtle) return { projectId: project.id, revision: project.revision };
  const bytes = new TextEncoder().encode(JSON.stringify(canvasNodeSnapshot(project, node)));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const version = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, '0')).join('');
  return { projectId: project.id, revision: project.revision, nodeVersion: { nodeId: node.id, version } };
}
