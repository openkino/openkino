import type { CanvasNode, Command, Project } from "../ipc/types";

/** A container move includes its complete transitive membership, exactly once. */
export function canvasMoveMembers(project: Project, root: CanvasNode): CanvasNode[] {
  const ids = new Set([root.id]);
  if (root.kind === "group" || root.kind === "stack") {
    let changed = true;
    while (changed) {
      changed = false;
      for (const n of project.nodes)
        if (!ids.has(n.id) && ((n.parentId && ids.has(n.parentId)) || (n.stackId && ids.has(n.stackId)))) {
          ids.add(n.id);
          changed = true;
        }
    }
  }
  return project.nodes.filter(n => ids.has(n.id));
}
export type CanvasLayout =
  "left" | "right" | "top" | "bottom" | "center_x" | "center_y" | "distribute_x" | "distribute_y";
export function canvasLayoutCommand(project: Project, ids: string[], mode: CanvasLayout, gap?: number): Command {
  if (ids.length < 2 || ids.length > 200 || new Set(ids).size !== ids.length)
    throw new Error("布局需要 2–200 个不同节点");
  const nodes = ids.map(id => {
    const n = project.nodes.find(n => n.id === id);
    if (!n) throw new Error("布局节点不存在");
    return n;
  });
  const horizontal = ["left", "right", "center_x", "distribute_x"].includes(mode);
  const axis = horizontal ? "x" : "y",
    size = horizontal ? "width" : "height";
  const start = Math.min(...nodes.map(n => n[axis])),
    end = Math.max(...nodes.map(n => n[axis] + n[size]));
  const distribute = mode.startsWith("distribute_");
  if (gap !== undefined && (!distribute || !Number.isFinite(gap) || gap < 0 || gap > 10000))
    throw new Error("gap 仅用于等距分布，范围 0–10000");
  const spacing = gap ?? (end - start - nodes.reduce((sum, n) => sum + n[size], 0)) / (nodes.length - 1);
  if (distribute && spacing < 0) throw new Error("现有跨度不足，请提供明确的非负 gap");
  const ordered = distribute ? [...nodes].sort((a, b) => a[axis] - b[axis] || a.id.localeCompare(b.id)) : nodes;
  const seen = new Set<string>(),
    moves: { id: string; x: number; y: number }[] = [];
  let cursor = start;
  for (const node of ordered) {
    const value = distribute
      ? cursor
      : mode.startsWith("center")
        ? (start + end - node[size]) / 2
        : ["right", "bottom"].includes(mode)
          ? end - node[size]
          : start;
    if (distribute) cursor += node[size] + spacing;
    for (const member of canvasMoveMembers(project, node)) {
      if (seen.has(member.id)) throw new Error("布局包含重叠的分组、堆叠或成员");
      seen.add(member.id);
      const x = member.x + (horizontal ? value - node.x : 0),
        y = member.y + (horizontal ? 0 : value - node.y);
      if (Math.abs(x) > 100000 || Math.abs(y) > 100000 || moves.length >= 1000)
        throw new Error("布局超出坐标或 1000 节点预算");
      moves.push({ id: member.id, x, y });
    }
  }
  // Coordinates are absolute: expanding a frame must never move its members.
  // Work inside-out so nested frames remain enclosed without shrinking manually
  // sized groups or changing the requested alignment/distribution.
  const byId = new Map(project.nodes.map(node => [node.id, { ...node }]));
  for (const move of moves) Object.assign(byId.get(move.id)!, move);
  const ancestors = new Set<string>();
  for (const move of moves) {
    let parent = byId.get(move.id)?.parentId;
    while (parent && !ancestors.has(parent)) {
      ancestors.add(parent);
      parent = byId.get(parent)?.parentId;
    }
  }
  const depth = (id: string) => {
    let count = 0,
      node = byId.get(id);
    while (node?.parentId) {
      count++;
      node = byId.get(node.parentId);
    }
    return count;
  };
  const frames: Command[] = [];
  for (const id of [...ancestors].sort((a, b) => depth(b) - depth(a))) {
    const frame = byId.get(id)!;
    const members = [...byId.values()].filter(node => node.parentId === id && !node.stackId);
    if (!members.length) continue;
    const x = Math.min(frame.x, ...members.map(node => node.x - 24));
    const y = Math.min(frame.y, ...members.map(node => node.y - 45));
    const right = Math.max(frame.x + frame.width, ...members.map(node => node.x + node.width + 24));
    const bottom = Math.max(frame.y + frame.height, ...members.map(node => node.y + node.height + 25));
    const patch = { x, y, width: right - x, height: bottom - y };
    if (x === frame.x && y === frame.y && patch.width === frame.width && patch.height === frame.height) continue;
    if (frame.locked) throw new Error("布局所属分组已锁定，请先解锁");
    Object.assign(frame, patch);
    frames.push({ type: "patch_node", id, patch });
  }
  return frames.length
    ? { type: "batch", commands: [{ type: "move_nodes", moves }, ...frames] }
    : { type: "move_nodes", moves };
}
