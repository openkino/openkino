import { insertionObstacles, titled } from './insert-nodes';
import { pad, placeInArea } from './node-placement';
import { z } from 'zod';
import { applyCommand, createNode } from './domain';
import { canvasNodeAncestors } from './canvas-node-snapshot';
import { createAddToGroupCommand } from './grouping';
import { avoidMediaOverlap, packedMediaPositions, placeMediaGroup } from '../media/media-placement';
import { LAYOUT, layoutSubmissionTimes } from './layout-rules';
import { layoutNameFamilies } from './layout-names';
import { textNodeHeight } from '../media/text-layout';
import type { CanvasNode, Command, Project } from '../ipc/types';
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/);
export const outputPlacementSchema = z
  .object({
    destination: z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('group'), nodeId: id, expectedVersion: z.string().length(64) }).strict(),
      z.object({ kind: z.literal('beside'), nodeId: id, expectedVersion: z.string().length(64) }).strict(),
      z
        .object({
          kind: z.literal('new_group'),
          title: z
            .string()
            .min(1)
            .max(200)
            .refine(s => !s.includes('\0')),
        })
        .strict(),
    ]),
    naming: z
      .union([
        z
          .object({
            title: z
              .string()
              .min(1)
              .max(200)
              .refine(s => !s.includes('\0')),
          })
          .strict(),
        z
          .object({
            prefix: z
              .string()
              .max(150)
              .refine(s => !s.includes('\0')),
            start: z.number().int().min(0).max(999999).default(1),
            padding: z.number().int().min(1).max(6).default(2),
          })
          .strict(),
      ])
      .optional()
      .describe(
        'For one result use title for its exact name, without a number. For a batch use prefix/start/padding to append sequence numbers.',
      ),
  })
  .strict();
export type OutputPlacement = z.infer<typeof outputPlacementSchema>;

/** Generation inserts against the live document before committing nodes and tasks. */
export function placeGeneratedOutput(project: Project, source: CanvasNode, output: CanvasNode) {
  const x = source.x + source.width + LAYOUT.nodeGap;
  if (output.stackId) {
    const node = { ...output, x, y: source.y };
    const commands: Command[] = [{ type: 'create_node', node }];
    return { node, commands };
  }
  const parent = output.parentId ? project.nodes.find(n => n.id === output.parentId)! : undefined;
  const ancestors = parent ? new Set(canvasNodeAncestors(project, output).map(n => n.id)) : undefined;
  const right = parent ? parent.x + parent.width - LAYOUT.groupX : Infinity;
  const beside = {
    ...output,
    height: output.kind === 'text' ? textNodeHeight(output) : output.height,
    x: parent && x + output.width > right ? parent.x + LAYOUT.groupX : x,
    y: parent ? Math.max(source.y, parent.y + LAYOUT.groupY) : source.y,
  };
  const occupied = ancestors ? project.nodes.filter(n => !ancestors.has(n.id)) : project.nodes;
  if (!parent || parent.folded) {
    const occupied = Array.from(insertionObstacles(project, output.parentId).values(), r => pad(r, LAYOUT.compactGap));
    const preferred = { ...beside, x, y: source.y };
    const point = placeInArea(titled(preferred), occupied);
    const node = { ...preferred, x: point.x, y: point.y + LAYOUT.title };
    const commands: Command[] = [{ type: 'create_node', node }];
    return { node, commands };
  }
  const node = placeMediaGroup([beside], occupied, right, {
    anchor: source,
    preserveOffsets: parent !== undefined,
    submissionTimes: layoutSubmissionTimes(project.tasks),
  })[0];
  const commands: Command[] = [{ type: 'create_node', node }, ...growGeneratedOutputGroups(project, node)];
  return { node, commands };
}

export function growGeneratedOutputGroups(project: Project, output: CanvasNode): Command[] {
  if (output.stackId || !output.parentId) return [];
  const byId = new Map(project.nodes.map(node => [node.id, node]));
  const commands: Command[] = [];
  let child = output;
  while (child.parentId) {
    const group = byId.get(child.parentId)!;
    const x = Math.min(group.x, child.x - LAYOUT.groupX);
    const y = Math.min(group.y, child.y - LAYOUT.groupY);
    const width = Math.max(group.x + group.width, child.x + child.width + LAYOUT.groupX) - x;
    const height = Math.max(group.y + group.height, child.y + child.height + LAYOUT.groupY) - y;
    if (x === group.x && y === group.y && width === group.width && height === group.height) break;
    commands.push({ type: 'patch_node', id: group.id, patch: { x, y, width, height } });
    child = { ...group, x, y, width, height };
  }
  return commands;
}

/** Compose placement into the same commit that publishes the new nodes/assets. */
export function placeCanvasOutputs(
  project: Project,
  commands: Command[],
  placement: OutputPlacement | undefined,
  stableId: string,
) {
  const nodes = commands.flatMap(c => (c.type === 'create_node' ? [structuredClone(c.node)] : []));
  const submissionTimes = layoutSubmissionTimes(project.tasks);
  const connections = commands.flatMap(c => (c.type === 'connect' ? [c.edge] : []));
  const sourceOptions = (anchor: Project['nodes'][number] | undefined, outputs = nodes) => {
    if (!anchor || !outputs.every(n => connections.some(e => e.source === anchor.id && e.target === n.id)))
      return { submissionTimes };
    const families = layoutNameFamilies([...project.nodes, ...outputs]);
    const first = outputs[0];
    const sameFamily = (n: Project['nodes'][number]) =>
      n.kind === first.kind && families.get(n.id) === families.get(first.id);
    const edges = [...project.edges, ...connections];
    const isPeer = (n: Project['nodes'][number]) => {
      const incoming = edges.filter(e => e.target === n.id);
      return (
        sameFamily(n) &&
        n.parentId === anchor.parentId &&
        !n.stackId &&
        incoming.length > 0 &&
        incoming.every(e => e.source === anchor.id) &&
        !edges.some(e => e.source === n.id)
      );
    };
    return {
      anchor,
      submissionTimes,
      ...(['image', 'video'].includes(first.kind) && outputs.every(isPeer)
        ? { sourcePeers: project.nodes.filter(isPeer) }
        : {}),
    };
  };
  if (!placement) {
    if (!nodes.length) return commands;
    const newIds = new Set(nodes.map(n => n.id));
    const sources = [
      ...new Set(
        commands.flatMap(c =>
          c.type === 'connect' && newIds.has(c.edge.target) && !newIds.has(c.edge.source) ? [c.edge.source] : [],
        ),
      ),
    ];
    const anchor = sources.length === 1 ? project.nodes.find(n => n.id === sources[0]) : undefined;
    const placed = new Map(placeMediaGroup(nodes, project.nodes, Infinity, sourceOptions(anchor)).map(n => [n.id, n]));
    return commands.map(c => (c.type === 'create_node' ? { ...c, node: placed.get(c.node.id)! } : c));
  }
  if (!nodes.length) throw new Error('结果落位需要新建节点');
  const naming = placement.naming;
  if (naming && 'title' in naming && nodes.length !== 1)
    throw new Error('精确名称只支持一个结果；多个结果请使用 prefix/start/padding 编号');
  const dest = placement.destination;
  const target = dest.kind === 'new_group' ? undefined : project.nodes.find(n => n.id === dest.nodeId);
  if (dest.kind !== 'new_group' && (!target || target.stackId || (dest.kind === 'group' && target.kind !== 'group')))
    throw new Error('落位目标不存在、隐藏或不是分组');
  const existingChildren = target ? project.nodes.filter(n => n.parentId === target.id) : [];
  const named = nodes.map((n, i) => ({
    ...n,
    ...(naming
      ? {
          title:
            'title' in naming
              ? naming.title
              : `${naming.prefix}${String(naming.start + i).padStart(naming.padding, '0')}`,
        }
      : {}),
  }));
  let placed = named;
  let newGroup: ReturnType<typeof createNode> | undefined;
  if (dest.kind === 'beside') placed = placeMediaGroup(named, project.nodes, Infinity, sourceOptions(target, named));
  else {
    const local = [...(dest.kind === 'group' ? existingChildren : []), ...named].map(n => ({
      ...n,
      parentId: undefined,
    }));
    const plan = packedMediaPositions(local, false, submissionTimes);
    const positions = new Map(plan.ordered.map((n, i) => [n.id, plan.positions[i]]));
    const origin = target ?? {
      x: Math.min(...named.map(n => n.x)) - LAYOUT.groupX,
      y: Math.min(...named.map(n => n.y)) - LAYOUT.groupY - LAYOUT.title,
    };
    placed = named.map(n => ({
      ...n,
      x: origin.x + LAYOUT.groupX + positions.get(n.id)!.x,
      y: origin.y + LAYOUT.groupY + positions.get(n.id)!.y,
    }));
    if (dest.kind === 'new_group') {
      newGroup = {
        ...createNode('group', origin.x, origin.y),
        id: `${stableId}-group`,
        title: dest.title,
        width: Math.max(240, plan.width + LAYOUT.groupWidth),
        height: Math.max(160, plan.height + LAYOUT.groupHeight),
      };
      const [frame] = avoidMediaOverlap(
        [newGroup],
        project.nodes.filter(n => !n.stackId),
      );
      placed = placed.map(n => ({ ...n, x: n.x + frame.x - newGroup!.x, y: n.y + frame.y - newGroup!.y }));
      newGroup = frame;
    } else {
      const ancestors = new Set<string>();
      for (let parent = target; parent; parent = project.nodes.find(n => n.id === parent.parentId))
        ancestors.add(parent.id);
      placed = avoidMediaOverlap(
        placed,
        project.nodes.filter(n => !ancestors.has(n.id) && !n.stackId),
      );
    }
  }
  const byId = new Map(placed.map(n => [n.id, n]));
  const result = commands.map(c => (c.type === 'create_node' ? { ...c, node: byId.get(c.node.id)! } : c));
  const next = applyCommand(project, { type: 'batch', commands: result });
  if (dest.kind === 'group')
    result.push(
      createAddToGroupCommand(
        next,
        placed.map(n => n.id),
        dest.nodeId,
      ).command,
    );
  else if (newGroup) {
    const group = newGroup;
    result.push(
      { type: 'create_node', node: group },
      ...placed.map(n => ({ type: 'patch_node' as const, id: n.id, patch: { parentId: group.id } })),
    );
  }
  return result;
}
