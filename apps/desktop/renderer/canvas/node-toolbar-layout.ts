import { WINDOW_DRAG_STRIP_HEIGHT } from '../shell/WindowDragStrip';

/** Gap between a floating node toolbar and the window drag strip or the node. */
export const NODE_TOOLBAR_GAP = 8;
/** The drag strip sits above the canvas and takes every click under it. */
export const NODE_TOOLBAR_MIN_TOP = WINDOW_DRAG_STRIP_HEIGHT + NODE_TOOLBAR_GAP;

type Rect = { left: number; top: number; width: number; height: number };

/**
 * Screen-space top for a selected node's floating toolbar. It prefers its spot
 * above the node; when that would slide under the window drag strip it flips
 * below the node, and if the space below is off-canvas or taken by the
 * node's prompt editor it stays just under the strip, over the node's top edge.
 */
export function nodeToolbarTop({
  aboveTop,
  node,
  height,
  canvasHeight,
  avoid,
}: {
  aboveTop: number;
  node: Rect;
  height: number;
  canvasHeight: number;
  avoid?: Rect;
}) {
  if (aboveTop >= NODE_TOOLBAR_MIN_TOP) return aboveTop;
  const belowTop = node.top + node.height + NODE_TOOLBAR_GAP;
  const fitsBelow = belowTop + height <= canvasHeight - NODE_TOOLBAR_GAP;
  const blocked =
    avoid !== undefined &&
    avoid.top < belowTop + height &&
    avoid.top + avoid.height > belowTop &&
    avoid.left < node.left + node.width &&
    avoid.left + avoid.width > node.left;
  return fitsBelow && !blocked ? belowTop : NODE_TOOLBAR_MIN_TOP;
}

/** Screen-space center for a floating node toolbar, kept clear of the canvas edges. */
export function nodeToolbarLeft({
  center,
  width,
  minLeft,
  maxRight,
}: {
  center: number;
  width: number;
  minLeft: number;
  maxRight: number;
}) {
  const min = minLeft + NODE_TOOLBAR_GAP + width / 2;
  const max = maxRight - NODE_TOOLBAR_GAP - width / 2;
  return min > max ? (minLeft + maxRight) / 2 : Math.min(max, Math.max(min, center));
}
