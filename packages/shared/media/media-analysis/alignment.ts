import { fft } from "./beats";
import {
  wordAlignmentOptionsSchema,
  spectralAlignmentOptionsSchema,
  type WordAlignmentOptions,
  type SpectralAlignmentOptions,
} from "./options";

export interface AlignmentNear {
  start: number;
  radius: number;
}
export interface AudioAlignmentCandidate {
  offsetSeconds: number;
  score: number;
  matchedWords?: number;
  medianAbsoluteDeviationSeconds?: number;
  matches?: { sourceIndex: number; referenceIndex: number; sourceTime: number; referenceTime: number; text: string }[];
}
export interface AudioAlignment {
  /** Reference time = source time + offsetSeconds. Negative offsets are valid. */
  offsetSeconds: number | null;
  /** Heuristic evidence strength [0,1], not a calibrated probability or frame-accuracy guarantee. */
  confidence: number;
  status: "matched" | "ambiguous" | "no_match";
  method: "spectral-envelope-correlation" | "word-time-consensus";
  resolutionSeconds: number;
  candidates: AudioAlignmentCandidate[];
  warning?: string;
  near?: AlignmentNear;
  parameters?: WordAlignmentOptions | SpectralAlignmentOptions;
}

export interface AlignmentWord {
  text: string;
  start: number;
  end: number;
}

/** Optional local-ASR evidence for re-synthesized speech/vocals. Timing is an
 * estimate, not a phoneme/lip-sync guarantee. Never hide repeated phrases. */
export function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b),
    n = sorted.length;
  return n ? (sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2 : 0;
}

function checkNear(near?: AlignmentNear) {
  if (near && (!Number.isFinite(near.start) || !Number.isFinite(near.radius) || near.radius < 0))
    throw Error("音频对齐 near 无效");
}

/** SequenceMatcher's longest contiguous block, recursively before/after the
 * block (autojunk disabled). Each token is used at most once, in sequence. */
function sequencePairs(a: string[], b: string[]): [number, number][] {
  const pairs: [number, number][] = [],
    pending = [[0, a.length, 0, b.length]];
  while (pending.length) {
    const [alo, ahi, blo, bhi] = pending.pop()!;
    let best = 0,
      ai = alo,
      bj = blo,
      previous = new Map<number, number>();
    for (let i = alo; i < ahi; i++) {
      const next = new Map<number, number>();
      for (let j = blo; j < bhi; j++)
        if (a[i] === b[j]) {
          const size = (previous.get(j - 1) ?? 0) + 1;
          next.set(j, size);
          if (size > best) {
            best = size;
            ai = i - size + 1;
            bj = j - size + 1;
          }
        }
      previous = next;
    }
    if (!best) continue;
    for (let k = 0; k < best; k++) pairs.push([ai + k, bj + k]);
    if (alo < ai && blo < bj) pending.push([alo, ai, blo, bj]);
    if (ai + best < ahi && bj + best < bhi) pending.push([ai + best, ahi, bj + best, bhi]);
  }
  return pairs.sort((x, y) => x[0] - y[0]);
}

export function alignWordTimes(
  source: AlignmentWord[],
  reference: AlignmentWord[],
  near?: AlignmentNear,
  options: WordAlignmentOptions = {},
): AudioAlignment {
  checkNear(near);
  const policy = wordAlignmentOptionsSchema.parse(options);
  const norm = (text: string) =>
    text
      .normalize("NFKC")
      .toLowerCase()
      .replace(/[^\p{L}]/gu, "");
  // Unspaced scripts (Chinese lines, Japanese) match per character, timed evenly across the word.
  const words = (input: AlignmentWord[]) =>
    input
      .map((w, index) => {
        if (
          !Number.isFinite(w.start) ||
          !Number.isFinite(w.end) ||
          w.start < 0 ||
          w.end < w.start ||
          (index > 0 && w.start < input[index - 1].start)
        )
          throw Error("词时间必须有效且按序");
        return { ...w, text: norm(w.text), index };
      })
      .slice(policy.skipLeadingWords)
      .filter(w => w.text)
      .flatMap(w => {
        const chars = Array.from(w.text);
        if (
          chars.length < 2 ||
          !chars.every(c => /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(c))
        )
          return [w];
        const step = (w.end - w.start) / chars.length;
        return chars.map((text, i) => ({ ...w, text, start: w.start + i * step, end: w.start + (i + 1) * step }));
      }); // Leading-word exclusion requires explicit caller intent.
  const a = words(source),
    b = words(reference),
    candidates: AudioAlignmentCandidate[] = [];
  const starts = new Set<number>();
  // Anchors only propose phrase windows; actual matching is by word SEQUENCE,
  // never an unordered bag of offset votes. Keep every repeated occurrence.
  for (const x of a)
    for (const y of b)
      if (x.text === y.text) {
        const offset = y.start - x.start;
        if (!near || Math.abs(offset - near.start) <= near.radius + policy.windowPaddingSeconds)
          starts.add(Math.round(offset * 100) / 100);
      }
  for (const offset of starts) {
    const window = b.filter(
      w =>
        w.start >= offset + a[0].start - policy.windowPaddingSeconds &&
        w.start <= offset + a.at(-1)!.end + policy.windowPaddingSeconds,
    );
    const matches = sequencePairs(
      a.map(w => w.text),
      window.map(w => w.text),
    ).map(([i, j]) => ({
      sourceIndex: a[i].index,
      referenceIndex: window[j].index,
      sourceTime: a[i].start,
      referenceTime: window[j].start,
      text: a[i].text,
    }));
    if (matches.length < policy.minMatchedWords) continue;
    const diffs = matches.map(m => m.referenceTime - m.sourceTime),
      center = median(diffs);
    if (near && Math.abs(center - near.start) > near.radius + 1e-9) continue;
    const mad = median(diffs.map(d => Math.abs(d - center))),
      spread = diffs.reduce((s, d) => s + Math.abs(d - center), 0) / diffs.length;
    candidates.push({
      offsetSeconds: center,
      score: matches.length / a.length / (1 + spread),
      matchedWords: matches.length,
      medianAbsoluteDeviationSeconds: mad,
      matches,
    });
  }
  candidates.sort((a, b) => b.score - a.score || a.offsetSeconds - b.offsetSeconds);
  const distinct: AudioAlignmentCandidate[] = [];
  for (const c of candidates)
    if (distinct.every(p => Math.abs(p.offsetSeconds - c.offsetSeconds) > policy.distinctOffsetSeconds))
      distinct.push(c);
  const [first, second] = distinct,
    good = first && (first.matchedWords ?? 0) >= policy.minMatchedWords;
  // >=2 ordered words supplies an estimate, using the requested minimum count. Low coverage or
  // dispersed word times make that estimate ambiguous rather than erasing it
  // or presenting a unique phrase location as precise synchronization.
  const ambiguous =
    !!first &&
    ((!!second && second.score >= first.score * policy.competingScoreRatio) ||
      first.score < policy.minScore ||
      (first.medianAbsoluteDeviationSeconds ?? 0) > policy.maxDeviationSeconds);
  return {
    offsetSeconds: good ? first.offsetSeconds : null,
    status: !good ? "no_match" : ambiguous ? "ambiguous" : "matched",
    confidence: good ? clamp(first.score * (ambiguous ? policy.ambiguousConfidenceScale : 1)) : 0,
    method: "word-time-consensus",
    parameters: policy,
    resolutionSeconds: 0.02,
    candidates: distinct,
    ...(near ? { near } : {}),
    warning:
      "ASR word times are estimates; resolution is not timing uncertainty. Leading-word exclusion and minimum sequence evidence follow parameters. Verify phonemes/lips before frame-accurate placement.",
  };
}

/** Prefer ordered words, retain the independent spectral measurement and its
 * disagreement. A good-looking correlation must not silently win a conflict. */
export function combineAudioAlignment(
  spectral: AudioAlignment,
  wordEvidence?: AudioAlignment,
  asrWarning?: string,
  options: WordAlignmentOptions = {},
) {
  const policy = wordAlignmentOptionsSchema.parse(options);
  const primary = wordEvidence && wordEvidence.status !== "no_match" ? wordEvidence : spectral;
  const difference =
    wordEvidence?.offsetSeconds != null && spectral.offsetSeconds != null
      ? wordEvidence.offsetSeconds - spectral.offsetSeconds
      : null;
  const consistency = {
    status:
      difference === null ? "unavailable" : Math.abs(difference) <= policy.consistencySeconds ? "agree" : "disagree",
    differenceSeconds: difference,
    toleranceSeconds: policy.consistencySeconds,
  };
  return {
    ...primary,
    ...(consistency.status === "disagree"
      ? { status: "ambiguous" as const, confidence: Math.min(primary.confidence, policy.disagreementConfidenceCap) }
      : {}),
    spectral,
    wordEvidence,
    consistency,
    ...(asrWarning ? { asrWarning } : {}),
  };
}

const bands = 24;
const clamp = (x: number) => Math.max(0, Math.min(1, x));

/** Log spectral envelopes tolerate codecs, gain and changed vocal timbre.
 * Both files use the same centred window and hop, so no STFT delay is added. */
function features(pcm: Float32Array, rate: number, hop: number) {
  const size = 2 ** Math.ceil(Math.log2(rate * 0.064));
  const count = Math.ceil(pcm.length / hop),
    values = Array.from({ length: bands }, () => new Float64Array(count));
  const re = new Float64Array(size),
    im = new Float64Array(size);
  const window = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size));
  const binBands = Array.from({ length: size / 2 + 1 }, (_, i) =>
    Math.floor((Math.log(Math.max(80, (i * rate) / size) / 80) / Math.log(rate / 2 / 80)) * bands),
  );
  for (let frame = 0; frame < count; frame++) {
    for (let i = 0; i < size; i++) re[i] = (pcm[frame * hop + i - size / 2] ?? 0) * window[i];
    im.fill(0);
    fft(re, im);
    for (let i = 1; i <= size / 2; i++) {
      const band = binBands[i];
      if (band >= 0 && band < bands) values[band][frame] += re[i] ** 2 + im[i] ** 2;
    }
    for (const band of values) band[frame] = Math.log1p(band[frame]);
  }
  for (const band of values) {
    const mean = band.reduce((a, b) => a + b, 0) / Math.max(1, count);
    const deviation = Math.sqrt(band.reduce((sum, v) => sum + (v - mean) ** 2, 0) / Math.max(1, count));
    for (let i = 0; i < count; i++) band[i] = deviation > 1e-6 ? (band[i] - mean) / deviation : 0;
  }
  return values;
}

/** Pure CPU analysis; callers MUST execute this in the media-analysis worker.
 * No time stretching: edited/speed-changed sources require separate intervals. */
export function alignPCM(
  source: Float32Array,
  reference: Float32Array,
  sampleRate: number,
  near?: AlignmentNear,
  options: SpectralAlignmentOptions = {},
): AudioAlignment {
  checkNear(near);
  const policy = spectralAlignmentOptionsSchema.parse(options);
  if (!Number.isFinite(sampleRate) || sampleRate < 1000) throw Error("音频对齐采样率无效");
  for (const pcm of [source, reference])
    for (const value of pcm) if (!Number.isFinite(value)) throw Error("音频包含无效采样值");
  const hop = Math.max(1, Math.round(sampleRate * 0.01)),
    resolutionSeconds = hop / sampleRate;
  const result: AudioAlignment = {
    offsetSeconds: null,
    confidence: 0,
    status: "no_match",
    method: "spectral-envelope-correlation",
    parameters: policy,
    resolutionSeconds,
    candidates: [],
    ...(near ? { near } : {}),
  };
  const energy = (pcm: Float32Array) => pcm.reduce((sum, v) => sum + v * v, 0) / Math.max(1, pcm.length);
  if (
    Math.min(source.length, reference.length) < sampleRate * policy.minDurationSeconds ||
    Math.min(energy(source), energy(reference)) < policy.minEnergy
  )
    return result;
  const a = features(source, sampleRate, hop),
    b = features(reference, sampleRate, hop);
  const m = a[0].length,
    n = b[0].length,
    size = 2 ** Math.ceil(Math.log2(m + n));
  const scores = new Float64Array(m + n - 1),
    ea = new Float64Array(m + 1),
    eb = new Float64Array(n + 1);
  for (let band = 0; band < bands; band++) {
    const ar = new Float64Array(size),
      ai = new Float64Array(size),
      br = new Float64Array(size),
      bi = new Float64Array(size);
    for (let i = 0; i < m; i++) {
      ar[m - 1 - i] = a[band][i];
      ea[i + 1] += a[band][i] ** 2;
    }
    for (let i = 0; i < n; i++) {
      br[i] = b[band][i];
      eb[i + 1] += b[band][i] ** 2;
    }
    fft(ar, ai);
    fft(br, bi);
    for (let i = 0; i < size; i++) {
      const re = ar[i] * br[i] - ai[i] * bi[i];
      ai[i] = ar[i] * bi[i] + ai[i] * br[i];
      ar[i] = re;
    }
    fft(ar, ai, true);
    for (let i = 0; i < scores.length; i++) scores[i] += ar[i];
  }
  for (let i = 1; i <= m; i++) ea[i] += ea[i - 1];
  for (let i = 1; i <= n; i++) eb[i] += eb[i - 1];
  // Require the caller's overlap fraction of the shorter file, including negative offsets for
  // multi-camera recordings that begin before the reference recording.
  const overlap = Math.ceil(Math.min(m, n) * policy.minOverlap),
    peaks: { lag: number; score: number }[] = [];
  const firstLag = Math.max(overlap - m, near ? Math.ceil((near.start - near.radius) / resolutionSeconds) : -Infinity);
  const lastLag = Math.min(n - overlap, near ? Math.floor((near.start + near.radius) / resolutionSeconds) : Infinity);
  for (let lag = firstLag; lag <= lastLag; lag++) {
    const from = Math.max(0, -lag),
      to = Math.min(m, n - lag);
    const norm = Math.sqrt((ea[to] - ea[from]) * (eb[to + lag] - eb[from + lag]));
    scores[lag + m - 1] = norm > 1e-12 ? scores[lag + m - 1] / norm : 0;
  }
  for (let lag = firstLag; lag <= lastLag; lag++) {
    const i = lag + m - 1,
      score = scores[i];
    if (
      score > policy.peakScore &&
      (lag === firstLag || score >= scores[i - 1]) &&
      (lag === lastLag || score >= scores[i + 1])
    )
      peaks.push({ lag, score });
  }
  peaks.sort((x, y) => y.score - x.score);
  const chosen: typeof peaks = [];
  for (const peak of peaks)
    if (chosen.every(p => Math.abs(p.lag - peak.lag) * resolutionSeconds > policy.distinctOffsetSeconds))
      chosen.push(peak);
  result.candidates = chosen.map(({ lag, score }) => {
    const i = lag + m - 1,
      curvature = (scores[i - 1] ?? 0) - 2 * scores[i] + (scores[i + 1] ?? 0);
    const fraction =
      lag > firstLag && lag < lastLag && curvature < -1e-9
        ? Math.max(-0.5, Math.min(0.5, (0.5 * (scores[i - 1] - scores[i + 1])) / curvature))
        : 0;
    return { offsetSeconds: (lag + fraction) * resolutionSeconds, score: clamp(score) };
  });
  const [best, second] = result.candidates;
  if (!best || best.score < policy.minScore) return { ...result, candidates: result.candidates };
  const separation = best.score - (second?.score ?? 0);
  result.offsetSeconds = best.offsetSeconds;
  result.confidence = clamp(best.score * Math.min(1, separation / policy.confidenceSeparation));
  result.status = separation < policy.ambiguousSeparation ? "ambiguous" : "matched";
  return result;
}
