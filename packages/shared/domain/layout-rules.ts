import type { Project } from '../ipc/types';

/** Prompt submission, rather than completion, defines a generation's order. */
export function layoutSubmissionTimes(tasks: Project['tasks']) {
  const submitted = new Map<string, number>();
  for (const task of tasks) {
    const time = Date.parse(task.createdAt);
    if (!Number.isFinite(time)) continue;
    for (const id of new Set([
      task.nodeId,
      ...(task.resultNodeIds ?? []),
      ...(task.resultNodeId ? [task.resultNodeId] : []),
    ]))
      submitted.set(id, Math.max(submitted.get(id) ?? -Infinity, time));
  }
  return submitted;
}

/** Stable shelf packing: choose the arrangement that fits the viewport largest. */
export function packBlocks(sizes: { width: number; height: number }[], gap: number, ratio: number, alignRight = false) {
  if (!sizes.length) return { width: 0, height: 0, positions: [], score: 0 };
  const area = sizes.reduce((sum, s) => sum + (s.width + gap) * (s.height + gap), 0);
  const ideal = Math.sqrt(area * ratio);
  let prefix = 0;
  const widths = new Set([ideal * 0.65, ideal * 0.85, ideal, ideal * 1.25, ideal * 1.6]);
  for (const s of sizes) {
    prefix += s.width + (prefix ? gap : 0);
    widths.add(prefix);
  }
  const totalWidth = sizes.reduce((sum, s) => sum + s.width, 0);
  const minHeight = sizes.reduce((min, s) => Math.min(min, s.height), Infinity);
  let best: { width: number; height: number; positions: { x: number; y: number }[]; score: number } | undefined;
  for (const limit of widths) {
    // Rows are contiguous index ranges [starts[r], starts[r + 1]) in reading order;
    // balancing only moves a boundary, so no row arrays are copied (O(n²) → O(n) per pass).
    const starts = [0];
    let used = 0;
    sizes.forEach((s, i) => {
      if (used && used + gap + s.width > limit) {
        starts.push(i);
        used = 0;
      }
      used += (used ? gap : 0) + s.width;
    });
    starts.push(sizes.length);
    // Balancing keeps the row count, which bounds the score from below: the widest row is at
    // least the average row and every row is at least the shortest card. A limit that cannot
    // beat the current best is skipped; ties still run, so the chosen layout is unchanged.
    const rowCount = starts.length - 1;
    const lowerBound = Math.max(
      (totalWidth + (sizes.length - rowCount) * gap) / rowCount / ratio,
      rowCount * minHeight + (rowCount - 1) * gap,
    );
    if (best && lowerBound > best.score * (1 + 1e-9) + 1e-9) continue;
    const rowWidth = (from: number, to: number) => {
      let sum = 0;
      for (let i = from; i < to; i++) sum += sizes[i].width;
      return sum + Math.max(0, to - from - 1) * gap;
    };
    const rowHeight = (from: number, to: number) => {
      let max = -Infinity;
      for (let i = from; i < to; i++) max = Math.max(max, sizes[i].height);
      return max;
    };
    // Balance adjacent rows without changing reading order or increasing their
    // combined height. This avoids an almost-empty final row and uneven shelves.
    for (let pass = 0; pass < sizes.length; pass++) {
      let changed = false;
      for (let i = starts.length - 3; i >= 0; i--) {
        const from = starts[i],
          split = starts[i + 1],
          to = starts[i + 2];
        const widthA = rowWidth(from, split),
          widthB = rowWidth(split, to);
        const before = widthA ** 2 + widthB ** 2;
        const height = rowHeight(from, split) + rowHeight(split, to);
        const candidates = [...(split - from > 1 ? [split - 1] : []), ...(to - split > 1 ? [split + 1] : [])];
        for (const moved of candidates) {
          const cost = rowWidth(from, moved) ** 2 + rowWidth(moved, to) ** 2;
          const forwardTie = cost === before && moved < split && widthA > widthB;
          if ((cost < before || forwardTie) && rowHeight(from, moved) + rowHeight(moved, to) <= height) {
            starts[i + 1] = moved;
            changed = true;
            break;
          }
        }
      }
      if (!changed) break;
    }
    let y = 0,
      width = 0;
    const positions: { x: number; y: number }[] = Array(sizes.length);
    const rows: number[][] = [];
    for (let r = 0; r + 1 < starts.length; r++) {
      const row = Array.from({ length: starts[r + 1] - starts[r] }, (_, k) => starts[r] + k);
      rows.push(row);
      let x = 0;
      for (const i of row) {
        positions[i] = { x, y };
        x += sizes[i].width + gap;
      }
      width = Math.max(width, x - gap);
      y += rowHeight(starts[r], starts[r + 1]) + gap;
    }
    const rowWidthOf = (row: number[]) => rowWidth(row[0], row[0] + row.length);
    const height = y - gap;
    if (alignRight) {
      for (const row of rows) {
        const offset = width - rowWidthOf(row);
        for (const i of row) positions[i].x += offset;
      }
    }
    const score = Math.max(width / ratio, height);
    if (!best || score < best.score || (score === best.score && width * height < best.width * best.height))
      best = { width, height, positions, score };
  }
  return best!;
}

/** Canvas geometry shared by full organization and synchronous insertion. */
export const LAYOUT = {
  ratio: 1.6,
  title: 32,
  nodeGap: 90,
  layerGap: 180,
  componentGap: 120,
  compactGap: 24,
  groupX: 32,
  groupY: 48,
  groupWidth: 64,
  groupHeight: 96,
  peerThreshold: 6,
} as const;

export interface LayoutSize {
  width: number;
  height: number;
}
export interface LayoutRect extends LayoutSize {
  x: number;
  y: number;
}

/** Positions include the card title above its stored body rectangle. */
export function packCards(
  sizes: readonly LayoutSize[],
  compact = false,
  ratio: number = LAYOUT.ratio,
  alignRight = false,
) {
  const packed = packBlocks(
    sizes.map(s => ({ width: s.width, height: s.height + LAYOUT.title })),
    compact ? LAYOUT.compactGap : LAYOUT.nodeGap,
    ratio,
    alignRight,
  );
  return { ...packed, positions: packed.positions.map(p => ({ x: p.x, y: p.y + LAYOUT.title })) };
}

/** Leaf outputs share their source's right-hand column, in stable input order. */
export function sourceColumn(source: LayoutRect, sizes: readonly LayoutSize[]) {
  let y = source.y;
  return sizes.map(size => {
    const point = { x: source.x + source.width + LAYOUT.layerGap, y };
    y += size.height + LAYOUT.title + LAYOUT.nodeGap;
    return point;
  });
}

/** Large sibling output sets use the same layout-only compact group as organize. */
export function sourceOutputPositions(source: LayoutRect, sizes: readonly LayoutSize[], peerGrid: boolean) {
  if (!peerGrid || sizes.length < LAYOUT.peerThreshold) return sourceColumn(source, sizes);
  const packed = packCards(sizes, true);
  return packed.positions.map(p => ({
    x: source.x + source.width + LAYOUT.layerGap + LAYOUT.groupX + p.x,
    y: source.y + LAYOUT.groupY + p.y,
  }));
}

/** Fast path for simple stars and independent blocks; complex graphs retain ELK.
 * Input/output coordinates use the title-inclusive layout coordinate space. */
export function simpleGraphLayout(
  nodes: readonly (LayoutSize & { id: string })[],
  edges: readonly { source: string; target: string }[],
  ratio: number,
) {
  const byId = new Map(nodes.map(n => [n.id, n]));
  const incoming = new Map<string, Set<string>>();
  const outgoing = new Map<string, Set<string>>();
  for (const edge of edges) {
    if (!byId.has(edge.source) || !byId.has(edge.target) || edge.source === edge.target) continue;
    if (!incoming.has(edge.target)) incoming.set(edge.target, new Set());
    if (!outgoing.has(edge.source)) outgoing.set(edge.source, new Set());
    incoming.get(edge.target)!.add(edge.source);
    outgoing.get(edge.source)!.add(edge.target);
  }
  const seen = new Set<string>();
  const blocks: { width: number; height: number; points: Map<string, { x: number; y: number }> }[] = [];
  for (const n of nodes) {
    if (seen.has(n.id)) continue;
    const component = new Set([n.id]),
      pending = [n.id];
    for (const id of pending)
      for (const other of [...(incoming.get(id) ?? []), ...(outgoing.get(id) ?? [])])
        if (!component.has(other)) {
          component.add(other);
          pending.push(other);
        }
    const members = nodes.filter(item => component.has(item.id));
    const sources = members.filter(item => !incoming.has(item.id));
    if (sources.length !== 1) return undefined;
    const source = sources[0];
    const outputs = members.filter(item => item.id !== source.id);
    if (
      outputs.some(
        item => incoming.get(item.id)?.size !== 1 || !incoming.get(item.id)?.has(source.id) || outgoing.has(item.id),
      )
    )
      return undefined;
    const points = new Map<string, { x: number; y: number }>([[source.id, { x: 0, y: LAYOUT.title }]]);
    const positions = sourceColumn({ ...source, x: 0, y: LAYOUT.title }, outputs);
    outputs.forEach((item, i) => points.set(item.id, positions[i]));
    blocks.push({
      width: outputs.length
        ? source.width + LAYOUT.layerGap + Math.max(...outputs.map(item => item.width))
        : source.width,
      height: Math.max(source.height + LAYOUT.title, ...outputs.map((item, i) => positions[i].y + item.height)),
      points,
    });
    for (const item of members) seen.add(item.id);
  }
  const packed = packBlocks(blocks, LAYOUT.componentGap, ratio);
  const positions = new Map<string, { x: number; y: number }>();
  blocks.forEach((block, i) => {
    for (const [id, p] of block.points)
      positions.set(id, {
        x: p.x + packed.positions[i].x,
        y: p.y + packed.positions[i].y,
      });
  });
  return { width: packed.width, height: packed.height, positions };
}
