import { selectionBounds } from '../domain/geometry';
import { LAYOUT, packCards, sourceOutputPositions, type LayoutRect } from '../domain/layout-rules';

type Rect = LayoutRect;
type LayoutNode = Rect & { id?: string; kind?: string; parentId?: string; stackId?: string; createdAt?: string };
export interface MediaPlacementOptions {
  /** A connected source; dated boards retain full-layout chronological packing. */
  anchor?: Rect;
  /** Composite hierarchies/explicit group interiors already have local geometry. */
  preserveOffsets?: boolean;
  /** Used for a layout-only generation batch, never for ordinary groups. */
  compact?: boolean;
  submissionTimes?: ReadonlyMap<string, number>;
  /** Existing terminal outputs of the same source/kind/name family. */
  sourcePeers?: readonly Rect[];
}

const GAP = 48; // Established duplicate clearance; insertion uses LAYOUT below.

function overlaps(a: Rect, b: Rect, gap = GAP, title = 0): boolean {
  return (
    a.x < b.x + b.width + gap &&
    a.x + a.width + gap > b.x &&
    a.y < b.y + b.height + gap + title &&
    a.y + a.height + gap + title > b.y
  );
}

/** Match full-layout ordering and recursively measured group sizes without writes.
 * A Project-aware caller supplies task submission times; complex topology stays in ELK. */
export function packedMediaPositions(
  nodes: readonly LayoutNode[],
  compact = false,
  submissionTimes?: ReadonlyMap<string, number>,
) {
  const children = new Map<string, LayoutNode[]>();
  for (const n of nodes) {
    const parent = n.stackId ?? n.parentId;
    if (parent) children.set(parent, [...(children.get(parent) ?? []), n]);
  }
  const times = new Map<LayoutNode, number>();
  const timeOf = (node: LayoutNode): number => {
    if (times.has(node)) return times.get(node)!;
    const time = (node.id ? submissionTimes?.get(node.id) : undefined) ?? Date.parse(node.createdAt ?? '');
    const memberTimes = [time, ...(node.id ? (children.get(node.id) ?? []) : []).map(timeOf)].filter(Number.isFinite);
    const latest = memberTimes.length ? Math.max(...memberTimes) : -Infinity;
    times.set(node, latest);
    return latest;
  };
  const roots = nodes.filter(n => !n.parentId && !n.stackId);
  const chronological = roots.some(n => Number.isFinite(timeOf(n)));
  const ordered = chronological
    ? [...roots].sort((a, b) => {
        const left = timeOf(a),
          right = timeOf(b);
        return left === right ? 0 : left < right ? -1 : 1;
      })
    : roots;
  const sizeOf = (node: LayoutNode): { width: number; height: number } => {
    const members = node.id ? (children.get(node.id) ?? []) : [];
    if (node.kind !== 'group' || !members.length) return node;
    const chronological = members.some(n => Number.isFinite(timeOf(n)));
    const ordered = [...members].sort((a, b) => (timeOf(a) === timeOf(b) ? 0 : timeOf(a) < timeOf(b) ? -1 : 1));
    const packed = packCards(ordered.map(sizeOf), false, LAYOUT.ratio, chronological);
    return {
      width: Math.max(240, packed.width + LAYOUT.groupWidth),
      height: Math.max(160, packed.height + LAYOUT.groupHeight),
    };
  };
  const packed = packCards(ordered.map(sizeOf), compact, LAYOUT.ratio, chronological);
  return { ...packed, ordered };
}

/** Translate only new rectangles, preserving their internal shelf/column.
 * Search obstacle boundaries rather than a coarse grid or an arbitrary retry cap. */
export function avoidMediaOverlap<T extends Rect>(
  nodes: T[],
  occupied: readonly Rect[],
  maxRight = Infinity,
  columnOnly = false,
  compact = false,
): T[] {
  const bounds = selectionBounds(nodes);
  if (!bounds) return nodes;
  const gap = compact ? LAYOUT.compactGap : LAYOUT.nodeGap;
  const clear = (a: Rect, b: Rect) => overlaps(a, b, gap, LAYOUT.title);
  const xs = new Set([bounds.x]);
  if (!columnOnly)
    for (const other of occupied) {
      const x = other.x + other.width + gap;
      if (x >= bounds.x && x + bounds.width <= maxRight) xs.add(x);
    }
  let best: { x: number; y: number; distance: number } | undefined;
  for (const x of [...xs].sort((a, b) => a - b)) {
    if (best && x - bounds.x > best.distance) break;
    const candidate = { ...bounds, x };
    // Empty shelf cells are usable: test actual new cards, not the block's
    // bounding box (which may surround an existing card on an earlier shelf).
    // Each pass crosses at least one card/obstacle boundary.
    for (let pass = 0; pass <= occupied.length * nodes.length; pass++) {
      const blockers = nodes.flatMap(node => {
        const moved = { ...node, x: node.x + candidate.x - bounds.x, y: node.y + candidate.y - bounds.y };
        return occupied.filter(other => clear(moved, other)).map(other => ({ node, other }));
      });
      if (!blockers.length) break;
      candidate.y = Math.max(
        ...blockers.map(({ node, other }) => other.y + other.height + gap + LAYOUT.title - (node.y - bounds.y)),
      );
    }
    const distance = candidate.x - bounds.x + candidate.y - bounds.y;
    if (!best || distance < best.distance) best = { ...candidate, distance };
  }
  return nodes.map(node => ({ ...node, x: node.x + best!.x - bounds.x, y: node.y + best!.y - bounds.y }));
}

/** Synchronous incremental counterpart of full organization. Existing nodes are
 * fixed obstacles: project the shared shelf plan relative to an existing anchor,
 * then move only the new block if its ideal position is occupied. */
export function placeMediaGroup<T extends Rect>(
  nodes: T[],
  occupied: readonly Rect[],
  maxRight = Infinity,
  options: MediaPlacementOptions = {},
): T[] {
  if (!nodes.length) return nodes;
  const input = nodes as (T & LayoutNode)[];
  const existing = occupied as readonly LayoutNode[];
  const hierarchy = input.some(
    n =>
      (n.parentId && input.some(parent => parent.id === n.parentId)) ||
      (n.stackId && input.some(parent => parent.id === n.stackId)),
  );
  const chronological = [...input, ...existing].some(n =>
    Number.isFinite((n.id ? options.submissionTimes?.get(n.id) : undefined) ?? Date.parse(n.createdAt ?? '')),
  );
  let arranged: T[];
  const column = !!options.anchor && !chronological;
  if (options.preserveOffsets || hierarchy) arranged = nodes.map(node => ({ ...node }));
  else if (column) {
    const peers = options.sourcePeers ?? [];
    const points = sourceOutputPositions(options.anchor!, [...peers, ...nodes], options.sourcePeers !== undefined);
    arranged = nodes.map((node, i) => ({ ...node, ...points[peers.length + i] }));
  } else {
    const plan = packedMediaPositions([...existing, ...input], options.compact, options.submissionTimes);
    // Object identity distinguishes raw rectangles without IDs, too.
    const anchor = plan.ordered.find(node => existing.includes(node));
    const anchorIndex = anchor ? plan.ordered.indexOf(anchor) : -1;
    const origin = anchor
      ? { x: anchor.x - plan.positions[anchorIndex].x, y: anchor.y - plan.positions[anchorIndex].y }
      : {
          x: Math.min(...nodes.map(n => n.x)),
          y: Math.min(...nodes.map(n => n.y)) - LAYOUT.title,
        };
    arranged = input.map(node => {
      const index = plan.ordered.indexOf(node);
      // An externally parented new child is a local block, not a root-board item.
      if (index < 0) return { ...node };
      return { ...node, x: origin.x + plan.positions[index].x, y: origin.y + plan.positions[index].y };
    });
  }
  const bounds = selectionBounds(arranged)!;
  if (Number.isFinite(maxRight) && bounds.x + bounds.width > maxRight && !column) {
    const x = Math.min(...nodes.map(node => node.x));
    arranged = arranged.map(node => ({ ...node, x: node.x + x - bounds.x }));
  }
  const obstacles = existing.filter(node => !node.stackId);
  const peerGrid =
    column && options.sourcePeers !== undefined && options.sourcePeers.length + nodes.length >= LAYOUT.peerThreshold;
  return avoidMediaOverlap(arranged, obstacles, maxRight, column, options.compact || peerGrid);
}

/** Duplicate beside its source when possible; otherwise choose the nearest
 * clear cardinal lane. This changes placement only, never copied content. */
export function duplicateOffsetNearSource(source: Rect, occupied: readonly Rect[]): { x: number; y: number } {
  const preferred = {
    x: source.x + source.width + 80,
    y: source.y,
    width: source.width,
    height: source.height,
  };
  const colliding = (candidate: Rect) => occupied.filter(other => overlaps(candidate, other));
  if (!colliding(preferred).length) return { x: preferred.x - source.x, y: 0 };

  const lanes = [
    { direction: 'right', x: preferred.x, y: source.y },
    { direction: 'below', x: source.x, y: source.y + source.height + 80 },
    { direction: 'above', x: source.x, y: source.y - source.height - 80 },
    { direction: 'left', x: source.x - source.width - 80, y: source.y },
  ] as const;
  const resolved = lanes.map((lane, order) => {
    const candidate = { ...source, x: lane.x, y: lane.y };
    for (let attempt = 0; attempt <= occupied.length; attempt++) {
      const blockers = colliding(candidate);
      if (!blockers.length) return { candidate, order };
      if (lane.direction === 'right')
        candidate.x = Math.max(candidate.x, ...blockers.map(other => other.x + other.width + GAP));
      else if (lane.direction === 'below')
        candidate.y = Math.max(candidate.y, ...blockers.map(other => other.y + other.height + GAP));
      else if (lane.direction === 'above')
        candidate.y = Math.min(candidate.y, ...blockers.map(other => other.y - source.height - GAP));
      else candidate.x = Math.min(candidate.x, ...blockers.map(other => other.x - source.width - GAP));
    }
    throw new Error('附近画布空间不足，无法放置复制节点');
  });
  const nonnegative = resolved.filter(item => item.candidate.x >= 0 && item.candidate.y >= 0);
  const ranked = nonnegative.length ? nonnegative : resolved;
  ranked.sort(
    (a, b) =>
      Math.abs(a.candidate.x - source.x) +
        Math.abs(a.candidate.y - source.y) -
        Math.abs(b.candidate.x - source.x) -
        Math.abs(b.candidate.y - source.y) || a.order - b.order,
  );
  return {
    x: ranked[0].candidate.x - source.x,
    y: ranked[0].candidate.y - source.y,
  };
}
