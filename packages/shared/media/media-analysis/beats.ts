import { analyzePCMHits, type MusicHitAnalysis } from "./hits";
import type { HitOptions } from "./hit-options";
import { fft } from "./fft";
export { fft } from "./fft";
import { beatAnalysisOptionsSchema, type BeatAnalysisOptions } from "./options";

export interface BeatAnalysis extends MusicHitAnalysis {
  parameters?: BeatAnalysisOptions;
  beats: number[];
  bpm: number;
  confidence: number;
  downbeats: number[];
  /** Linear RMS in successive one-second bins; the last bin may be shorter. */
  rms: number[];
}

const powerOfTwo = (n: number) => 2 ** Math.ceil(Math.log2(Math.max(2, n)));
const clamp = (v: number) => Math.max(0, Math.min(1, v));

function interpolate(x: Float64Array, t: number): number {
  const i = Math.floor(t);
  return i < 0 || i >= x.length - 1 ? 0 : x[i] + (x[i + 1] - x[i]) * (t - i);
}

function autocorrelation(onset: Float64Array): Float64Array {
  const n = onset.length,
    size = powerOfTwo(2 * n),
    re = new Float64Array(size),
    im = new Float64Array(size);
  const mean = onset.reduce((a, b) => a + b, 0) / n;
  for (let i = 0; i < n; i++) re[i] = onset[i] - mean;
  fft(re, im);
  for (let i = 0; i < size; i++) {
    re[i] = re[i] * re[i] + im[i] * im[i];
    im[i] = 0;
  }
  fft(re, im, true);
  const zero = re[0];
  for (let i = 0; i < n; i++) re[i] = zero > 0 ? ((re[i] / zero) * n) / (n - i) : 0;
  return re.subarray(0, n);
}

/** Mono PCM only. No I/O, randomness, resampling or external runtime. */
export function analyzePCMBeats(
  pcm: Float32Array,
  sampleRate: number,
  options: HitOptions = {},
  drumPCM?: Float32Array,
  riserPCM?: Float32Array,
  beatOptions: BeatAnalysisOptions = {},
): BeatAnalysis {
  const policy = beatAnalysisOptionsSchema.parse(beatOptions);
  if (!(pcm instanceof Float32Array) || !Number.isFinite(sampleRate) || sampleRate <= 0)
    throw Error("音频采样数据或采样率无效");
  if (
    drumPCM &&
    (!(drumPCM instanceof Float32Array) || drumPCM.length !== pcm.length || drumPCM.some(v => !Number.isFinite(v)))
  )
    throw Error("鼓轨必须与音频同起点、同采样数且采样有效");
  // V7 fits its rhythm on drums. A provided stem must also drive the grid:
  // fitting the mastered vocal mix can move the downbeat/phrase phase and
  // misclassify otherwise accurately detected percussion fills.
  const rhythm = drumPCM ?? pcm;
  const duration = pcm.length / sampleRate,
    rms: number[] = [];
  let sum = 0,
    count = 0,
    second = 0;
  for (let i = 0; i < pcm.length; i++) {
    const value = pcm[i];
    if (!Number.isFinite(value)) throw Error("音频包含无效采样值");
    const bin = Math.floor(i / sampleRate);
    if (bin !== second) {
      rms.push(Math.sqrt(sum / count));
      sum = 0;
      count = 0;
      second = bin;
    }
    sum += value * value;
    count++;
  }
  if (count) rms.push(Math.sqrt(sum / count));
  const withHits = (grid: Omit<BeatAnalysis, keyof MusicHitAnalysis>): BeatAnalysis => ({
    ...grid,
    ...analyzePCMHits(pcm, sampleRate, grid, options, drumPCM, riserPCM),
  });
  const empty = (): BeatAnalysis =>
    withHits({ beats: [], bpm: 0, confidence: 0, downbeats: [], rms, parameters: policy });
  if (!pcm.length || !(drumPCM ? drumPCM.some(v => v !== 0) : rms.some(v => v > 0))) return empty();

  const hop = Math.max(1, Math.round(sampleRate * 0.0058)),
    step = hop / sampleRate;
  const size = powerOfTwo(sampleRate * 0.046),
    frames = Math.ceil(pcm.length / hop);
  const onset = new Float64Array(frames),
    low = new Float64Array(frames),
    previous = new Float64Array(size / 2 + 1);
  const re = new Float64Array(size),
    im = new Float64Array(size),
    window = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
  for (let frame = 0; frame < frames; frame++) {
    const start = frame * hop - size / 2;
    for (let i = 0; i < size; i++) re[i] = (rhythm[start + i] ?? 0) * window[i];
    im.fill(0);
    fft(re, im);
    for (let bin = 1; bin <= size / 2; bin++) {
      const hz = (bin * sampleRate) / size,
        magnitude = Math.hypot(re[bin], im[bin]);
      const log = Math.log1p(10 * magnitude);
      if (hz >= 30 && hz <= 10000) onset[frame] += Math.max(0, log - previous[bin]);
      if (hz >= 35 && hz <= 180) low[frame] += magnitude * magnitude;
      previous[bin] = log;
    }
  }
  let peak = 0;
  for (const value of onset) peak = Math.max(peak, value);
  // Peak picking uses a local mean, retaining quiet passages after loud sections.
  const prefix = new Float64Array(frames + 1),
    peaks: number[] = [],
    weights: number[] = [];
  for (let i = 0; i < frames; i++) prefix[i + 1] = prefix[i] + onset[i];
  const radius = Math.max(1, Math.round(0.025 / step)),
    average = Math.max(radius, Math.round(0.12 / step));
  for (let i = 0; i < frames; i++) {
    const a = Math.max(0, i - average),
      b = Math.min(frames, i + average + 1);
    if (onset[i] <= 0 || onset[i] < ((prefix[b] - prefix[a]) / (b - a)) * 1.5) continue;
    let maximum = true;
    for (let j = Math.max(0, i - radius); j <= Math.min(frames - 1, i + radius); j++)
      if (onset[j] > onset[i] || (j < i && onset[j] === onset[i])) {
        maximum = false;
        break;
      }
    if (!maximum) continue;
    // A 1-ms energy rise removes the centred STFT's advance on sharp attacks.
    const block = Math.max(1, Math.round(sampleRate * 0.001));
    const from = Math.max(0, i * hop - Math.round(sampleRate * 0.035)),
      to = Math.min(pcm.length - block, i * hop + Math.round(sampleRate * 0.035));
    let best = from,
      bestRise = -Infinity,
      before = 0,
      after = 0;
    for (let j = from - block; j < from; j++) before += (rhythm[j] ?? 0) ** 2;
    for (let j = from; j < from + block; j++) after += (rhythm[j] ?? 0) ** 2;
    for (let j = from; j <= to; j++) {
      const rise = after - before;
      if (rise > bestRise) {
        bestRise = rise;
        best = j;
      }
      before += (rhythm[j] ?? 0) ** 2 - (rhythm[j - block] ?? 0) ** 2;
      after += (rhythm[j + block] ?? 0) ** 2 - (rhythm[j] ?? 0) ** 2;
    }
    peaks.push(best / sampleRate);
    weights.push(onset[i]);
  }
  if (peaks.length < 2 || !(peak > 0)) return empty();
  const ac = autocorrelation(onset);
  // A common harmonic count avoids rewarding slow candidates for fewer terms.
  const multiples = Math.max(1, Math.min(32, Math.floor((frames - 2) * step) - 1));
  const score = (bpm: number) => {
    const lag = 60 / bpm / step;
    let total = 0;
    for (let k = 1; k <= multiples; k++) total += interpolate(ac, lag * k);
    return total / multiples;
  };
  let bpm = policy.minBpm,
    bestScore = -Infinity;
  for (let candidate = policy.minBpm; candidate <= policy.maxBpm; candidate += 0.02) {
    const value = score(candidate);
    if (value > bestScore) {
      bpm = candidate;
      bestScore = value;
    }
  }
  // Prefer the pulse at double tempo when its first-lag evidence is comparable.
  if (
    policy.resolveOctaveAmbiguity &&
    bpm * 2 <= policy.maxBpm &&
    score(bpm * 2) >= bestScore * 0.85 &&
    interpolate(ac, 30 / bpm / step) > interpolate(ac, 60 / bpm / step) * 0.65
  )
    bpm *= 2;
  if (policy.resolveOctaveAmbiguity && bpm / 2 >= policy.minBpm && score(bpm / 2) > score(bpm) * 1.15) bpm /= 2;
  let period = 60 / bpm;
  const bins = Math.max(8, Math.round(period / 0.002)),
    folded = new Float64Array(bins);
  for (let i = 0; i < peaks.length; i++) {
    const bin = Math.round(((peaks[i] % period) / period) * bins) % bins;
    for (let j = -2; j <= 2; j++) folded[(bin + j + bins) % bins] += weights[i] * Math.exp((-j * j) / 2);
  }
  let phaseBin = 0;
  for (let i = 1; i < bins; i++) if (folded[i] > folded[phaseBin]) phaseBin = i;
  let phase = (phaseBin / bins) * period;
  // Weighted least squares refines both phase and period on the selected pulse.
  for (let pass = 0; pass < 3; pass++) {
    let sw = 0,
      sx = 0,
      sy = 0,
      sxx = 0,
      sxy = 0;
    for (let i = 0; i < peaks.length; i++) {
      const x = Math.round((peaks[i] - phase) / period),
        error = peaks[i] - (phase + x * period);
      if (Math.abs(error) > Math.min(0.04, period / 8)) continue;
      const w = weights[i];
      sw += w;
      sx += w * x;
      sy += w * peaks[i];
      sxx += w * x * x;
      sxy += w * x * peaks[i];
    }
    const denominator = sw * sxx - sx * sx;
    if (denominator > 0) {
      const fitted = (sw * sxy - sx * sy) / denominator;
      if (fitted >= 60 / policy.maxBpm && fitted <= 60 / policy.minBpm) {
        period = fitted;
        phase = (sy - period * sx) / sw;
      }
    }
  }
  phase = ((phase % period) + period) % period;
  if (period - phase < 0.003) phase -= period;
  const beats: number[] = [];
  for (let t = phase; t < duration; t += period) if (t >= -0.003) beats.push(Math.max(0, t));
  const accents = Array(policy.beatsPerBar).fill(0),
    counts = Array(policy.beatsPerBar).fill(0);
  let matched = 0,
    errorSum = 0;
  for (let i = 0; i < beats.length; i++) {
    const frame = Math.round(beats[i] / step);
    let energy = 0;
    for (let j = Math.max(0, frame - 2); j <= Math.min(frames - 1, frame + 5); j++) energy += low[j];
    accents[i % policy.beatsPerBar] += energy;
    counts[i % policy.beatsPerBar]++;
  }
  let downbeatPhase = 0;
  for (let i = 1; i < policy.beatsPerBar; i++)
    if (accents[i] / (counts[i] || 1) > accents[downbeatPhase] / (counts[downbeatPhase] || 1)) downbeatPhase = i;
  for (const t of peaks) {
    const error = Math.abs(t - (phase + Math.round((t - phase) / period) * period));
    if (error < 0.04) {
      matched++;
      errorSum += error;
    }
  }
  const coverage = Math.min(1, matched / Math.max(1, beats.length)),
    precision = matched ? 1 - errorSum / matched / 0.04 : 0;
  return withHits({
    parameters: policy,
    beats,
    bpm: 60 / period,
    confidence: clamp(Math.max(0, score(60 / period)) * coverage * precision),
    downbeats: beats.filter((_, i) => i % policy.beatsPerBar === downbeatPhase),
    rms,
  });
}
