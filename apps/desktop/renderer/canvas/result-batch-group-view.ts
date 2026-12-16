import type { CanvasNode } from '../../../../packages/shared/ipc/types';
import { inlineStackFootprint } from '../../../../packages/shared/domain/stack-footprint';
import type { BatchPlacement, BatchRect } from './result-batch-placement';

export interface BatchGroupFrame {
  groupId: string;
  bounds: BatchRect;
  extended: boolean;
}

function rectOf(node: CanvasNode): BatchRect {
  return { x: node.x, y: node.y, width: node.width, height: node.height };
}

function extendOnOverflow(group: BatchRect, content: BatchRect, inset: number): BatchRect {
  const margin = Math.max(0, inset);
  const x = content.x < group.x ? content.x - margin : group.x;
  const y = content.y < group.y ? content.y - margin : group.y;
  const right =
    content.x + content.width > group.x + group.width ? content.x + content.width + margin : group.x + group.width;
  const bottom =
    content.y + content.height > group.y + group.height ? content.y + content.height + margin : group.y + group.height;
  return { x, y, width: right - x, height: bottom - y };
}

function sameRect(left: BatchRect, right: BatchRect): boolean {
  return left.x === right.x && left.y === right.y && left.width === right.width && left.height === right.height;
}

/** Project an expanded batch gallery through its ancestor group frames.
 * This changes only rendering geometry; group nodes and saved project data stay
 * untouched. The direct parent uses the placement's exact frame when supplied. */
export function batchGroupFrames(
  root: CanvasNode,
  placement: BatchPlacement,
  nodes: readonly CanvasNode[],
  inset = 24,
): BatchGroupFrame[] {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const seen = new Set([root.id]);
  const frames: BatchGroupFrame[] = [];
  let parentId = root.parentId;
  let content = placement.bounds;
  while (parentId && !seen.has(parentId)) {
    seen.add(parentId);
    const group = byId.get(parentId);
    if (!group || group.kind !== 'group') break;
    const original = rectOf(group);
    // BatchPlacement's groupFrame is optional so callers without a parent group
    // can use the same placement API.
    const directFrame = placement.groupFrame;
    const bounds = frames.length === 0 && directFrame ? { ...directFrame } : extendOnOverflow(original, content, inset);
    frames.push({ groupId: group.id, bounds, extended: !sameRect(bounds, original) });
    content = bounds;
    parentId = group.parentId;
  }
  return frames.reverse();
}

/** Combine view-only frames when several galleries share an ancestor. */
export function mergeGroupFrames(frames: readonly BatchGroupFrame[], nodes: readonly CanvasNode[]): BatchGroupFrame[] {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const merged = new Map<string, BatchGroupFrame>();
  for (const frame of frames) {
    const previous = merged.get(frame.groupId);
    if (!previous) {
      merged.set(frame.groupId, { ...frame, bounds: { ...frame.bounds } });
      continue;
    }
    const x = Math.min(previous.bounds.x, frame.bounds.x);
    const y = Math.min(previous.bounds.y, frame.bounds.y);
    const right = Math.max(previous.bounds.x + previous.bounds.width, frame.bounds.x + frame.bounds.width);
    const bottom = Math.max(previous.bounds.y + previous.bounds.height, frame.bounds.y + frame.bounds.height);
    merged.set(frame.groupId, {
      groupId: frame.groupId,
      bounds: { x, y, width: right - x, height: bottom - y },
      extended: previous.extended || frame.extended,
    });
  }
  const depth = (id: string) => {
    let current = byId.get(id);
    let level = 0;
    const seen = new Set([id]);
    while (current?.parentId && !seen.has(current.parentId)) {
      seen.add(current.parentId);
      current = byId.get(current.parentId);
      if (current) level++;
    }
    return level;
  };
  return [...merged.values()].sort((a, b) => depth(a.groupId) - depth(b.groupId));
}

/** Expanded inline stack media may outgrow a locked group's saved frame.
 * Extend only its painted boundary; locked project geometry stays untouched. */
export function inlineStackGroupFrames(
  nodes: readonly CanvasNode[],
  expandedStackIds: ReadonlySet<string>,
): BatchGroupFrame[] {
  if (!expandedStackIds.size) return [];
  const membersByStack = new Map<string, CanvasNode[]>();
  for (const node of nodes) {
    if (!node.stackId) continue;
    const members = membersByStack.get(node.stackId) ?? [];
    members.push(node);
    membersByStack.set(node.stackId, members);
  }
  const frames = nodes.flatMap(stack => {
    if (!expandedStackIds.has(stack.id) || !stack.stackInline || !stack.parentId) return [];
    const visible = inlineStackFootprint(stack, membersByStack.get(stack.id) ?? [], true);
    return batchGroupFrames(
      stack,
      {
        cards: [],
        bounds: {
          x: stack.x,
          y: stack.y,
          width: Math.max(stack.width, visible.width),
          height: Math.max(stack.height, visible.height),
        },
      },
      nodes,
    );
  });
  return mergeGroupFrames(frames, nodes);
}
