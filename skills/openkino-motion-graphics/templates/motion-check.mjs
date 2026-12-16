// Timing and placement of every inventory row, measured instead of estimated.
// Usage: node motion-check.mjs [render] --inventory inventory.json [--out motion.json] [--emit tracks.js]
// inventory.json: { "reference": "<reference video, absolute or relative to inventory.json>", "rows": [{ "id", "name", "frame", "box" }, …] }
//        [--window 45] [--frame-tol 1] [--px-tol 2] [--still 3]
// Reference only: prints, per row, the numbers to build from: the frame the element is half in (half), the frame
// it stops changing (settle), the last frame it holds still (holdEnd), and its settled box in reference pixels.
// With a render: measures the render the same way, with the render's own pixels (the content may differ, the motion
// may not), at the same moments (render frame = reference frame / reference fps × render fps), and reports each
// row whose half/settle/holdEnd differ by more than --frame-tol frames, whose settled top/bottom and alignment edge
// differ by more than --px-tol reference pixels, or whose path differs by more than --px-tol + 2 (the path is tracked
// at half resolution) on frames both tracks are sure of. visible fA-fB (where tracking holds) is reported, not
// gated: a fade has no exact edge. Exit code 1 while any row is off.
// How: the row's box on its frame is the template. For each frame in ±--window, d(f) = mean |box(f) − template|
// (half-resolution gray). settle = first frame of the still run (d ≤ --still levels) that contains the row's frame;
// holdEnd = its last frame; half = the frame, walking back from settle, where d first reaches half its value at the
// window start. A row that is never still (a scroll, a drift) is MOVING and only its box is compared.
// The settled box: pixels in the row's box grown by 25 % that differ by more than 24 levels from the same area
// before the entrance (frame 2 × half − settle − 2), full resolution. An edge that moves by more than --px-tol at twice
// the minimum run is unsure (no sharp entrance there) and is not compared; neither is a frame whose scale is ambiguous. Row field "follows": <id> makes --emit give the
// row the motion of an earlier-listed row from its own first tracked frame on. Row field "align": "left" (default),
// "center" or "right" picks which horizontal edge must match; width follows the copy and is only reported.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
const files = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--')).map(f => path.resolve(f));
const [render] = files;
const opt = (k, d) => {
  const i = args.indexOf(`--${k}`);
  return i >= 0 ? args[i + 1] : d;
};
const bin = n => (process.env.OPENKINO_MEDIA_BIN ? path.join(process.env.OPENKINO_MEDIA_BIN, n) : n);
const inventory = JSON.parse(fs.readFileSync(opt('inventory'), 'utf8')),
  rows = inventory.rows;
const reference = path.resolve(path.dirname(opt('inventory')), inventory.reference);
const window = Number(opt('window', 45)),
  frameTol = Number(opt('frame-tol', 1)),
  pxTol = Number(opt('px-tol', 2)),
  still = Number(opt('still', 3));

const probe = file => {
  const s = JSON.parse(
    execFileSync(bin('ffprobe'), [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=width,height,avg_frame_rate',
      '-of',
      'json',
      file,
    ]).toString(),
  ).streams[0];
  const [n, d] = s.avg_frame_rate.split('/').map(Number);
  return { width: s.width, height: s.height, fps: n / d };
};
const ref = probe(reference),
  W = ref.width,
  H = ref.height,
  w = W >> 1,
  h = H >> 1;

// Whole video as half-resolution gray at the reference size.
function gray(file) {
  const r = spawnSync(
    bin('ffmpeg'),
    ['-v', 'error', '-i', file, '-vf', `scale=${w}:${h},format=gray`, '-f', 'rawvideo', '-'],
    { maxBuffer: 2 ** 32 },
  );
  if (r.status !== 0) throw new Error(`${path.basename(file)}: ${r.stderr}`);
  const count = r.stdout.length / (w * h),
    cuts = new Set();
  // Hard cuts: most of the picture changes at once between neighbouring frames.
  for (let k = 1; k < count; k++) {
    const a = r.stdout.subarray((k - 1) * w * h, k * w * h),
      c = r.stdout.subarray(k * w * h, (k + 1) * w * h);
    let n = 0;
    for (let p = 0; p < w * h; p += 16) if (Math.abs(a[p] - c[p]) > 40) n++;
    if (n > 0.6 * ((w * h) / 16)) cuts.add(k);
  }
  return { px: r.stdout, count, cuts };
}

// Listed frames as full-resolution gray at the reference size.
function full(file, list) {
  const out = new Map(),
    unique = [...new Set(list)].sort((a, b) => a - b),
    size = W * H;
  for (let i = 0; i < unique.length; i += 32) {
    const part = unique.slice(i, i + 32);
    const raw = execFileSync(
      bin('ffmpeg'),
      [
        '-v',
        'error',
        '-i',
        file,
        '-vf',
        `select=${part.map(f => `eq(n\\,${f})`).join('+')},scale=${W}:${H},format=gray`,
        '-fps_mode',
        'passthrough',
        '-f',
        'rawvideo',
        '-',
      ],
      { maxBuffer: size * part.length + 1024 },
    );
    if (raw.length !== size * part.length)
      throw new Error(`${path.basename(file)}: decoded ${raw.length / size} of ${part.length} frames`);
    part.forEach((f, k) => out.set(f, raw.subarray(k * size, (k + 1) * size)));
  }
  return out;
}

function timing(video, frame, box) {
  const [x, y, bw, bh] = box.map(v => Math.round(v / 2));
  const at = f => video.px.subarray(f * w * h, (f + 1) * w * h),
    t = at(frame);
  const from = Math.max(0, frame - window),
    to = Math.min(video.count - 1, frame + window),
    d = new Map();
  for (let f = from; f <= to; f++) {
    const px = at(f);
    let sum = 0;
    for (let j = y; j < y + bh; j++) for (let i = x; i < x + bw; i++) sum += Math.abs(px[j * w + i] - t[j * w + i]);
    d.set(f, sum / (bw * bh));
  }
  let settle = frame,
    holdEnd = frame;
  while (settle > from && d.get(settle - 1) <= still) settle--;
  while (holdEnd < to && d.get(holdEnd + 1) <= still) holdEnd++;
  if (settle === frame && holdEnd === frame) return { moving: true };
  const target = d.get(from) / 2;
  let half = settle;
  while (half > from && d.get(half - 1) < target) half--;
  return { half, settle, holdEnd };
}

// Follow the row's template frame by frame outward from its frame (half resolution) until the element is lost or a
// hard cut: at each frame the best centre offset within ±--search half-res pixels of the predicted one and the best
// scale within ±3 % of the previous one (a push-in or a pop changes size). The match is normalised cross-correlation,
// so a fade or a dimming does not lose the element; the contrast ratio to the template is its opacity on a plain
// ground. The path ends where the correlation drops under --lost-ncc (gone or no longer this shape). Offsets are the
// box centre's shift in reference pixels; scale is about the centre.
function track(video, frame, box) {
  const [x, y, bw, bh] = box.map(v => Math.round(v / 2)),
    cx = x + bw / 2,
    cy = y + bh / 2;
  const at = f => video.px.subarray(f * w * h, (f + 1) * w * h),
    t = at(frame),
    search = Number(opt('search', 12)),
    lostNcc = Number(opt('lost-ncc', 0.6));
  const grid = n => {
    const st = Math.max(1, Math.floor(Math.sqrt((bw * bh) / n))),
      out = [];
    for (let j = y; j < y + bh; j += st) for (let i = x; i < x + bw; i += st) out.push([i - cx, j - cy, t[j * w + i]]);
    return out;
  };
  const fine = grid(3000),
    coarse = grid(400);
  const stats = pts => {
    let m = 0;
    for (const p of pts) m += p[2];
    m /= pts.length;
    let v = 0;
    for (const p of pts) v += (p[2] - m) ** 2;
    return { m, sd: Math.sqrt(v / pts.length) };
  };
  const T = { fine: stats(fine), coarse: stats(coarse) };
  if (T.fine.sd < 2) return { from: frame, to: frame, path: [[frame, 0, 0, 1, 1, 1, 1]], flat: true };
  const score = (px, pts, ts, dx, dy, sc) => {
    let sp = 0,
      sq = 0,
      sc2 = 0;
    const n = pts.length,
      vals = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      const X = Math.round(cx + dx + pts[k][0] * sc),
        Y = Math.round(cy + dy + pts[k][1] * sc);
      if (X < 0 || Y < 0 || X >= w || Y >= h) return { ncc: -1, gain: 0 };
      const v = px[Y * w + X];
      vals[k] = v;
      sp += v;
      sq += v * v;
    }
    const m = sp / n,
      sd = Math.sqrt(Math.max(0, sq / n - m * m));
    for (let k = 0; k < n; k++) sc2 += (vals[k] - m) * (pts[k][2] - ts.m);
    return { ncc: sd < 1 ? 0 : sc2 / n / (sd * ts.sd), gain: sd / ts.sd };
  };
  // Coarse grid over offset and scale, then refine with every sampled point. A frame is ambiguous when another grid
  // offset more than 4 half-res pixels away matches almost as well (a row of identical cards): kept, not compared.
  const best = (f, px0, py0, s0) => {
    const px = at(f),
      cand = [];
    for (const sc of [s0, s0 * 0.97, s0 * 1.03])
      for (let dy = py0 - search; dy <= py0 + search; dy += 2)
        for (let dx = px0 - search; dx <= px0 + search; dx += 2)
          cand.push({ dx, dy, sc, ...score(px, coarse, T.coarse, dx, dy, sc) });
    const c = cand.reduce((m, g) => (g.ncc > m.ncc ? g : m));
    let b = null;
    for (const sc of [c.sc, c.sc * 0.99, c.sc * 1.01])
      for (let dy = c.dy - 1; dy <= c.dy + 1; dy++)
        for (let dx = c.dx - 1; dx <= c.dx + 1; dx++) {
          const r = { dx, dy, sc, ...score(px, fine, T.fine, dx, dy, sc) };
          if (!b || r.ncc > b.ncc) b = r;
        }
    const rival = Math.max(
      ...cand.filter(g => Math.max(Math.abs(g.dx - b.dx), Math.abs(g.dy - b.dy)) > 4).map(g => g.ncc),
    );
    // The scale is only known when 3 % larger or smaller matches clearly worse (a half-written title matches about as
    // well at any size): same test as for a look-alike offset. Such a frame keeps its offset; only its scale is not compared.
    const sizeRival = Math.max(...[0.97, 1.03].map(k => score(px, fine, T.fine, b.dx, b.dy, b.sc * k).ncc));
    const clear = r => 1 - r > (1 - b.ncc) * 1.15 + 0.02;
    return { ...b, sure: clear(rival), sized: clear(sizeRival) };
  };
  // A pass over up to --gap frames that do not match (a cursor or a label crossing the element) keeps the track; those
  // frames are unsure, so the emitted track interpolates across them. The track ends at the last matching frame.
  const path = new Map([[frame, { dx: 0, dy: 0, sc: 1, gain: 1, sure: true, sized: true }]]),
    gap = Number(opt('gap', 3));
  for (const step of [-1, 1]) {
    let prev = path.get(frame),
      before = prev,
      missed = [];
    for (let f = frame + step; f >= 0 && f < video.count; f += step) {
      if (video.cuts.has(step > 0 ? f : f + 1)) break;
      const b = best(f, 2 * prev.dx - before.dx, 2 * prev.dy - before.dy, (prev.sc * prev.sc) / before.sc);
      if (b.ncc < lostNcc) {
        // Unmatched: carry on from the predicted state so a moving element is still found after the gap.
        const p = {
          dx: 2 * prev.dx - before.dx,
          dy: 2 * prev.dy - before.dy,
          sc: (prev.sc * prev.sc) / before.sc,
          gain: prev.gain,
        };
        missed.push([f, p]);
        if (missed.length > gap) break;
        before = prev;
        prev = p;
        continue;
      }
      for (const [g, m] of missed) path.set(g, { ...m, sure: false, sized: false });
      missed = [];
      path.set(f, b);
      before = prev;
      prev = b;
    }
  }
  const frames = [...path.keys()].sort((a, b) => a - b),
    r3 = v => +v.toFixed(3);
  return {
    from: frames[0],
    to: frames.at(-1),
    path: frames.map(f => {
      const p = path.get(f);
      return [f, p.dx * 2, p.dy * 2, p.sure ? 1 : 0, r3(p.sc), r3(Math.min(1, p.gain)), p.sized ? 1 : 0];
    }),
  };
}

// Keyframes: the frames where the per-frame step changes (start, end, and every change of velocity).
const keys = path =>
  path.filter(
    (p, i) =>
      i === 0 ||
      i === path.length - 1 ||
      p[1] - path[i - 1][1] !== path[i + 1][1] - p[1] ||
      p[2] - path[i - 1][2] !== path[i + 1][2] - p[2],
  );

function settledBox(px, before, box) {
  const [x0, y0] = [Math.max(0, Math.round(box[0] - box[2] / 4)), Math.max(0, Math.round(box[1] - box[3] / 4))];
  const [x1, y1] = [Math.min(W, Math.round(box[0] + box[2] * 1.25)), Math.min(H, Math.round(box[1] + box[3] * 1.25))];
  const col = new Uint32Array(x1 - x0),
    row = new Uint32Array(y1 - y0),
    minRun = Math.max(2, Math.round(Math.min(box[2], box[3]) * 0.04));
  for (let j = y0; j < y1; j++)
    for (let i = x0; i < x1; i++) {
      const p = j * W + i;
      if (Math.abs(px[p] - before[p]) > 40) {
        col[i - x0]++;
        row[j - y0]++;
      }
    }
  const span = (a, off, run) => {
    const k = [...a.keys()].filter(i => a[i] >= run);
    return k.length ? [off + k[0], off + k.at(-1)] : null;
  };
  const xs = span(col, x0, minRun),
    ys = span(row, y0, minRun);
  if (!xs || !ys) return null;
  // An edge is only known where the change stops sharply: an element that enters over a different ground gives the
  // same edge at twice the run; a few pixels changing along a still element's border do not, and that edge is unsure.
  // A thin line has no span at twice the run at all: its edges stay compared.
  const xs2 = span(col, x0, 2 * minRun) ?? xs,
    ys2 = span(row, y0, 2 * minRun) ?? ys;
  const edges = { left: xs[0], right: xs[1], top: ys[0], bottom: ys[1] },
    sharp = { left: xs2[0], right: xs2[1], top: ys2[0], bottom: ys2[1] };
  const unsure = Object.keys(edges).filter(k => Math.abs(sharp[k] - edges[k]) > pxTol);
  return unsure.length ? { ...edges, unsure } : edges;
}

// The entrance frame by frame (half resolution): the box of pixels that differ from the frame before the entrance,
// relative to the same box on the row's frame, as a centre shift, a scale and (while the size is settled) an opacity.
function entrance(video, row, before, settle) {
  const g = row.box.map(v => v / 2),
    at = f => video.px.subarray(f * w * h, (f + 1) * w * h),
    base = at(before);
  const x0 = Math.max(0, Math.round(g[0] - g[2] / 4)),
    y0 = Math.max(0, Math.round(g[1] - g[3] / 4));
  const x1 = Math.min(w, Math.round(g[0] + g[2] * 1.25)),
    y1 = Math.min(h, Math.round(g[1] + g[3] * 1.25)),
    minRun = Math.max(1, Math.round(Math.min(g[2], g[3]) * 0.04));
  const boxOf = f => {
    const px = at(f),
      col = new Uint32Array(x1 - x0),
      rowc = new Uint32Array(y1 - y0);
    let diff = 0;
    for (let j = y0; j < y1; j++)
      for (let i = x0; i < x1; i++) {
        const p = j * w + i,
          d = Math.abs(px[p] - base[p]);
        diff += d;
        if (d > 40) {
          col[i - x0]++;
          rowc[j - y0]++;
        }
      }
    const span = (a, off) => {
      const k = [...a.keys()].filter(i => a[i] >= minRun);
      return k.length ? [off + k[0], off + k.at(-1) + 1] : null;
    };
    const xs = span(col, x0),
      ys = span(rowc, y0);
    return xs && ys
      ? { cx: xs[0] + xs[1], cy: ys[0] + ys[1], w: (xs[1] - xs[0]) * 2, h: (ys[1] - ys[0]) * 2, diff }
      : null;
  };
  const end = boxOf(row.frame);
  if (!end) return null;
  const out = new Map();
  for (let f = before + 1; f <= settle; f++) {
    const b = boxOf(f);
    if (!b) {
      out.set(f, 0);
      continue;
    }
    const sx = +(b.w / end.w).toFixed(3),
      sy = +(b.h / end.h).toFixed(3),
      sized = Math.abs(sx - 1) < 0.08 && Math.abs(sy - 1) < 0.08;
    out.set(f, [b.cx - end.cx, b.cy - end.cy, sx, sy, sized ? +Math.min(1, b.diff / end.diff).toFixed(3) : 1]);
  }
  return out;
}

// The last hard cut at or before frame f, so an entrance never compares across it.
const lastCut = (video, f) => Math.max(0, ...[...video.cuts].filter(k => k <= f));

function measure(file, fpsScale) {
  const video = gray(file),
    list = rows.map(r => ({ r, frame: Math.round(r.frame * fpsScale) }));
  const times = list.map(({ r, frame }) => (frame < video.count ? timing(video, frame, r.box) : { beyond: true }));
  const beforeOf = (t, frame) => Math.max(0, t.moving || t.beyond ? frame - window : 2 * t.half - t.settle - 2);
  const pick = list.flatMap(({ frame }, k) => (times[k].beyond ? [] : [frame, beforeOf(times[k], frame)]));
  const px = full(file, pick);
  return list.map(({ r, frame }, k) => {
    const t = times[k];
    if (t.beyond) return { frame, beyond: true };
    const m = {
      frame,
      ...t,
      box: settledBox(px.get(frame), px.get(beforeOf(t, frame)), r.box),
      track: track(video, frame, r.box),
    };
    if (emit && !t.moving)
      m.entrance = entrance(video, r, Math.max(beforeOf(t, frame), lastCut(video, t.half)), t.settle);
    return m;
  });
}

// --emit tracks.js: every row's motion as data plus trackAt(id, seconds), to paste into the webpage source. trackAt returns
// null while the element is off screen, else { dx, dy, sx, sy, opacity } relative to its state on the row's frame
// (box: reference pixels); measured per reference frame, interpolated between frames.
function writeTracks(file, measured) {
  const tracks = {};
  rows.forEach((r, k) => {
    const m = measured[k];
    if (m.beyond) return;
    // Frames the tracker was not sure of (look-alike neighbours) are interpolated between the sure frames around them.
    const sure = m.track.path.filter(p => p[3]),
      path = new Map();
    for (const [f] of m.track.path) {
      const prev = sure.findLast(p => p[0] <= f),
        next = sure.find(p => p[0] >= f),
        a = prev ?? next,
        b = next ?? prev;
      const u = a[0] === b[0] ? 0 : (f - a[0]) / (b[0] - a[0]);
      const mix = (i, d) => +(a[i] + (b[i] - a[i]) * u).toFixed(d);
      path.set(f, [mix(1, 0), mix(2, 0), mix(4, 3), mix(4, 3), mix(5, 3)]);
    }
    // "follows": <id> — the element rides on another row's motion (its content changes, the group moves together):
    // from its own first frame it takes that row's per-frame state.
    const lead =
      r.follows === undefined
        ? null
        : (tracks[r.follows] ??
          (() => {
            throw new Error(`#${r.id} follows #${r.follows}, which must be listed before it`);
          })());
    // Relative to the lead's state on this row's own frame, so the element sits on its own box there.
    const base =
      lead &&
      (lead.frames[r.frame - lead.from] ||
        (() => {
          throw new Error(`#${r.id} follows #${r.follows}, which is not tracked on f${r.frame}`);
        })());
    // The lead scales about its own centre, so this element's centre moves by its distance from that centre × the change.
    const own = m.box ? [m.box.left, m.box.top, m.box.right - m.box.left + 1, m.box.bottom - m.box.top + 1] : r.box;
    const ox = lead && own[0] + own[2] / 2 - (lead.box[0] + lead.box[2] / 2 + base[0]),
      oy = lead && own[1] + own[3] / 2 - (lead.box[1] + lead.box[3] / 2 + base[1]);
    const led = f => {
      const v = lead.frames[f - lead.from];
      if (!v) return 0;
      const kx = v[2] / base[2],
        ky = v[3] / base[3];
      return [
        Math.round(v[0] - base[0] + ox * (kx - 1)),
        Math.round(v[1] - base[1] + oy * (ky - 1)),
        +kx.toFixed(3),
        +ky.toFixed(3),
        v[4],
      ];
    };
    const frames = {};
    const from = Math.min(m.track.from, ...(m.entrance ? m.entrance.keys() : [])),
      to = lead ? lead.from + lead.frames.length - 1 : m.track.to;
    for (let f = from; f <= to; f++)
      frames[f] = (lead && f >= m.track.from ? led(f) : path.get(f)) ?? m.entrance?.get(f) ?? 0;
    const list = [];
    for (let f = from; f <= to; f++) list.push(frames[f]);
    tracks[r.id] = {
      name: r.name,
      align: r.align,
      unsureFrames: m.track.path.length - sure.length,
      box: m.box ? [m.box.left, m.box.top, m.box.right - m.box.left + 1, m.box.bottom - m.box.top + 1] : r.box,
      from,
      frames: list,
    };
  });
  fs.writeFileSync(
    file,
    `// Measured from ${path.basename(reference)} by motion-check.mjs. Do not edit by hand; re-run to update.\n` +
      `const OPENKINO_TRACK_FPS = ${ref.fps};\nconst OPENKINO_TRACK_SIZE = [${W}, ${H}];\nconst OPENKINO_TRACKS = ${JSON.stringify(tracks)};\n` +
      `function trackAt(id, seconds) {\n  const t = OPENKINO_TRACKS[id], x = seconds * OPENKINO_TRACK_FPS - t.from, k = Math.floor(x + 1e-6);\n` +
      `  const v = k >= 0 && k < t.frames.length ? t.frames[k] : 0;\n  if (!v) return null;\n` +
      // Between two measured frames the state is interpolated, so a render at another frame rate moves as smoothly as
      // the reference instead of repeating frames; a held pose (stepped animation) stays held because both ends match.
      `  const n = t.frames[k + 1], u = n ? Math.max(0, x - k) : 0, at = (i) => v[i] + (n ? (n[i] - v[i]) * u : 0);\n` +
      `  return { dx: at(0), dy: at(1), sx: at(2), sy: at(3), opacity: at(4) };\n}\n`,
  );
}

const emit = opt('emit');
const a = measure(reference, 1);
if (emit) writeTracks(emit, a);
for (const [k, m] of a.entries())
  if (m.track?.flat)
    console.log(
      `WARN #${rows[k].id} ${rows[k].name}: the box at f${rows[k].frame} is flat (no edges to follow), so it has no track; draw the box around the element with its edges`,
    );
for (const [k, m] of a.entries())
  if (!m.beyond && (m.moving || m.holdEnd - m.settle < 2))
    console.log(
      `WARN #${rows[k].id} ${rows[k].name}: f${rows[k].frame} is mid-motion; give this row a frame where the element is still, or its track is unreliable`,
    );
const out = render ? probe(render) : null,
  b = render ? measure(render, out.fps / ref.fps) : null;
const toRef = render ? ref.fps / out.fps : 1;
const report = rows.map((r, k) => {
  const row = { id: r.id, name: r.name, reference: a[k] };
  if (!b) return row;
  const m = a[k],
    n = b[k],
    issues = [];
  if (n.beyond) issues.push('render ends before this frame');
  else {
    for (const key of ['half', 'settle', 'holdEnd']) {
      if (m.moving || n.moving) continue;
      const diff = Math.round(n[key] * toRef - m[key]);
      if (Math.abs(diff) > frameTol) issues.push(`${key} ${diff > 0 ? '+' : ''}${diff}f`);
    }
    if (m.moving !== n.moving)
      issues.push(m.moving ? 'reference moves, render holds' : 'reference holds, render moves');
    if (m.box && !n.box) issues.push('no element in render');
    if (m.box && n.box) {
      const align = r.align ?? 'left',
        x = o => (align === 'center' ? (o.left + o.right) / 2 : align === 'right' ? o.right : o.left);
      const unsure = new Set([...(m.box.unsure ?? []), ...(n.box.unsure ?? [])]),
        alignEdges = align === 'center' ? ['left', 'right'] : [align];
      for (const [key, v] of [
        ['top', n.box.top - m.box.top],
        ['bottom', n.box.bottom - m.box.bottom],
        [align, x(n.box) - x(m.box)],
      ]) {
        if ((key === align ? alignEdges : [key]).some(e => unsure.has(e))) continue;
        if (Math.abs(v) > pxTol) issues.push(`${key} ${v > 0 ? '+' : ''}${Math.round(v)}px`);
      }
    }
    const rp = new Map(n.track.path.filter(p => p[3]).map(([f, dx, dy]) => [Math.round(f * toRef), [dx, dy]]));
    let worst = null;
    for (const [f, dx, dy, sure] of m.track.path) {
      if (!sure) continue;
      const q = rp.get(f);
      if (!q) continue;
      const e = Math.max(Math.abs(q[0] - dx), Math.abs(q[1] - dy));
      if (!worst || e > worst.e) worst = { f, e, ref: [dx, dy], out: q };
    }
    if (worst && worst.e > pxTol + 2)
      issues.push(
        `path off ${worst.e}px at f${worst.f} (reference moved ${worst.ref.join(',')}, render ${worst.out.join(',')})`,
      );
    // Scale (push-ins, pops) on frames both tracks are sure of, offset and size: off by more than 3 %.
    const rs = new Map(n.track.path.filter(p => p[3] && p[6]).map(p => [Math.round(p[0] * toRef), p[4]]));
    let worstScale = null;
    for (const p of m.track.path) {
      const q = p[3] && p[6] && rs.get(p[0]);
      if (q && (!worstScale || Math.abs(q - p[4]) > Math.abs(worstScale.out - worstScale.ref)))
        worstScale = { f: p[0], ref: p[4], out: q };
    }
    if (worstScale && Math.abs(worstScale.out - worstScale.ref) > 0.03)
      issues.push(`scale off at f${worstScale.f} (reference ${worstScale.ref}×, render ${worstScale.out}×)`);
  }
  return { ...row, render: n, status: issues.length ? 'OFF' : 'ok', issues };
});
if (opt('out'))
  fs.writeFileSync(
    opt('out'),
    JSON.stringify(
      { reference: path.basename(reference), render: render && path.basename(render), rows: report },
      null,
      2,
    ),
  );
const fmt = m =>
  m.beyond
    ? 'beyond end'
    : `${m.moving ? 'MOVING' : `half f${m.half} settle f${m.settle} holdEnd f${m.holdEnd}`} box ${m.box ? `${m.box.left},${m.box.top}-${m.box.right},${m.box.bottom}` : 'none'}` +
      ` visible f${m.track.from}-f${m.track.to} path ${keys(m.track.path)
        .map(([f, dx, dy]) => `f${f}:${dx},${dy}`)
        .join(' ')}`;
for (const r of report)
  console.log(
    b
      ? `${r.status.padEnd(4)} #${r.id} ${r.name}: ${r.issues.join(', ') || fmt(r.reference)}`
      : `#${r.id} ${r.name}: ${fmt(r.reference)}`,
  );
if (b) {
  const off = report.filter(r => r.status !== 'ok').length;
  console.log(`${report.length - off}/${report.length} rows within ±${frameTol}f and ±${pxTol}px`);
  process.exit(off ? 1 : 0);
}
