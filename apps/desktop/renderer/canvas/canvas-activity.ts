import type { GenerationTask } from '../../../../packages/shared/ipc/types';

export const CANVAS_REVEAL_BATCH = 12;

/** Preview one reveal batch without changing the last committed visibility. */
export function nextCanvasReveal(
  previous: ReadonlySet<string>,
  visibleIds: readonly string[],
  forcedIds: ReadonlySet<string>,
  batch: number,
  retainedImages: ReadonlySet<string> = new Set(),
): { revealed: ReadonlySet<string>; pending: readonly string[] } {
  const visible = new Set(visibleIds);
  const revealed = new Set([...previous].filter(id => visible.has(id)));
  for (const id of visible) if (forcedIds.has(id)) revealed.add(id);
  const waiting = [...visible].filter(id => !revealed.has(id));
  const capacity = Math.max(0, Math.floor(batch));
  // Retained image DOM and decoded covers need only Activity reactivation.
  // Keep cold/media-heavy entries at 12; allow at most 24 warm images per frame.
  let budget = capacity * 2;
  let count = 0;
  for (const id of waiting) {
    const cost = retainedImages.has(id) ? 1 : 2;
    if (cost > budget) break;
    revealed.add(id);
    budget -= cost;
    count++;
  }
  return {
    revealed: revealed.size === previous.size && [...revealed].every(id => previous.has(id)) ? previous : revealed,
    pending: waiting.slice(count),
  };
}

export interface CanvasActivityRetentionState {
  /** Stable React sibling order; visibility changes must not move retained DOM. */
  ids: readonly string[];
  /** Oldest to newest visibility, independently of React sibling order. */
  recentlyVisibleIds: readonly string[];
}

function sameIds(left: readonly string[], right: readonly string[]) {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

/** Pure preview of the next cache. Commit it after rendering, scoped to the project. */
export function retainCanvasActivity(
  previous: CanvasActivityRetentionState,
  visible: readonly string[],
  available: ReadonlySet<string>,
  limit = 512,
): CanvasActivityRetentionState {
  const visibleIds = new Set(visible.filter(id => available.has(id)));
  const retainedIds = new Set(previous.ids.filter(id => available.has(id)));
  for (const id of visibleIds) retainedIds.add(id);

  // Fill missing recency entries defensively, then mark this viewport most recent.
  const recentIds = new Set(previous.recentlyVisibleIds.filter(id => retainedIds.has(id) && !visibleIds.has(id)));
  for (const id of retainedIds) if (!visibleIds.has(id)) recentIds.add(id);
  for (const id of visibleIds) recentIds.add(id);

  const capacity = Math.max(Number.isNaN(limit) ? 512 : Math.max(0, Math.floor(limit)), visibleIds.size);
  for (const id of recentIds) {
    if (retainedIds.size <= capacity) break;
    if (!visibleIds.has(id)) retainedIds.delete(id);
  }

  const ids = [...retainedIds];
  const recentlyVisibleIds = [...recentIds].filter(id => retainedIds.has(id));
  return sameIds(previous.ids, ids) && sameIds(previous.recentlyVisibleIds, recentlyVisibleIds)
    ? previous
    : {
        ids: sameIds(previous.ids, ids) ? previous.ids : ids,
        recentlyVisibleIds: sameIds(previous.recentlyVisibleIds, recentlyVisibleIds)
          ? previous.recentlyVisibleIds
          : recentlyVisibleIds,
      };
}

/**
 * Stable-order bounded retention when no separate visibility history is available.
 * Stateful callers should use retainCanvasActivity for true least-recently-visible eviction.
 */
export function retainedCanvasNodeIds(
  previous: readonly string[],
  visible: readonly string[],
  available: ReadonlySet<string>,
  limit = 512,
): string[] {
  return [...retainCanvasActivity({ ids: previous, recentlyVisibleIds: previous }, visible, available, limit).ids];
}

/** Match the last task in project order, including only the first batch result. */
export function latestCanvasTasks(tasks: readonly GenerationTask[]): Map<string, GenerationTask> {
  const latest = new Map<string, GenerationTask>();
  for (const task of tasks) {
    latest.set(task.resultNodeId ?? task.nodeId, task);
    const firstResultId = task.resultNodeIds?.[0];
    if (firstResultId !== undefined) latest.set(firstResultId, task);
  }
  return latest;
}
