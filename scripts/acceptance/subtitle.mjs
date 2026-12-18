import sharp from 'sharp';
import { join } from 'node:path';

const intersects = ([x, y, w, h], [u, v, a, b]) => x < u + a && u < x + w && y < v + b && v < y + h;
const hits = e => e?.hits.length === 5 && e.hits.every(x => x === true);

// The generated movie is 640x360 with a stationary 42px band starting at row 204.
// Map these source pixels through the live element's centered contain fit and DPR.
function locate({ view, seek }) {
  const [x, y, w, h] = view.box;
  const [sw, sh] = view.size;
  if (sw !== 640 || sh !== 360 || view.fit !== 'contain' || view.position !== '50% 50%' || !view.visible)
    throw Error('Missing rendered media or visible controls');
  const scale = Math.min(w / sw, h / sh);
  const frame = [x + (w - scale * sw) / 2, y + (h - scale * sh) / 2, sw * scale, sh * scale];
  const strip = [frame[0], frame[1] + 204 * scale, frame[2], 42 * scale];
  const [left, top, width, height] = seek.rect;
  const radius = view.extent * view.zoom;
  if (!(radius > height / 2)) throw Error('Thumb not measured');
  const cx = left + radius + view.ratio * (width - 2 * radius);
  const thumb = [cx - radius, top + height / 2 - radius, 2 * radius, 2 * radius];
  return { frame, strip, track: seek.rect, thumb };
}

function crop([x, y, w, h], dpr) {
  const left = Math.round(x * dpr),
    top = Math.round(y * dpr);
  return { left, top, width: Math.round((x + w) * dpr) - left, height: Math.round((y + h) * dpr) - top };
}

// Allow subpixel resampling at glyph edges. Still require every local region of
// the decoded text and the cyan background to survive the composite.
function compare(expected, actual, width, height) {
  const ink = { expected: 0, lost: 0 },
    background = { expected: 0, lost: 0 };
  const misses = [];
  let cyan = 0;
  for (let i = 0; i < actual.length; i += 3) if (actual[i] < 80 && actual[i + 1] > 170 && actual[i + 2] > 170) cyan++;
  for (let y = 1; y < height - 1; y++)
    for (let x = 1; x < width - 1; x++) {
      const i = (y * width + x) * 3;
      const dark = expected[i + 1] < 100;
      if (!dark && (expected[i + 1] < 225 || expected[i + 2] < 225 || expected[i] > 30)) continue;
      const region = dark ? ink : background;
      region.expected++;
      let match = false;
      for (let v = -1; v <= 1 && !match; v++)
        for (let u = -1; u <= 1; u++) {
          const j = i + (v * width + u) * 3;
          if (dark ? actual[j + 1] < 155 : Math.min(actual[j + 1], actual[j + 2]) > 190 && actual[j] < 80) {
            match = true;
            break;
          }
        }
      if (!match) {
        region.lost++;
        if (misses.length < 12) misses.push([x, y, dark ? 'text' : 'strip']);
      }
    }
  if (!ink.expected || !background.expected) throw Error('Empty reference pixels');
  const errors = [];
  if (ink.lost) errors.push('glyph');
  if (background.lost) errors.push('band');
  if (cyan / (width * height) <= 0.7) errors.push('color');
  return { width, height, ink, background, cyan: cyan / (width * height), misses, errors };
}

export async function checkSubtitles(root, dir, log) {
  const errors = [],
    results = { errors };
  for (const [name, tag] of [
    ['play', 'playFrame'],
    ['seek', 'seek'],
    ['letter', 'seek'],
  ]) {
    const s = log.find(x => x.tag === tag);
    if (!s?.view) {
      errors.push(name + ' missing');
      continue;
    }
    const { frame, strip, track, thumb } = locate(s);
    const dpr = s.view.dpr,
      region = crop(strip, dpr);
    const shot = sharp(join(dir, name + '.png'));
    const meta = await shot.metadata();
    if (meta.width !== 1512 * dpr || meta.height !== 949 * dpr) throw Error('Capture resolution');
    const actual = await shot.clone().extract(region).removeAlpha().raw().toBuffer();
    const expected = await sharp(join(root, 'band.png'))
      .resize(region.width, region.height, { fit: 'fill' })
      .removeAlpha()
      .raw()
      .toBuffer();
    const pixels = compare(expected, actual, region.width, region.height);
    await shot
      .clone()
      .extract(crop(s.player, dpr))
      .png()
      .toFile(join(dir, name + '-player.png'));
    await shot
      .clone()
      .extract(region)
      .png()
      .toFile(join(dir, name + '-band.png'));
    const overlap = [];
    for (const [key, box] of [
      ['track', track],
      ['thumb', thumb],
      ...s.tools.map((tool, i) => ['tool' + i, tool.rect]),
      ...s.clocks.map((t, i) => ['clock' + i, t.rect]),
      ['badge', s.badge?.rect],
      ['reference', s.chip?.rect],
    ]) {
      if (box && intersects(box, strip)) overlap.push(key);
    }
    results[name] = { frame, strip, track, thumb, overlap, pixels };
    if (name === 'letter') {
      if (!pixels.errors.includes('glyph')) errors.push('undetected letter');
    } else {
      const targets = [...s.tools, ...s.clocks, s.seek];
      if (!targets.every(hits)) errors.push(name + ' hits');
      if (targets.some((a, i) => targets.slice(i + 1).some(b => intersects(a.rect, b.rect))))
        errors.push(name + ' overlapping targets');
      // Compare against the original, unzoomed transport dimensions.
      const z = s.view.zoom,
        width = Math.round(s.player[2] / z);
      if (
        s.btn.rect[2] / z < 21.99 ||
        s.btn.rect[3] / z < 23.99 ||
        track[2] / z < width - (width < 220 ? 12 : 20) - 0.01 ||
        track[3] / z < 2.99
      )
        errors.push(name + ' smaller targets');
      if (width === 500 && frame.some((v, i) => Math.abs(v - s.player[i]) > 0.01))
        errors.push(name + ' changed full frame');
      if (width < 500 && (intersects(thumb, frame) || intersects(track, frame)))
        errors.push(name + ' scrubber on image');
      if (
        !s.ports.every(p => p.hits[0] === true && p.label) ||
        s.ports.length !== 2 ||
        (s.selected.includes('source') && !hits(s.resize))
      )
        errors.push(name + ' ports or resize');
      if (!s.badge?.label || s.badge.hits[0] !== true || !s.assetReady) errors.push(name + ' status');
      if (name === 'play' ? s.media.paused : !s.media.paused || Math.abs(s.view.ratio - 0.5) > 0.017)
        errors.push(name + ' state');
      for (const e of [...overlap, ...pixels.errors]) errors.push(name + ' ' + e);
    }
  }
  return results;
}
