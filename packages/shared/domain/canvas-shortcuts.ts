import { z } from 'zod';
import { applyCommand, duplicateNodes } from './domain';
import { canvasMoveMembers } from './canvas-layout';
import { folderFootprint } from './folders';
import { selectionBounds } from './geometry';
import { duplicateOffsetNearSource, placeMediaGroup } from '../media/media-placement';
import type { Command, Project } from '../ipc/types';

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/);
export const shortcutFields = {
  planId: z.string().uuid().optional(),
  resultSetId: z.string().uuid().optional(),
  scope: z.enum(['canvas', 'selection', 'group']).optional(),
  groupId: id.optional(),
  title: z
    .string()
    .min(1)
    .max(200)
    .refine(s => !s.includes('\0'))
    .optional(),
  naming: z
    .object({
      prefix: z
        .string()
        .max(150)
        .refine(s => !s.includes('\0')),
      start: z.number().int().min(0).max(999999).default(1),
      padding: z.number().int().min(1).max(6).default(2),
    })
    .strict()
    .optional(),
};
export interface ShortcutInput {
  action: 'organize' | 'rename' | 'duplicate';
  nodeIds?: string[];
  scope?: 'canvas' | 'selection' | 'group';
  groupId?: string;
  naming?: { prefix: string; start: number; padding: number };
  title?: string;
}

export function shortcutRoots(project: Project, input: ShortcutInput) {
  if (input.scope === 'canvas') {
    if (input.nodeIds || input.groupId) throw new Error('整张画布不能同时指定节点或分组');
    return project.nodes.filter(n => !n.parentId && !n.stackId);
  }
  if (input.scope === 'group') {
    if (input.nodeIds || !input.groupId) throw new Error('整理组内需要唯一 groupId');
    if (project.nodes.find(n => n.id === input.groupId)?.kind !== 'group') throw new Error('目标分组不存在');
    return project.nodes.filter(n => n.parentId === input.groupId && !n.stackId);
  }
  if (input.groupId || !input.nodeIds?.length || new Set(input.nodeIds).size !== input.nodeIds.length)
    throw new Error('需要明确且不重复的 nodeIds');
  const selected = new Set(input.nodeIds);
  const nodes = input.nodeIds.map(id => {
    const n = project.nodes.find(n => n.id === id);
    if (!n) throw new Error('节点已不存在');
    return n;
  });
  if (nodes.some(n => n.stackId || (n.parentId && selected.has(n.parentId))))
    throw new Error('请选择容器或其成员，不能混合选择；隐藏堆叠成员须先展开');
  return nodes;
}

/** Renderer and Agent share this deterministic local arrangement. No content/edge edits. */
export function organizeSelection(project: Project, input: ShortcutInput): Command {
  const roots = shortcutRoots(project, input);
  if (!roots.length) throw new Error('范围为空，没有可整理内容');
  if (roots.length > 200) throw new Error('局部整理最多 200 个根节点，请缩小范围');
  const all = roots.flatMap(n => canvasMoveMembers(project, n));
  if (new Set(all.map(n => n.id)).size !== all.length || all.length > 1000) throw new Error('范围重叠或超过 1000 节点');
  if (all.some(n => n.locked)) throw new Error('范围含锁定内容，请缩小选择');
  const affected = new Set(all.map(n => n.id));
  if (
    project.tasks.some(
      t =>
        ['queued', 'running'].includes(t.status) &&
        [t.nodeId, t.resultNodeId, ...(t.resultNodeIds ?? [])].some(id => id && affected.has(id)),
    )
  )
    throw new Error('范围含运行中的任务，请等待完成');
  const sized = roots.map(folderFootprint);
  const bounds = selectionBounds(sized)!;
  if (new Set(roots.map(n => n.parentId)).size > 1) throw new Error('请选择同一层级的节点；跨分组请选分组容器');
  const parentId = input.scope === 'group' ? input.groupId : roots[0].parentId;
  const parent = parentId ? project.nodes.find(n => n.id === parentId)! : undefined;
  const start = parent && input.scope === 'group' ? { x: parent.x + 32, y: parent.y + 48 } : bounds;
  const width = Math.max(...sized.map(n => n.width)) + 64;
  const height = Math.max(...sized.map(n => n.height)) + 96;
  const columns = Math.max(
    1,
    Math.min(Math.ceil(Math.sqrt(roots.length)), parent ? Math.floor(parent.width / width) : Infinity),
  );
  const selectedIds = new Set(roots.map(n => n.id));
  const positions = placeMediaGroup(
    sized.map((n, i) => ({ ...n, x: start.x + (i % columns) * width, y: start.y + Math.floor(i / columns) * height })),
    project.nodes
      .filter(n => n.parentId === roots[0].parentId && !n.stackId && !selectedIds.has(n.id))
      .map(folderFootprint),
  );
  const moves = roots.flatMap((n, i) =>
    canvasMoveMembers(project, n).map(member => ({
      id: member.id,
      x: member.x + positions[i].x - n.x,
      y: member.y + positions[i].y - n.y,
    })),
  );
  if (moves.some(n => Math.abs(n.x) > 100000 || Math.abs(n.y) > 100000)) throw new Error('整理超出画布坐标限制');
  const commands: Command[] = [{ type: 'move_nodes', moves }];
  let next = applyCommand(project, commands[0]);
  // Expand enclosing frames without moving unrelated siblings or shrinking their frames.
  const parentIds = new Set(roots.map(n => n.parentId).filter((x): x is string => !!x));
  for (const parentId of parentIds) {
    let node = next.nodes.find(n => n.id === parentId);
    while (node) {
      if (node.locked) throw new Error('所属分组已锁定');
      const b = selectionBounds(next.nodes.filter(n => n.parentId === node!.id))!;
      if (!b) break;
      const x = Math.min(node.x, b.x - 32),
        y = Math.min(node.y, b.y - 48);
      const patch = {
        x,
        y,
        width: Math.max(node.x + node.width, b.x + b.width + 32) - x,
        height: Math.max(node.y + node.height, b.y + b.height + 32) - y,
      };
      const command: Command = { type: 'patch_node', id: node.id, patch };
      commands.push(command);
      next = applyCommand(next, command);
      node = node.parentId ? next.nodes.find(n => n.id === node!.parentId) : undefined;
    }
  }
  return { type: 'batch', commands };
}

export function localShortcut(project: Project, input: ShortcutInput): Command {
  if (input.action === 'organize') return organizeSelection(project, input);
  if ((input.scope && input.scope !== 'selection') || input.groupId) throw new Error('命名和复制需要明确选择');
  const roots = shortcutRoots(project, input);
  if (roots.length > 200) throw new Error('最多选择 200 个节点');
  if (input.action === 'rename') {
    if (!input.naming || input.title) throw new Error('批量命名需要 naming={prefix,start,padding}');
    return {
      type: 'batch',
      commands: roots.map((node, index) => ({
        type: 'patch_node',
        id: node.id,
        patch: {
          title: `${input.naming!.prefix}${String(input.naming!.start + index).padStart(input.naming!.padding, '0')}`,
        },
      })),
    };
  }
  if (input.naming) throw new Error('复制不接受批量命名规则');
  const members = roots.flatMap(n => canvasMoveMembers(project, n));
  if (members.length > 1000 || new Set(members.map(n => n.id)).size !== members.length)
    throw new Error('复制范围重叠或超过 1000 节点');
  const bounds = selectionBounds(roots)!;
  const copy = duplicateNodes(
    project,
    members.map(n => n.id),
    duplicateOffsetNearSource(
      bounds,
      project.nodes.filter(n => !n.parentId && !n.stackId),
    ),
    { preserveInputs: true },
  );
  const sourceOrder = project.nodes.filter(n => members.some(m => m.id === n.id));
  const copiedRoots = new Set(roots.map(root => copy.nodeIds[sourceOrder.findIndex(n => n.id === root.id)]));
  if (copy.command.type === 'batch')
    for (const c of copy.command.commands) {
      if (c.type === 'create_node' && copiedRoots.has(c.node.id)) delete c.node.parentId;
    }
  if (input.title) {
    if (roots.length !== 1) throw new Error('复制时 title 仅适用于单个根节点或分组');
    const copiedRoot = copy.nodeIds[sourceOrder.findIndex(n => n.id === roots[0].id)];
    return {
      type: 'batch',
      commands: [copy.command, { type: 'patch_node', id: copiedRoot, patch: { title: input.title } }],
    };
  }
  return copy.command;
}
