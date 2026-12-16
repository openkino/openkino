import { fft } from './beats';
import { lipSyncThresholdsSchema } from './options';
import type { z } from 'zod';

export interface LipSyncOptions {
  /** Video/source time range, exclusive end; omitted means whole video. */
  start?: number;
  end?: number;
  thresholds?: z.input<typeof lipSyncThresholdsSchema>;
  qualityThresholdFrames?: number;
  /** Reference audio time corresponding to start, not a lag to be measured. */
  referenceStart?: number;
  /** Search either side of zero; default 0.5s. Boundary peaks are rejected. */
  maxLagSeconds?: number;
  /** Caller provenance, not an automatic stem separator. */
  referenceIsolatedVocals?: boolean;
}
export interface MouthFace {
  box: number[];
  confidence: number;
  landmarkConfidence: number;
  yaw: number;
  roll: number;
  innerLips: number[][];
  outerLips: number[][];
  mouthWidthPixels: number;
  aperture: number;
}
export interface MouthObservation {
  version: 1;
  method: 'apple-vision-mouth-frames-v1';
  fps: number;
  start: number;
  end: number;
  samples: { seconds: number; faces: MouthFace[] }[];
}
export interface LipSyncResult {
  method: 'vision-aperture-vocal-envelope-v1';
  status: 'measured' | 'ambiguous' | 'insufficient' | 'unavailable';
  /** Positive = mouth occurs AFTER sound. Advance picture by this many frames. */
  offsetFrames: number | null;
  offsetSeconds: number | null;
  confidence: number;
  fps: number;
  range: { start: number; end: number; referenceStart: number };
  uncertaintyFrames: number | null;
  parameters?: z.output<typeof lipSyncThresholdsSchema>;
  qualityGate: { thresholdFrames: number | null; status: 'indeterminate'; reason: string };
  warnings: string[];
  evidence?: {
    coverage: number;
    usableFrames: number;
    totalFrames: number;
    expectedFrames: number;
    multiFaceFrames: number;
    trackBreaks: number;
    referenceIsolatedVocals: boolean;
    mouthDynamicRange: number;
    candidates: { offsetFrames: number; score: number }[];
    features: { name: string; offsetFrames: number | null; score: number }[];
    splitOffsetsFrames: (number | null)[];
    curves: { seconds: number; aperture: number | null; vocalEnvelope: number; vocalOnset: number }[];
    /** Contours, boxes and actual PTS; no fabricated/interpolated face detections. */
    observation: MouthObservation;
  };
}

const bounded = (n: number) => Math.max(0, Math.min(1, n));
const quantile = (v: number[], p: number) => {
  const s = [...v].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(s.length * p))] ?? 0;
};

/** Centered spectral windows: analysis never introduces a causal filter delay.
 * 250–3000Hz is only a vocal-band PROXY when the caller supplies a mix. */
function vocalFeatures(pcm: Float32Array, rate: number, times: number[]) {
  const size = 2 ** Math.ceil(Math.log2(rate * 0.032)),
    re = new Float64Array(size),
    im = new Float64Array(size);
  const envelope: number[] = [],
    onset: number[] = [];
  let previous: Float64Array | undefined;
  for (const t of times) {
    const center = Math.round(t * rate);
    for (let j = 0; j < size; j++)
      re[j] = (pcm[center + j - size / 2] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * j) / size));
    im.fill(0);
    fft(re, im);
    const spectrum = new Float64Array(size / 2 + 1);
    let power = 0,
      pop = 0;
    for (let k = Math.ceil((250 * size) / rate); k <= Math.min(size / 2, Math.floor((3000 * size) / rate)); k++) {
      const magnitude = Math.hypot(re[k], im[k]);
      power += magnitude * magnitude;
      spectrum[k] = Math.log1p(magnitude);
      if (previous) pop += Math.max(0, spectrum[k] - previous[k]);
    }
    envelope.push(Math.log1p(Math.sqrt(power)));
    onset.push(pop);
    previous = spectrum;
  }
  return { envelope, onset };
}

type Thresholds = z.output<typeof lipSyncThresholdsSchema>;

function correlation(a: (number | null)[], b: number[], lag: number, policy: Thresholds, from = 0, to = a.length) {
  let count = 0,
    sa = 0,
    sb = 0,
    saa = 0,
    sbb = 0,
    sab = 0;
  for (let i = from; i < to; i++) {
    const j = i - lag,
      x = a[i];
    if (x === null || j < from || j >= to || !Number.isFinite(b[j])) continue;
    const y = b[j];
    count++;
    sa += x;
    sb += y;
    saa += x * x;
    sbb += y * y;
    sab += x * y;
  }
  const variance = (saa - (sa * sa) / Math.max(count, 1)) * (sbb - (sb * sb) / Math.max(count, 1));
  return count >= Math.max(policy.minCorrelationSamples, Math.ceil((to - from) * policy.minCorrelationCoverage)) &&
    variance > 1e-12
    ? (sab - (sa * sb) / count) / Math.sqrt(variance)
    : null;
}

function search(a: (number | null)[], b: number[], limit: number, policy: Thresholds, from = 0, to = a.length) {
  const curve = Array.from({ length: 2 * limit + 1 }, (_, i) => ({
    offsetFrames: i - limit,
    score: correlation(a, b, i - limit, policy, from, to),
  }));
  const peaks = curve
    .filter(
      (v, i) =>
        v.score !== null &&
        (i === 0 || v.score >= (curve[i - 1].score ?? -1)) &&
        (i === curve.length - 1 || v.score >= (curve[i + 1].score ?? -1)),
    )
    .map(v => ({ offsetFrames: v.offsetFrames, score: v.score! }))
    .sort((a, b) => b.score - a.score);
  return { curve, peaks, best: peaks[0] };
}

/** Pure CPU; called in a disposable worker. This measures aperture/envelope
 * correspondence, NOT phoneme identity. Never certify a one-frame quality gate
 * without an independently labelled audiovisual calibration set. */
export function measureLipSync(
  observation: MouthObservation,
  pcm: Float32Array,
  sampleRate: number,
  options: LipSyncOptions,
): LipSyncResult {
  const thresholds = lipSyncThresholdsSchema.parse(options.thresholds ?? {});
  const { fps, start, end } = observation,
    referenceStart = options.referenceStart ?? start,
    limitSeconds = options.maxLagSeconds ?? 0.5;
  if (
    !Number.isFinite(fps) ||
    fps <= 0 ||
    !Number.isFinite(sampleRate) ||
    sampleRate < 6000 ||
    !(end > start) ||
    !Number.isFinite(referenceStart) ||
    referenceStart < 0 ||
    !Number.isFinite(limitSeconds) ||
    limitSeconds <= 0
  )
    throw Error('口型测量时间或采样率无效');
  for (const v of pcm) if (!Number.isFinite(v)) throw Error('人声音频包含无效采样值');
  const result: LipSyncResult = {
    method: 'vision-aperture-vocal-envelope-v1',
    status: 'insufficient',
    offsetFrames: null,
    offsetSeconds: null,
    confidence: 0,
    fps,
    range: { start, end, referenceStart },
    uncertaintyFrames: null,
    parameters: thresholds,
    qualityGate: {
      thresholdFrames: options.qualityThresholdFrames ?? null,
      status: 'indeterminate',
      reason: 'Aperture vs acoustic energy is an uncalibrated proxy; cannot certify a delivery tolerance.',
    },
    warnings: [],
  };
  if (!options.referenceIsolatedVocals)
    result.warnings.push(
      'Reference is a mix: vocal-band energy/onsets may follow instruments. Supply isolated vocals for stronger evidence; no separation/model download is performed.',
    );
  const count = observation.samples.length,
    aperture: (number | null)[] = Array(count).fill(null),
    times = observation.samples.map(s => s.seconds);
  const expectedFrames = Math.max(0, Math.floor((end - start) * fps + 1e-6));
  const irregular =
    count < expectedFrames - 1 ||
    times.some((t, i) => i > 0 && Math.abs((t - times[i - 1]) * fps - 1) > thresholds.frameIntervalTolerance);
  if (irregular)
    result.warnings.push(
      'Irregular/missing presentation frames: uniform-frame correlation is not a reliable frame estimate.',
    );
  let previous: MouthFace | undefined,
    previousTime = -Infinity,
    multiFaceFrames = 0,
    trackBreaks = 0;
  for (const [index, s] of observation.samples.entries()) {
    const faces = s.faces.filter(
      f =>
        f.innerLips.length >= 3 &&
        f.outerLips.length >= 3 &&
        f.confidence >= thresholds.faceConfidence &&
        f.landmarkConfidence >= thresholds.landmarkConfidence &&
        f.mouthWidthPixels >= thresholds.minMouthWidthPixels &&
        Math.abs(f.yaw) < thresholds.maxYaw &&
        Number.isFinite(f.aperture),
    );
    if (faces.length > 1) multiFaceFrames++;
    const distance = (f: MouthFace) =>
      previous
        ? Math.hypot(
            f.box[0] + f.box[2] / 2 - (previous.box[0] + previous.box[2] / 2),
            f.box[1] + f.box[3] / 2 - (previous.box[1] + previous.box[3] / 2),
          )
        : 0;
    faces.sort((a, b) =>
      previous && s.seconds - previousTime < thresholds.maxTrackingGapSeconds
        ? distance(a) - distance(b)
        : b.box[2] * b.box[3] - a.box[2] * a.box[3],
    );
    const f = faces[0];
    if (!f) continue;
    // Never switch silently between two similarly prominent performers.
    if (faces[1] && faces[1].box[2] * faces[1].box[3] > f.box[2] * f.box[3] * thresholds.competingFaceAreaRatio)
      continue;
    if (
      previous &&
      s.seconds - previousTime < thresholds.maxTrackingGapSeconds &&
      distance(f) > thresholds.maxTrackingDistance
    ) {
      trackBreaks++;
      previous = undefined;
      continue;
    }
    previous = f;
    previousTime = s.seconds;
    aperture[index] = f.aperture;
    times[index] = s.seconds;
  }
  // PCM supplied here starts at referenceStart; sample at each actual video PTS.
  const { envelope, onset } = vocalFeatures(
    pcm,
    sampleRate,
    times.map(t => t - start),
  );
  const mouthOnset = aperture.map((v, i) =>
    v === null || i === 0 || aperture[i - 1] === null ? null : Math.max(0, v - aperture[i - 1]!),
  );
  const usable = aperture.filter((v): v is number => v !== null),
    coverage = usable.length / Math.max(1, count, expectedFrames),
    dynamic = quantile(usable, 1 - thresholds.dynamicRangeQuantile) - quantile(usable, thresholds.dynamicRangeQuantile);
  const limit = Math.max(1, Math.round(limitSeconds * fps));
  const energySearch = search(aperture, envelope, limit, thresholds),
    onsetSearch = search(mouthOnset, onset, limit, thresholds);
  const best = energySearch.best;
  const split = Math.floor(count / 2),
    splits = [
      search(aperture, envelope, limit, thresholds, 0, split).best,
      search(aperture, envelope, limit, thresholds, split, count).best,
    ].map(p => p?.offsetFrames ?? null);
  const candidates = energySearch.peaks;
  result.evidence = {
    coverage,
    usableFrames: usable.length,
    totalFrames: count,
    expectedFrames,
    multiFaceFrames,
    trackBreaks,
    referenceIsolatedVocals: !!options.referenceIsolatedVocals,
    mouthDynamicRange: dynamic,
    candidates,
    features: [
      { name: 'vocal-band-envelope', offsetFrames: best?.offsetFrames ?? null, score: best?.score ?? 0 },
      {
        name: 'positive-mouth-motion-vs-spectral-onset',
        offsetFrames: onsetSearch.best?.offsetFrames ?? null,
        score: onsetSearch.best?.score ?? 0,
      },
    ],
    splitOffsetsFrames: splits,
    curves: times.map((seconds, i) => ({
      seconds,
      aperture: aperture[i],
      vocalEnvelope: envelope[i],
      vocalOnset: onset[i],
    })),
    observation,
  };
  if (
    irregular ||
    usable.length < thresholds.minSamples ||
    coverage < thresholds.minCoverage ||
    dynamic < thresholds.minDynamicRange ||
    !best ||
    best.score < thresholds.minCorrelation
  ) {
    result.warnings.push('Too few visible/dynamic mouth frames or weak acoustic correspondence; no usable offset.');
    return result;
  }
  const competitors = candidates.filter(
      c => Math.abs(c.offsetFrames - best.offsetFrames) > thresholds.competingLagFrames,
    ),
    separation = best.score - (competitors[0]?.score ?? 0);
  const support = energySearch.curve
    .filter(c => c.score !== null && c.score >= best.score - thresholds.supportScoreDrop)
    .map(c => c.offsetFrames);
  const halfWidth = Math.max(1, ...support.map(l => Math.abs(l - best.offsetFrames)));
  const splitError = splits.some(x => x === null)
    ? limit
    : Math.max(...splits.map(x => Math.abs(x! - best.offsetFrames)));
  const featureError = onsetSearch.best ? Math.abs(onsetSearch.best.offsetFrames - best.offsetFrames) : limit;
  result.uncertaintyFrames = Math.max(halfWidth, splitError, featureError);
  result.offsetFrames = best.offsetFrames;
  result.offsetSeconds = best.offsetFrames / fps;
  result.confidence = bounded(
    (best.score * coverage * bounded(separation / thresholds.confidenceSeparation)) /
      (1 + result.uncertaintyFrames / thresholds.confidenceUncertaintyFrames),
  );
  const supported = energySearch.curve.filter(c => c.score !== null);
  const atBoundary =
    best.offsetFrames === supported[0]?.offsetFrames || best.offsetFrames === supported.at(-1)?.offsetFrames;
  const ambiguous =
    separation < thresholds.minPeakSeparation ||
    atBoundary ||
    result.uncertaintyFrames > thresholds.maxUncertaintyFrames ||
    trackBreaks > 0;
  result.status = ambiguous ? 'ambiguous' : 'measured';
  if (atBoundary)
    result.warnings.push(
      'Correlation peak is on search/overlap boundary; expand maxLagSeconds or use a longer visible interval.',
    );
  if (splitError > thresholds.maxUncertaintyFrames)
    result.warnings.push('Offset varies between interval halves; one global shift may not repair this shot.');
  if (featureError > thresholds.maxUncertaintyFrames)
    result.warnings.push('Energy and syllable-onset estimates disagree; do not apply an automatic frame correction.');
  result.warnings.push(
    'Positive offset means picture/mouth lags audio. Confidence and uncertainty are heuristic, not calibrated probability/error bounds.',
  );
  return result;
}
