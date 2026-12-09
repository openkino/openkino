import type { CanvasNode, Command, Project } from "../../../../packages/shared/ipc/types";

type Point = { x: number; y: number };

// Validated project commands replace the nodes array. Keep each snapshot's index
// separate so a newer snapshot cannot hide a concurrent edit from a gesture.
const nodeIndexes = new WeakMap<CanvasNode[], Map<string, CanvasNode>>();

function nodesById(nodes: CanvasNode[]): Map<string, CanvasNode> {
  let index = nodeIndexes.get(nodes);
  if (!index) {
    index = new Map();
    for (const node of nodes) {
      // Match Array.find's first result even for an unvalidated duplicate ID.
      if (!index.has(node.id)) index.set(node.id, node);
    }
    nodeIndexes.set(nodes, index);
  }
  return index;
}

export const movedPastThreshold = (start: Point, point: Point, threshold = 4) =>
  Number.isFinite(point.x) &&
  Number.isFinite(point.y) &&
  Math.hypot(point.x - start.x, point.y - start.y) >= threshold;

export const canvasHotkeysBlocked = (state: {
  editing: boolean;
  timelineOpen: boolean;
  dialogOpen: boolean;
  foreignFocus: boolean;
}) =>
  state.editing || state.timelineOpen || state.dialogOpen || state.foreignFocus;

/** Build a validated command from a captured pointer gesture and current project. */
export function moveCommandFromPointer(
  project: Project,
  originals: CanvasNode[],
  start: Point,
  point: Point,
  zoom: number,
  snap: boolean,
): Command | null {
  if (!movedPastThreshold(start, point)) return null;
  if (!Number.isFinite(zoom) || zoom <= 0) throw new Error("无效画布缩放");
  const movable = originals.filter((node) => !node.locked);
  if (!movable.length) return null;
  const dx = (point.x - start.x) / zoom;
  const dy = (point.y - start.y) / zoom;
  const anchor = movable[0];
  const offsetX = snap ? Math.round((anchor.x + dx) / 20) * 20 - anchor.x : dx;
  const offsetY = snap ? Math.round((anchor.y + dy) / 20) * 20 - anchor.y : dy;
  const currentNodes = nodesById(project.nodes);
  const moves = movable.map((node) => {
    const current = currentNodes.get(node.id);
    if (
      !current ||
      current.locked ||
      current.x !== node.x ||
      current.y !== node.y
    )
      throw new Error("拖动期间节点已变化，本次移动未覆盖较新的修改。");
    return { id: node.id, x: node.x + offsetX, y: node.y + offsetY };
  });
  return { type: "move_nodes", moves };
}

export function resizeCommandFromPointer(
  project: Project,
  original: CanvasNode,
  start: Point,
  point: Point,
  zoom: number,
): Command | null {
  if (!movedPastThreshold(start, point) || original.locked) return null;
  if (!Number.isFinite(zoom) || zoom <= 0) throw new Error("无效画布缩放");
  const current = project.nodes.find((node) => node.id === original.id);
  if (
    !current ||
    current.locked ||
    current.width !== original.width ||
    current.height !== original.height
  )
    throw new Error("调整期间节点已变化，本次缩放未覆盖较新的修改。");
  const ratio = original.height / original.width;
  const width = Math.min(
    100000,
    100000 / ratio,
    Math.max(100, original.width + (point.x - start.x) / zoom),
  );
  const height =
    original.kind === "text" || original.kind === "group"
      ? Math.min(
          100000,
          Math.max(80, original.height + (point.y - start.y) / zoom),
        )
      : width * ratio;
  return { type: "patch_node", id: original.id, patch: { width, height } };
}
