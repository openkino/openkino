import type { CanvasNode, GenerationTask, Project } from '../ipc/types';
import { latestTaskForMediaNode } from './slot-tasks';

export function canDismissSlot(task: GenerationTask, node: CanvasNode) {
  return (
    !!task.batchSlot &&
    task.status === 'failed' &&
    (!task.jobPhase || task.jobPhase === 'failed') &&
    task.resultAssetIds.length === 0 &&
    (task.resultNodeId ?? task.nodeId) === node.id &&
    node.kind === task.kind &&
    !node.stackId &&
    !node.assetId &&
    !node.edit &&
    !node.mediaVersionAssetIds?.length &&
    (node.prompt ?? '') === task.prompt
  );
}

// Only suppress an empty, failed reservation. New content or a later request
// always takes precedence over an old dismissal, even across a restart.
export function dismissedSlots(project: Pick<Project, 'nodes' | 'tasks'>) {
  const hidden = new Set<string>();
  const markers = project.nodes.filter(n => n.dismissedSlotTaskId);
  if (!markers.length) return hidden;
  const latest = new Map<string, GenerationTask>();
  for (const t of project.tasks) latest.set(t.resultNodeId ?? t.nodeId, t);
  for (const node of markers) {
    const task = latest.get(node.id);
    if (task && node.dismissedSlotTaskId === task.id && canDismissSlot(task, node)) hidden.add(node.id);
  }
  return hidden;
}
export function dismissSlot(project: Project, nodeId: string, taskId: string) {
  const node = project.nodes.find(n => n.id === nodeId);
  const task = latestTaskForMediaNode(project, nodeId);
  if (!node || !task || task.id !== taskId || !canDismissSlot(task, node)) throw new Error('Failed result has changed');
  if (node.dismissedSlotTaskId === task.id) return false;
  const nodes = new Map(project.nodes.map(n => [n.id, n]));
  for (let owner: CanvasNode | undefined = node; owner; owner = nodes.get(owner.parentId ?? ''))
    if (owner.locked) throw new Error('Result is locked');
  node.dismissedSlotTaskId = task.id;
  return true;
}
