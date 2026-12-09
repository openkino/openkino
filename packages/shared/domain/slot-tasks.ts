import type { CanvasNode, GenerationTask, Project } from "../ipc/types";

const active = (task: GenerationTask) =>
  task.status === "queued" || task.status === "running";

/** A slot owns the jobs of every candidate, not just the current primary. */
export function activeTasksForMediaNode(
  project: Pick<Project, "nodes" | "tasks">,
  node: CanvasNode,
): GenerationTask[] {
  const slotId = node.kind === "stack" ? node.id : node.stackId;
  const ids = slotId
    ? new Set(project.nodes.filter(item => item.stackId === slotId).map(item => item.id))
    : new Set([node.id]);
  return project.tasks.filter(task =>
    active(task) &&
    (ids.has(task.nodeId) || Boolean(task.resultNodeId && ids.has(task.resultNodeId))),
  );
}

/** A preallocated candidate can already be queued/running before it has an asset. */
export function latestTaskForMediaNode(
  project: { tasks: readonly GenerationTask[] },
  nodeId: string,
): GenerationTask | undefined {
  return [...project.tasks].reverse().find(task =>
    (task.resultNodeId ?? task.nodeId) === nodeId,
  );
}
