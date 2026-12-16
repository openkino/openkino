// Measure one subject in a video: bounding box, centroid and height of the largest blob that
// differs from the background, at exact frames. Use it on the reference before drawing and on
// your render after, so position, size and gait cadence are numbers instead of impressions.
// Usage: node measure.mjs <video> --frames 39,59,60,80 | --from 1.3 --to 2.6 [--step 1]
//        [--crop x,y,w,h] [--polarity dark|light|any] [--delta 40] [--out m.json]
//        [--boxes "title=774,248,251,26;chip=776,293,146,36" [--baseline <frame>] [--onset 0.5]]
//        [--extent --thr 100 --polarity dark|light]  (inside --crop)
// --frames are frame indices (exact); --from/--to are seconds, sampled every --step frames.
// Background = median luma of each row of the crop; pixels further than --delta in the polarity direction
// form blobs (8-connected); the largest blob is the subject. Coordinates are full-frame pixels.
// --boxes measures element timing instead: for each named box (full-frame x,y,w,h) the share of its pixels that changed by more
// than --delta from the first measured frame (start --from before the element exists), per frame, then the frame where each
// box first reaches --onset (default 50 %) and 95 % of its peak change (appears / settled). Polarity is ignored in this mode.
// Run it with the same boxes on the reference and on your render: entrance timings become frame numbers.
// --baseline picks the comparison frame (default the first); use a frame after any full-screen transition, or every box
// "appears" at the transition.
// --extent prints, per frame, how many crop pixels are past an absolute --thr (darker for dark, brighter for light) and
// their full-frame x/y range: the front of a wipe, a strip unrolling, a badge popping (w×h), a squash on landing, a drift.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const args = process.argv.slice(2);
const file = path.resolve(args[0]);
const opt = (k, d) => {
  const i = args.indexOf(`--${k}`);
  return i >= 0 ? args[i + 1] : d;
};
const bin = n => (process.env.OPENKINO_MEDIA_BIN ? path.join(process.env.OPENKINO_MEDIA_BIN, n) : n);

const probe = JSON.parse(
  execFileSync(bin('ffprobe'), [
    '-v',
    'error',
    '-select_streams',
    'v:0',
    '-show_entries',
    'stream=width,height,avg_frame_rate:stream_side_data=rotation',
    '-of',
    'json',
    file,
  ]).toString(),
).streams[0];
const [num, den] = probe.avg_frame_rate.split('/').map(Number);
// ffmpeg autorotates before the crop filter: work in displayed dimensions.
const quarter = Math.abs(Number(probe.side_data_list?.find(d => d.rotation !== undefined)?.rotation ?? 0)) % 180 === 90;
const fps = num / den,
  W = quarter ? probe.height : probe.width,
  H = quarter ? probe.width : probe.height;
// 4:2:0 video crops on even pixels; snap so the decoded size is what we index.
// --boxes without --crop decodes only the union of the boxes (long films would not fit in memory at full frame).
const boxUnion = () => {
  const b = opt('boxes')
    .split(';')
    .map(x => x.split('=')[1].split(',').map(Number));
  const x0 = Math.min(...b.map(v => v[0])),
    y0 = Math.min(...b.map(v => v[1])),
    x1 = Math.max(...b.map(v => v[0] + v[2])),
    y1 = Math.max(...b.map(v => v[1] + v[3]));
  const ex = x0 & ~1,
    ey = y0 & ~1;
  return `${ex},${ey},${(x1 - ex + 1) & ~1 || 2},${(y1 - ey + 1) & ~1 || 2}`;
};
const [cx, cy, cw, ch] = (opt('crop') ?? (opt('boxes') ? boxUnion() : `0,0,${W},${H}`))
  .split(',')
  .map(v => Number(v) & ~1);
const polarity = opt('polarity', 'dark'),
  delta = Number(opt('delta', 40));

let frames;
if (opt('frames')) frames = opt('frames').split(',').map(Number);
else {
  const step = Number(opt('step', 1)),
    f0 = Math.round(Number(opt('from')) * fps),
    f1 = Math.round(Number(opt('to')) * fps);
  frames = [];
  for (let f = f0; f <= f1; f += step) frames.push(f);
}

// Decode by frame number (exact, no seek rounding), in batches so long films do not overflow one buffer.
// An evenly spaced run becomes one between()/mod() expression per batch (a per-frame eq() list overflows ffmpeg's
// parser on dense runs); frames outside the run (a baseline) are decoded with their own eq() terms.
function decode(pick, count) {
  const size = cw * ch;
  const raw = execFileSync(
    bin('ffmpeg'),
    [
      '-v',
      'error',
      '-i',
      file,
      '-vf',
      `select=${pick},crop=${cw}:${ch}:${cx}:${cy},format=gray`,
      '-fps_mode',
      'passthrough',
      '-f',
      'rawvideo',
      '-',
    ],
    { maxBuffer: size * count + 1024 },
  );
  if (raw.length !== size * count) throw new Error(`decoded ${raw.length / size} of ${count} frames (beyond the end?)`);
  return raw;
}

function grayFrames(list) {
  const size = cw * ch,
    out = new Map(),
    batch = Math.max(1, Math.floor(256e6 / size));
  const run = [...new Set(frames)].sort((x, y) => x - y),
    step = run[1] - run[0];
  const even = run.length > 2 && run.every((f, i) => f === run[0] + i * step);
  const rest = [...new Set(list)].filter(f => !even || !run.includes(f)).sort((x, y) => x - y);
  if (even)
    for (let i = 0; i < run.length; i += batch) {
      const part = run.slice(i, i + batch),
        raw = decode(`between(n\\,${part[0]}\\,${part.at(-1)})*not(mod(n-${part[0]}\\,${step}))`, part.length);
      part.forEach((f, k) => out.set(f, raw.subarray(k * size, (k + 1) * size)));
    }
  for (let i = 0; i < rest.length; i += Math.min(batch, 60)) {
    const part = rest.slice(i, i + Math.min(batch, 60)),
      raw = decode(part.map(f => `eq(n\\,${f})`).join('+'), part.length);
    part.forEach((f, k) => out.set(f, raw.subarray(k * size, (k + 1) * size)));
  }
  return out;
}

function largestBlob(px) {
  // Background per row (median): horizons and gradients run across the frame, a subject is a short run in its rows.
  const bg = new Uint8Array(ch),
    row = new Uint8Array(cw);
  for (let y = 0; y < ch; y++) {
    row.set(px.subarray(y * cw, (y + 1) * cw));
    row.sort();
    bg[y] = row[cw >> 1];
  }
  const median = [...bg].sort((x, y) => x - y)[ch >> 1];
  const on = p => {
    const d = px[p] - bg[(p / cw) | 0];
    return polarity === 'dark' ? -d > delta : polarity === 'light' ? d > delta : Math.abs(d) > delta;
  };
  const seen = new Uint8Array(px.length),
    stack = new Int32Array(px.length);
  let best = null;
  for (let s = 0; s < px.length; s++) {
    if (seen[s] || !on(s)) continue;
    let n = 0,
      top = 0,
      x0 = cw,
      y0 = ch,
      x1 = 0,
      y1 = 0,
      sx = 0,
      sy = 0;
    stack[top++] = s;
    seen[s] = 1;
    while (top) {
      const p = stack[--top],
        x = p % cw,
        y = (p / cw) | 0;
      n++;
      sx += x;
      sy += y;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx,
            ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= cw || ny >= ch) continue;
          const q = ny * cw + nx;
          if (!seen[q] && on(q)) {
            seen[q] = 1;
            stack[top++] = q;
          }
        }
    }
    if (!best || n > best.area) best = { area: n, x0, y0, x1, y1, sx, sy };
  }
  return { median, best };
}

const baseline = opt('baseline') !== undefined ? Number(opt('baseline')) : null;
const decoded = grayFrames(baseline === null ? frames : [...frames, baseline]);
if (args.includes('--extent')) {
  const thr = Number(opt('thr', 100)),
    past = polarity === 'light' ? v => v > thr : v => v < thr;
  const rows = frames.map(frame => {
    const px = decoded.get(frame);
    let n = 0,
      x0 = cw,
      x1 = -1,
      y0 = ch,
      y1 = -1;
    for (let y = 0; y < ch; y++)
      for (let x = 0; x < cw; x++)
        if (past(px[y * cw + x])) {
          n++;
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
    return {
      frame,
      time: +(frame / fps).toFixed(4),
      pixels: n,
      ...(n
        ? { left: cx + x0, right: cx + x1, top: cy + y0, bottom: cy + y1, width: x1 - x0 + 1, height: y1 - y0 + 1 }
        : {}),
    };
  });
  if (opt('out'))
    fs.writeFileSync(
      opt('out'),
      JSON.stringify({ file: path.basename(file), fps, crop: [cx, cy, cw, ch], thr, polarity, rows }, null, 2),
    );
  for (const r of rows)
    console.log(
      r.frame,
      r.time,
      r.pixels ? `x ${r.left}-${r.right} y ${r.top}-${r.bottom} (${r.width}×${r.height}) px ${r.pixels}` : 'none',
    );
  process.exit(0);
}
if (opt('boxes')) {
  const onset = Number(opt('onset', 0.5)); // blurred fade-ins read late at 0.5; try 0.2
  const boxes = opt('boxes')
    .split(';')
    .map(b => {
      const [name, v] = b.split('=');
      const [x, y, w, h] = v.split(',').map(Number);
      if (x < cx || y < cy || x + w > cx + cw || y + h > cy + ch)
        throw new Error(`box ${name} ${v} lies outside the crop ${cx},${cy},${cw},${ch}`);
      return { name, x: x - cx, y: y - cy, w, h };
    });
  const share = new Map(boxes.map(b => [b.name, []]));
  for (const frame of frames) {
    const px = decoded.get(frame),
      base = decoded.get(baseline ?? frames[0]);
    for (const b of boxes) {
      let on = 0;
      for (let y = b.y; y < b.y + b.h; y++)
        for (let x = b.x; x < b.x + b.w; x++) {
          if (Math.abs(px[y * cw + x] - base[y * cw + x]) > delta) on++;
        }
      share.get(b.name).push(on / (b.w * b.h));
    }
  }
  const summary = boxes.map(b => {
    const v = share.get(b.name),
      peak = Math.max(...v),
      at = k => frames[v.findIndex(s => s >= peak * k)];
    return {
      box: b.name,
      peak: +peak.toFixed(3),
      appears: peak > 0 ? at(onset) : null,
      settled: peak > 0 ? at(0.95) : null,
    };
  });
  if (opt('out'))
    fs.writeFileSync(
      opt('out'),
      JSON.stringify({ file: path.basename(file), fps, frames, boxes: Object.fromEntries(share), summary }, null, 2),
    );
  for (const s of summary)
    console.log(
      `${s.box}: appears f${s.appears} (${s.appears === null ? '-' : (s.appears / fps).toFixed(3)}s) settled f${s.settled} peak ${s.peak}`,
    );
  process.exit(0);
}
const rows = frames.map(frame => {
  const { median, best } = largestBlob(decoded.get(frame));
  if (!best) return { frame, time: +(frame / fps).toFixed(4), background: median, subject: null };
  return {
    frame,
    time: +(frame / fps).toFixed(4),
    background: median,
    subject: {
      left: cx + best.x0,
      top: cy + best.y0,
      right: cx + best.x1,
      bottom: cy + best.y1,
      width: best.x1 - best.x0 + 1,
      height: best.y1 - best.y0 + 1,
      area: best.area,
      centerX: +(cx + best.sx / best.area).toFixed(1),
      centerY: +(cy + best.sy / best.area).toFixed(1),
      xOfWidth: +((cx + best.sx / best.area) / W).toFixed(4),
    },
  };
});
const result = { file: path.basename(file), width: W, height: H, fps, crop: [cx, cy, cw, ch], polarity, delta, rows };
if (opt('out')) fs.writeFileSync(opt('out'), JSON.stringify(result, null, 2));
for (const r of rows)
  console.log(
    r.frame,
    r.time,
    r.subject
      ? `x=${r.subject.centerX} (${r.subject.xOfWidth}W) y=${r.subject.centerY} w=${r.subject.width} h=${r.subject.height} area=${r.subject.area}`
      : 'none',
  );
