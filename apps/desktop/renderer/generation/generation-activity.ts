import type { CanvasNode, GenerationTask, Project } from "../../../../packages/shared/ipc/types";
import { currentResult } from "../canvas/use-unread-results";

const historyStatuses = new Set<GenerationTask["status"]>(["succeeded", "failed", "cancelled", "interrupted"]);
const historyLimit = 30;
export interface GenerationActivityItem {
  node: CanvasNode;
  task: GenerationTask;
  time: string;
}
export function generationActivityTime(project: Project, node: CanvasNode, task: GenerationTask) {
  // Persisted media creation is the immutable completion receipt. Task updatedAt
  // can change during recovery; active jobs sort by submission, not progress.
  return task.status === "succeeded"
    ? (node.assetId && project.assets[node.assetId]?.createdAt) || task.updatedAt
    : task.createdAt;
}
export function generationActivity(project: Project, unread: (node: CanvasNode) => boolean) {
  const nodes = new Map(project.nodes.map(node => [node.id, node]));
  const running = new Map<string, GenerationActivityItem>();
  const ready = new Map<string, GenerationActivityItem>();
  for (const task of [...project.tasks].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))) {
    const target =
      task.status === "queued" || task.status === "running" ? running : task.status === "succeeded" ? ready : undefined;
    if (!target) continue;
    for (const id of task.resultNodeIds?.length ? task.resultNodeIds : [task.resultNodeId ?? task.nodeId]) {
      const node = nodes.get(id);
      if (
        node &&
        (target === running || (node.kind !== "stack" && currentResult(task, node) && unread(node))) &&
        !target.has(id)
      )
        target.set(id, { node, task, time: generationActivityTime(project, node, task) });
    }
  }
  // History keeps every finished round (one row per task), so it stays useful after
  // everything is viewed; unread results are already listed above it.
  const history: GenerationActivityItem[] = [];
  for (const task of project.tasks) {
    if (!historyStatuses.has(task.status)) continue;
    const node = (task.resultNodeIds?.length ? task.resultNodeIds : [task.resultNodeId ?? task.nodeId])
      .map(id => nodes.get(id))
      .find(Boolean);
    if (!node || node.kind === "stack" || ready.get(node.id)?.task.id === task.id) continue;
    // Each round's own output is its receipt; the node may still show an older version.
    const own = task.resultAssetIds.map(id => project.assets[id]).find(Boolean);
    history.push({ node, task, time: own?.createdAt || task.updatedAt });
  }
  const newestFirst = (a: GenerationActivityItem, b: GenerationActivityItem) =>
    (Date.parse(b.time) || 0) - (Date.parse(a.time) || 0) ||
    b.task.createdAt.localeCompare(a.task.createdAt) ||
    a.node.id.localeCompare(b.node.id);
  return {
    running: [...running.values()].sort(newestFirst),
    ready: [...ready.values()].sort(newestFirst),
    history: history.sort(newestFirst).slice(0, historyLimit),
  };
}
