import { randomUUID } from 'node:crypto';
import type { ProjectStore } from './storage';
import type { Project, TaskStatus } from '../../../../packages/shared/ipc/types';
import type {
  CanvasTaskEvent,
  CanvasWaitEventsArgs,
  CanvasWaitEventsResult,
} from '../../../../packages/shared/domain/canvas-events';
import { canvasNodeLink } from '../../../../packages/shared/domain/canvas-link';

/** Process-local receipts only. Observe the shared post-persistence commit point,
 * so every provider and GUI/Agent submission follows the same event contract. */
export class CanvasTaskEvents {
  readonly streamId = randomUUID();

  private readonly events: CanvasTaskEvent[] = [];

  private readonly projects = new Map<
    string,
    { seq: number; evictedThrough: number; statuses: Map<string, TaskStatus> }
  >();

  private readonly listeners = new Set<() => void>();

  private readonly lifetime = new AbortController();

  private readonly unsubscribe: () => void;

  constructor(store: ProjectStore) {
    // Existing terminal tasks are snapshots, never new completion notifications.
    for (const { id } of store.list()) this.seed(store.snapshot(id) as Project);
    this.unsubscribe = store.subscribeCommitted(project => this.committed(project));
  }

  private seed(project: Project) {
    const state = { seq: 0, evictedThrough: 0, statuses: new Map(project.tasks.map(t => [t.id, t.status])) };
    this.projects.set(project.id, state);
    return state;
  }

  private committed(project: Project) {
    const state = this.projects.get(project.id) ?? this.seed({ ...project, tasks: [] });
    for (const task of project.tasks) {
      const previous = state.statuses.get(task.id);
      if (previous === task.status || !['succeeded', 'failed', 'cancelled', 'interrupted'].includes(task.status))
        continue;
      const status = task.status as CanvasTaskEvent['status'];
      this.events.push({
        seq: ++state.seq,
        projectId: project.id,
        type: `task.${status}`,
        taskId: task.id,
        nodeId: task.nodeId,
        nodeTitle: project.nodes.find(n => n.id === task.nodeId)?.title,
        kind: task.kind,
        status,
        resultAssetIds: [...task.resultAssetIds],
        ...(task.resultNodeIds ? { resultNodeIds: [...task.resultNodeIds] } : {}),
        ...(task.error ? { error: task.error } : {}),
        at: task.updatedAt,
        deepLink: canvasNodeLink(project.id, task.resultNodeId ?? task.nodeId),
      });
      // A single global cap bounds memory even when many projects are open.
      if (this.events.length > 500) {
        const evicted = this.events.shift()!;
        this.projects.get(evicted.projectId)!.evictedThrough = evicted.seq;
      }
    }
    // Copy primitive status values: callers may reuse/mutate task objects later.
    state.statuses = new Map(project.tasks.map(t => [t.id, t.status]));
    for (const listener of this.listeners) listener();
  }

  async wait(
    projectId: string,
    args: CanvasWaitEventsArgs,
    signal: AbortSignal,
    validate: () => void,
  ): Promise<CanvasWaitEventsResult> {
    const combined = AbortSignal.any([signal, this.lifetime.signal]);
    const initial = this.projects.get(projectId)?.seq ?? 0;
    const afterSeq = args.afterSeq ?? initial;
    const read = (timedOut: boolean): CanvasWaitEventsResult => {
      const state = this.projects.get(projectId);
      const nextSeq = state?.seq ?? 0;
      return {
        projectId,
        streamId: this.streamId,
        events: this.events
          .filter(
            e =>
              e.projectId === projectId &&
              e.seq > afterSeq &&
              (!args.types || args.types.includes(e.type)) &&
              (!args.taskIds || args.taskIds.includes(e.taskId)),
          )
          .map(e => structuredClone(e)),
        lastSeq: nextSeq,
        oldestSeq: (state?.evictedThrough ?? 0) + 1,
        historyLost: afterSeq < (state?.evictedThrough ?? 0) || afterSeq > nextSeq,
        timedOut,
      };
    };
    combined.throwIfAborted();
    validate();
    const available = read(false);
    if (available.events.length || available.historyLost || !args.waitMs) return available;
    return new Promise((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        clearInterval(checkTimer);
        this.listeners.delete(check);
        combined.removeEventListener('abort', abort);
      };
      const check = (timedOut = false) => {
        try {
          combined.throwIfAborted();
          validate();
          const result = read(timedOut);
          if (result.events.length || result.historyLost || timedOut) {
            cleanup();
            resolve(result);
          }
        } catch (error) {
          cleanup();
          reject(error);
        }
      };
      const abort = () => {
        cleanup();
        reject(combined.reason);
      };
      this.listeners.add(check);
      combined.addEventListener('abort', abort, { once: true });
      const timer = setTimeout(() => check(true), args.waitMs);
      // Window navigation invalidates a binding even without a task commit.
      const checkTimer = setInterval(() => check(), 250);
      check();
    });
  }

  dispose() {
    this.unsubscribe();
    this.lifetime.abort();
    this.listeners.clear();
  }
}
