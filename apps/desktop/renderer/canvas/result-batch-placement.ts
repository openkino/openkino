import type { CanvasNode } from '../../../../packages/shared/ipc/types';

export interface BatchRect {
  x: number;
  y: number;
  width: number;
  height: number;
}
export interface BatchPlacement {
  cards: BatchRect[];
  bounds: BatchRect;
  /** A view-only frame when expanded cards no longer fit their saved group. */
  groupFrame?: BatchRect;
}

function intersects(a: BatchRect, b: BatchRect, gap: number): boolean {
  return (
    a.x < b.x + b.width + gap && a.x + a.width + gap > b.x && a.y < b.y + b.height + gap && a.y + a.height + gap > b.y
  );
}

function boundsOf(rects: BatchRect[]): BatchRect {
  const x = Math.min(...rects.map(rect => rect.x));
  const y = Math.min(...rects.map(rect => rect.y));
  const right = Math.max(...rects.map(rect => rect.x + rect.width));
  const bottom = Math.max(...rects.map(rect => rect.y + rect.height));
  return { x, y, width: right - x, height: bottom - y };
}

const GROUP_INSET = 24;

function within(group: BatchRect, card: BatchRect): boolean {
  return (
    card.x >= group.x + GROUP_INSET &&
    card.y >= group.y + GROUP_INSET &&
    card.x + card.width <= group.x + group.width - GROUP_INSET &&
    card.y + card.height <= group.y + group.height - GROUP_INSET
  );
}

function groupFrameFor(group: BatchRect, bounds: BatchRect): BatchRect | undefined {
  const padded = {
    x: bounds.x - GROUP_INSET,
    y: bounds.y - GROUP_INSET,
    width: bounds.width + GROUP_INSET * 2,
    height: bounds.height + GROUP_INSET * 2,
  };
  const frame = boundsOf([group, padded]);
  return frame.x === group.x && frame.y === group.y && frame.width === group.width && frame.height === group.height
    ? undefined
    : frame;
}

/** Expansion is a visual projection: find nearby empty canvas space without
 * moving either a downstream node or a paid task's provenance nodes. */
export function placeResultBatchCards(
  root: CanvasNode,
  extraCount: number,
  occupied: readonly BatchRect[],
  parentGroup?: BatchRect,
): BatchPlacement {
  if (!Number.isInteger(extraCount) || extraCount < 1 || extraCount > 15) throw new Error('生成结果数量无效');
  const gap = 28;
  const clearance = 42; // Titles, handles and hover controls extend past media.
  // Four alternatives should read as one comparison row, like inline stacks.
  const columns = Math.min(3, extraCount);
  const directions = ['right', 'left', 'below', 'above'] as const;
  const candidate = (direction: (typeof directions)[number], distance: number): BatchRect[] =>
    Array.from({ length: extraCount }, (_, index) => {
      const column = index % columns;
      const row = Math.floor(index / columns);
      if (direction === 'right')
        return {
          x: root.x + root.width + gap + distance + column * (root.width + gap),
          y: root.y + row * (root.height + gap),
          width: root.width,
          height: root.height,
        };
      if (direction === 'left')
        return {
          x: root.x - distance - (columns - column) * (root.width + gap),
          y: root.y + row * (root.height + gap),
          width: root.width,
          height: root.height,
        };
      if (direction === 'below')
        return {
          x: root.x + column * (root.width + gap),
          y: root.y + root.height + gap + distance + row * (root.height + gap),
          width: root.width,
          height: root.height,
        };
      return {
        x: root.x + column * (root.width + gap),
        y: root.y - root.height - gap - distance - row * (root.height + gap),
        width: root.width,
        height: root.height,
      };
    });
  const clear = (cards: BatchRect[]) => !cards.some(card => occupied.some(other => intersects(card, other, clearance)));
  const placement = (cards: BatchRect[]): BatchPlacement => {
    const bounds = boundsOf([root, ...cards]);
    const groupFrame = parentGroup && groupFrameFor(parentGroup, bounds);
    return groupFrame ? { cards, bounds, groupFrame } : { cards, bounds };
  };
  const step = Math.max(root.width, root.height) + gap;

  // Keep the old placement behavior for ungrouped results.
  if (!parentGroup) {
    for (let ring = 0; ring < 256; ring++) {
      const distance = ring * step;
      for (const direction of directions) {
        const cards = candidate(direction, distance);
        if (clear(cards)) return placement(cards);
      }
    }
    throw new Error('附近画布空间不足，暂时无法展开结果');
  }

  // Search the saved group first. Moving farther along a direction cannot
  // re-enter it once the entire candidate has passed its boundary.
  const innerRings = Math.min(
    256,
    Math.ceil((Math.max(parentGroup.width, parentGroup.height) + root.width + root.height) / step) + 1,
  );
  for (let ring = 0; ring < innerRings; ring++) {
    const distance = ring * step;
    for (const direction of directions) {
      const cards = candidate(direction, distance);
      if (cards.every(card => within(parentGroup, card)) && clear(cards)) return placement(cards);
    }
  }

  // A crowded group may be too small. For each direction, the first clear
  // ring has the smallest possible extension in that direction. Pick the
  // smallest view-only group frame; preserve direction order on ties.
  let best: { result: BatchPlacement; growth: number; ring: number } | undefined;
  for (const direction of directions) {
    for (let ring = 0; ring < 256; ring++) {
      const cards = candidate(direction, ring * step);
      if (!clear(cards)) continue;
      const result = placement(cards);
      const frame = result.groupFrame ?? parentGroup;
      const growth = frame.width * frame.height - parentGroup.width * parentGroup.height;
      if (!best || growth < best.growth || (growth === best.growth && ring < best.ring))
        best = { result, growth, ring };
      break;
    }
  }
  if (best) return best.result;
  throw new Error('附近画布空间不足，暂时无法展开结果');
}
