import { useCallback, useMemo, useReducer } from 'react';
import type { CanvasNode, GenerationTask, Project } from '../../../../packages/shared/ipc/types';

const resultKey = (task: GenerationTask, node: CanvasNode) =>
  JSON.stringify([task.id, node.id, node.assetId ?? 'text']);
export function currentResult(task: GenerationTask, node: CanvasNode) {
  if (task.status !== 'succeeded') return false;
  const ids = task.resultNodeIds?.length ? task.resultNodeIds : [task.resultNodeId ?? task.nodeId];
  const index = ids.indexOf(node.id);
  if (index < 0) return false;
  if (task.kind === 'text')
    return node.kind === 'text' && (task.resultText === undefined || node.text === task.resultText);
  return Boolean(
    node.assetId &&
    (task.resultNodeIds?.length
      ? task.resultAssetIds[index] === node.assetId
      : task.resultAssetIds.includes(node.assetId)),
  );
}

export function unreadResultTasks(project: Project, node: CanvasNode, seen: Set<string>) {
  const members = node.kind === 'stack' ? project.nodes.filter(n => n.stackId === node.id) : [node];
  return project.tasks.filter(
    task =>
      !seen.has(task.id) && members.some(member => currentResult(task, member) && !seen.has(resultKey(task, member))),
  );
}
// Read receipts for a notification and for inspecting individual assets are
// independent. A completed fan-out emits one summary, regardless of reply order.
export function pendingResultBatch(project: Pick<Project, 'nodes' | 'tasks'>, seen: Set<string>) {
  const latest = new Map<string, GenerationTask>();
  for (const task of project.tasks) latest.set(task.resultNodeId ?? task.nodeId, task);
  const groups = new Map<string, GenerationTask[]>();
  const nodes = new Map(project.nodes.map(n => [n.id, n]));
  for (const task of project.tasks) {
    const batch = task.batchSlot?.batchId ?? task.id;
    if (seen.has(task.id) || seen.has('notice:' + batch)) continue;
    if (!groups.has(batch)) groups.set(batch, []);
    groups.get(batch)!.push(task);
  }
  for (const [id, group] of groups) {
    const count = group[0].batchSlot?.count ?? 1;
    if (
      group.length !== count ||
      group.some(t => t.jobPhase !== 'submit_unknown' && ['queued', 'running'].includes(t.status))
    )
      continue;
    const ids: string[] = [],
      failed: number[] = [];
    let success = 0,
      unknown = 0;
    group.sort((a, b) => (a.batchSlot?.ordinal ?? 1) - (b.batchSlot?.ordinal ?? 1));
    for (const task of group) {
      const target = task.resultNodeId ?? task.nodeId;
      const node = nodes.get(target);
      if (task.status === 'succeeded') {
        success++;
        for (const key of task.resultNodeIds ?? [target]) {
          const card = nodes.get(key);
          if (card && currentResult(task, card)) ids.push(key);
        }
      } else if (task.batchSlot && node && latest.get(target) === task && node.dismissedSlotTaskId !== task.id) {
        if (task.jobPhase === 'submit_unknown') unknown++;
        else if (task.status === 'failed') failed.push(task.batchSlot.ordinal);
        else continue;
        ids.push(target);
      }
    }
    if (ids.length) return { key: 'notice:' + id, ids, count, success, failed, unknown };
  }
  return undefined;
}

export function useUnreadResults(project: Project) {
  const [viewedRevision, refresh] = useReducer(n => n + 1, 0);
  const key = `canvas-studio.viewed-results.v1:${project.id}:${project.createdAt}`;
  const seen = useMemo(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const ids: unknown = JSON.parse(raw);
        if (Array.isArray(ids) && ids.every(id => typeof id === 'string')) return new Set<string>(ids);
      }
    } catch {}
    // First use establishes a baseline; existing completed work is not new.
    const initial = new Set(project.tasks.filter(t => t.status === 'succeeded' && !t.batchSlot).map(t => t.id));
    try {
      localStorage.setItem(key, JSON.stringify([...initial]));
    } catch {}
    return initial;
  }, [key]);
  const byNode = useMemo(() => {
    const nodes = new Map(project.nodes.map(node => [node.id, node]));
    const index = new Map<string, GenerationTask[]>();
    for (const task of project.tasks) {
      if (task.status !== 'succeeded' || seen.has(task.id)) continue;
      for (const id of task.resultNodeIds?.length ? task.resultNodeIds : [task.resultNodeId ?? task.nodeId]) {
        const node = nodes.get(id);
        if (!node || !currentResult(task, node) || seen.has(resultKey(task, node))) continue;
        index.set(id, [...(index.get(id) ?? []), task]);
      }
    }
    return index;
  }, [project.nodes, project.tasks, seen, viewedRevision]);
  const unreadIds = useMemo(() => {
    const ids = new Set(byNode.keys());
    for (const node of project.nodes) if (node.stackId && ids.has(node.id)) ids.add(node.stackId);
    return ids;
  }, [byNode, project.nodes]);
  const unread = useCallback((node: CanvasNode) => unreadIds.has(node.id), [unreadIds]);
  const { nodes, tasks } = project;
  const pending = useMemo(() => pendingResultBatch({ nodes, tasks }, seen), [nodes, tasks, seen, viewedRevision]);
  const persist = useCallback(() => {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
      if (Array.isArray(stored)) stored.filter(id => typeof id === 'string').forEach(id => seen.add(id));
      localStorage.setItem(key, JSON.stringify([...seen]));
    } catch {}
    refresh();
  }, [key, seen]);
  const view = useCallback(
    (node: CanvasNode) => {
      const members = node.kind === 'stack' ? project.nodes.filter(n => n.stackId === node.id) : [node];
      let changed = false;
      for (const member of members)
        for (const task of byNode.get(member.id) ?? []) {
          const id = resultKey(task, member);
          if (!seen.has(id)) {
            seen.add(id);
            changed = true;
          }
        }
      if (!changed) return;
      persist();
    },
    [project.nodes, byNode, persist, seen],
  );
  return {
    unread,
    pending,
    acknowledge: (batch: NonNullable<typeof pending>) => {
      seen.add(batch.key);
      persist();
    },
    view,
  };
}
