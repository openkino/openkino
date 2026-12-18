import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { expect, it } from 'vitest';
import { detector } from '../scripts/acceptance/pixels.mjs';

const load = name => JSON.parse(readFileSync(new URL('../scripts/acceptance/' + name, import.meta.url)));
const limits = load('cases-v1.json').fixtures.绘制.pixels;
const original = inflateSync(Buffer.from(load('ink.json').idle2, 'base64'));
const hosted = inflateSync(Buffer.from(load('ink-25G342-2x.json'), 'base64'));
const source = 'darwin/arm64/25G342/44.3.0';

// Synthesize complete frames from the frozen glyphs. The integration suite
// also replays these controls on fresh, independently captured pixels.
for (const [name, renderer, mask] of [
  ['original', undefined, original],
  ['hosted', source, hosted],
]) {
  it('keeps the ' + name + ' text calibration fixed during clipping and caret changes', () => {
    const check = detector(2, limits, renderer);
    const panel = Buffer.alloc(770 * 1898, 18);
    for (let i = 0; i < panel.length; i++) {
      if (i % 770 === 0 || i % 770 === 761 || (i < 770 * 1500 ? mask[i] : original[i])) panel[i] = 255;
    }
    const failures = frame => check(frame, 0, [0], [0]).failures;
    expect(failures(panel)).toEqual([]);
    const caret = Buffer.from(panel);
    for (let y = 1695; y < 1725; y++) caret.fill(255, 770 * y + 46, 770 * y + 48);
    expect(failures(caret)).toEqual([]);
    for (const [y, h, area] of [
      [878, 14, 'body'],
      [1050, 150, 'body'],
      [130, 46, 'header'],
      [1660, 218, 'send'],
    ]) {
      const damaged = Buffer.from(panel);
      damaged.fill(18, y * 770, (y + h) * 770);
      expect(failures(damaged)).toContain(area);
    }
    const wrong = detector(2, limits, renderer ? 'other' : source);
    expect(wrong(panel, 0, [0], [0]).failures).toContain('body');
  });
}
