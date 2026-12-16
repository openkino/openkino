import { applyCommand, assertProject, createNode } from './domain';
import { selectionBounds } from './geometry';
import { assertReferenceInputsUnchanged } from './references';
import type { CanvasNode, Command, Project } from '../ipc/types';

export interface GroupingPlan {
  command: Command;
  groupId: string;
  /** Existing selected nodes, including all descendants of selected groups. */
  memberIds: string[];
  /** Only these nodes change parent; existing internal hierarchy is retained. */
  rootIds: string[];
}

/** Build and validate one undoable grouping operation without changing its input.
 * Coordinates are absolute. An unselected external parent is detached from the
 * selected root only; unrelated siblings and the old parent remain untouched.
 * Library templates instantiate as a new canvas group.
 */
export function createGroupingCommand(
  project: Project,
  selectionIds: string[],
  groupId?: string,
  targetGroupId?: string,
): GroupingPlan {
  assertProject(project);
  if (
    !Array.isArray(selectionIds) ||
    !selectionIds.length ||
    selectionIds.length > 100_000 ||
    selectionIds.some(id => typeof id !== 'string') ||
    new Set(selectionIds).size !== selectionIds.length
  )
    throw new Error('分组选择必须包含不重复的有效节点');
  const byId = new Map(project.nodes.map(node => [node.id, node]));
  const target = targetGroupId === undefined ? undefined : byId.get(targetGroupId);
  if (targetGroupId !== undefined && target?.kind !== 'group') throw new Error('目标分组不存在，请重新选择');
  if (selectionIds.some(id => !byId.has(id))) throw new Error('选中节点已不存在，请重新选择后分组');
  const children = new Map<string, CanvasNode[]>();
  for (const node of project.nodes) {
    if (!node.parentId) continue;
    const siblings = children.get(node.parentId) ?? [];
    siblings.push(node);
    children.set(node.parentId, siblings);
  }
  const selected = new Set(selectionIds);
  const pending = [...selectionIds];
  for (let index = 0; index < pending.length; index++) {
    const node = byId.get(pending[index])!;
    if (node.kind !== 'group') continue;
    for (const child of children.get(node.id) ?? []) {
      if (selected.has(child.id)) continue;
      selected.add(child.id);
      pending.push(child.id);
    }
  }
  const members = project.nodes.filter(node => selected.has(node.id));
  if (target && selected.has(target.id)) throw new Error('不能把分组自身或它的祖先加入该分组');
  if (!target && members.length < 2) throw new Error('至少选择两个节点后建立分组');
  for (let owner = target; owner; owner = owner.parentId ? byId.get(owner.parentId) : undefined)
    if (owner.locked) throw new Error('目标分组或所属分组已锁定，请先解锁');
  if (target && selectionIds.some(id => byId.get(id)!.stackId))
    throw new Error('请先从堆叠中取出成员，或选择整个堆叠后加入分组');
  if (members.some(node => node.locked)) throw new Error('选中内容包含锁定节点或分组，请先解锁后分组');
  const roots = members.filter(node => !node.parentId || !selected.has(node.parentId));
  for (const node of roots) {
    let parentId = node.parentId;
    while (parentId) {
      const parent = byId.get(parentId)!;
      if (parent.locked) throw new Error('不能从锁定分组中移出节点，请先解锁外层分组');
      parentId = parent.parentId;
    }
  }
  // The native renderer command boundary accepts at most 1000 batch entries.
  if (roots.length >= 1000) throw new Error('单次分组最多支持 999 个独立根节点，请先分批建立小组');
  if (target && roots.every(node => node.parentId === target.id)) throw new Error('选中节点已在该分组中');
  const bounds = selectionBounds(members)!;
  const group = createNode('group', bounds.x - 24, bounds.y - 45);
  if (groupId !== undefined) group.id = groupId;
  group.width = bounds.width + 48;
  group.height = bounds.height + 70;
  if (target) {
    const right = Math.max(target.x + target.width, group.x + group.width);
    const bottom = Math.max(target.y + target.height, group.y + group.height);
    group.id = target.id;
    group.x = Math.min(target.x, group.x);
    group.y = Math.min(target.y, group.y);
    group.width = right - group.x;
    group.height = bottom - group.y;
  }
  const command: Command = {
    type: 'batch',
    commands: [
      target
        ? {
            type: 'patch_node',
            id: target.id,
            patch: {
              x: group.x,
              y: group.y,
              width: group.width,
              height: group.height,
            },
          }
        : { type: 'create_node', node: group },
      ...roots.map((node): Command => ({
        type: 'patch_node',
        id: node.id,
        patch: { parentId: group.id },
      })),
    ],
  };
  // Reject invalid geometry, new-ID collisions and graph errors before a caller
  // can send any write. Native dispatch validates again at its CAS commit point.
  const next = applyCommand(project, command);
  assertReferenceInputsUnchanged(project, next);
  return {
    command,
    groupId: group.id,
    memberIds: members.map(node => node.id),
    rootIds: roots.map(node => node.id),
  };
}

/** Reuse the same validated hierarchy/reference checks without creating a container. */
export function createAddToGroupCommand(project: Project, nodeIds: string[], targetGroupId: string): GroupingPlan {
  return createGroupingCommand(project, nodeIds, undefined, targetGroupId);
}
