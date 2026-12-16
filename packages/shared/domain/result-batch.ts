import type { CanvasNode, Command, GenerationTask, Project } from '../ipc/types';

type BatchProject = Pick<Project, 'nodes' | 'edges' | 'assets' | 'tasks'>;

export interface ResultBatch {
  task: GenerationTask;
  /** Output zero is the stable canvas anchor; later outputs remain real nodes. */
  root: CanvasNode;
  members: CanvasNode[];
  primaryIndex: number;
  primary: CanvasNode;
}

/** A historical receipt is not enough to hide canvas nodes. Every live output
 * must still match the exact persisted task result and its provenance edge. */
function validBatch(project: BatchProject, task: GenerationTask): ResultBatch | undefined {
  const ids = task.resultNodeIds;
  if (
    task.kind !== 'image' ||
    task.status !== 'succeeded' ||
    !ids ||
    ids.length < 2 ||
    ids.length !== task.resultAssetIds.length ||
    new Set(ids).size !== ids.length
  )
    return;
  const byId = new Map(project.nodes.map(node => [node.id, node]));
  const members: CanvasNode[] = [];
  for (let index = 0; index < ids.length; index++) {
    const node = byId.get(ids[index]);
    const assetId = task.resultAssetIds[index];
    if (
      !node ||
      node.kind !== 'image' ||
      node.stackId ||
      node.assetId !== assetId ||
      project.assets[assetId]?.kind !== 'image'
    )
      return;
    if (
      node.id !== task.nodeId &&
      !project.edges.some(edge => edge.source === task.nodeId && edge.target === node.id && edge.role === 'derived')
    )
      return;
    members.push(node);
  }
  const root = members[0];
  if (members.some(node => node.parentId !== root.parentId)) return;
  const hidden = new Set(members.slice(1).map(node => node.id));
  // Manual connections make a child independently addressable. The provider's
  // copied model inputs and source→result provenance are the only exceptions.
  const frozenInputs = new Set(
    (task.inputReferences ?? []).map(reference =>
      JSON.stringify([
        reference.sourceNodeId,
        reference.role,
        reference.sourceMemberId ?? '',
        reference.sourceOutputIndex ?? null,
      ]),
    ),
  );
  if (
    project.edges.some(
      edge =>
        hidden.has(edge.source) ||
        (hidden.has(edge.target) &&
          (edge.role === 'derived'
            ? edge.source !== task.nodeId
            : !frozenInputs.has(
                JSON.stringify([edge.source, edge.role, edge.sourceMemberId ?? '', edge.sourceOutputIndex ?? null]),
              ))),
    )
  )
    return;
  const primaryIndex = root.batchPrimaryIndex ?? 0;
  if (primaryIndex >= members.length) return;
  return { task, root, members, primaryIndex, primary: members[primaryIndex] };
}

export function resultBatchForRoot(project: BatchProject, rootId: string): ResultBatch | undefined {
  for (let index = project.tasks.length - 1; index >= 0; index--) {
    const task = project.tasks[index];
    if (task.resultNodeIds?.[0] !== rootId) continue;
    const batch = validBatch(project, task);
    if (batch) return batch;
  }
  return undefined;
}

/** A renderer-only projection; project nodes, edges and task receipts stay put. */
export function resultBatchProjection(project: BatchProject): {
  roots: Map<string, ResultBatch>;
  hidden: Set<string>;
} {
  const roots = new Map<string, ResultBatch>();
  const hidden = new Set<string>();
  for (let index = project.tasks.length - 1; index >= 0; index--) {
    const batch = validBatch(project, project.tasks[index]);
    if (!batch || roots.has(batch.root.id) || batch.members.some(member => hidden.has(member.id))) continue;
    roots.set(batch.root.id, batch);
    for (const member of batch.members.slice(1)) hidden.add(member.id);
  }
  return { roots, hidden };
}

/** Primary is a presentation/default-reference choice, never a mutation of
 * output slot identity or the immutable result assets. */
export function selectBatchPrimaryCommand(project: Project, rootId: string, index: number): Command {
  if (!Number.isInteger(index)) throw new Error('主图序号无效');
  const batch = resultBatchForRoot(project, rootId);
  if (!batch || index < 0 || index >= batch.members.length) throw new Error('生成结果已变化，请重新选择主图');
  const byId = new Map(project.nodes.map(node => [node.id, node]));
  let current: CanvasNode | undefined = batch.root;
  const seen = new Set<string>();
  while (current) {
    if (seen.has(current.id) || current.locked) throw new Error('节点或所属分组已锁定，不能设置主图');
    seen.add(current.id);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  if (
    project.tasks.some(
      task =>
        ['queued', 'running'].includes(task.status) &&
        (task.nodeId === rootId || task.inputReferences?.some(reference => reference.sourceNodeId === rootId)),
    )
  )
    throw new Error('下游仍在生成，请等待任务结束后再设置主图');
  return { type: 'patch_node', id: rootId, patch: { batchPrimaryIndex: index } };
}
