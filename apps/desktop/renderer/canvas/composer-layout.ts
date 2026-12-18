import type { Rect } from '../../../../packages/shared/domain/node-placement';

/** Screen-space overlay dimensions for the canvas composer. The canvas
 * node scales independently; editing controls stay readable at a fixed width. */
export const COMPOSER_WIDTH = 512;

/** Leave the fixed header, tool rail and corner controls usable. If an editor
 * spans both minimap corners, reserve their strip rather than moving the map
 * into the same editor at the top right. */
function composerArea(canvas: { width: number; height: number }, width: number, leftInset: number, anchor: number) {
  const leftEdge = Math.min(Math.max(0, leftInset), Math.max(0, canvas.width));
  const rightEdge = Math.max(leftEdge, canvas.width - 12);
  const actualWidth = Math.min(Math.max(0, width), rightEdge - leftEdge);
  const left = Math.max(leftEdge, Math.min(anchor - actualWidth / 2, rightEdge - actualWidth));
  // Side placement can change x later; reserve whenever this width could span
  // both corners, so every candidate has the same collision-free bounds.
  const spansCorners = actualWidth > canvas.width - 344;
  const bottomInset = spansCorners ? (canvas.width < 440 ? 224 : 182) : canvas.width < 440 ? 112 : 76;
  const top = Math.min(56, Math.max(0, canvas.height));
  const bottom = Math.max(top, canvas.height - bottomInset);
  // Between the bottom-left zoom/minimap block and the bottom-right buttons the
  // editor may extend almost to the window edge.
  const openBottom = Math.max(top, canvas.height - 12);
  const clearOfCorners = (x: number) => x >= 300 && x + actualWidth <= canvas.width - 180;
  return {
    width: actualWidth,
    left,
    leftEdge,
    rightEdge,
    top,
    bottom: clearOfCorners(left) ? openBottom : bottom,
    strictBottom: bottom,
    openBottom,
    clearOfCorners,
  };
}

function boundedComposer(
  area: ReturnType<typeof composerArea>,
  left: number,
  top: number,
  minimumHeight: number,
  preferredHeight: number,
) {
  const finalLeft = Math.max(area.leftEdge, Math.min(left, area.rightEdge - area.width));
  const bottom = area.clearOfCorners(finalLeft) ? area.openBottom : area.strictBottom;
  const height = Math.max(0, Math.min(preferredHeight, bottom - area.top));
  const boundedTop = Math.max(area.top, Math.min(top, bottom - height));
  return {
    width: area.width,
    left: finalLeft,
    top: boundedTop,
    minHeight: Math.min(Math.max(0, minimumHeight), height),
    maxHeight: height,
  };
}

export function composerPosition(
  node: { x: number; y: number; width: number; height: number },
  width = COMPOSER_WIDTH,
) {
  return {
    width,
    left: node.x + node.width / 2 - width / 2,
    top: node.y + node.height + 8,
  };
}

/** Slot selection needs an editor in the window even when its card hugs an edge. */
export function slotComposerPosition(
  node: { x: number; y: number; width: number; height: number },
  canvas: { width: number; height: number },
  width: number,
  minimumHeight = 200,
  leftInset = 64,
  toolbarTop?: number,
) {
  const area = composerArea(canvas, width, leftInset, node.x + node.width / 2);
  const actualWidth = area.width;
  const position = composerPosition(node, actualWidth);
  const left = area.left;
  const availableBelow = area.bottom - Math.max(area.top, position.top);
  // Prefer the node-bottom anchor when its minimum editor height fits. The
  // prompt area can scroll inside the remaining height instead of covering
  // neighboring nodes in a row by moving the entire editor beside this card.
  // A slight shortage must not force the editor back over the selected node's
  // floating toolbar; keep the reference row and submit controls reachable.
  if (availableBelow >= 160 && availableBelow < minimumHeight) {
    // Prefer a full-height editor above the toolbar when it fits there.
    const barrierTop = toolbarTop ?? node.y;
    const spaceAbove = Math.min(area.bottom, barrierTop - 8) - area.top;
    if (spaceAbove >= minimumHeight) {
      const height = Math.min(412, spaceAbove);
      return boundedComposer(area, left, barrierTop - height - 8, minimumHeight, height);
    }
    return boundedComposer(area, left, position.top, minimumHeight, availableBelow);
  }
  if (availableBelow < minimumHeight) {
    const sideTop = Math.max(area.top, Math.min(node.y, area.bottom - 412));
    if (node.x + node.width + 4 >= area.leftEdge && node.x + node.width + 4 + actualWidth <= area.rightEdge)
      return boundedComposer(area, node.x + node.width + 4, sideTop, minimumHeight, 412);
    if (node.x - 4 - actualWidth >= leftInset)
      return boundedComposer(area, node.x - 4 - actualWidth, sideTop, minimumHeight, 412);
    // No side fits: put the scrollable editor above the toolbar (or the node
    // if it has no toolbar), never directly over its reference controls.
    const barrierTop = toolbarTop ?? node.y;
    const spaceAbove = Math.min(area.bottom, barrierTop - 8) - area.top;
    if (spaceAbove >= 160) {
      const height = Math.min(412, spaceAbove);
      return boundedComposer(area, left, barrierTop - height - 8, minimumHeight, height);
    }
    return boundedComposer(area, left, area.bottom - 412, minimumHeight, 412);
  }
  return boundedComposer(area, left, position.top, minimumHeight, Math.min(412, availableBelow));
}

/** Expanded stacks need the prompt beside the whole visible row, not over a member. */
export function stackComposerPosition(
  node: { x: number; y: number; width: number; height: number },
  canvas: { width: number; height: number },
  width: number,
  minimumHeight = 160,
) {
  // The canvas tool rail remains interactive beside an editor in a narrow
  // workspace, including when the Agent panel has been widened.
  const leftInset = 64;
  const area = composerArea(canvas, width, leftInset, node.x + node.width / 2);
  const left = area.left;
  const below = node.y + node.height + 8;
  const availableBelow = area.bottom - Math.max(area.top, below);
  if (availableBelow >= minimumHeight)
    return boundedComposer(area, left, below, minimumHeight, Math.min(200, availableBelow));
  const availableAbove = Math.min(area.bottom, node.y - 8) - area.top;
  if (availableAbove >= minimumHeight) {
    const height = Math.min(200, availableAbove);
    return boundedComposer(area, left, node.y - height - 8, minimumHeight, height);
  }
  return slotComposerPosition(node, canvas, width, minimumHeight, leftInset);
}

export const minimapCorners = ['left', 'right', 'top-right'] as const;
export type MinimapCorner = (typeof minimapCorners)[number];

// Use CSS-measured candidates, in canvas pixels. Even when every corner is
// occupied, never trade access to the prompt for access to the overview.
export function minimapSideForComposer(
  composer: Rect,
  corners: readonly { side: MinimapCorner; rect: Rect }[],
  blocked: readonly Rect[] = [],
): MinimapCorner | undefined {
  const overlaps = (a: Rect, b: Rect) =>
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  const clear = corners.filter(c => !overlaps(c.rect, composer));
  return (clear.find(c => !blocked.some(b => overlaps(c.rect, b))) ?? clear[0])?.side;
}
