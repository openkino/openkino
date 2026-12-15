import { fitViewport, selectionBounds, type Bounds } from "../domain/geometry";
import type { Viewport } from "./types";

/** Where the canvas should glide so the user sees what an Agent just touched.
 * Undefined when those nodes already sit comfortably inside the view. */
export function agentFollowTarget(
  view: Viewport,
  nodes: readonly Bounds[],
  area: { left: number; width: number; height: number },
  margin = 0.1,
): Viewport | undefined {
  const bounds = selectionBounds(nodes);
  if (!bounds) return undefined;
  const width = area.width - area.left;
  const screen = {
    left: bounds.x * view.zoom + view.x,
    top: bounds.y * view.zoom + view.y,
    right: (bounds.x + bounds.width) * view.zoom + view.x,
    bottom: (bounds.y + bounds.height) * view.zoom + view.y,
  };
  if (
    screen.left >= area.left + width * margin &&
    screen.right <= area.left + width * (1 - margin) &&
    screen.top >= area.height * margin &&
    screen.bottom <= area.height * (1 - margin)
  )
    return undefined;
  // Keep the user's zoom; only zoom out when the touched nodes cannot fit.
  const fitted = fitViewport([bounds], { width, height: area.height }, 120, view.zoom);
  return { ...fitted, x: fitted.x + area.left };
}

/** A slingshot glide sized in screen pixels, so long pans never swing wildly:
 * a short pull back (at most 14 px), a release that starts from rest, one small
 * overshoot (at most 28 px) and a settle. Duration grows with distance. */
export function glidePlan(
  from: Viewport,
  to: Viewport,
  reducedMotion = false,
  options: { pullBack?: boolean; center?: { x: number; y: number } } = {},
) {
  const distance = Math.max(1, Math.hypot(to.x - from.x, to.y - from.y));
  const pull = options.pullBack === false ? 0 : Math.min(0.06, 14 / distance),
    overshoot = Math.min(0.06, 28 / distance);
  const duration = reducedMotion ? 0 : Math.min(820, Math.max(360, 260 + 110 * Math.log2(1 + distance / 150)));
  const draw = 0.16; // share of the time spent drawing back
  // Underdamped spring released from rest; its single overshoot peaks two thirds
  // into the release so travel reads as a glide, not a jump. A tiny linear
  // correction lands exactly on the target.
  const w = 1.5 * Math.PI,
    k = -(w / Math.PI) * Math.log(overshoot / (1 + pull));
  const spring = (u: number) => 1 - (1 + pull) * Math.exp(-k * u) * (Math.cos(w * u) + (k / w) * Math.sin(w * u));
  const residual = spring(1) - 1;
  const progress = (t: number) => {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    if (t < draw) return -pull * Math.sin((Math.PI / 2) * (t / draw));
    const u = (t - draw) / (1 - draw);
    return spring(u) - residual * u;
  };
  return {
    duration,
    progress,
    at(t: number): Viewport {
      const p = progress(t);
      const c = options.center;
      if (!c || from.zoom === to.zoom)
        return {
          x: from.x + (to.x - from.x) * p,
          y: from.y + (to.y - from.y) * p,
          zoom: from.zoom + (to.zoom - from.zoom) * Math.min(1, Math.max(0, p)),
        };
      // Zooming: fly the world point under the screen centre and scale geometrically,
      // so the target approaches the centre in a straight line instead of swinging.
      const world = (v: Viewport) => ({ x: (c.x - v.x) / v.zoom, y: (c.y - v.y) / v.zoom });
      const a = world(from),
        b = world(to);
      const zoom = from.zoom * Math.pow(to.zoom / from.zoom, Math.min(1, Math.max(0, p)));
      const x = a.x + (b.x - a.x) * p,
        y = a.y + (b.y - a.y) * p;
      return { x: c.x - x * zoom, y: c.y - y * zoom, zoom };
    },
  };
}

/** Node ids a successful Agent write reports (nodeId, nodeIds, outputs[].nodeId). */
export function touchedNodeIds(result: unknown): string[] {
  if (!result || typeof result !== "object") return [];
  const value = result as { nodeId?: unknown; nodeIds?: unknown; outputs?: unknown };
  const ids = [
    value.nodeId,
    ...(Array.isArray(value.nodeIds) ? value.nodeIds : []),
    ...(Array.isArray(value.outputs) ? value.outputs.map(output => (output as { nodeId?: unknown })?.nodeId) : []),
  ];
  return [...new Set(ids.filter((id): id is string => typeof id === "string"))].slice(0, 50);
}
