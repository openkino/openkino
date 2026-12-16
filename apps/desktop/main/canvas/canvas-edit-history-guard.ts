import { orderedReferences } from '../../../../packages/shared/domain/references';
import type { CanvasNode, Project } from '../../../../packages/shared/ipc/types';

export interface CanvasHistoryProtection {
  isNodeReserved?: (projectId: string, nodeId: string) => boolean;
}
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Validate the actual historical transition, never every unrelated node.
 * Called again inside the store's write queue, before consuming history.
 */
export function assertCanvasHistoryTransition(
  before: Project,
  after: Project,
  protection: CanvasHistoryProtection = {},
): void {
  for (const field of ['tasks', 'assets', 'viewport'] as const)
    if (before[field] !== after[field] && !same(before[field], after[field]))
      throw new Error('编辑历史不能回滚任务、素材或画布视图状态');
  const oldNodes = new Map(before.nodes.map(node => [node.id, node]));
  const newNodes = new Map(after.nodes.map(node => [node.id, node]));
  const affected = new Set<string>();
  for (const id of new Set([...oldNodes.keys(), ...newNodes.keys()]))
    if (!same(oldNodes.get(id), newNodes.get(id))) affected.add(id);

  // Container membership and visible paint order are document changes too.
  const memberships = (project: Project) => {
    const result = new Map<string, string[]>();
    for (const node of project.nodes)
      for (const owner of new Set([node.parentId, node.stackId])) {
        if (!owner) continue;
        const members = result.get(owner) ?? [];
        members.push(node.id);
        result.set(owner, members);
      }
    return result;
  };
  const oldMembers = memberships(before),
    newMembers = memberships(after);
  for (const id of new Set([...oldMembers.keys(), ...newMembers.keys()]))
    if (!same(oldMembers.get(id) ?? [], newMembers.get(id) ?? [])) affected.add(id);
  const common = new Set(before.nodes.filter(node => newNodes.has(node.id)).map(node => node.id));
  const oldOrder = before.nodes.filter(node => common.has(node.id));
  const newOrder = after.nodes.filter(node => common.has(node.id));
  oldOrder.forEach((node, index) => {
    if (node.id !== newOrder[index]?.id) {
      affected.add(node.id);
      if (newOrder[index]) affected.add(newOrder[index].id);
    }
  });

  // Include both ends of changed edges, including derived/story connections.
  const oldEdges = new Map(before.edges.map(edge => [edge.id, edge]));
  const newEdges = new Map(after.edges.map(edge => [edge.id, edge]));
  for (const id of new Set([...oldEdges.keys(), ...newEdges.keys()])) {
    if (same(oldEdges.get(id), newEdges.get(id))) continue;
    for (const edge of [oldEdges.get(id), newEdges.get(id)])
      if (edge) {
        affected.add(edge.source);
        affected.add(edge.target);
        if (edge.sourceMemberId) affected.add(edge.sourceMemberId);
      }
  }
  const edgeOrder = (project: Project) => {
    const result = new Map<string, string[]>();
    for (const edge of project.edges) {
      const ids = result.get(edge.target) ?? [];
      ids.push(edge.id);
      result.set(edge.target, ids);
    }
    return result;
  };
  const oldEdgeOrder = edgeOrder(before),
    newEdgeOrder = edgeOrder(after);
  for (const id of new Set([...oldEdgeOrder.keys(), ...newEdgeOrder.keys()]))
    if (!same(oldEdgeOrder.get(id) ?? [], newEdgeOrder.get(id) ?? [])) affected.add(id);
  // Implicit stack primaries and result-batch slots can alter inputs without
  // changing an edge. Resolve only consumers of potentially changed sources.
  const sources = new Set(affected);
  for (const task of before.tasks) if (task.resultNodeIds?.some(id => sources.has(id))) sources.add(task.nodeId);
  const consumers = new Set(
    [...before.edges, ...after.edges]
      .filter(
        edge =>
          sources.has(edge.source) ||
          Boolean(edge.sourceMemberId && sources.has(edge.sourceMemberId)) ||
          affected.has(edge.target),
      )
      .map(edge => edge.target),
  );
  for (const id of consumers)
    if (oldNodes.has(id) && newNodes.has(id) && !same(orderedReferences(before, id), orderedReferences(after, id)))
      affected.add(id);

  const ancestors = (id: string, nodes: Map<string, CanvasNode>) => {
    const result = new Set<string>(),
      pending = [id];
    while (pending.length) {
      const current = pending.pop()!;
      if (result.has(current)) continue;
      result.add(current);
      const node = nodes.get(current);
      if (node?.parentId) pending.push(node.parentId);
      if (node?.stackId) pending.push(node.stackId);
    }
    return result;
  };
  // Reparenting an enclosing Group changes a child's protection context even
  // when the child's own JSON and absolute coordinates have not changed.
  for (const id of common) {
    const context = (index: Map<string, CanvasNode>) =>
      [...ancestors(id, index)].map(owner => [owner, Boolean(index.get(owner)?.locked)]);
    if (!same(context(oldNodes), context(newNodes))) affected.add(id);
  }
  const protectedContext = new Set(affected);
  for (const id of affected) {
    for (const index of [oldNodes, newNodes])
      for (const ancestorId of ancestors(id, index)) {
        protectedContext.add(ancestorId);
        // Reinstating an absent saved locked node preserves its lock; existing
        // locks and existing locked parents may never be bypassed by history.
        if (oldNodes.has(ancestorId) && index.get(ancestorId)?.locked)
          throw new Error('撤销或重做会修改已锁定的节点、分组或堆叠');
      }
  }
  for (const task of before.tasks) {
    if (!['queued', 'running'].includes(task.status)) continue;
    if ([task.nodeId, task.resultNodeId, ...(task.resultNodeIds ?? [])].some(id => id && protectedContext.has(id)))
      throw new Error('撤销或重做涉及正在生成的节点，请等待完成或先取消任务');
  }
  // A container change also affects descendants with active transcription.
  for (const index of [oldNodes, newNodes])
    for (const node of index.values()) {
      if (!['group', 'stack'].includes(node.kind) && !affected.has(node.id)) {
        if (![...ancestors(node.id, index)].some(id => affected.has(id))) continue;
      } else if (!affected.has(node.id) && !protectedContext.has(node.id)) continue;
      if (protection.isNodeReserved?.(before.id, node.id))
        throw new Error('撤销或重做涉及正在运行的节点（转写），请等待运行结束');
    }
  for (const id of protectedContext)
    if (protection.isNodeReserved?.(before.id, id))
      throw new Error('撤销或重做涉及正在运行的节点（转写），请等待运行结束');
}
