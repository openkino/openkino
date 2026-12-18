import { test } from 'vitest';
import assert from 'node:assert/strict';
import { CanvasSpatialIndex, resolveInsert } from '../packages/shared/domain/node-placement';
const box = (x, y, width, height) => ({ x, y, width, height });
const intersects = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const cost = (p, q) => (p.x - q.x) ** 2 + (p.y - q.y) ** 2;

test('Replays the measured double click, preserving the requested point instead of the old row', () => {
  const before = box(120, 150, 256, 256);
  const preferred = box(530, 1697, 200, 200);
  const oldResult = box(466, 150, 200, 200);
  const safe = box(64, 1450 + 96, 1152 - 64 - 24, 722 - 96 - 64);
  assert.equal(intersects(oldResult, safe), false);
  const q = resolveInsert({ preferred, occupied: [before], safe });
  assert.deepEqual(q, { x: 530, y: 1697, route: 'visible' });
  assert.deepEqual([q.x, q.y - 1450, q.y - 1450 + 200], [530, 247, 447]);
});
test('Second commit sees the first, can use space on the left, no old node is moved', () => {
  const p = Object.freeze(box(70, 0, 30, 30)),
    safe = box(0, 0, 100, 30);
  const a = resolveInsert({ preferred: p, occupied: [], safe });
  const occupied = Object.freeze([Object.freeze({ ...p, ...a })]);
  assert.deepEqual(resolveInsert({ preferred: p, occupied, safe }), { x: 40, y: 0, route: 'visible' });
  assert.deepEqual(occupied[0], { x: 70, y: 0, width: 30, height: 30, route: 'visible' });
});
test('Screen obstruction and content both count, exact fits at a boundary are legal', () => {
  assert.deepEqual(
    resolveInsert({
      preferred: box(0, 0, 4, 4),
      occupied: [box(4, 0, 4, 4)],
      safe: box(0, 0, 8, 8),
      overlays: [box(0, 0, 4, 4)],
    }),
    { x: 0, y: 4, route: 'visible' },
  );
});
test('No viewport for a derived output, maintain the requested source neighborhood', () => {
  const p = box(300, -100, 70, 20);
  assert.deepEqual(resolveInsert({ preferred: p, occupied: [box(0, -100, 250, 250)] }), {
    x: 300,
    y: -100,
    route: 'nearby',
  });
});
test('Full, tiny or oversized view signals overflow, no overlap with existing nodes', () => {
  for (const safe of [box(0, 0, 30, 30), box(0, 0, 12, 12)]) {
    const p = box(0, 0, 20, 20),
      occupied = [box(-10, -10, 60, 60)];
    const q = resolveInsert({ preferred: p, safe, occupied });
    assert.equal(q.route, 'overflow');
    assert.equal(intersects({ ...p, ...q }, occupied[0]), false);
  }
});
test('Invalid geometry is rejected', () => {
  assert.throws(() => resolveInsert({ preferred: box(NaN, 0, 40, 50), occupied: [] }), RangeError);
  assert.throws(() => resolveInsert({ preferred: box(0, 0, 1, 1), occupied: [box(0, 0, -1, 1)] }), RangeError);
});
test('Pan and zoom use canvas-local pixels', () => {
  const v = { x: -160, y: 210, zoom: 0.5 };
  const toWorld = (x, y) => ({ x: (x - v.x) / v.zoom, y: (y - v.y) / v.zoom });
  const p = { ...toWorld(210, 300), width: 200, height: 100 };
  const safe = { ...toWorld(100, 90), width: 800 / v.zoom, height: 450 / v.zoom };
  const q = resolveInsert({ preferred: p, safe, occupied: [] });
  assert.deepEqual([q.x * v.zoom + v.x, q.y * v.zoom + v.y], [210, 300]);
});
test('2,000 seeded integer boards vs independent exhaustive search', () => {
  let seed = 27;
  const rand = max => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed >>> 8) % max;
  };
  const randomBox = () => box(rand(19) - 9, rand(19) - 9, rand(6) + 1, rand(6) + 1);
  for (let i = 0; i < 2000; i++) {
    const safe = box(-6, -6, 12, 12),
      p = randomBox();
    const occupied = Array.from({ length: rand(10) }, randomBox);
    const overlays = Array.from({ length: rand(3) }, randomBox);
    const blocked = [...occupied, ...overlays];
    let min = Infinity,
      winner;
    for (let x = -6; x + p.width <= 6; x++)
      for (let y = -6; y + p.height <= 6; y++) {
        const b = { ...p, x, y };
        // Ascending traversal makes the last equal-distance candidate
        // the one furthest right, then furthest down.
        if (!blocked.some(r => intersects(b, r)) && cost(p, b) <= min) {
          min = cost(p, b);
          winner = [x, y];
        }
      }
    const candidate = resolveInsert({ preferred: p, occupied, safe, overlays });
    const indexed = new CanvasSpatialIndex(occupied);
    assert.deepEqual(indexed.place(p, { safe, block: overlays, prefer: [] }), candidate);
    const got = { ...p, ...candidate };
    assert.deepEqual(candidate, resolveInsert({ preferred: p, occupied: [...occupied].reverse(), safe, overlays }));
    assert(!occupied.some(o => intersects(o, got)));
    assert.equal(got.route, min === Infinity ? 'overflow' : 'visible');
    if (min !== Infinity) {
      assert(got.x >= -6 && got.y >= -6 && got.x + p.width <= 6 && got.y + p.height <= 6);
      assert(!overlays.some(o => intersects(o, got)));
      assert.equal(cost(got, p), min);
      assert.deepEqual([got.x, got.y], winner);
    }
  }
});

test('wide obstacles, negative columns and offscreen fallback include the entire ray', () => {
  const input = box(-512, 1024, 300, 300);
  const blocked = [box(-12000, 1000, 26000, 1000), box(-1024, 700, 1400, 300), box(-1024, 2000, 1400, 200)];
  const area = { safe: input, block: [], prefer: [] };
  const target = new CanvasSpatialIndex(blocked).place(input, area);
  assert.deepEqual(target, resolveInsert({ preferred: input, occupied: blocked, safe: input }));
  assert(!blocked.some(r => intersects(r, { ...input, ...target })));
});
