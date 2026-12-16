import { z } from 'zod';
import type { TimelineQualityInput } from '../generation/composition-quality';
import { extractStyleData, metric } from '../generation/composition-quality';
import type { QualityEvidence, QualityMetric } from '../../../../packages/shared/media/quality-report';
import { compositionDuration } from '../../../../packages/shared/media/composition/document';
import { qualitySongClock } from './quality-clock';

const n = z.number().finite();
const styleSchema = z.object({
  version: z.literal(1),
  timeOffset: n,
  qualityTextCues: z.array(
    z.object({
      text: z.string(),
      start: n,
      role: z.string(),
      dataPath: z.string(),
      shotId: z.string().optional(),
      onsets: z.array(n).optional(),
      originalOnsets: z.array(n).optional(),
      compareToLyrics: z.boolean().optional(),
    }),
  ),
});
export const normalizedWords = (s: string) =>
  s
    .normalize('NFKC')
    .toLowerCase()
    .match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)
    ?.map(w => w.replace(/’/g, "'")) ?? [];
type Token = {
  word: string;
  wordPart: number;
  raw: string;
  time: number;
  frame: number;
  declaredOnset: number;
  onsetObserved: boolean;
  layerId: string;
  shotId?: string;
  styleShotId?: string;
  dataPath: string;
  role: string;
  compareToLyrics: boolean;
};

/** Linear-memory ordered LCS, preserving duplicate words and insertion/deletion positions. */
export function matches(a: string[], b: string[], ai = 0, bi = 0): [number, number][] {
  if (!a.length || !b.length) return [];
  if (a.length === 1) {
    const j = b.indexOf(a[0]);
    return j < 0 ? [] : [[ai, bi + j]];
  }
  const row = (x: string[], y: string[]) => {
    let prev = new Uint32Array(y.length + 1);
    for (const value of x) {
      const next = new Uint32Array(y.length + 1);
      for (let j = 1; j <= y.length; j++)
        next[j] = value === y[j - 1] ? prev[j - 1] + 1 : Math.max(prev[j], next[j - 1]);
      prev = next;
    }
    return prev;
  };
  const mid = Math.floor(a.length / 2),
    left = row(a.slice(0, mid), b),
    right = row(a.slice(mid).reverse(), [...b].reverse());
  let cut = 0,
    score = -1;
  for (let j = 0; j <= b.length; j++) {
    const v = left[j] + right[b.length - j];
    if (v > score) {
      score = v;
      cut = j;
    }
  }
  return [
    ...matches(a.slice(0, mid), b.slice(0, cut), ai, bi),
    ...matches(a.slice(mid), b.slice(cut), ai + mid, bi + cut),
  ];
}

export function measureLyricQuality(input: TimelineQualityInput): QualityMetric[] {
  const { doc, options } = input,
    primary: Token[] = [],
    auxiliary: Token[] = [],
    missing: QualityEvidence[] = [];
  const clock = qualitySongClock(doc, input.analysis),
    songOffset = clock.offset,
    inventory: { layerId: string; dataPath: string; text: string; role: string }[] = [];
  if (clock.status === 'ambiguous') missing.push({ reason: clock.reason! });
  for (const graphic of input.graphics) {
    try {
      const data = styleSchema.parse(extractStyleData(graphic.draft.browser?.script ?? ''));
      const graphicStart = Math.round(graphic.start * doc.fps) / doc.fps,
        graphicEnd = Math.round(graphic.end * doc.fps) / doc.fps;
      const toTime = (t: number) => t - data.timeOffset + graphicStart + songOffset;
      const active = (t: number) =>
        toTime(t) >= graphicStart + songOffset - 1e-7 && toTime(t) < graphicEnd + songOffset;
      const push = (
        raw: string,
        t: number,
        dataPath: string,
        role: string,
        shotId?: string,
        onsets?: number[],
        originalOnsets?: number[],
        compareToLyrics = role === 'lyric',
      ) => {
        inventory.push({ layerId: graphic.id, dataPath, text: raw, role });
        for (const [index, word] of normalizedWords(raw).entries()) {
          const onset = onsets?.[index] ?? t;
          if (!active(onset)) continue;
          const time = Math.ceil((toTime(onset) - songOffset) * doc.fps - 1e-7) / doc.fps + songOffset;
          const frame = Math.round((time - songOffset) * doc.fps);
          if (frame < Math.round(graphic.start * doc.fps) || frame >= Math.round(graphic.end * doc.fps)) continue;
          const si = doc.shots.findIndex(
            s => frame >= Math.round(s.start * doc.fps) && frame < Math.round(s.end * doc.fps),
          );
          const declaredOnset = toTime(originalOnsets?.[index] ?? onset),
            onsetObserved = declaredOnset >= graphicStart + songOffset - 1e-7;
          (role === 'lyric' && compareToLyrics ? primary : auxiliary).push({
            word,
            wordPart: index,
            raw,
            time,
            frame,
            declaredOnset,
            onsetObserved,
            layerId: graphic.id,
            shotId: si < 0 ? undefined : (doc.shots[si].id ?? `shot:${si}`),
            styleShotId: shotId,
            dataPath,
            role,
            compareToLyrics,
          });
        }
      };
      // Templates declare their own onsets; the product never guesses timing
      // from a style name, layer vocabulary, typography or song tempo.
      for (const cue of data.qualityTextCues)
        push(
          cue.text,
          cue.start,
          cue.dataPath,
          cue.role,
          cue.shotId,
          cue.onsets,
          cue.originalOnsets,
          cue.compareToLyrics,
        );
    } catch (error) {
      missing.push({
        layerId: graphic.id,
        time: graphic.start + songOffset,
        frame: Math.round(graphic.start * doc.fps),
        reason: `STYLE_DATA unavailable/unsupported: ${error instanceof Error ? error.message : String(error)}`,
      });
    }
  }
  primary.sort((a, b) => a.time - b.time);
  const seen = new Set<string>(),
    graphicWordsOnly = primary.length === 0;
  const actual = (graphicWordsOnly ? auxiliary.filter(t => t.compareToLyrics && t.role === 'graphic-text') : primary)
    .sort((a, b) => a.time - b.time)
    .filter(t => {
      const k = `${t.word}:${t.declaredOnset.toFixed(9)}:${t.dataPath}:${t.wordPart}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  const analysis = input.analysis as
    { transcript?: { words?: { text: string; start: number; end: number }[] } } | undefined;
  const reference =
    (Array.isArray(analysis?.transcript?.words) ? analysis.transcript.words : [])
      .filter(
        w => w && typeof w.text === 'string' && Number.isFinite(w.start) && Number.isFinite(w.end) && w.end >= w.start,
      )
      .flatMap(w => normalizedWords(w.text).map(word => ({ word, start: w.start, end: w.end, raw: w.text }))) ?? [];
  const original = input.lyrics === undefined ? undefined : normalizedWords(input.lyrics),
    differences: QualityEvidence[] = [],
    unboundGraphicPhrases = new Set<string>();
  let expected = original,
    scopeUnknown = false;
  const originalIndexes: number[] = [];
  if (original && reference.length) {
    const anchors = matches(
        original,
        reference.map(w => w.word),
      ),
      anchorMap = new Map(anchors),
      scopeEnd = songOffset + compositionDuration(doc);
    const scopeStart = actual.reduce(
      (start, t) => (t.onsetObserved ? start : Math.min(start, t.declaredOnset)),
      songOffset,
    );
    expected = original.filter((_, i) => {
      const ri = anchorMap.get(i);
      if (ri !== undefined) {
        const w = reference[ri],
          inside = w.start < scopeEnd && w.end >= scopeStart;
        if (inside) originalIndexes.push(i);
        return inside;
      }
      const before = [...anchors].reverse().find(p => p[0] < i),
        after = anchors.find(p => p[0] > i);
      // Missing ASR words are never silently dropped. Neighbour anchors locate
      // their possible range; boundary uncertainty remains explicitly unknown.
      const lo = before ? reference[before[1]].start : -Infinity,
        hi = after ? reference[after[1]].end : Infinity;
      if (hi < scopeStart || lo >= scopeEnd) return false;
      if (lo < scopeStart || hi >= scopeEnd) scopeUnknown = true;
      originalIndexes.push(i);
      return true;
    });
  } else original?.forEach((_, i) => originalIndexes.push(i));
  if (expected) {
    const pairs = matches(
        expected,
        actual.map(t => t.word),
      ),
      goodA = new Set(pairs.map(p => p[0])),
      goodB = new Set(pairs.map(p => p[1]));
    if (input.graphics.length && !missing.length)
      expected.forEach((word, i) => {
        if (!goodA.has(i)) {
          const after = pairs.find(p => p[0] > i),
            near = after ? actual[after[1]] : actual.at(-1);
          differences.push({
            word,
            expectedIndex: i,
            originalIndex: originalIndexes[i],
            time: near?.time ?? songOffset,
            frame: near?.frame ?? 0,
            shotId: near?.shotId,
            reason: 'Original lyric word missing or substituted on screen',
          });
        }
      });
    actual.forEach((t, i) => {
      if (!goodB.has(i)) differences.push({ ...t, reason: 'Extra or substituted on-screen lyric word' });
    });
    // Only explicitly lyric-bound auxiliary text participates in lyric checks.
    // Titles, credits, labels and story text otherwise remain an inventory.
    const groups = new Map<string, Token[]>();
    for (const t of auxiliary.filter(t => t.compareToLyrics)) {
      const key = `${t.layerId}:${t.dataPath}`;
      const group = groups.get(key) ?? [];
      group.push(t);
      groups.set(key, group);
    }
    for (const group of groups.values()) {
      const phrase = group.map(t => t.word),
        exact = original!.some((_, i) => phrase.every((word, j) => original![i + j] === word));
      if (exact) continue;
      if (group[0].role === 'graphic-text') unboundGraphicPhrases.add(`${group[0].layerId}:${group[0].dataPath}`);
      let best: [number, number][] = [];
      for (let i = 0; i < original!.length; i++) {
        const pair = matches(original!.slice(i, i + phrase.length), phrase);
        if (pair.length > best.length) best = pair;
      }
      const good = new Set(best.map(p => p[1]));
      group.forEach((t, i) => {
        if (!good.has(i))
          differences.push({
            ...t,
            reason: 'Graphic phrase differs from original lyric word order/content; requires editorial review',
          });
      });
    }
  }
  const text = metric(
    'lyricText',
    {
      rawLyrics: input.lyrics ?? null,
      normalizedLyrics: original ?? null,
      scopedLyrics: expected ?? null,
      originalIndexes,
      displayedWords: actual,
      additionalText: auxiliary,
      inventory,
      differenceCount: expected ? differences.length : null,
      missing,
    },
    0,
    'STYLE_DATA-declared-text/ordered-word-diff;NFKC-case-punctuation-normalized;analysis-bounded-song-scope',
    differences,
    !expected
      ? 'Missing approved lyrics'
      : missing.length || !input.graphics.length
        ? 'Missing/unsupported graphic text data; this is not OCR verification'
        : scopeUnknown
          ? 'Unmatched original words straddle the render boundary; scope requires review'
          : undefined,
  );
  const timingDiff: QualityEvidence[] = [],
    timingMissing: QualityEvidence[] = [],
    timed: unknown[] = [];
  const timingReference = reference.filter(
    w => w.start >= songOffset && w.start < songOffset + compositionDuration(doc),
  );
  let cursor = 0;
  const timingTokens = [
    ...actual,
    ...(graphicWordsOnly ? [] : auxiliary.filter(t => t.compareToLyrics && t.role === 'graphic-text')),
  ].sort((a, b) => a.time - b.time);
  for (const t of timingTokens) {
    if (!t.onsetObserved) {
      timingMissing.push({
        ...t,
        reason: 'Word already visible at cropped layer start; onset outside this render cannot be measured',
      });
      continue;
    }
    if (unboundGraphicPhrases.has(`${t.layerId}:${t.dataPath}`)) {
      timingMissing.push({
        ...t,
        reason:
          'Graphic phrase differs from original lyrics; no inferred binding to a coincidental analyzed word/number',
      });
      continue;
    }
    // Primary words align monotonically. Graphic echoes use the closest
    // matching occurrence in song time without stealing primary word matches.
    const candidates = timingReference
      .map((w, i) => ({ ...w, i }))
      .filter(w => w.word === t.word && (t.role !== 'lyric' || w.i >= cursor));
    const w = candidates.sort((a, b) => Math.abs(a.start - t.time) - Math.abs(b.start - t.time))[0];
    if (!w) {
      timingMissing.push({
        ...t,
        reason:
          "No ordered matching analyzed word onset in this render's song range (possible ASR substitution); no jump to another chorus",
      });
      continue;
    }
    if (t.role === 'lyric') cursor = w.i + 1;
    if (clock.status === 'ambiguous') {
      timingMissing.push({ ...t, reason: clock.reason! });
      continue;
    }
    const errorFrames = Math.abs(t.time - w.start) * doc.fps,
      row = { ...t, expected: w.start, errorFrames };
    timed.push(row);
    if (options.thresholds.lyricFrames !== undefined && errorFrames > options.thresholds.lyricFrames + 1e-7)
      timingDiff.push({ ...row, reason: 'On-screen declared onset outside lyric timing tolerance' });
  }
  return [
    text,
    metric(
      'lyricTiming',
      {
        words: timed,
        missing: timingMissing,
        coverage: { measuredWords: timed.length, requiredWords: timingTokens.length },
      },
      { frames: options.thresholds.lyricFrames },
      'template-declared-word-onset-vs-analyzed-word-time/output-frame-quantized',
      timingDiff,
      options.thresholds.lyricFrames === undefined
        ? 'Missing lyric timing tolerance'
        : missing.length || timingMissing.length || !actual.length || !reference.length
          ? 'Incomplete word timing evidence; declared template cues are not visual onset detection'
          : undefined,
    ),
  ];
}
