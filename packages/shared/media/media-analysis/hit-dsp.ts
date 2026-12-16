// Dependency-free counterparts of scipy's order-4 butter/sosfiltfilt,
// ndimage filters and peak selection used by audio2/analyze.py.
type Complex = [number, number];
const mul = ([a, b]: Complex, [c, d]: Complex): Complex => [a * c - b * d, a * d + b * c];
const div = ([a, b]: Complex, [c, d]: Complex): Complex => [
  (a * c + b * d) / (c * c + d * d),
  (b * c - a * d) / (c * c + d * d),
];
const sqrt = ([a, b]: Complex): Complex => {
  const r = Math.hypot(a, b);
  return [Math.sqrt(Math.max(0, (r + a) / 2)), (b < 0 ? -1 : 1) * Math.sqrt(Math.max(0, (r - a) / 2))];
};
export const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
export const round3 = (v: number) => Math.round(v * 1000) / 1000;
export function percentile(x: ArrayLike<number>, p: number): number {
  if (!x.length) return 0;
  const a = Float64Array.from(x).sort(),
    i = ((a.length - 1) * p) / 100,
    j = Math.floor(i);
  return a[j] + (a[Math.min(j + 1, a.length - 1)] - a[j]) * (i - j);
}
export function mean(x: ArrayLike<number>, a = 0, b = x.length): number {
  a = Math.max(0, Math.floor(a));
  b = Math.min(x.length, Math.floor(b));
  let sum = 0;
  for (let i = a; i < b; i++) sum += x[i];
  return b > a ? sum / (b - a) : 0;
}
export function uniform(x: Float64Array, size: number): Float64Array {
  const out = new Float64Array(x.length);
  if (!x.length) return out;
  const left = Math.floor(size / 2),
    right = size - left - 1;
  // Half-sample symmetric (scipy ndimage default 'reflect').
  const at = (i: number) => {
    const n = x.length,
      j = ((i % (2 * n)) + 2 * n) % (2 * n);
    return x[j < n ? j : 2 * n - 1 - j];
  };
  let sum = 0;
  for (let j = -left; j <= right; j++) sum += at(j);
  for (let i = 0; i < x.length; i++) {
    out[i] = sum / size;
    sum += at(i + right + 1) - at(i - left);
  }
  return out;
}
/** Sliding max/min with truncated edges (equivalent reflect for centred extrema). */
export function extrema(
  x: Float64Array,
  left: number,
  right: number,
  maximum = true,
  reflectEdges = false,
): Float64Array {
  if (reflectEdges && x.length) {
    const n = x.length,
      padded = Float64Array.from({ length: n + left + right }, (_, i) => {
        const j = (((i - left) % (2 * n)) + 2 * n) % (2 * n);
        return x[j < n ? j : 2 * n - 1 - j];
      });
    return extrema(padded, left, right, maximum).slice(left, left + n);
  }
  const out = new Float64Array(x.length),
    q = new Int32Array(x.length);
  let head = 0,
    tail = 0,
    next = 0;
  for (let i = 0; i < x.length; i++) {
    const end = Math.min(x.length - 1, i + right);
    for (; next <= end; next++) {
      while (tail > head && (maximum ? x[q[tail - 1]] <= x[next] : x[q[tail - 1]] >= x[next])) tail--;
      q[tail++] = next;
    }
    while (head < tail && q[head] < i - left) head++;
    out[i] = x[q[head]];
  }
  return out;
}
export function rise(x: Float64Array, lag: number): Float64Array {
  return Float64Array.from(x, (v, i) => (i >= lag ? Math.max(0, v - x[i - lag]) : 0));
}
export function strengths(values: number[]): number[] {
  const ref = percentile(values, 95) + 1e-12;
  return values.map(v => clamp01(v / ref));
}
/** scipy find_peaks: flat peaks use their middle; distance suppression precedes thresholds. */
export function pickEnvelope(x: Float64Array, minDistance: number, relative: number): number[] {
  const peaks: number[] = [];
  for (let i = 1; i < x.length - 1; i++)
    if (x[i] > x[i - 1]) {
      let end = i;
      while (end + 1 < x.length && x[end + 1] === x[i]) end++;
      if (end < x.length - 1 && x[end] > x[end + 1]) peaks.push(Math.floor((i + end) / 2));
      i = end;
    }
  const keep = new Set<number>(),
    blocked = new Uint8Array(x.length);
  // Equal heights resolve deterministically toward the later peak.
  for (const i of [...peaks].sort((a, b) => x[b] - x[a] || b - a))
    if (!blocked[i]) {
      keep.add(i);
      blocked.fill(1, Math.max(0, i - minDistance + 1), Math.min(x.length, i + minDistance));
    }
  const selected = peaks.filter(i => keep.has(i)),
    floor =
      0.05 *
      percentile(
        selected.map(i => x[i]),
        99,
      );
  const local = extrema(x, 1500, 1500);
  return selected.filter(i => x[i] >= relative * local[i] && x[i] >= floor && x[i] > 0);
}

type SOS = [number, number, number, number, number]; // b0,b1,b2,a1,a2 (a0=1)

function butterBand(sampleRate: number, lo: number, hi: number): SOS[] {
  // Prototype poles -> analog bandpass -> bilinear transform. Like scipy butter(4).
  const fs2 = 2 * sampleRate,
    wl = fs2 * Math.tan((Math.PI * lo) / sampleRate),
    wh = fs2 * Math.tan((Math.PI * hi) / sampleRate);
  const bw = wh - wl,
    wo = Math.sqrt(wl * wh),
    poles: Complex[] = [];
  for (let k = 0; k < 4; k++) {
    const angle = (Math.PI * (2 * k + 5)) / 8,
      p: Complex = [(Math.cos(angle) * bw) / 2, (Math.sin(angle) * bw) / 2];
    const pp = mul(p, p),
      s = sqrt([pp[0] - wo * wo, pp[1]]);
    for (const sign of [-1, 1]) {
      const a: Complex = [p[0] + sign * s[0], p[1] + sign * s[1]];
      const z = div([fs2 + a[0], a[1]], [fs2 - a[0], -a[1]]);
      if (z[1] > 0) poles.push(z);
    }
  }
  poles.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
  const sos: SOS[] = poles.map(([r, i], k) => [1, k < 2 ? 2 : -2, 1, -2 * r, r * r + i * i]);
  const omega = 2 * Math.atan(wo / fs2),
    z: Complex = [Math.cos(omega), -Math.sin(omega)],
    z2 = mul(z, z);
  let h: Complex = [1, 0];
  for (const [b0, b1, b2, a1, a2] of sos)
    h = mul(
      h,
      div([b0 + b1 * z[0] + b2 * z2[0], b1 * z[1] + b2 * z2[1]], [1 + a1 * z[0] + a2 * z2[0], a1 * z[1] + a2 * z2[1]]),
    );
  const gain = 1 / Math.hypot(...h);
  for (let i = 0; i < 3; i++) sos[0][i] *= gain;
  return sos;
}

function filter(data: Float64Array, sos: SOS[]): void {
  for (const [b0, b1, b2, a1, a2] of sos) {
    const steady = (data[0] * (b0 + b1 + b2)) / (1 + a1 + a2);
    let z1 = steady - b0 * data[0],
      z2 = b2 * data[0] - a2 * steady;
    for (let i = 0; i < data.length; i++) {
      const x = data[i],
        y = b0 * x + z1;
      z1 = b1 * x - a1 * y + z2;
      z2 = b2 * x - a2 * y;
      data[i] = y;
    }
  }
}

/** V7 1-ms zero-phase, band-limited RMS. Full PCM temporary is reused per band. */
export function bandEnvelope(
  pcm: Float32Array,
  sampleRate: number,
  lo: number,
  hi: number,
  smoothMs: number,
): Float64Array {
  const block = Math.max(1, Math.floor(sampleRate / 1000)),
    n = Math.floor(pcm.length / block);
  if (!n || lo >= sampleRate / 2) return new Float64Array(n);
  const sos = butterBand(sampleRate, lo, Math.min(hi, sampleRate * 0.499)),
    pad = Math.min(3 * (2 * sos.length + 1), pcm.length - 1);
  const y = new Float64Array(pcm.length + 2 * pad);
  y.set(pcm, pad);
  for (let i = 0; i < pad; i++) {
    y[pad - 1 - i] = 2 * pcm[0] - pcm[i + 1];
    y[pad + pcm.length + i] = 2 * pcm[pcm.length - 1] - pcm[pcm.length - 2 - i];
  }
  filter(y, sos);
  y.reverse();
  filter(y, sos);
  y.reverse();
  const e = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let j = 0; j < block; j++) sum += y[pad + i * block + j] ** 2;
    e[i] = Math.sqrt(sum / block);
  }
  // Python round(1.5)=2, round(3)=3, round(5)=5.
  return smoothMs > 1 ? uniform(e, Math.round(smoothMs)) : e;
}

export function refine(times: number[], onset: Float64Array, step: number, lo: number, hi: number): number[] {
  return times.map(t => {
    const a = Math.max(0, Math.trunc((t + lo) / step)),
      b = Math.min(onset.length - 1, Math.trunc((t + hi) / step));
    if (b <= a) return t;
    let best = a;
    for (let i = a + 1; i <= b; i++) if (onset[i] > onset[best]) best = i;
    return best * step;
  });
}
export function correlation(x: ArrayLike<number>, y: ArrayLike<number>): number | null {
  if (x.length < 2 || x.length !== y.length) return null;
  const mx = mean(x),
    my = mean(y);
  let a = 0,
    b = 0,
    c = 0;
  for (let i = 0; i < x.length; i++) {
    const dx = x[i] - mx,
      dy = y[i] - my;
    a += dx * dy;
    b += dx * dx;
    c += dy * dy;
  }
  return b > 0 && c > 0 ? a / Math.sqrt(b * c) : null;
}
