import { z } from "zod";
import type { TimelineQualityInput } from "../generation/composition-quality";
import { metric, shotId } from "../generation/composition-quality";
import { matches, normalizedWords } from "./quality-lyrics";
import { qualitySongClock } from "./quality-clock";
import { sourceMap } from "../generation/composition-effects";
import { interpolate } from "../generation/composition-pixels";

const n = z.number().finite();
const point = z.tuple([n, n]);
const visual = z.object({
  method: z.literal("vision-aperture-vocal-envelope-v1"),
  fps: n.positive(),
  range: z.object({ start: n.nonnegative(), end: n.positive() }),
  evidence: z.object({
    curves: z.array(z.object({ seconds: n.nonnegative(), aperture: n.nonnegative().nullable() })),
    observation: z.object({
      method: z.literal("apple-vision-mouth-frames-v1"),
      fps: n.positive(),
      samples: z.array(
        z.object({
          seconds: n.nonnegative(),
          faces: z.array(z.object({ aperture: n.nonnegative(), innerLips: z.array(point) })),
        }),
      ),
    }),
  }),
});
const quantile = (sorted: number[], p: number) => sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)];
type ClosureRow = {
  word: string;
  originalIndex: number;
  time: number | null;
  frame: number | null;
  shotId?: string;
  status: "pass" | "fail" | "unknown";
  minimumOpening: number | null;
  thresholdOpening: number | null;
  evidenceFrame: number | null;
  evidenceSourceFrame: number | null;
  evidenceSeconds: number | null;
  samples?: { frame: number; sourceTime: number; observationSeconds: number | null; aperture: number | null }[];
  shotDistribution?: { count: number; p10: number; p90: number; dynamicRange: number };
  reason?: string;
};

/** Only u28's accepted (non-null) inner-lip curve samples, never interpolated
 * faces. Aperture = inner contour area / mouth width². Correlation status and
 * estimated lag are deliberately unused: relative closure is a separate test. */
export function measureLipClosures(input: TimelineQualityInput) {
  const { doc, options } = input,
    clock = qualitySongClock(doc, input.analysis);
  const rule = options.thresholds.lipClosures;
  if (!rule)
    return metric(
      "lipClosures",
      null,
      null,
      "relative-mouth-closure",
      [],
      "Missing caller-supplied closure thresholds",
    );
  const rows: ClosureRow[] = [],
    missing: string[] = [],
    unanchoredWords: unknown[] = [];
  const raw = input.lyrics?.match(/\S+/gu) ?? [],
    original = raw.flatMap((word, originalIndex) =>
      normalizedWords(word).map((token, part) => ({ token, originalIndex, part })),
    );
  const parsed = z
    .object({
      transcript: z.object({
        words: z.array(
          z.object({ text: z.string(), start: n.nonnegative(), end: n.nonnegative() }).refine(w => w.end >= w.start),
        ),
      }),
    })
    .safeParse(input.analysis);
  const timed = parsed.success
    ? parsed.data.transcript.words.flatMap(w => normalizedWords(w.text).map(token => ({ token, start: w.start })))
    : [];
  const ordered = timed.every((w, i) => i === 0 || w.start >= timed[i - 1].start);
  const anchors = new Map(
    ordered
      ? matches(
          original.map(w => w.token),
          timed.map(w => w.token),
        )
      : [],
  );
  if (!input.lyrics) missing.push("Missing verbatim original lyrics");
  if (!parsed.success) missing.push("Missing/invalid songAnalysis word times");
  if (!ordered) missing.push("SongAnalysis word times are not ordered; no inferred word-onset anchors");
  if (clock.status === "ambiguous") missing.push(clock.reason ?? "Ambiguous song clock");
  const sung = doc.shots
    .map((shot, i) => ({ shot, id: shotId(doc, i) }))
    .filter(({ shot, id }) => shot.sung || shot.alignment || input.alignments?.some(a => a.shotId === id));
  if (!sung.length) missing.push("No sung/alignment annotations; singing coverage unknown");
  for (const [oi, token] of original.entries()) {
    // Test the original whitespace word's spelling, not an ASR substitution or
    // a later hyphenated subword. Strip leading punctuation only.
    if (token.part || !/^[pbm]/i.test(raw[token.originalIndex].replace(/^[\p{P}\p{S}]+/u, ""))) continue;
    const ti = anchors.get(oi),
      time = ti === undefined ? null : timed[ti].start;
    const base: ClosureRow = {
      word: raw[token.originalIndex],
      originalIndex: token.originalIndex,
      time,
      frame: time === null ? null : Math.round((time - clock.offset) * doc.fps),
      status: "unknown",
      minimumOpening: null,
      thresholdOpening: null,
      evidenceFrame: null,
      evidenceSourceFrame: null,
      evidenceSeconds: null,
    };
    if (time === null) {
      const before = [...anchors].filter(([index]) => index < oi).at(-1)?.[1],
        after = [...anchors].find(([index]) => index > oi)?.[1];
      const lower = before === undefined ? -Infinity : timed[before].start,
        upper = after === undefined ? Infinity : timed[after].start;
      const possibleSung = sung.some(
        ({ shot }) => upper >= shot.start + clock.offset && lower < shot.end + clock.offset,
      );
      unanchoredWords.push({
        word: base.word,
        originalIndex: base.originalIndex,
        lower: Number.isFinite(lower) ? lower : null,
        upper: Number.isFinite(upper) ? upper : null,
        possibleSung,
      });
      if (possibleSung)
        rows.push({ ...base, reason: "Original word has no ordered analysis anchor; sung membership/onset unknown" });
      continue;
    }
    const owned = sung.find(
      ({ shot }) =>
        time >= Math.round(shot.start * doc.fps) / doc.fps + clock.offset &&
        time < Math.round(shot.end * doc.fps) / doc.fps + clock.offset,
    );
    if (!owned) continue;
    const { shot, id } = owned,
      first = Math.round(shot.start * doc.fps),
      last = Math.round(shot.end * doc.fps);
    base.shotId = id;
    const data = input.alignments?.find(a => a.shotId === id)?.data as
      { source?: { assetId?: string }; lipSync?: unknown } | undefined;
    const p = visual.safeParse(data?.lipSync);
    if (!p.success || data?.source?.assetId !== shot.assetId || clock.status === "ambiguous") {
      rows.push({ ...base, reason: "Missing/invalid/source-mismatched lipSync evidence or ambiguous song clock" });
      continue;
    }
    const lip = p.data,
      curve = lip.evidence.curves,
      observed = lip.evidence.observation;
    if (
      !(lip.range.end > lip.range.start) ||
      curve.some(
        (s, i) =>
          s.seconds < lip.range.start - 1e-5 ||
          s.seconds >= lip.range.end ||
          (i > 0 && s.seconds <= curve[i - 1].seconds),
      )
    ) {
      rows.push({ ...base, reason: "Invalid/unordered lipSync PTS range" });
      continue;
    }
    const observations = new Map(observed.samples.map(s => [s.seconds, s]));
    if (
      Math.abs(observed.fps - lip.fps) > 1e-5 ||
      curve.some(
        s =>
          s.aperture !== null &&
          !observations
            .get(s.seconds)
            ?.faces.some(f => f.innerLips.length >= 3 && Math.abs(f.aperture - s.aperture!) < 1e-9),
      )
    ) {
      rows.push({ ...base, reason: "Accepted aperture curve has no matching native inner-lip contour/PTS evidence" });
      continue;
    }
    const map = sourceMap(doc, shot);
    const sourceAt = (f: number) => interpolate(map, f / doc.fps - shot.start + (shot.offset ?? 0));
    const at = (f: number) => {
      const sourceTime = sourceAt(f);
      // A matching presentation frame must exist within half a native frame.
      // Missing/hidden frames remain null; never bridge a gap by interpolation.
      const nearest = curve.reduce<(typeof curve)[number] | undefined>(
        (a, b) => (!a || Math.abs(b.seconds - sourceTime) < Math.abs(a.seconds - sourceTime) ? b : a),
        undefined,
      );
      const found =
        nearest &&
        sourceTime >= lip.range.start - 1e-5 &&
        sourceTime < lip.range.end &&
        Math.abs(nearest.seconds - sourceTime) <= 0.50001 / lip.fps;
      return {
        frame: f,
        sourceTime,
        observationSeconds: found ? nearest.seconds : null,
        aperture: found ? nearest.aperture : null,
      };
    };
    // The distribution is over distinct measured source frames shown in THIS
    // shot, so a held/repeated source frame cannot dominate the quantile.
    const shotSamples = Array.from({ length: last - first }, (_, j) => at(first + j));
    const unique = new Map(shotSamples.filter(s => s.aperture !== null).map(s => [s.observationSeconds, s.aperture!]));
    const openings = [...unique.values()].sort((a, b) => a - b);
    // Exact onset ±N/fps seconds, not ±N around a rounded onset (which could
    // silently admit an additional half-frame outside the requested window).
    const windowFirst = Math.ceil((time - clock.offset) * doc.fps - rule.windowFrames - 1e-7);
    const windowLast = Math.floor((time - clock.offset) * doc.fps + rule.windowFrames + 1e-7);
    const expected = windowLast - windowFirst + 1;
    const samples = Array.from({ length: expected }, (_, j) => windowFirst + j)
      .filter(f => f >= first && f < last)
      .map(at);
    const usable = samples.filter(s => s.aperture !== null),
      best = [...usable].sort((a, b) => a.aperture! - b.aperture!)[0];
    if (best)
      Object.assign(base, {
        minimumOpening: best.aperture,
        evidenceFrame: best.frame,
        evidenceSourceFrame: Math.round(best.observationSeconds! * lip.fps),
        evidenceSeconds: best.observationSeconds,
      });
    base.samples = samples;
    if (openings.length) {
      const p10 = quantile(openings, 0.1),
        p90 = quantile(openings, 0.9);
      base.thresholdOpening = quantile(openings, rule.quantile);
      base.shotDistribution = { count: openings.length, p10, p90, dynamicRange: p90 - p10 };
    }
    if (openings.length < rule.minShotSamples || (base.shotDistribution?.dynamicRange ?? 0) < rule.minDynamicRange)
      base.reason = "Insufficient distinct/dynamic shot mouth samples; a flat/open mouth cannot certify closure";
    else if (!best) base.reason = "No usable inner-lip sample in the onset window";
    else if (best.aperture! <= base.thresholdOpening!) base.status = "pass";
    else if (samples.length < expected || usable.length !== samples.length)
      base.reason = "Onset window clipped by cut or missing mouth frames; no observed closure cannot certify failure";
    else base.status = "fail";
    rows.push(base);
  }
  const counts = {
    pass: rows.filter(r => r.status === "pass").length,
    fail: rows.filter(r => r.status === "fail").length,
    unknown: rows.filter(r => r.status === "unknown").length,
  };
  return metric(
    "lipClosures",
    {
      words: rows,
      counts,
      missing,
      unanchoredWords,
      interpretation:
        "Relative low-opening evidence only; not absolute lip contact, phoneme identity or <=1-frame audiovisual sync certification",
    },
    {
      ...rule,
      comparator: "minimum usable aperture <= nearest-rank shot quantile",
      aperture: "inner-lip contour area / mouth width squared",
    },
    "original-lyric-pbm/ordered-word-anchors/output-frame-source-map/u28-inner-lips",
    rows
      .filter(r => r.status === "fail")
      .map(r => ({
        ...r,
        time: r.time!,
        frame: r.frame!,
        reason: "No relative closure within the complete onset window",
      })),
    missing.length || counts.unknown || !rows.length
      ? "Incomplete original lyric/word-onset/visible-mouth evidence (see individual words and missing)"
      : undefined,
  );
}
