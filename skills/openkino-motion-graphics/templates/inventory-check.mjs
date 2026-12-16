// Check a recreation against the reference, one SPEC inventory row at a time: is each element there?
// Usage: node inventory-check.mjs <render> --inventory inventory.json [--out report.json]
//        node inventory-check.mjs --inventory inventory.json --coverage
// inventory.json: { "reference": "<reference video, absolute or relative to inventory.json>",
//   "rows": [{ "id": 68, "name": "hand enters left", "frame": 1600, "box": [0, 450, 320, 390] }, …] }
//   frame = reference frame index; box = the element's measured box in reference pixels (x, y, w, h).
// The render is scaled to the reference size and sampled at the same moment (frame / reference fps).
// For each row both crops are compared by edge energy (mean absolute luma gradient: an element is lines,
// text and edges; an empty background is not) and by chroma (mean max-min of RGB: a coloured icon or glow
// shows here even when other text in the render crop keeps the edge energy up). A row is MISSING when the
// reference crop has the element and the render crop keeps under --ratio (default 0.35) of either measure;
// UNMEASURED when its box covers more than half the frame, because a full-frame box cannot show a missing
// element. Keep each box tight to its element. Exit code 1 when any row fails.
// --coverage checks the inventory itself, on the reference only: it finds every change event (frames where
// part of the picture changes between neighbouring frames, hard cuts excluded, at least 3 frames long) and
// reports UNLISTED for each event with no inventory row whose frame lies in it or up to --after (default 20) frames later, and
// whose boxes together cover --share (default 0.3) of the changed area. Look at the event's frames and add the element that moves there.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
const opt = (k, d) => {
  const i = args.indexOf(`--${k}`);
  return i >= 0 ? args[i + 1] : d;
};
const [render] = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--')).map(f => path.resolve(f));
const bin = n => (process.env.OPENKINO_MEDIA_BIN ? path.join(process.env.OPENKINO_MEDIA_BIN, n) : n);
const inventory = JSON.parse(fs.readFileSync(opt('inventory'), 'utf8')),
  rows = inventory.rows;
const reference = path.resolve(path.dirname(opt('inventory')), inventory.reference);
const overlap = (a, b) =>
  Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0])) *
  Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]));

if (args.includes('--coverage')) {
  const { width } = JSON.parse(
    execFileSync(bin('ffprobe'), [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=width',
      '-of',
      'json',
      reference,
    ]).toString(),
  ).streams[0];
  // 192x108 gray thumbnails; 16x9 cells of 12x12 px; a cell changes when 8 % of its pixels move by > 24 levels.
  const w = 192,
    h = 108,
    cells = 16 * 9,
    scale = width / w;
  const raw = execFileSync(
    bin('ffmpeg'),
    ['-v', 'error', '-i', reference, '-vf', `scale=${w}:${h},format=gray`, '-f', 'rawvideo', '-'],
    { maxBuffer: 1 << 30 },
  );
  const frame = k => raw.subarray(k * w * h, (k + 1) * w * h),
    events = [];
  for (let k = 1; k < raw.length / (w * h); k++) {
    const a = frame(k - 1),
      b = frame(k),
      count = new Uint16Array(cells);
    let total = 0;
    for (let p = 0; p < w * h; p++)
      if (Math.abs(a[p] - b[p]) > 24) {
        count[((((p / w) | 0) / 12) | 0) * 16 + (((p % w) / 12) | 0)]++;
        total++;
      }
    if (total > 0.6 * w * h) continue;
    const changed = [...count.keys()].filter(c => count[c] > 0.08 * 144);
    if (!changed.length) continue;
    const last = events.at(-1);
    if (last && k - last.to <= 2) {
      last.to = k;
      changed.forEach(c => last.cells.add(c));
    } else events.push({ from: k, to: k, cells: new Set(changed) });
  }
  const after = Number(opt('after', 20)),
    share = Number(opt('share', 0.3));
  let unlisted = 0,
    counted = 0;
  for (const e of events.filter(e => e.to - e.from >= 2)) {
    const xs = [...e.cells].map(c => c % 16),
      ys = [...e.cells].map(c => (c / 16) | 0);
    const box = [
      Math.min(...xs),
      Math.min(...ys),
      Math.max(...xs) - Math.min(...xs) + 1,
      Math.max(...ys) - Math.min(...ys) + 1,
    ].map(v => Math.round(v * 12 * scale));
    counted++;
    const near = rows.filter(r => r.frame >= e.from - 3 && r.frame <= e.to + after);
    const covered = near.reduce((sum, r) => sum + overlap(r.box, box), 0) / (box[2] * box[3]);
    if (covered >= share) continue;
    unlisted++;
    console.log(
      `UNLISTED   f${e.from}-${e.to} box ${box.join(',')} (look at f${e.from}, f${Math.round((e.from + e.to) / 2)}, f${e.to})`,
    );
  }
  console.log(`${counted - unlisted}/${counted} change events covered by the inventory`);
  process.exit(unlisted ? 1 : 0);
}
const ratioMin = Number(opt('ratio', 0.35)),
  minEnergy = Number(opt('min-energy', 2)),
  minChroma = Number(opt('min-chroma', 20));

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
  out = probe(render),
  W = ref.width,
  H = ref.height;

// Decode the listed frames as RGB at the reference size, in batches of eq() terms.
function frames(file, list) {
  const size = W * H * 3,
    result = new Map(),
    unique = [...new Set(list)].sort((a, b) => a - b);
  for (let i = 0; i < unique.length; i += 16) {
    const part = unique.slice(i, i + 16);
    const raw = execFileSync(
      bin('ffmpeg'),
      [
        '-v',
        'error',
        '-i',
        file,
        '-vf',
        `select=${part.map(f => `eq(n\\,${f})`).join('+')},scale=${W}:${H},format=rgb24`,
        '-fps_mode',
        'passthrough',
        '-f',
        'rawvideo',
        '-',
      ],
      { maxBuffer: size * part.length + 1024 },
    );
    if (raw.length !== size * part.length)
      throw new Error(
        `${path.basename(file)}: decoded ${raw.length / size} of ${part.length} frames (beyond the end?)`,
      );
    part.forEach((f, k) => result.set(f, raw.subarray(k * size, (k + 1) * size)));
  }
  return result;
}

const at = row => Math.round((row.frame / ref.fps) * out.fps);
const refFrames = frames(
    reference,
    rows.map(r => r.frame),
  ),
  outFrames = frames(render, rows.map(at));

const luma = (px, p) => (px[p] * 77 + px[p + 1] * 150 + px[p + 2] * 29) >> 8;
const measure = (px, [x, y, w, h]) => {
  let edge = 0,
    chroma = 0,
    n = 0;
  for (let j = y; j < y + h - 1; j++)
    for (let i = x; i < x + w - 1; i++) {
      const p = (j * W + i) * 3,
        l = luma(px, p);
      edge += Math.abs(luma(px, p + 3) - l) + Math.abs(luma(px, p + W * 3) - l);
      chroma += Math.max(px[p], px[p + 1], px[p + 2]) - Math.min(px[p], px[p + 1], px[p + 2]);
      n++;
    }
  return { edge: edge / n, chroma: chroma / n };
};

const report = rows.map(row => {
  const [x, y, w, h] = row.box.map(Math.round);
  const box = [Math.max(0, x), Math.max(0, y), Math.min(w, W - Math.max(0, x)), Math.min(h, H - Math.max(0, y))];
  const share = (box[2] * box[3]) / (W * H);
  const a = measure(refFrames.get(row.frame), box),
    b = measure(outFrames.get(at(row)), box);
  const ratio = { edge: a.edge > 0 ? b.edge / a.edge : 1, chroma: a.chroma > 0 ? b.chroma / a.chroma : 1 };
  const lost = (a.edge >= minEnergy && ratio.edge < ratioMin) || (a.chroma >= minChroma && ratio.chroma < ratioMin);
  const status = share > 0.5 ? 'UNMEASURED' : lost ? 'MISSING' : 'ok';
  const fix = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, +v.toFixed(2)]));
  return {
    id: row.id,
    name: row.name,
    frame: row.frame,
    renderFrame: at(row),
    box,
    reference: fix(a),
    render: fix(b),
    ratio: fix(ratio),
    status,
  };
});
if (opt('out'))
  fs.writeFileSync(
    opt('out'),
    JSON.stringify({ reference: path.basename(reference), render: path.basename(render), rows: report }, null, 2),
  );
for (const r of report)
  console.log(
    `${r.status.padEnd(10)} #${r.id} ${r.name} f${r.frame} box ${r.box.join(',')} edge ${r.reference.edge}→${r.render.edge} (${r.ratio.edge}) chroma ${r.reference.chroma}→${r.render.chroma} (${r.ratio.chroma})`,
  );
const failed = report.filter(r => r.status !== 'ok').length;
console.log(`${report.length - failed}/${report.length} rows present`);
process.exit(failed ? 1 : 0);
