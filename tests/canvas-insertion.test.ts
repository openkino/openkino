import { test, expect, vi } from 'vitest';
import { minimapSideForComposer } from '../apps/desktop/renderer/canvas/composer-layout';
import { readWindowNavigation } from '../apps/desktop/renderer/canvas/window-navigation';
import { applyCommand, createNode, createProject, duplicateNodes } from '../packages/shared/domain/domain';
import type { CanvasNode, Command } from '../packages/shared/ipc/types';
import { CanvasOverlayRegistry, insertionLayout, worldArea } from '../apps/desktop/renderer/canvas/insertion-layout';
import { placeInArea, type InsertArea } from '../packages/shared/domain/node-placement';
import { safeUserCommand } from '../apps/desktop/main/app/renderer-commands';
const area: InsertArea = { safe: { x: 0, y: 0, width: 1024, height: 720 }, block: [], prefer: [] };
const insert = (...nodes: CanvasNode[]): Extract<Command, { type: 'batch' }> => ({
  type: 'batch',
  commands: nodes.map(node => ({ type: 'create_node', node })),
  insert: { kind: 'point', area },
});
const project = () => createProject('Placement');
const card = () => createNode('image', 400, 200);
test('queued inserts share one anchor but never move a prior or locked node', () => {
  const first = applyCommand(project(), insert({ ...card(), locked: true }));
  const second = applyCommand(first, insert(card()));
  expect(second.nodes[0]).toEqual(first.nodes[0]);
  expect(second.nodes[1]).toMatchObject({ x: 680, y: 200 });
  expect(second.revision).toBe(2);
  expect(JSON.stringify(second)).not.toContain('"safe"');
  expect(applyCommand(first, { type: 'create_node', node: card() }).nodes[1].x).toBe(400);
});
test('closed folder hides contents and the open view excludes outside obstacles', () => {
  const folder = { ...createNode('group', 0, 40), folded: true as const };
  const child = { ...card(), parentId: folder.id };
  const p = applyCommand(project(), {
    type: 'batch',
    commands: [
      { type: 'create_node', node: folder },
      { type: 'create_node', node: child },
    ],
  });
  const q = applyCommand(p, insert(card()));
  expect(q.nodes[2].x).toBe(400);
  expect(applyCommand(q, insert({ ...card(), parentId: folder.id })).nodes[3].x).toBe(680);
  expect(() => applyCommand(q, insert({ ...card(), parentId: 'gone' }))).toThrow();
  expect(() => applyCommand(q, insert(card(), { ...card(), parentId: folder.id }))).toThrow();
});
test('atomic command rejects malformed, oversized, ambiguous, nested and privileged requests', () => {
  const p = project();
  const cmd = insert(card());
  for (const insert of [
    { kind: 'point', area: { ...area, safe: { ...area.safe, width: 0 } } },
    { kind: 'point', area: { ...area, block: Array(129).fill(area.safe) } },
    { kind: 'point', area: { ...area, prefer: [{ ...area.safe, x: NaN }] } },
    { kind: 'beside', sourceId: 'gone' },
    { kind: 'nearby', force: true },
  ]) {
    expect(() => applyCommand(p, { ...cmd, insert } as Command)).toThrow();
  }
  expect(() => applyCommand(p, { type: 'batch', commands: [cmd] })).toThrow();
  expect(() =>
    applyCommand(p, { ...cmd, commands: [{ type: 'create_node', node: card(), autoPlace: true }] }),
  ).toThrow();
  expect(() => safeUserCommand({ ...cmd, commands: [{ type: 'set_task' } as Command] })).toThrow();
  expect(p.nodes).toEqual([]);
});
test('group offset and internal links survive a collision with the source', () => {
  const x = card(),
    y = { ...card(), x: 710, y: 240 };
  const p = applyCommand(project(), {
    type: 'batch',
    commands: [
      { type: 'create_node', node: x },
      { type: 'create_node', node: y },
      { type: 'connect', edge: { id: 'link', source: x.id, target: y.id, role: 'derived' } },
    ],
  });
  const { command } = duplicateNodes(p, [x.id, y.id]);
  if (command.type !== 'batch') throw Error();
  const q = applyCommand(p, { ...command, insert: insert().insert });
  expect(q.nodes.slice(0, 2)).toEqual(p.nodes);
  expect(q.nodes[3].x - q.nodes[2].x).toBe(310);
  expect(q.nodes[3].y - q.nodes[2].y).toBe(40);
  expect(q.edges[1]).toMatchObject({ source: q.nodes[2].id, target: q.nodes[3].id });
});
test('transform every obstruction at live zoom, avoiding soft obstacles when possible', () => {
  const p = { x: 50, y: 25, width: 50, height: 35 };
  const projected = worldArea({ ...area, prefer: [p] }, { x: -10, y: 5, zoom: 0.5 });
  expect(projected.prefer[0]).toEqual({ x: 120, y: 40, width: 100, height: 70 });
  expect(placeInArea(p, [], { ...area, prefer: [p] }).y).toBe(60);
  expect(placeInArea(p, [], { ...area, safe: p, prefer: [p] }).route).toBe('visible');
  expect(placeInArea(p, [], { ...area, safe: p, block: [p] }).route).toBe('overflow');
});
test('composer flips before panning, fixed drawer forces exactly the required translation', () => {
  const card = { x: 660, y: 485, width: 200, height: 200 };
  const layout = insertionLayout(card, area, 512)!;
  expect(layout).toMatchObject({ dx: 0, dy: 0 });
  expect(layout.editor!.top + layout.editor!.maxHeight).toBeLessThanOrEqual(card.y);
  expect(insertionLayout(card, { ...area, block: [{ x: 788, y: 0, height: 720, width: 236 }] })).toEqual({
    dx: -72,
    dy: 0,
  });
  expect(insertionLayout({ ...card, width: 1400 }, area, 512)?.partial).toBe(true);
  expect(insertionLayout(card, { ...area, block: [area.safe] }, 512)).toBeUndefined();
});

test('rejects a cyclic group alongside a valid root before projection', () => {
  const a = createNode('group', 0, 0);
  const b = createNode('group', 40, 40);
  a.parentId = b.id;
  b.parentId = a.id;
  expect(() => applyCommand(project(), insert(card(), a, b))).toThrow('Cyclic insertion hierarchy');
});

test('developer warning locates a missing overlay without exposing node text or scanning the world', () => {
  const bounds = { x: 0, y: 0, width: 640, height: 480 };
  const panel = {
    localName: 'aside',
    textContent: 'private prompt',
    contains: () => false,
    matches: () => false,
    checkVisibility: () => true,
    getBoundingClientRect: () => bounds,
  };
  const world = { ...panel, matches: (selector: string) => selector.includes('[data-canvas-world]') };
  const canvas = {
    children: [world, panel],
    closest: () => null,
    getBoundingClientRect: () => bounds,
    clientWidth: 640,
    clientHeight: 480,
    ownerDocument: { querySelectorAll: () => [] },
    querySelectorAll: () => [],
  } as unknown as HTMLElement;
  const registry = new CanvasOverlayRegistry();
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.stubGlobal('getComputedStyle', () => ({ position: 'absolute' }));
  try {
    registry.snapshot(canvas);
    registry.snapshot(canvas);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('aside:nth-child(2)'));
    expect(JSON.stringify(warn.mock.calls)).not.toContain('private prompt');
  } finally {
    warn.mockRestore();
    vi.unstubAllGlobals();
  }
});

test('startup restores the previous canvas before events, while a deliberate Home survives a renderer reload', () => {
  const saved = { homeOpen: true, agentOpen: false, tabs: ['p'], homeSection: 'projects' };
  const storage = { getItem: vi.fn<() => string | null>(() => null) };
  vi.stubGlobal('sessionStorage', storage);
  try {
    expect(readWindowNavigation().homeOpen).toBe(true);
    expect(readWindowNavigation(true).homeOpen).toBe(false);
    storage.getItem.mockReturnValue(JSON.stringify(saved));
    expect(readWindowNavigation(true)).toEqual(saved);
  } finally {
    vi.unstubAllGlobals();
  }
});

test.each([0.25, 1, 3].flatMap(zoom => [1, 2].map(dpr => ({ zoom, dpr }))))(
  'projects CSS px from a scaled, offset canvas at $zoom / DPR $dpr',
  ({ zoom, dpr }) => {
    const origin = { x: -75.375, y: 118.5625 };
    const scale = 1.25;
    const v = { x: 103.125, y: -62.375, zoom };
    const bounds = { ...origin, width: 1000 * scale, height: 600 * scale };
    const panel = {
      closest: () => null,
      isConnected: true,
      dataset: { canvasOverlay: 'block' },
      checkVisibility: () => true,
      getBoundingClientRect: () => ({
        x: origin.x + 650.5 * scale,
        y: origin.y + 90.25 * scale,
        width: 120 * scale,
        height: 87 * scale,
      }),
    };
    const host = {
      children: [],
      ownerDocument: { querySelectorAll: () => [] },
      closest: () => null,
      querySelectorAll: () => [panel],
      clientWidth: 1000,
      clientHeight: 600,
      getBoundingClientRect: () => bounds,
    } as unknown as HTMLElement;
    vi.stubGlobal('devicePixelRatio', dpr);
    try {
      const result = worldArea(new CanvasOverlayRegistry().snapshot(host)!, v);
      expect(result.safe.x * zoom + v.x).toBeCloseTo(12);
      expect(result.safe.width * zoom).toBeCloseTo(976);
      const [r] = result.block;
      expect(r.x * zoom + v.x).toBeCloseTo(638.5);
      expect(r.y * zoom + v.y).toBeCloseTo(78.25);
      expect(r.width * zoom).toBeCloseTo(144);
      expect(r.height * zoom).toBeCloseTo(111);
    } finally {
      vi.unstubAllGlobals();
    }
  },
);

test.each([
  [800, 660, -72],
  [760, 660, -112],
  [800, 588, 0],
])('minimum translation at drawer edge %i and card x=%i', (edge, x, expected) => {
  const block = [{ x: edge - 12, y: 0, width: 1024 - edge + 12, height: 720 }];
  expect(insertionLayout({ x, y: 160, width: 200, height: 200 }, { ...area, block })).toEqual({ dx: expected, dy: 0 });
});

test('overlays follow live geometry, clipping and the current owner through 100 remounts', () => {
  const a = new CanvasOverlayRegistry(),
    b = new CanvasOverlayRegistry();
  let x = 350,
    visible = true;
  const bounds = { x: 0, y: 0, width: 800, height: 600 };
  const host = {
    children: [],
    closest: () => null,
    ownerDocument: { querySelectorAll: () => [] },
    querySelectorAll: () => [],
    clientHeight: 600,
    clientWidth: 800,
    getBoundingClientRect: () => bounds,
  } as unknown as HTMLElement;
  const panel = {
    parentElement: { parentElement: null, getBoundingClientRect: () => ({ ...bounds, width: 400 }) },
    dataset: {},
    isConnected: true,
    closest: () => null,
    checkVisibility: () => visible,
    getBoundingClientRect: () => ({ x, y: 20, width: 140, height: 100 }),
  } as unknown as HTMLElement;
  vi.stubGlobal('getComputedStyle', () => ({ overflowX: 'hidden', overflowY: 'visible' }));
  try {
    for (let i = 0; i < 100; i++) {
      const late = a.register(panel);
      const active = a.register(panel);
      late();
      x = 350 + (i % 30);
      expect(a.snapshot(host)?.block).toEqual([{ x: x - 12, y: 8, width: 400 - x + 24, height: 124 }]);
      expect(b.snapshot(host)?.block).toEqual([]);
      x = 220;
      expect(a.snapshot(host)?.block[0]).toMatchObject({ x: 208, width: 164 });
      visible = false;
      expect(a.snapshot(host)?.block).toEqual([]);
      visible = true;
      active();
      expect(a.snapshot(host)?.block).toEqual([]);
    }
  } finally {
    vi.unstubAllGlobals();
  }
});

test.each(
  ['left', 'right', 'top', 'bottom', 'top left', 'top right', 'bottom left', 'bottom right'].flatMap(edge =>
    ['flip', 'compact', 'pan'].map(stage => ({ edge, stage })),
  ),
)('keeps the input reachable at the $edge edge ($stage)', ({ edge, stage }) => {
  const compact = stage === 'compact',
    pan = stage === 'pan';
  const safe = { x: 12, y: 12, width: compact ? 380 : 960, height: 640 };
  const align = (min: number, size: number, low: string, high: string) =>
    edge.includes(low)
      ? min - (pan ? 20 : 0)
      : edge.includes(high)
        ? min + size - 200 + (pan ? 20 : 0)
        : min + (size - 200) / 2;
  const item = {
    x: align(safe.x, safe.width, 'left', 'right'),
    y: align(safe.y, safe.height, 'top', 'bottom'),
    width: 200,
    height: 200,
  };
  const result = insertionLayout(item, { safe, block: [], prefer: [] }, 512)!;
  expect(result.partial).toBeFalsy();
  expect(Boolean(result.dx || result.dy)).toBe(pan);
  const editor = result.editor!;
  const x = item.x + result.dx,
    y = item.y + result.dy;
  expect(editor.width).toBe(compact ? 360 : 512);
  expect(editor.left).toBeGreaterThanOrEqual(12);
  expect(editor.top).toBeGreaterThanOrEqual(12);
  expect(editor.left + editor.width).toBeLessThanOrEqual(12 + safe.width);
  expect(editor.top + editor.maxHeight).toBeLessThanOrEqual(12 + safe.height);
  expect(
    editor.left + editor.width <= x - 12 ||
      editor.left >= x + 212 ||
      editor.top + editor.maxHeight <= y - 12 ||
      editor.top >= y + 212,
  ).toBe(true);
});

test('the minimap uses measured bounds and keeps the editor reachable even if all corners are taken', () => {
  const left = { x: 74, y: 460, width: 108, height: 84 };
  const right = { ...left, x: 502 };
  const top = { ...right, y: 20 };
  const corners = [
    { side: 'left', rect: left },
    { side: 'right', rect: right },
    { side: 'top-right', rect: top },
  ] as const;
  const editor = { x: 181, y: 459, width: 316, height: 100 };
  expect(minimapSideForComposer(editor, corners)).toBe('right');
  expect(minimapSideForComposer(editor, corners, [right])).toBe('top-right');
  expect(minimapSideForComposer(editor, corners, [left, right, top])).toBe('right');
  expect(minimapSideForComposer({ ...editor, x: 182 }, corners)).toBe('left');
  expect(minimapSideForComposer({ x: 0, y: 0, width: 666, height: 560 }, corners)).toBeUndefined();
});
