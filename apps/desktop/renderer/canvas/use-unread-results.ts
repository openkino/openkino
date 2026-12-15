import { useCallback, useMemo, useReducer } from "react";
import type { CanvasNode, GenerationTask, Project } from "../../../../packages/shared/ipc/types";

const resultKey = (task: GenerationTask, node: CanvasNode) =>
  JSON.stringify([task.id, node.id, node.assetId ?? "text"]);
export function currentResult(task: GenerationTask, node: CanvasNode) {
  if (task.status !== "succeeded") return false;
  const ids = task.resultNodeIds?.length ? task.resultNodeIds : [task.resultNodeId ?? task.nodeId];
  const index = ids.indexOf(node.id);
  if (index < 0) return false;
  if (task.kind === "text")
    return node.kind === "text" && (task.resultText === undefined || node.text === task.resultText);
  return Boolean(
    node.assetId &&
    (task.resultNodeIds?.length
      ? task.resultAssetIds[index] === node.assetId
      : task.resultAssetIds.includes(node.assetId)),
  );
}

export function unreadResultTasks(project: Project, node: CanvasNode, seen: Set<string>) {
  const members = node.kind === "stack" ? project.nodes.filter(n => n.stackId === node.id) : [node];
  return project.tasks.filter(
    task =>
      !seen.has(task.id) && members.some(member => currentResult(task, member) && !seen.has(resultKey(task, member))),
  );
}
export function useUnreadResults(project: Project) {
  const [viewedRevision, refresh] = useReducer(n => n + 1, 0);
  const key = `canvas-studio.viewed-results.v1:${project.id}`;
  const seen = useMemo(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw) {
        const ids: unknown = JSON.parse(raw);
        if (Array.isArray(ids) && ids.every(id => typeof id === "string")) return new Set<string>(ids);
      }
    } catch {}
    // First use establishes a baseline; existing completed work is not new.
    const initial = new Set(project.tasks.filter(t => t.status === "succeeded").map(t => t.id));
    try {
      localStorage.setItem(key, JSON.stringify([...initial]));
    } catch {}
    return initial;
  }, [key]);
  const byNode = useMemo(() => {
    const nodes = new Map(project.nodes.map(node => [node.id, node]));
    const index = new Map<string, GenerationTask[]>();
    for (const task of project.tasks) {
      if (task.status !== "succeeded" || seen.has(task.id)) continue;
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
  const view = useCallback(
    (node: CanvasNode) => {
      const members = node.kind === "stack" ? project.nodes.filter(n => n.stackId === node.id) : [node];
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
      try {
        const stored: unknown = JSON.parse(localStorage.getItem(key) ?? "[]");
        if (Array.isArray(stored)) stored.filter(id => typeof id === "string").forEach(id => seen.add(id));
        localStorage.setItem(key, JSON.stringify([...seen]));
      } catch {}
      refresh();
    },
    [project.nodes, byNode, key, seen],
  );
  return {
    unread,
    view,
  };
}
