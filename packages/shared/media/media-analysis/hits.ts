import { fft } from './fft';
import { hitOptionsSchema, type HitOptions, type MusicHit } from './hit-options';
import {
  bandEnvelope,
  clamp01,
  correlation,
  extrema,
  mean,
  percentile,
  pickEnvelope,
  refine,
  rise,
  round3,
  strengths,
  uniform,
} from './hit-dsp';

export interface MusicSection {
  start: number;
  end: number;
  name: string;
  /** v7 renderer editorial energy for confirmed names, otherwise measured mix RMS / P97. */
  energy: number;
  rmsDb: number;
  energySource: 'section-rule' | 'mix-rms-p97';
}
export interface MusicHitAnalysis {
  hits: MusicHit[];
  sections: MusicSection[];
  hitDetection: {
    method: 'v7-band-onsets-v1';
    input: 'mix' | 'drum-stem';
    riserInput: 'mix' | 'riser-stem';
    warnings: string[];
    annotations: MusicHit[];
    annotationMode?: 'replace' | 'append';
    sectionSource: 'provided' | 'mix-novelty';
  };
}

interface Spectrum {
  low: Float64Array;
  mid: Float64Array;
  high: Float64Array;
  db: Float64Array;
  hf: Float64Array;
  step: number;
}

/** V7 centred periodic Hann, log1p(10*|FFT|) positive mean pop, 1024/256 at 44.1k. */
function spectrum(pcm: Float32Array, sr: number): Spectrum {
  const size = 2 ** Math.ceil(Math.log2(Math.max(32, (1024 * sr) / 44100))),
    hop = Math.max(1, Math.round((256 * sr) / 44100));
  const frames = 1 + Math.floor(pcm.length / hop),
    step = hop / sr;
  const low = new Float64Array(frames),
    mid = new Float64Array(frames),
    high = new Float64Array(frames),
    db = new Float64Array(frames),
    hf = new Float64Array(frames);
  const re = new Float64Array(size),
    im = new Float64Array(size),
    previous = new Float64Array(size / 2 + 1);
  const window = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
  const counts = [0, 0, 0];
  let fullCount = 0,
    hfCount = 0;
  for (let bin = 0; bin <= size / 2; bin++) {
    const hz = (bin * sr) / size;
    if (hz >= 30 && hz < 150) counts[0]++;
    if (hz >= 150 && hz < 5000) counts[1]++;
    if (hz >= 5000 && hz < 16000) counts[2]++;
    if (hz >= 30 && hz < 16000) fullCount++;
    if (hz >= 3000 && hz < 12000) hfCount++;
  }
  for (let frame = 0; frame < frames; frame++) {
    const start = frame * hop - size / 2;
    for (let i = 0; i < size; i++) re[i] = (pcm[start + i] ?? 0) * window[i];
    im.fill(0);
    fft(re, im);
    let power = 0,
      hp = 0;
    for (let bin = 0; bin <= size / 2; bin++) {
      const hz = (bin * sr) / size,
        mag = Math.hypot(re[bin], im[bin]),
        log = Math.log1p(10 * mag),
        delta = frame ? Math.max(0, log - previous[bin]) : 0;
      previous[bin] = log;
      if (hz >= 30 && hz < 150) low[frame] += delta;
      if (hz >= 150 && hz < 5000) mid[frame] += delta;
      if (hz >= 5000 && hz < 16000) high[frame] += delta;
      if (hz >= 30 && hz < 16000) power += mag * mag;
      if (hz >= 3000 && hz < 12000) hp += mag * mag;
    }
    low[frame] /= counts[0] || 1;
    mid[frame] /= counts[1] || 1;
    high[frame] /= counts[2] || 1;
    db[frame] = 10 * Math.log10(power / (fullCount || 1) + 1e-12);
    hf[frame] = 10 * Math.log10(hp / (hfCount || 1) + 1e-12);
  }
  return { low, mid, high, db, hf, step };
}

function nearMax(x: Float64Array, i: number): number {
  let value = 0;
  for (let j = Math.max(0, i - 3); j <= Math.min(x.length - 1, i + 3); j++) value = Math.max(value, x[j]);
  return value;
}

function nearest(times: number[], t: number): number {
  if (!times.length) return -1;
  let a = 0,
    b = times.length;
  while (a < b) {
    const m = (a + b) >>> 1;
    if (times[m] < t) a = m + 1;
    else b = m;
  }
  return a > 0 && (a === times.length || t - times[a - 1] <= times[a] - t) ? a - 1 : a;
}

function countIn(times: number[], start: number, end: number): number {
  let n = 0;
  for (const t of times) if (t > start && t < end) n++;
  return n;
}

/** librosa peak_pick normalized adaptive threshold and greedy wait, including its half-open windows. */
function pickSpectrum(x: Float64Array, step: number, wait: number): number[] {
  const ref = percentile(x, 99.5) + 1e-9,
    y = Float64Array.from(x, v => v / ref),
    w = (s: number) => Math.max(1, Math.round(s / step));
  const max = w(0.03),
    pre = w(0.5),
    post = w(0.1),
    delay = w(wait),
    local = extrema(y, max, max - 1);
  const prefix = new Float64Array(y.length + 1);
  for (let i = 0; i < y.length; i++) prefix[i + 1] = prefix[i] + y[i];
  const peaks: number[] = [];
  let last = -delay - 1;
  for (let i = 0; i < y.length; i++) {
    const a = Math.max(0, i - pre),
      b = Math.min(y.length, i + post),
      avg = (prefix[b] - prefix[a]) / (b - a);
    if (y[i] > 0 && y[i] === local[i] && y[i] >= avg + 0.15 && i > last + delay) {
      peaks.push(i);
      last = i;
    }
  }
  return peaks;
}

/** First matching style rule for a section name, case-insensitive substring; undefined when none match. */
export function ruleSectionEnergy(name: string, rules: { match: string; energy: number }[] = []): number | undefined {
  const n = name.toLowerCase();
  return rules.find(rule => n.includes(rule.match.toLowerCase()))?.energy;
}

function sectionsFor(
  pcm: Float32Array,
  sr: number,
  s: Spectrum,
  downbeats: number[],
  period: number,
  options: HitOptions,
): MusicSection[] {
  const duration = pcm.length / sr,
    bar = 4 * period;
  let ranges = options.sections;
  if (!ranges?.length) {
    // V7's no-plan branch chooses novelty peaks on downbeats. In mix-only mode
    // use broadband/HF energy changes, rather than pretending to have stem MFCC/chroma.
    const width = 2 * bar,
      novelty = downbeats.map(time => {
        const i = time / s.step,
          w = width / s.step;
        return (
          Math.abs(mean(s.db, i, i + w) - mean(s.db, i - w, i)) / 6 +
          Math.abs(mean(s.hf, i, i + w) - mean(s.hf, i - w, i)) / 6
        );
      });
    const chosen: number[] = [],
      target = Math.max(2, Math.round(duration / 20));
    for (const i of downbeats.map((_, i) => i).sort((a, b) => novelty[b] - novelty[a])) {
      const t = downbeats[i];
      if (novelty[i] < 0.5 || t < 4 * bar || t > duration - 4 * bar || chosen.some(c => Math.abs(t - c) < 8 * bar))
        continue;
      chosen.push(t);
      if (chosen.length >= target - 1) break;
    }
    const edges = [0, ...chosen.sort((a, b) => a - b), duration];
    ranges = edges.slice(0, -1).map((start, i) => ({ start, end: edges[i + 1] }));
  }
  const bins = new Float64Array(Math.ceil(duration));
  for (let i = 0; i < pcm.length; i++) bins[Math.floor(i / sr)] += pcm[i] * pcm[i];
  for (let i = 0; i < bins.length; i++) bins[i] = Math.sqrt(bins[i] / Math.min(sr, pcm.length - i * sr));
  const reference = percentile(bins, 97) + 1e-12;
  return ranges.map((r, i) => {
    let sum = 0;
    const a = Math.floor(r.start * sr),
      b = Math.min(pcm.length, Math.floor(r.end * sr));
    for (let j = a; j < b; j++) sum += pcm[j] * pcm[j];
    const rms = Math.sqrt(sum / Math.max(1, b - a)),
      named = r.name ? ruleSectionEnergy(r.name, options.sectionEnergy) : undefined;
    return {
      start: r.start,
      end: r.end,
      name: r.name ?? `S${i + 1}`,
      energy: named ?? round3(clamp01(rms / reference)),
      rmsDb: round3(20 * Math.log10(rms + 1e-12)),
      energySource: named === undefined ? 'mix-rms-p97' : 'section-rule',
    };
  });
}

/** Pure CPU function, invoked only inside the disposable analysis worker in production. */
export function analyzePCMHits(
  pcm: Float32Array,
  sampleRate: number,
  grid: { beats: number[]; downbeats: number[]; bpm: number },
  rawOptions: HitOptions = {},
  drumPCM?: Float32Array,
  riserPCM?: Float32Array,
): MusicHitAnalysis {
  if (!(pcm instanceof Float32Array) || !Number.isFinite(sampleRate) || sampleRate <= 0)
    throw Error('音频采样数据或采样率无效');
  if (pcm.some(v => !Number.isFinite(v))) throw Error('音频包含无效采样值');
  const options = hitOptionsSchema.parse(rawOptions),
    duration = pcm.length / sampleRate;
  if (options.sections?.some(s => s.end > duration + 1e-6) || options.annotations?.some(h => h.time >= duration))
    throw Error('打点标注或段落超出音频时长');
  if (drumPCM && (drumPCM.length !== pcm.length || drumPCM.some(v => !Number.isFinite(v))))
    throw Error('鼓轨必须与音频同起点、同采样数且采样有效');
  if (riserPCM && (riserPCM.length !== pcm.length || riserPCM.some(v => !Number.isFinite(v))))
    throw Error('上升音效参考轨必须与音频同起点、同采样数且采样有效');
  const warnings = [
    'Detected strengths are per-kind relative salience (0–1), not confidence or a loudness measurement.',
    'tape_stop/cut/stutter/key_change require confirmed annotations; v7 also merged authored FX impacts/risers from post reports.',
  ];
  if (!drumPCM)
    warnings.push(
      'Mix-only drum proxy: bass/vocals/FX can bleed into kick/snare/hat/fill. V7 used separated drum stems; provide drumStem for cleaner detection.',
    );
  if (sampleRate < 32000) warnings.push("Sample rate below 32 kHz truncates v7's 16 kHz hat band.");
  const empty = (): MusicHitAnalysis => ({
    hits: [],
    sections: [],
    hitDetection: {
      method: 'v7-band-onsets-v1',
      input: drumPCM ? 'drum-stem' : 'mix',
      riserInput: riserPCM ? 'riser-stem' : 'mix',
      warnings,
      annotations: options.annotations ?? [],
      annotationMode: options.annotationMode ?? 'replace',
      sectionSource: options.sections?.length ? 'provided' : 'mix-novelty',
    },
  });
  if (!pcm.length) return empty();
  const result = empty(),
    period = grid.bpm > 0 ? 60 / grid.bpm : 0.5,
    bar = 4 * period,
    drums = drumPCM ?? pcm;
  const spec = spectrum(pcm, sampleRate);
  result.sections = sectionsFor(pcm, sampleRate, spec, grid.downbeats, period, options);
  const bt = Math.max(1, Math.floor(sampleRate / 1000)) / sampleRate;
  const low = bandEnvelope(drums, sampleRate, 30, 150, 5),
    floor = extrema(low, 40, 0, false, true);
  const olo = Float64Array.from(low, (v, i) => Math.max(0, v - floor[i]));
  const omd = rise(bandEnvelope(drums, sampleRate, 150, 5000, 1.5), 3);
  const ohi = rise(bandEnvelope(drums, sampleRate, 6000, 16000, 1), 3);
  const ock = rise(bandEnvelope(drums, sampleRate, 1000, 5000, 1.5), 3);
  const kpk = pickEnvelope(olo, 90, 0.45),
    ks0 = strengths(kpk.map(i => olo[i])),
    keep = kpk.map((_, i) => i).filter(i => ks0[i] >= 0.08);
  const kt = refine(
      keep.map(i => kpk[i] * bt),
      omd,
      bt,
      -0.035,
      0.005,
    ),
    ks = keep.map(i => ks0[i]);
  const spk = pickEnvelope(omd, 60, 0.2),
    st = spk.map(i => i * bt),
    nearK = st.map(t => {
      const i = nearest(kt, t);
      return i >= 0 && Math.abs(kt[i] - t) < 0.045;
    });
  const base = percentile(
    kt.map(t => nearMax(ock, Math.round(t / bt))),
    50,
  );
  const sn = spk.map((_, i) => i).filter(i => !nearK[i] || nearMax(ock, spk[i]) > 2 * Math.max(base, 1e-12));
  const snS = strengths(sn.map(i => Math.max(omd[spk[i]], nearMax(ock, spk[i]))));
  const hpk = pickEnvelope(ohi, 45, 0.2),
    hs = strengths(hpk.map(i => ohi[i]));
  const add = (time: number, kind: MusicHit['kind'], strength: number) => {
    if (time >= 0 && time < duration) result.hits.push({ time: round3(time), kind, strength: round3(strength) });
  };
  kt.forEach((t, i) => add(t, 'kick', ks[i]));
  sn.forEach((i, j) => {
    if (snS[j] >= 0.06) add(st[i], 'snare', snS[j]);
  });
  hpk.forEach((p, i) => {
    if (hs[i] >= 0.08) add(p * bt, 'hat', hs[i]);
  });

  const nrm = (x: Float64Array) => {
    const ref = percentile(x, 99.5) + 1e-9;
    return Float64Array.from(x, v => v / ref);
  };
  const lf = nrm(spec.low),
    mf = nrm(spec.mid),
    hf = nrm(spec.high),
    win = Math.floor(0.35 / spec.step);
  const prefix = new Float64Array(spec.db.length + 1);
  for (let i = 0; i < spec.db.length; i++) prefix[i + 1] = prefix[i] + spec.db[i];
  const score = Float64Array.from(lf, (v, i) => {
    const jump = i >= win && i < lf.length - win ? (prefix[i + win] - 2 * prefix[i] + prefix[i - win]) / win : 0;
    return Math.cbrt(v * mf[i] * hf[i]) * (1 + Math.max(0, Math.min(12, jump)) / 4);
  });
  const ipk = pickSpectrum(score, spec.step, bar * 0.9);
  let max = 0;
  for (const i of ipk) max = Math.max(max, score[i]);
  const threshold = Math.max(percentile(score, 99.7), 0.45 * max),
    selected = ipk.filter(i => score[i] >= threshold && score[i] > 0);
  let selectedMax = 0;
  for (const i of selected) selectedMax = Math.max(selectedMax, score[i]);
  refine(
    selected.map(i => i * spec.step),
    omd,
    bt,
    -0.02,
    0.02,
  ).forEach((t, j) => add(t, 'impact', score[selected[j]] / (selectedMax + 1e-9)));

  const tom = rise(bandEnvelope(drums, sampleRate, 70, 400, 3), 8);
  const tomTimes = pickEnvelope(tom, 45, 0.25)
    .map(i => i * bt)
    .filter(t => {
      const i = nearest(kt, t);
      return i < 0 || Math.abs(kt[i] - t) >= 0.045;
    });
  const percussion = [...st.filter((_, i) => !nearK[i]), ...tomTimes].sort((a, b) => a - b),
    phrases = new Set<number>();
  for (const section of result.sections) {
    const k0 = nearest(grid.downbeats, section.start);
    if (k0 < 0) continue;
    for (let k = k0; k < grid.downbeats.length && grid.downbeats[k] < section.end - 0.5; k += 4)
      phrases.add(round3(grid.downbeats[k]));
  }
  const counts = grid.beats.slice(0, -1).map((b, i) => countIn(percussion, b + 0.02, grid.beats[i + 1] - 0.02)),
    baseCount = counts.length ? percentile(counts, 50) : 1;
  for (const b of [...phrases].sort((a, b) => a - b)) {
    if (b < 2 * period) continue;
    const c1 = countIn(percussion, b - period + 0.02, b - 0.02);
    if (c1 < Math.max(3, baseCount + 2)) continue;
    const c2 = countIn(percussion, b - 2 * period + 0.02, b - period + 0.02),
      first = b - (c2 >= Math.max(3, baseCount + 2) ? 2 : 1) * period;
    const on = percussion.find(t => t > first + 0.01 && t < b - 0.02) ?? first;
    add(on, 'fill', clamp01((c1 - baseCount) / 5 + (result.sections.some(s => round3(s.start) === b) ? 0.2 : 0)));
  }
  // V7 uses other+drums for this band, not the vocal-containing mix.
  // We expose that approximation rather than claiming stem separation.
  const smoothHF = uniform(
    riserPCM ? spectrum(riserPCM, sampleRate).hf : spec.hf,
    Math.max(1, Math.floor(0.15 / spec.step)),
  );
  for (const section of result.sections.slice(1)) {
    const b = section.start,
      a = Math.max(0, Math.round(Math.max(b - 4 * bar, 0) / spec.step)),
      z = Math.min(smoothHF.length, Math.round((b - 0.03) / spec.step));
    if (z - a < 1 / spec.step) continue;
    const seg = smoothHF.subarray(a, z),
      r =
        correlation(
          Float64Array.from(seg, (_, i) => i),
          seg,
        ) ?? 0;
    const riseDb = mean(seg, seg.length - Math.floor(0.4 / spec.step)) - mean(seg, 0, Math.floor(1 / spec.step));
    const strength = clamp01(r) * clamp01(riseDb / 9);
    if (strength >= 0.3) add(b, 'riser_end', strength);
  }
  if (!riserPCM)
    warnings.push(
      'Risers use mix HF growth instead of v7 other+drums; provide riserStem for the original reference bus.',
    );
  if (!options.sections?.length)
    warnings.push('Auto sections use mix-energy novelty, not semantic song labels or v7 stem/chroma/MFCC evidence.');
  for (const annotation of options.annotations ?? []) {
    if (options.annotationMode !== 'append')
      result.hits = result.hits.filter(
        h => h.kind !== annotation.kind || Math.abs(h.time - annotation.time) > 0.001 + 1e-9,
      );
    result.hits.push({ ...annotation });
  }
  result.hits.sort((a, b) => a.time - b.time || a.kind.localeCompare(b.kind));
  return result;
}
