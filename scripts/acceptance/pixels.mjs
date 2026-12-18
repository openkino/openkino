import { inflateSync, inflateRawSync } from 'node:zlib';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const masks = JSON.parse(readFileSync(new URL('ink.json', import.meta.url)));
const read = (dir, f) => JSON.parse(readFileSync(join(dir, f + '.json')));

// The ordinary and alternate masks are frozen at review time. Select once
// from capture metadata, never by fitting the observed pixels.
const text25G342 = JSON.parse(readFileSync(new URL('ink-25G342-2x.json', import.meta.url)));

function regions(d, renderer) {
  const w = 385 * d,
    base = inflateSync(Buffer.from(masks['idle' + d], 'base64'));
  const typed = d === 2 ? inflateSync(Buffer.from(masks.typing2, 'base64')) : base;

  const text =
    d === 2 && renderer === 'darwin/arm64/25G342/44.3.0' ? inflateSync(Buffer.from(text25G342, 'base64')) : base;

  function area(name, mask, x0, x1, y0, y1, threshold) {
    const lines = [];
    let line;
    for (let y = y0 * d; y < y1 * d; y++) {
      let active = false;
      for (let x = x0 * d; x < x1 * d; x++) {
        const idx = w * y + x;
        if (mask && !mask[idx]) continue;
        if (!line) {
          line = [];
          lines.push(line);
        }
        active = true;
        line.push(idx);
      }
      if (!active) line = null;
    }
    if (!lines.length) throw Error('Empty expected ' + name);
    return { name, lines: lines.map(l => Int32Array.from(l)), threshold };
  }

  const buttons = (m, x, y) => [
    area('model', m, 16, 140, 893, 933, 95),
    area('mention', m, x - 26, x - 2, 893, 933, 95),
    area('add', m, x, x + 24, 893, 933, 95),
    area('send', m, y, 373, 893, 933, 95),
  ];
  return {
    body: area('body', text, 12, 366, 104, 732, 95),
    fixed: [
      area('header', text, 14, 213, 65, 88, 95),
      area('left', null, 0, 1, 82, 909, 38),
      area('right', null, 381 - 1 / d, 381, 82, 909, d === 1 ? 32 : 38),
    ],
    buttons: [buttons(base, 312, 340), buttons(typed, 304, 332)],
  };
}

function score(img, w, region, dy = 0) {
  let total = 0,
    lost = 0,
    worst = 0,
    line = -1;
  for (const [index, points] of region.lines.entries()) {
    let n = 0,
      miss = 0;
    for (let j = 0; j < points.length; j++) {
      const i = points[j] + dy * w;
      if (region.name === 'body' && i < (102 * w * w) / 385) continue;
      n++;
      const t = region.threshold;
      if (
        img[i] >= t ||
        img[i + 1] >= t ||
        img[i - 1] >= t ||
        img[i - w] >= t ||
        img[i + w] >= t ||
        img[i + w + 1] >= t ||
        img[i + w - 1] >= t ||
        img[i - w + 1] >= t ||
        img[i - w - 1] >= t
      )
        continue;
      miss++;
    }
    if (n && miss / n > worst) {
      worst = miss / n;
      line = index;
    }
    total += n;
    lost += miss;
  }
  if (!total) throw Error('No visible expected ink');
  return { name: region.name, total, lost, missing: lost / total, worst, line };
}

export function detector(d, limits, renderer) {
  const { body, fixed, buttons } = regions(d, renderer),
    w = 385 * d;
  return (img, frame, offsets, states) => {
    if (img.length !== w * 949 * d) throw Error('Incomplete frame');
    const best = groups =>
      groups.sort((a, b) => a.reduce((s, x) => s + x.missing, 0) - b.reduce((s, x) => s + x.missing, 0))[0];
    const areas = [
      ...best(offsets.map(y => [score(img, w, body, y)])),
      ...fixed.map(r => score(img, w, r)),
      ...best(states.map(k => buttons[k].map(r => score(img, w, r)))),
    ];
    return {
      frame,
      areas,
      failures: areas
        .filter(a => a.missing > limits.maxMissingInkFraction || a.worst > limits.maxMissingLineFraction)
        .map(a => a.name),
    };
  };
}
export function pixels(dir, d, limits) {
  const points = read(dir, 'points'),
    meta = read(dir, 'frames'),
    file = readFileSync(join(dir, 'frames.bin'));
  const check = detector(d, limits),
    result = [];
  let cursor = 0,
    next = 0;
  for (const [i, m] of meta.entries()) {
    const img = inflateRawSync(file.subarray(cursor, cursor + m.len));
    cursor += m.len;
    const point = m.kind === 'point';
    const poses = point ? [points[next]] : points.slice(Math.max(0, next - 1), next + 1);
    if (point && points[next++].frame !== i) throw Error('Dropped sample');
    const offsets = [...new Set(poses.map(p => Math.round((p.body[1] - (d === 2 ? 435 : 434)) * d)))];
    const states = [...new Set(poses.map(p => Number(p.send[2] > 24)))];
    result.push(check(img, i, offsets, states));
  }
  if (next !== points.length || cursor !== file.length || meta.length <= next) throw Error('Missing frames');
  writeFileSync(join(dir, 'pixels.json'), JSON.stringify(result));
  return {
    frames: result.length,
    badFrames: result.filter(r => r.failures.length).length,
    first: result.find(r => r.failures.length),
  };
}
// Secondary hosts need one fresh idle frame, not a second run of the
// measured cold-start case. This input has no entry in the result registry.
export function maskReference(spec) {
  const { params, fixture } = spec.cases.find(c => c.id === 'R01-D10S');
  return { id: 'mask-reference', params, fixture };
}

export function controls(dir, fixture, faults) {
  const m = read(dir, 'frames')[0],
    img = inflateRawSync(readFileSync(join(dir, 'frames.bin')).subarray(0, m.len));
  const detect = detector(2, fixture.pixels, m.renderer);
  const output = {};
  for (const [frame, kind] of ['original', ...faults, 'caret'].entries()) {
    const copy = Buffer.from(img);
    const [left, top, width, height] = {
      original: [0, 0, 0, 0],
      'half-line': [32, 878, 688, 14],
      'blank-composer': [0, 1660, 762, 218],
      'missing-band': [0, 1050, 765, 150],
      caret: [46, 1695, 2, 30],
    }[kind];
    for (let y = top; y < top + height; y++)
      copy.fill(kind === 'caret' ? 255 : 18, y * 770 + left, y * 770 + left + width);
    output[kind] = detect(copy, frame, [0], [0]);
  }
  return output;
}
