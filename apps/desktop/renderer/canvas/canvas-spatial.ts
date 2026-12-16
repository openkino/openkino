import type { CanvasNode, Viewport } from "../../../../packages/shared/ipc/types";
import { worldToScreen } from "../../../../packages/shared/domain/geometry";
import type { Bounds } from "../../../../packages/shared/domain/geometry";
import { inlineStackFootprint, INLINE_STACK_GAP } from "../../../../packages/shared/domain/stack-footprint";

type Point = { x: number; y: number };
/** Keep recognizable covers at overview zoom; only tiny screen-space cards
 * become geometry placeholders. Large cards must not disappear at low zoom. */
export function isNodePlaceholder(node: CanvasNode, zoom: number, active: boolean, previous?: boolean): boolean {
  return (
    !active &&
    node.kind !== "group" &&
    // Already decoded covers survive small reversals around 8px. Once hidden,
    // they reappear at the existing 8px boundary, never at a larger threshold.
    Math.max(node.width, node.height) * zoom < (previous === false ? 6 : 8)
  );
}
/** A cubic curve stays within its control-point bounds. Keep crossing curves
 * even when both endpoint cards are outside the viewport. */
export function canvasCurveVisible(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  dx: number,
  viewport: Viewport,
  size: { width: number; height: number },
  padding = 200,
): boolean {
  const left = Math.min(ax, bx - dx, bx);
  const right = Math.max(ax, ax + dx, bx);
  return (
    right * viewport.zoom + viewport.x >= -padding &&
    left * viewport.zoom + viewport.x <= size.width + padding &&
    Math.max(ay, by) * viewport.zoom + viewport.y >= -padding &&
    Math.min(ay, by) * viewport.zoom + viewport.y <= size.height + padding
  );
}
export { INLINE_STACK_GAP };
/** A side panel or window resize should not hide the currently selected media. */
export function selectedBoundsClippedAfterShrink(
  bounds: Bounds,
  viewport: Viewport,
  before: { width: number; height: number },
  after: { width: number; height: number },
  inset = 24,
): boolean {
  if (after.width >= before.width && after.height >= before.height) return false;
  const topLeft = worldToScreen(bounds, viewport);
  const right = topLeft.x + bounds.width * viewport.zoom;
  const bottom = topLeft.y + bounds.height * viewport.zoom;
  return topLeft.x < inset || topLeft.y < inset || right > after.width - inset || bottom > after.height - inset;
}

export function screenRectsOverlap(
  a: { left: number; top: number; right: number; bottom: number },
  b: { left: number; top: number; right: number; bottom: number },
): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

/** Drawers overlay the canvas instead of shrinking it, so a size observer
 * cannot detect when an already selected card becomes covered. */
export function selectedBoundsCoveredByOverlay(
  bounds: Bounds,
  viewport: Viewport,
  overlay: { left: number; top: number; right: number; bottom: number },
): boolean {
  const topLeft = worldToScreen(bounds, viewport);
  return screenRectsOverlap(
    {
      left: topLeft.x,
      top: topLeft.y,
      right: topLeft.x + bounds.width * viewport.zoom,
      bottom: topLeft.y + bounds.height * viewport.zoom,
    },
    overlay,
  );
}

export function existingSelection(nodes: CanvasNode[], ids: string[]): string[] {
  const available = new Set(nodes.map(node => node.id));
  return [...new Set(ids)].filter(id => available.has(id));
}

/** Opening a stack should reveal all painted cards with the smallest possible
 * translation. If the row cannot fit at the current zoom, let the caller fit it. */
export function panViewportToRevealBounds(
  bounds: Bounds,
  viewport: Viewport,
  visible: { left: number; top: number; right: number; bottom: number },
): Viewport | undefined {
  const width = bounds.width * viewport.zoom;
  const height = bounds.height * viewport.zoom;
  if (
    visible.right <= visible.left ||
    visible.bottom <= visible.top ||
    width > visible.right - visible.left ||
    height > visible.bottom - visible.top
  )
    return undefined;
  const screen = worldToScreen(bounds, viewport);
  const dx =
    screen.x < visible.left
      ? visible.left - screen.x
      : screen.x + width > visible.right
        ? visible.right - screen.x - width
        : 0;
  const dy =
    screen.y < visible.top
      ? visible.top - screen.y
      : screen.y + height > visible.bottom
        ? visible.bottom - screen.y - height
        : 0;
  return dx || dy ? { ...viewport, x: viewport.x + dx, y: viewport.y + dy } : viewport;
}

export function visibleCanvasNodes(
  nodes: CanvasNode[],
  viewport: Viewport,
  size: { width: number; height: number },
  selection: string[] = [],
  padding = 200,
  pinned: readonly string[] = [],
  expandedStackIds: ReadonlySet<string> = new Set(),
  retained: ReadonlySet<string> = new Set(),
): CanvasNode[] {
  // A single selected card may own an editor. A multi-selection is model state,
  // not a reason to keep every offscreen media element mounted (Cmd+A can select
  // hundreds of images/videos). Only active UI/capture owners are explicit pins.
  const keepMounted = new Set([...(selection.length === 1 ? selection : []), ...pinned]);
  const membersByStack = new globalThis.Map<string, CanvasNode[]>();
  for (const member of nodes) {
    if (!member.stackId) continue;
    const members = membersByStack.get(member.stackId) ?? [];
    members.push(member);
    membersByStack.set(member.stackId, members);
  }
  return nodes.filter(node => {
    if (node.stackId) return false;
    if (keepMounted.has(node.id)) return true;
    // Enter at the normal margin, exit farther away to avoid media churn.
    const margin = retained.has(node.id) ? padding + 200 : padding;
    const point = worldToScreen(node, viewport);
    const visible = visibleSelectionBounds(node, nodes, expandedStackIds, membersByStack);
    return (
      point.x + Math.max(node.width, visible.width) * viewport.zoom >= -margin &&
      point.y + Math.max(node.height, visible.height) * viewport.zoom >= -margin &&
      point.x <= size.width + margin &&
      point.y <= size.height + margin
    );
  });
}
/** Paint outer groups before nested groups so a newly appended wrapper cannot
 * cover an existing inner group's hit area. Other nodes keep their prior order.
 */
export function canvasPaintOrder(visible: CanvasNode[], allNodes: CanvasNode[] = visible): CanvasNode[] {
  const byId = new globalThis.Map(allNodes.map(node => [node.id, node]));
  const depths = new globalThis.Map<string, number>();
  for (const node of visible) {
    if (node.kind !== "group" || depths.has(node.id)) continue;
    const chain: CanvasNode[] = [];
    const seen = new Set<string>();
    let current: CanvasNode | undefined = node;
    while (current && !depths.has(current.id)) {
      if (seen.has(current.id)) throw new Error("分组层级存在循环");
      seen.add(current.id);
      chain.push(current);
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
    let depth = current ? depths.get(current.id)! : -1;
    for (const ancestor of chain.reverse()) depths.set(ancestor.id, ++depth);
  }
  return [...visible].sort((a, b) =>
    a.kind === "group" && b.kind === "group"
      ? depths.get(a.id)! - depths.get(b.id)!
      : (a.kind === "group" ? -1 : 0) - (b.kind === "group" ? -1 : 0),
  );
}
/** The inline stack's visible cards can extend beyond its stored slot size. */
export function visibleSelectionBounds(
  node: CanvasNode,
  nodes: readonly CanvasNode[],
  expandedStackId?: string | ReadonlySet<string>,
  membersByStack?: ReadonlyMap<string, readonly CanvasNode[]>,
): { width: number; height: number } {
  if (node.kind !== "stack" || !node.stackInline) return node;
  const members = membersByStack
    ? (membersByStack.get(node.id) ?? [])
    : nodes.filter(member => member.stackId === node.id);
  const expanded =
    typeof expandedStackId === "string" ? expandedStackId === node.id : (expandedStackId?.has(node.id) ?? false);
  return inlineStackFootprint(node, members, expanded);
}
/** Fit the painted media cards, not just the stored size of their slot. */
export function canvasFitBounds(
  nodes: readonly CanvasNode[],
  expandedStackIds: ReadonlySet<string>,
  includeGroups = false,
): Bounds[] {
  const membersByStack = new globalThis.Map<string, CanvasNode[]>();
  for (const member of nodes) {
    if (!member.stackId) continue;
    const members = membersByStack.get(member.stackId) ?? [];
    members.push(member);
    membersByStack.set(member.stackId, members);
  }
  return nodes
    .filter(node => !node.stackId && (includeGroups || node.kind !== "group"))
    .map(node => {
      const visible = visibleSelectionBounds(node, nodes, expandedStackIds, membersByStack);
      return {
        x: node.x,
        y: node.y,
        width: Math.max(node.width, visible.width),
        height: Math.max(node.height, visible.height),
      };
    });
}
export function selectionFromScreenBox(
  nodes: CanvasNode[],
  start: Point,
  point: Point,
  viewport: Viewport,
  additive: string[] = [],
  expandedStackId?: string | ReadonlySet<string>,
): string[] {
  const left = Math.min(start.x, point.x),
    right = Math.max(start.x, point.x),
    top = Math.min(start.y, point.y),
    bottom = Math.max(start.y, point.y);
  const membersByStack = new globalThis.Map<string, CanvasNode[]>();
  for (const member of nodes) {
    if (!member.stackId) continue;
    const members = membersByStack.get(member.stackId) ?? [];
    members.push(member);
    membersByStack.set(member.stackId, members);
  }
  return [
    ...new Set([
      ...existingSelection(
        nodes.filter(node => !node.stackId),
        additive,
      ),
      ...nodes
        .filter(node => {
          if (node.stackId) return false;
          const p = worldToScreen(node, viewport);
          const visible = visibleSelectionBounds(node, nodes, expandedStackId, membersByStack);
          return (
            p.x < right &&
            p.y < bottom &&
            p.x + visible.width * viewport.zoom > left &&
            p.y + visible.height * viewport.zoom > top
          );
        })
        .map(node => node.id),
    ]),
  ];
}
