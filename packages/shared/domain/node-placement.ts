// Resolve one new card or the bounding box of a rigid block.
// All geometry is in world units. Supply footprints INCLUDING titles, clearance,
// and fixed UI exclusions already projected from canvas-local screen pixels.
export type Point = Readonly<{ x: number; y: number }>;
export type Rect = Point & Readonly<{ width: number; height: number }>;
export type Placement = Readonly<{
  preferred: Rect;
  occupied: readonly Rect[];
  safe?: Rect;
  overlays?: readonly Rect[];
}>;
export type Result = Point & { route: 'visible' | 'nearby' | 'overflow' };

type Barrier = { left: number; top: number; right: number; bottom: number };

function check(r: Rect) {
  if (
    ![r.x, r.y, r.width, r.height, r.x + r.width, r.y + r.height].every(Number.isFinite) ||
    r.width <= 0 ||
    r.height <= 0
  )
    throw new RangeError('Invalid rectangle');
}

// Obstacles exclude OPEN intervals of new top-left coordinates. Contact with
// an edge is legal because callers have already included the required spacing.
function barrier(block: Rect, obstacle: Rect): Barrier {
  check(obstacle);
  return {
    left: obstacle.x - block.width,
    right: obstacle.x + obstacle.width,
    top: obstacle.y - block.height,
    bottom: obstacle.y + obstacle.height,
  };
}

const clamp = (x: number, low: number, high: number) => Math.min(high, Math.max(low, x));

// When the request is blocked, take the first free point along a ray.
// Intervals are sorted in the direction of travel. Do not move existing cards.
function escape(origin: number, intervals: [number, number][], direction: 1 | -1) {
  const index = direction === 1 ? 0 : 1;
  intervals.sort((a, b) => direction * (a[index] - b[index]));
  let x = origin;
  for (const [a, b] of intervals) if (a < x && x < b) x = direction === 1 ? b : a;
  return x;
}

export function resolveInsert({ preferred: p, occupied, safe, overlays = [] }: Placement): Result {
  check(p);
  const hard = occupied.map(o => barrier(p, o));
  const cost = (q: Point) => (q.x - p.x) ** 2 + (q.y - p.y) ** 2;
  // Stable ties prefer right, then down, regardless of obstacle input order.
  const compare = (a: Point, b: Point) => cost(a) - cost(b) || b.x - a.x || b.y - a.y;
  if (safe) {
    check(safe);
    const x0 = safe.x,
      x1 = x0 + safe.width - p.width;
    const y0 = safe.y,
      y1 = y0 + safe.height - p.height;
    if (x0 <= x1 && y0 <= y1) {
      const blocked = hard
        .concat(overlays.map(o => barrier(p, o)))
        .filter(r => r.left < x1 && r.right > x0 && r.top < y1 && r.bottom > y0)
        .sort((a, b) => a.top - b.top || a.bottom - b.bottom);
      const columns = new Set([clamp(p.x, x0, x1), x0, x1]);
      for (const r of blocked) {
        if (x0 <= r.left && r.left <= x1) columns.add(r.left);
        if (x0 <= r.right && r.right <= x1) columns.add(r.right);
      }
      let best: Point | undefined;
      for (const x of [...columns].sort((a, b) => Math.abs(a - p.x) - Math.abs(b - p.x))) {
        if (best && (x - p.x) ** 2 > cost(best)) break;
        const consider = (low: number, high: number) => {
          if (low > high) return;
          const q = { x, y: clamp(p.y, low, high) };
          if (!best || compare(q, best) < 0) best = q;
        };
        let cursor = y0;
        for (const r of blocked) {
          if (x <= r.left || r.right <= x || r.bottom <= cursor) continue;
          consider(cursor, Math.min(y1, r.top));
          cursor = r.bottom;
          if (cursor > y1) break;
        }
        consider(cursor, y1);
        if (best && cost(best) === 0) break;
      }
      if (best) return { ...best, route: 'visible' };
    }
  }
  // A full view or a background task must never trigger a full-board repack.
  // Nearby is a deterministic four-direction fallback, not a global optimum.
  const xs: [number, number][] = [],
    ys: [number, number][] = [];
  for (const r of hard) {
    if (r.top < p.y && p.y < r.bottom) xs.push([r.left, r.right]);
    if (r.left < p.x && p.x < r.right) ys.push([r.top, r.bottom]);
  }
  const candidates = [
    { x: escape(p.x, xs, 1), y: p.y },
    { x: escape(p.x, xs, -1), y: p.y },
    { x: p.x, y: escape(p.y, ys, 1) },
    { x: p.x, y: escape(p.y, ys, -1) },
  ];
  return { ...candidates.sort(compare)[0], route: safe ? 'overflow' : 'nearby' };
}

export type InsertArea = { safe: Rect; block: Rect[]; prefer: Rect[] };
export type InsertIntent =
  | { kind: 'point' | 'center'; area: InsertArea }
  | { kind: 'beside'; sourceId: string; area?: InsertArea }
  | { kind: 'nearby' };

export function pad(r: Rect, margin: number): Rect {
  return { x: r.x - margin, y: r.y - margin, width: r.width + 2 * margin, height: r.height + 2 * margin };
}

// One immutable layer snapshot per write. Columns accelerate repeated area
// queries (including soft obstructions), without trusting a renderer-side
// revision cache. The fallback considers the entire layer, even offscreen.
export class CanvasSpatialIndex {
  private readonly columns = new Map<number, Rect[]>();

  private readonly wide: Rect[] = [];

  private readonly all: Rect[] = [];

  private readonly span = 512;

  constructor(boxes: Iterable<Rect>, margin = 0) {
    for (const box of boxes) {
      const r = pad(box, margin);
      check(r);
      this.all.push(r);
      const first = Math.floor(r.x / this.span),
        last = Math.floor((r.x + r.width) / this.span);
      if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || last - first > 16) {
        this.wide.push(r);
        continue;
      }
      for (let i = first; i <= last; i++) {
        const cells = this.columns.get(i);
        if (cells) cells.push(r);
        else this.columns.set(i, [r]);
      }
    }
  }

  private intersecting(b: Rect) {
    check(b);
    const first = Math.floor(b.x / this.span),
      last = Math.floor((b.x + b.width) / this.span);
    if (!Number.isSafeInteger(first) || !Number.isSafeInteger(last) || last - first > 1024) return this.all;
    const hits = new Set<Rect>();
    const visit = (r: Rect) => {
      if (r.x < b.x + b.width && r.x + r.width > b.x && r.y < b.y + b.height && r.y + r.height > b.y) hits.add(r);
    };
    this.wide.forEach(visit);
    for (let i = first; i <= last; i++) this.columns.get(i)?.forEach(visit);
    return [...hits];
  }

  place(preferred: Rect, area?: InsertArea): Result {
    if (area) {
      const result = placeInArea(preferred, this.intersecting(area.safe), area);
      if (result.route === 'visible') return result;
    }
    const nearby = resolveInsert({ preferred, occupied: this.all });
    return area ? { ...nearby, route: 'overflow' } : nearby;
  }
}

export function placeInArea(preferred: Rect, occupied: readonly Rect[], area?: InsertArea) {
  const input = { preferred, occupied, safe: area?.safe, overlays: area?.block };
  if (area?.prefer.length) {
    const ideal = resolveInsert({ ...input, overlays: [...area.block, ...area.prefer] });
    if (ideal.route === 'visible') return ideal;
  }
  return resolveInsert(input);
}
