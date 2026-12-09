import type { Viewport } from "../ipc/types";

export interface Point {
  x: number;
  y: number;
}
export interface Bounds extends Point {
  width: number;
  height: number;
}
export const MIN_ZOOM = 0.05;
export const MAX_ZOOM = 8;

function valid(...values: number[]) {
  if (!values.every(Number.isFinite))
    throw new Error("Geometry requires finite numbers");
}
function viewportValid(viewport: Viewport) {
  valid(viewport.x, viewport.y, viewport.zoom);
  if (viewport.zoom <= 0) throw new Error("Zoom must be positive");
}

export function screenToWorld(point: Point, viewport: Viewport): Point {
  valid(point.x, point.y);
  viewportValid(viewport);
  return {
    x: (point.x - viewport.x) / viewport.zoom,
    y: (point.y - viewport.y) / viewport.zoom,
  };
}
export function worldToScreen(point: Point, viewport: Viewport): Point {
  valid(point.x, point.y);
  viewportValid(viewport);
  return {
    x: point.x * viewport.zoom + viewport.x,
    y: point.y * viewport.zoom + viewport.y,
  };
}
export function zoomAtPoint(
  viewport: Viewport,
  screenPoint: Point,
  nextZoom: number,
): Viewport {
  valid(nextZoom);
  const anchor = screenToWorld(screenPoint, viewport);
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, nextZoom));
  return {
    x: screenPoint.x - anchor.x * zoom,
    y: screenPoint.y - anchor.y * zoom,
    zoom,
  };
}
export function selectionBounds(nodes: readonly Bounds[]): Bounds | null {
  if (nodes.length === 0) return null;
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const node of nodes) {
    valid(node.x, node.y, node.width, node.height);
    if (node.width < 0 || node.height < 0)
      throw new Error("Bounds cannot have negative dimensions");
    left = Math.min(left, node.x);
    top = Math.min(top, node.y);
    right = Math.max(right, node.x + node.width);
    bottom = Math.max(bottom, node.y + node.height);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
}
export function fitViewport(
  nodes: readonly Bounds[],
  viewportSize: { width: number; height: number },
  padding = 80,
  maxZoom = MAX_ZOOM,
): Viewport {
  valid(viewportSize.width, viewportSize.height, padding, maxZoom);
  if (viewportSize.width <= 0 || viewportSize.height <= 0 || padding < 0)
    throw new Error("Invalid viewport size or padding");
  if (maxZoom < MIN_ZOOM) throw new Error("Invalid maximum zoom");
  const bounds = selectionBounds(nodes);
  if (!bounds) return { x: 0, y: 0, zoom: 1 };
  const availableWidth = Math.max(1, viewportSize.width - padding * 2);
  const availableHeight = Math.max(1, viewportSize.height - padding * 2);
  const zoom = Math.max(
    MIN_ZOOM,
    Math.min(
      MAX_ZOOM,
      maxZoom,
      availableWidth / Math.max(1, bounds.width),
      availableHeight / Math.max(1, bounds.height),
    ),
  );
  return {
    x: (viewportSize.width - bounds.width * zoom) / 2 - bounds.x * zoom,
    y: (viewportSize.height - bounds.height * zoom) / 2 - bounds.y * zoom,
    zoom,
  };
}
export function intersects(a: Bounds, b: Bounds): boolean {
  for (const bounds of [a, b]) {
    valid(bounds.x, bounds.y, bounds.width, bounds.height);
    if (bounds.width < 0 || bounds.height < 0)
      throw new Error("Bounds cannot have negative dimensions");
  }
  return (
    a.x <= b.x + b.width &&
    a.x + a.width >= b.x &&
    a.y <= b.y + b.height &&
    a.y + a.height >= b.y
  );
}
export function normalizeBounds(from: Point, to: Point): Bounds {
  valid(from.x, from.y, to.x, to.y);
  return {
    x: Math.min(from.x, to.x),
    y: Math.min(from.y, to.y),
    width: Math.abs(to.x - from.x),
    height: Math.abs(to.y - from.y),
  };
}
