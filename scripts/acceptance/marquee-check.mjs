export function board({ params: p, id }, v, f, [width]) {
  const dir = p.dir ?? (id === 'R04-REV' ? 'B' : v === 'corner' ? 'RB' : 'R');
  const agent = p.agent ?? true;
  const zoom = p.zoom ?? f.camera[2];
  const [, top, w, h] = f.canvasCssPx;
  const right = agent ? w : width,
    left = 56,
    bottom = top + h;
  const dx = +dir.includes('R') - dir.includes('L'),
    dy = +dir.includes('B') - dir.includes('T');
  const d = p.edgePx ?? (id === 'R04-POS' ? Number(v === 'corner' ? 5 : v) : 5);
  const [x0, y0] = f.startCssPx;
  const start = [dx < 0 ? right + left - x0 : x0, dy < 0 ? bottom + top - y0 : y0];
  const end = [
    dx < 0 ? left + d : dx > 0 ? right - d : right - 100,
    dy < 0 ? top + d : dy > 0 ? bottom - d : f.rightEndCssPx[1],
  ];
  if (id === 'R04-OUT' || id === 'R04-SHIFT') end[0] += 170;
  const nodes = [];
  const add = (id, x, y) => {
    nodes.push({
      id,
      x: (dx < 0 ? right + left - x - 70 : x) / zoom,
      y: ((dy < 0 ? bottom + top - y - 42 : y) - top) / zoom,
      width: 70 / zoom,
      height: 42 / zoom,
    });
  };
  const [cols, rows] = f.grid;
  for (let i = 0; i < cols * rows; i++) add('t' + i, 350 + (i % cols) * 117.6, 277 + Math.floor(i / cols) * 112);
  const off = p.offscreenPx ?? f.targetCssPx[0] - w;
  add('target', dx ? right + off : 630, dy ? bottom + off : f.targetCssPx[1]);
  add('guard', p.event || id === 'R04-SHIFT' ? 630 : 130, p.event || id === 'R04-SHIFT' ? 750 : 130);
  if (id === 'R04-LONG') add('third', right * 2 + 325, 389);
  return {
    agent,
    zoom,
    start,
    end,
    dir,
    dx,
    dy,
    nodes,
    hold: p.holdMs ?? (id === 'R04-LONG' ? 5000 : 500),
    hz: v === '120' ? 120 : 60,
  };
}
export function checkBox({ item, frames, log, inputs, check, f, variant }) {
  const s = item.params.scenario,
    b = inputs.board;
  const at = t => frames.find(x => x.tag === t);
  const edge = at('edge'),
    last = at('held'),
    end = frames.at(-1);
  const first = frames[0],
    d = Math.hypot;
  const dist = (a, b) => d(a.cam[0] - b.cam[0], a.cam[1] - b.cam[1]);
  const equal = (a, b) => a.length === new Set(a).size && a.length === b.length && b.every(i => a.includes(i));
  const close = (a, b, e = 0.05) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= e);
  const { events } = log;
  const pressed = events.filter(e => e.kind === 'pointerdown' && e.trusted);
  check(pressed.length && !!events.find(e => e.trusted && e.kind === 'pointerup'), 'trusted pointer');
  if (s === 'PAN') {
    check(!frames.some(r => r.box || r.autopan) && dist(last, end) === 0, 'no marquee scroll');
    if (variant === 'space') check(dist(first, last) > 100 && last.cam[0] > 0, 'hand');
    if (variant === 'move')
      check(log.commands.some(x => JSON.stringify(x).includes('move_')) && dist(first, last) === 0, 'node drag');
    if (variant === 'pick') check(log.picker && log.picked && dist(first, last) === 0, 'reference');
    if (variant === 'click') check(!end.ids.length && dist(first, last) === 0, 'click');
    return { action: variant };
  }
  check(close(first.canvas, [0, 46, b.agent ? 1127 : 1512, 903]), 'interactive bounds');
  check(
    !at('down').autopan &&
      pressed.at(-1)?.target === 'canvas' &&
      edge.captured &&
      !at('down').box &&
      dist(first, at('down')) === 0,
    'capture threshold',
  );
  check(
    equal(edge.ids, [...Array(f.countAtEdge)].map((_, i) => 't' + i).concat(s === 'SHIFT' ? ['guard'] : [])),
    'initial ids',
  );
  const stop = frames.findIndex(r => r.tag === 'stop');
  const active = frames.slice(frames.indexOf(edge), stop);
  let drift = 0,
    peak = 0;
  const wx = (b.start[0] - first.canvas[0] - first.cam[0]) / first.cam[2],
    wy = (b.start[1] - first.canvas[1] - first.cam[1]) / first.cam[2];
  for (const [i, r] of active.entries()) {
    const [x, y, z] = r.cam,
      [l, t, w, h] = r.canvas;
    const ax = wx * z + x + l,
      ay = wy * z + y + t;
    const ex = Math.min(l + w, Math.max(r.rail[0] + r.rail[2], r.pointer[0])),
      ey = Math.min(t + h, Math.max(t, r.pointer[1]));
    const x1 = Math.min(ax, ex),
      y1 = Math.min(ay, ey),
      x2 = Math.max(ax, ex),
      y2 = Math.max(ay, ey);
    const expected = b.nodes
      .filter(
        n =>
          n.x * z + x + l < x2 &&
          (n.x + n.width) * z + x + l > x1 &&
          n.y * z + y + t < y2 &&
          (n.y + n.height) * z + y + t > y1,
      )
      .map(n => n.id);
    if (s === 'SHIFT') expected.push('guard');
    check(equal(r.ids, [...new Set(expected)]), 'geometric ids');
    check(r.box && r.captured && z === b.zoom, 'live box');
    if (r.box) {
      const [u, v, rw, rh] = r.box;
      const delta = Math.max(Math.abs(u - x1), Math.abs(v - y1), Math.abs(u + rw - x2), Math.abs(v + rh - y2));
      drift = Math.max(drift, delta);
      check(delta <= f.anchorErrorCssMax, 'anchor or clamp');
    }
    if (!i) continue;
    const a = active[i - 1],
      step = dist(r, a);
    peak = Math.max(step, peak);
    check(step <= (f.speedCapPxPerSec * f.dtCapMs) / 1000 + 0.02, 'dt cap');
    if (variant !== 'real') {
      const edgeSpeed = distance => f.speedCapPxPerSec * Math.pow(Math.max(0, 32 - distance) / 32, 2);
      const vx = edgeSpeed(ex - r.rail[0] - r.rail[2]) - edgeSpeed(l + w - ex);
      const vy = edgeSpeed(ey - t) - edgeSpeed(t + h - ey);
      const dt = Math.min(f.dtCapMs, r.t - a.t) / 1000;
      const k = dt * Math.min(1, f.speedCapPxPerSec / Math.hypot(vx, vy));
      check(close([x - a.cam[0], y - a.cam[1]], [vx * k, vy * k], 0.015), 'edge velocity');
      check(r.autopan === 1, 'one loop');
    }
    if (r.tag === 'center') check(!step, 'center drift');
    else if (!['reverse', 'turn'].includes(r.tag)) {
      for (const [j, axis] of [b.dx, b.dy].entries())
        check(axis ? (r.cam[j] - a.cam[j]) * axis <= 0 : r.cam[j] === a.cam[j], 'axis');
      if (variant !== 'real' && r.t > a.t && variant !== '32' && r.tag !== 'resize') check(step > 0, 'stalled');
    }
  }
  const distance = dist(edge, last);
  if (variant !== '32') check(distance > 0, 'no pan');
  if (item.params.dir || s === 'LONG') {
    check(last.ids.includes('target') && last.ids.length >= f.minCountAtHold, 'target missed');
    check(
      last.t - edge.t >= b.hold - 0.1 && at('half') && dist(edge, at('half')) > 0 && dist(at('half'), last) > 0,
      'continuous hold',
    );
    check(!events.some(e => e.kind === 'pointermove' && e.wall > edge.wall && e.wall < last.wall), 'stationary');
  }
  if (s === 'LONG')
    check(distance >= first.canvas[2] * 2 && last.ids.includes('third') && last.ids.includes('t0'), 'two screens');
  if (s === 'REV')
    check(
      at('half').ids.includes('target') &&
        last.cam[1] > 0 &&
        !last.ids.includes('target') &&
        active.filter(r => r.tag === 'center').length >= 2,
      'reverse',
    );
  if (s === 'OUT') check(!edge.ids.includes('target') && edge.pointer[0] > edge.canvas[2] && at('center'), 'outside');
  if (s === 'SHIFT')
    check(
      edge.canvas[2] !== last.canvas[2] &&
        at('half').ids.includes('target') &&
        !last.ids.includes('target') &&
        last.ids.includes('guard') &&
        pressed.at(-1).shift,
      'shift and resize',
    );
  if (s === 'RATE' || s === 'POS')
    check(
      peak <= (f.speedCapPxPerSec * Math.min(f.dtCapMs, variant === 'background' ? 1000 : 1000 / b.hz)) / 1000 + 0.02,
      'speed cap',
    );
  const after = frames.slice(stop);
  const committed = variant === 'real' ? at('release') : last;
  check(
    stop > 0 && after.length >= 4 && after.every(r => !r.box && !r.captured && !r.autopan && dist(r, end) === 0),
    'stop',
  );
  if (item.params.event) {
    check(first.ids.length === 1 && first.ids[0] === 'guard', 'preselect');
    if (item.id === 'R04-SWITCH') check(end.project === 'second' && !end.ids.length, 'switch');
    else if (item.id === 'R04-UNMOUNT') check(!end.mounted, 'unmount');
    else check(equal(end.ids, first.ids) && dist(last, end) === 0, 'rollback');
    check(!log.commands.some(q => q.projectId === 'second'), 'cross write');
  } else
    check(
      after.every(r => equal(r.ids, committed.ids) && dist(committed, r) === 0 && equal(r.ids, last.ids)),
      'release',
    );
  return {
    initial: edge.ids.length,
    final: last.ids.length,
    distance,
    drift,
    peak,
    elapsed: last.t - edge.t,
    injected: log.frozen,
  };
}
