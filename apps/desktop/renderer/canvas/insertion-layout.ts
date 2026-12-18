import { screenToWorld, type Bounds } from '../../../../packages/shared/domain/geometry';
import { pad, resolveInsert, type InsertArea, type Rect } from '../../../../packages/shared/domain/node-placement';
import type { Viewport } from '../../../../packages/shared/ipc/types';

export const UI_GAP = 12;
export function worldArea(area: InsertArea, v: Viewport): InsertArea {
  const world = (b: Rect) => ({ ...screenToWorld(b, v), width: b.width / v.zoom, height: b.height / v.zoom });
  return { safe: world(area.safe), block: area.block.map(world), prefer: area.prefer.map(world) };
}

function clip(a: Rect, b: Rect) {
  const x = Math.max(a.x, b.x),
    y = Math.max(a.y, b.y);
  return {
    x,
    y,
    width: Math.min(a.x + a.width, b.x + b.width) - x,
    height: Math.min(a.y + a.height, b.y + b.height) - y,
  };
}

const surfaces = '[data-canvas-overlay],.canvas-overlay,.drawer';
const warned = new WeakSet<Element>();

// Inspect direct children of overlay hosts only. Do not walk the node tree
// or log DOM content, which can include project titles and user input.
function auditHost(host: Element, canvas: HTMLElement, bounds: Rect, portals: Map<HTMLElement, symbol>) {
  for (const [i, item] of Array.from(host.children).entries()) {
    if (
      warned.has(item) ||
      item.contains(canvas) ||
      item.matches(surfaces + ',[data-canvas-world]') ||
      portals.has(item as HTMLElement) ||
      !item.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    )
      continue;
    const style = getComputedStyle(item);
    if (style.pointerEvents === 'none' || !['absolute', 'fixed', 'sticky'].includes(style.position)) continue;
    const r = clip(item.getBoundingClientRect(), bounds);
    if (r.width <= 0 || r.height <= 0) continue;
    warned.add(item);
    const parent = host === canvas ? '[data-testid="canvas"]' : '.workspace';
    console.warn(
      'Unregistered canvas overlay at ' +
        parent +
        ' > ' +
        item.localName +
        ':nth-child(' +
        (i + 1) +
        '). Use CanvasOverlay or declare data-canvas-overlay.',
    );
  }
}

// Registration is declarative. Legacy rails and drawers opt in by default.
// A portal outside this workspace registers its actual content with the owner.
export class CanvasOverlayRegistry {
  private portals = new Map<HTMLElement, symbol>();

  register(element: HTMLElement) {
    const token = Symbol();
    this.portals.set(element, token);
    return () => {
      if (this.portals.get(element) === token) this.portals.delete(element);
    };
  }

  // Read only at a gesture boundary and after commit. No per-pointer scan,
  // stale transform cache, or observer that repositions existing cards.
  snapshot(canvas: HTMLElement): InsertArea | undefined {
    const host = canvas.closest('.workspace') ?? canvas;
    const b = canvas.getBoundingClientRect();
    if (!b.width || !b.height || canvas.closest('[inert]')) return;
    for (const modal of canvas.ownerDocument.querySelectorAll('dialog:modal,[aria-modal="true"]')) {
      if (!modal.contains(canvas) && modal.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return;
    }
    const sx = canvas.clientWidth / b.width,
      sy = canvas.clientHeight / b.height;
    const safe = pad({ x: 0, y: 0, width: canvas.clientWidth, height: canvas.clientHeight }, -UI_GAP);
    if (safe.width <= 0 || safe.height <= 0) return;
    const area: InsertArea = { safe, block: [], prefer: [] };
    if (import.meta.env?.DEV) {
      auditHost(canvas, canvas, b, this.portals);
      if (host !== canvas) auditHost(host, canvas, b, this.portals);
    }
    const registered = host.querySelectorAll<HTMLElement>(surfaces);
    for (const el of new Set([...registered, ...this.portals.keys()])) {
      const owner = el.closest('[data-testid="canvas"]');
      if (!el.isConnected || (owner && owner !== canvas)) continue;
      const role = el.dataset.canvasOverlay;
      if (role === 'ignore' || el.closest('[data-canvas-overlay="ignore"]')) continue;
      if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      let r: Rect = clip(el.getBoundingClientRect(), b);
      for (
        let p = el.parentElement;
        p && p !== host && p !== canvas && r.width > 0 && r.height > 0;
        p = p.parentElement
      ) {
        const style = getComputedStyle(p);
        const cutX = style.overflowX !== 'visible',
          cutY = style.overflowY !== 'visible';
        if (cutX || cutY) {
          const c = clip(r, p.getBoundingClientRect());
          r = {
            x: cutX ? c.x : r.x,
            width: cutX ? c.width : r.width,
            y: cutY ? c.y : r.y,
            height: cutY ? c.height : r.height,
          };
        }
      }
      if (r.width <= 0 || r.height <= 0) continue;
      if (role === 'modal') return;
      const target = role === 'prefer' ? area.prefer : area.block;
      target.push(
        pad({ x: (r.x - b.x) * sx, y: (r.y - b.y) * sy, width: r.width * sx, height: r.height * sy }, UI_GAP),
      );
    }
    return area;
  }
}

export function canEdit(area: InsertArea) {
  const { safe } = area;
  return (
    resolveInsert({
      preferred: { x: safe.x, y: safe.y, width: 240, height: 160 },
      safe,
      overlays: area.block,
      occupied: [],
    }).route === 'visible'
  );
}

type Editor = { left: number; top: number; width: number; minHeight: number; maxHeight: number };
type Layout = { dx: number; dy: number; editor?: Editor; partial?: boolean };
const distance = (l: Layout) => l.dx ** 2 + l.dy ** 2;

// A card and a CSS-sized editor move together only if placing the editor
// around the card at its original position is impossible.
export function insertionLayout(card: Bounds, area: InsertArea, editorWidth?: number): Layout | undefined {
  const { safe } = area;
  const obstacles = [...area.block, ...area.prefer];
  const sizes = editorWidth
    ? [
        { width: editorWidth, height: 200 },
        { width: Math.min(360, editorWidth), height: 160 },
        { width: 240, height: 160 },
      ]
    : [];
  const editor = (r: Rect): Editor => ({
    left: r.x,
    top: r.y,
    width: r.width,
    minHeight: Math.min(160, r.height),
    maxHeight: r.height,
  });
  const candidate = (r: Rect, overlays: Rect[], avoid: Rect[] = []) => {
    const q = resolveInsert({ preferred: r, occupied: avoid, safe, overlays });
    if (q.route === 'visible') return { dx: q.x - r.x, dy: q.y - r.y };
    return undefined;
  };

  function plan(box: Bounds, overlays: Rect[]) {
    const start = candidate(box, overlays);
    if (!editorWidth) return start;
    let best: Layout | undefined;
    for (const { width, height } of sizes) {
      const left = box.x + (box.width - width) / 2;
      const top = box.y + (box.height - height) / 2;
      const placements = [
        { x: left, y: box.y + box.height + UI_GAP },
        { x: left, y: box.y - UI_GAP - height },
        { x: box.x + box.width + UI_GAP, y: top },
        { x: box.x - UI_GAP - width, y: top },
      ];
      if (start) {
        const fixed = { ...box, x: box.x + start.dx, y: box.y + start.dy };
        const align = fixed.x + (fixed.width - width) / 2;
        const beside = fixed.y + (fixed.height - height) / 2;
        const bottom = fixed.y + fixed.height + UI_GAP,
          right = fixed.x + fixed.width + UI_GAP;
        // Solve each side separately; vertical flipping takes precedence over
        // sliding an otherwise valid input field all the way across the card.
        for (const [x, y, range] of [
          [align, bottom, { ...safe, y: bottom, height: safe.y + safe.height - bottom }],
          [align, fixed.y - UI_GAP - height, { ...safe, height: fixed.y - UI_GAP - safe.y }],
          [right, beside, { ...safe, x: right, width: safe.x + safe.width - right }],
          [fixed.x - UI_GAP - width, beside, { ...safe, width: fixed.x - UI_GAP - safe.x }],
        ] as const) {
          if (range.width < width || range.height < height) continue;
          const q = resolveInsert({ preferred: { x, y, width, height }, safe: range, occupied: [], overlays });
          if (q.route === 'visible') return { ...start, editor: editor({ ...q, width, height }) };
        }
      }
      for (const p of placements) {
        const x = Math.min(p.x, box.x),
          y = Math.min(p.y, box.y);
        const group = {
          x,
          y,
          width: Math.max(p.x + width, box.x + box.width) - x,
          height: Math.max(p.y + height, box.y + box.height) - y,
        };
        const move = candidate(group, overlays);
        if (move && (!best || distance(move) < distance(best)))
          best = { ...move, editor: editor({ x: p.x + move.dx, y: p.y + move.dy, width, height }) };
      }
    }
    return best;
  }

  const strict = plan(card, obstacles);
  // A movable overview should never be the reason to pan the canvas.
  const relaxed = (!strict || distance(strict) > 0) && area.prefer.length ? plan(card, area.block) : undefined;
  const full = relaxed && (!strict || distance(relaxed) < distance(strict)) ? relaxed : strict;
  if (full) return full;
  const key = { ...card, width: Math.min(144, card.width), height: Math.min(92, card.height) };
  const partial = plan(key, obstacles) ?? plan(key, area.block);
  if (partial) return { ...partial, partial: true };
  return undefined;
}
