import type { CompositionDocument } from '../../../../packages/shared/media/composition/document';
import { compositionDuration } from '../../../../packages/shared/media/composition/document';
import type { CodeDraft } from '../../../../packages/shared/media/code-draft';
import type { QualityMetric, QualityEvidence, QualityOptions } from '../../../../packages/shared/media/quality-report';
import { sourceMap } from './composition-effects';
import { interpolate } from './composition-pixels';
import { measureLyricQuality } from '../media/quality-lyrics';
import { readVisualLipSync } from '../media/quality-lip-sync';
import { measureLipClosures } from '../media/quality-lip-closures';
import { qualitySongClock } from '../media/quality-clock';
import { qualitySectionSchema } from '../../../../packages/shared/media/quality-report';

export type SourceMedia = { duration: number; fps?: number; frames?: number; sha256?: string; reason?: string };
export type GraphicInput = { id: string; start: number; end: number; draft: CodeDraft };
export type AlignmentInput = { shotId: string; data: unknown; songShiftSeconds?: number };
export type TimelineQualityInput = {
  doc: CompositionDocument;
  options: QualityOptions;
  lyrics?: string;
  analysis?: unknown;
  graphics: GraphicInput[];
  alignments?: AlignmentInput[];
  sourceMedia: Record<string, SourceMedia>;
};
export const metric = (
  id: string,
  value: unknown,
  threshold: unknown,
  method: string,
  violations: QualityEvidence[] = [],
  unknown?: string,
): QualityMetric => ({
  id,
  value,
  threshold,
  method,
  violations,
  status: violations.length ? 'fail' : unknown ? 'unknown' : 'pass',
  ...(unknown ? { reason: unknown } : {}),
});
export const shotId = (doc: CompositionDocument, index: number) => doc.shots[index].id ?? `shot:${index}`;

/** Read only a JSON literal. Authored JavaScript is never evaluated in Electron main. */
export function extractStyleData(script: string): Record<string, unknown> {
  // Generated templates place their data first. Searching arbitrary JS would
  // accept assignments inside comments/strings as if they were real evidence.
  const match = /^\s*(?:window\.)?STYLE_DATA\s*=\s*/.exec(script);
  if (!match || script[match.index + match[0].length] !== '{') throw Error('STYLE_DATA must be a JSON object literal');
  const begin = match.index + match[0].length;
  let depth = 0,
    quoted = false,
    escape = false;
  for (let i = begin; i < script.length; i++) {
    const c = script[i];
    if (quoted) {
      if (escape) escape = false;
      else if (c === '\\') escape = true;
      else if (c === '"') quoted = false;
      continue;
    }
    if (c === '"') quoted = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) {
      const after = script.slice(i + 1).trimStart();
      if (after && !after.startsWith(';')) throw Error('STYLE_DATA expression is not a JSON literal assignment');
      return JSON.parse(script.slice(begin, i + 1));
    }
  }
  throw Error('Unterminated STYLE_DATA JSON');
}

function grid(input: TimelineQualityInput): QualityMetric {
  const { doc, options } = input,
    tempo = options.tempo ?? doc.quality?.tempo,
    clock = qualitySongClock(doc, input.analysis);
  if (!tempo)
    return metric(
      'cutGrid',
      null,
      { frames: options.thresholds.cutFrames },
      'confirmed-tempo-grid',
      [],
      'Missing confirmed BPM/downbeat; detected beats are not substituted',
    );
  const values = doc.shots.slice(1).map((s, i) => {
    const frame = Math.round(s.start * doc.fps),
      time = frame / doc.fps + clock.offset;
    const rate = tempo.bpm * (tempo.subdivision ?? 1);
    const expected = tempo.downbeat + (Math.round(((time - tempo.downbeat) * rate) / 60) * 60) / rate;
    return { shotId: shotId(doc, i + 1), frame, time, expected, errorFrames: Math.abs(time - expected) * doc.fps };
  });
  return metric(
    'cutGrid',
    { tempo, cuts: values, maxFrames: values.reduce((max, v) => Math.max(max, v.errorFrames), 0) },
    { frames: options.thresholds.cutFrames },
    'confirmed-tempo-grid/output-rounded-boundaries',
    clock.status === 'ambiguous'
      ? []
      : values
          .filter(
            v => options.thresholds.cutFrames !== undefined && v.errorFrames > options.thresholds.cutFrames + 1e-7,
          )
          .map(v => ({ ...v, reason: 'Cut outside confirmed tempo grid tolerance' })),
    options.thresholds.cutFrames === undefined
      ? 'Missing cut-grid tolerance'
      : clock.status === 'ambiguous'
        ? clock.reason
        : values.some(v => !Number.isFinite(v.errorFrames))
          ? 'Tempo grid is not numerically representable'
          : undefined,
  );
}

function pacing(input: TimelineQualityInput): QualityMetric {
  const { doc, options } = input,
    analysis = input.analysis as { sections?: QualityOptions['sections'] } | undefined;
  const parsedSections = qualitySectionSchema.array().safeParse(analysis?.sections);
  const sections =
    options.sections ?? doc.quality?.sections ?? (parsedSections.success ? parsedSections.data : undefined);
  if (!sections?.length || !options.pacing?.length)
    return metric(
      'pacing',
      null,
      options.pacing ?? null,
      'whole-shot-duration-by-section-start',
      [],
      'Missing sections or style pacing table',
    );
  const clock = qualitySongClock(doc, input.analysis);
  if (clock.status === 'ambiguous')
    return metric('pacing', null, options.pacing, 'whole-shot-duration-by-section-start', [], clock.reason);
  const start = clock.offset,
    end = start + compositionDuration(doc),
    violations: QualityEvidence[] = [];
  let incomplete = false;
  const values = sections
    .filter(s => s.end > start && s.start < end)
    .map(section => {
      const rule = options.pacing!.find(r => r.section.toLowerCase() === section.name.toLowerCase());
      const shots = doc.shots.map((s, i) => ({
        ...s,
        id: shotId(doc, i),
        start: Math.round(s.start * doc.fps) / doc.fps + start,
        end: Math.round(s.end * doc.fps) / doc.fps + start,
      }));
      const owned = shots.filter(s => s.start >= section.start && s.start < section.end),
        lengths = owned.map(s => s.end - s.start);
      const intersect = shots.filter(s => s.start < section.end && s.end > section.start);
      const clippedSeconds = intersect.reduce(
        (sum, s) => sum + Math.max(0, Math.min(s.end, section.end) - Math.max(s.start, section.start)),
        0,
      );
      const mean = lengths.length ? lengths.reduce((a, b) => a + b, 0) / lengths.length : null;
      const bands = rule?.bands ?? [],
        counts = bands.map((lower, i) => lengths.filter(n => n >= lower && n < (bands[i + 1] ?? Infinity)).length);
      const partial = section.start < start - 1e-7 || section.end > end + 1e-7;
      const row = {
        section: section.name,
        start: section.start,
        end: section.end,
        partial,
        mean,
        shotCount: owned.length,
        lengths,
        bands,
        counts,
        occupiedBands: counts.filter(n => n > 0).length,
        intersectingShots: intersect.length,
        clippedAverage: intersect.length ? clippedSeconds / intersect.length : null,
      };
      if (!rule || partial || mean === null) incomplete = true;
      else {
        if (Math.abs(mean - rule.averageSeconds) > rule.averageSeconds * rule.tolerance + 1e-7)
          violations.push({
            time: section.start,
            frame: Math.round((section.start - start) * doc.fps),
            reason: 'Section average outside style pacing range',
            ...row,
            expected: rule.averageSeconds,
          });
        if (section.end - section.start >= rule.minSectionSeconds && rule.minBands && row.occupiedBands < rule.minBands)
          violations.push({
            time: section.start,
            frame: Math.round((section.start - start) * doc.fps),
            reason: 'Insufficient shot-length bands',
            ...row,
            expectedBands: rule.minBands,
          });
      }
      return row;
    });
  return metric(
    'pacing',
    values,
    options.pacing,
    'whole-shot-duration-by-section-start;clipped-overlap-average-also-reported',
    violations,
    incomplete || !values.length
      ? 'Some sections are cropped, empty or missing a matching pacing row; partial sections cannot pass'
      : undefined,
  );
}

function sourceChecks(input: TimelineQualityInput): QualityMetric[] {
  const songOffset = qualitySongClock(input.doc, input.analysis).offset;
  const { doc, sourceMedia } = input,
    holds: QualityEvidence[] = [],
    missing: QualityEvidence[] = [],
    ranges: {
      shotId: string;
      assetId: string;
      key: string;
      start: number;
      end: number;
      sourceStart: number;
      sourceEnd: number;
    }[] = [];
  for (const [i, shot] of doc.shots.entries()) {
    const meta = sourceMedia[shot.assetId],
      id = shotId(doc, i),
      map = sourceMap(doc, shot),
      first = Math.round(shot.start * doc.fps),
      last = Math.round(shot.end * doc.fps);
    let heldFrames = 0,
      heldStart: number | undefined,
      min = Infinity,
      max = -Infinity,
      previousSource: number | undefined,
      minFrame = Infinity,
      maxFrame = -Infinity;
    for (let f = first; f < last; f++) {
      const s = interpolate(map, f / doc.fps - shot.start + (shot.offset ?? 0));
      min = Math.min(min, s);
      max = Math.max(max, s);
      if (meta?.fps && meta.frames !== undefined) {
        const requested = Math.floor(s * meta.fps + 1e-4),
          actual = Math.max(0, Math.min(meta.frames - 1, requested));
        minFrame = Math.min(minFrame, actual);
        maxFrame = Math.max(maxFrame, actual);
        if (
          requested >= meta.frames ||
          (actual === meta.frames - 1 && previousSource !== undefined && Math.abs(s - previousSource) < 1e-9)
        ) {
          heldFrames++;
          heldStart ??= f;
        }
      }
      previousSource = s;
    }
    const end = interpolate(map, last / doc.fps - shot.start + (shot.offset ?? 0));
    min = Math.min(min, end);
    max = Math.max(max, end);
    if (!meta?.fps || meta.frames === undefined)
      missing.push({
        shotId: id,
        frame: first,
        time: first / doc.fps + songOffset,
        reason: meta?.reason ?? 'Missing source frame count/fps; EOF hold cannot be certified',
      });
    if (heldFrames)
      holds.push({
        shotId: id,
        assetId: shot.assetId,
        frame: heldStart!,
        time: heldStart! / doc.fps + songOffset,
        heldFrames,
        sourceDuration: meta.duration,
        requestedSourceEnd: max,
        reason: 'Last source frame held (source exhaustion or explicit flat source map)',
      });
    ranges.push({
      shotId: id,
      assetId: shot.assetId,
      key: meta?.sha256 ?? shot.assetId,
      start: first / doc.fps,
      end: last / doc.fps,
      sourceStart: meta?.fps && Number.isFinite(minFrame) ? minFrame / meta.fps : min,
      sourceEnd: meta?.fps && Number.isFinite(maxFrame) ? (maxFrame + 1) / meta.fps : max,
    });
  }
  const repeats: QualityEvidence[] = [];
  for (let i = 0; i < ranges.length; i++)
    for (let j = 0; j < i; j++) {
      const a = ranges[j],
        b = ranges[i];
      if (a.key !== b.key) continue;
      const sourceStart = Math.max(a.sourceStart, b.sourceStart),
        sourceEnd = Math.min(a.sourceEnd, b.sourceEnd);
      if (sourceEnd <= sourceStart + 1e-7) continue;
      repeats.push({
        shotId: b.shotId,
        previousShotId: a.shotId,
        assetId: b.assetId,
        previousAssetId: a.assetId,
        time: b.start + songOffset,
        frame: Math.round(b.start * doc.fps),
        sourceStart,
        sourceEnd,
        gapSeconds: b.start - a.end,
        reason: 'Repeated source interval; Agent/user must supply editorial reason',
        editorialReason: null,
      });
    }
  return [
    metric(
      'reuse',
      {
        repeats,
        sourceRanges: ranges,
        identityCoverage: 'Same asset and exact byte hash; transcoded or visually similar sources are not deduplicated',
      },
      'Inventory only; editorial reasons required, no automatic aesthetic verdict',
      'asset-byte-hash/decoded-source-frame-interval-intersection',
      [],
      repeats.length
        ? 'Repeated intervals require editorial review'
        : ranges.some(r => !sourceMedia[r.assetId]?.sha256)
          ? 'Cross-asset duplicate detection incomplete without content hashes'
          : undefined,
    ),
    metric(
      'heldFrames',
      { total: holds.reduce((sum, h) => sum + Number(h.heldFrames), 0), shots: holds, missing },
      input.options.thresholds.maxHeldFrames ?? null,
      'output-frame-source-map-vs-decoded-source-frame-count',
      input.options.thresholds.maxHeldFrames !== undefined &&
        holds.reduce((sum, h) => sum + Number(h.heldFrames), 0) > input.options.thresholds.maxHeldFrames
        ? holds
        : [],
      input.options.thresholds.maxHeldFrames === undefined
        ? 'Inventory only; no held-frame allowance supplied'
        : missing.length
          ? 'Missing source metadata'
          : undefined,
    ),
  ];
}

function lipSync(input: TimelineQualityInput): QualityMetric[] {
  const songOffset = qualitySongClock(input.doc, input.analysis).offset;
  const { doc, options } = input,
    errors: QualityEvidence[] = [],
    missing: QualityEvidence[] = [],
    values: unknown[] = [],
    visual: unknown[] = [];
  let sungFrames = 0,
    measuredFrames = 0;
  for (const [i, shot] of doc.shots.entries()) {
    const id = shotId(doc, i),
      evidence = input.alignments?.find(a => a.shotId === id);
    if (!shot.sung && !shot.alignment && !evidence) continue;
    const first = Math.round(shot.start * doc.fps),
      last = Math.round(shot.end * doc.fps);
    sungFrames += last - first;
    const data = evidence?.data as
      | {
          source?: { assetId?: string };
          alignment?: {
            offsetSeconds?: number;
            confidence?: number;
            status?: string;
            ambiguous?: boolean;
            resolutionSeconds?: number;
            reference?: { assetId?: string };
          };
          lipSync?: unknown;
        }
      | undefined;
    const a = data?.alignment;
    visual.push({ shotId: id, ...readVisualLipSync(data) });
    const referenceAudio = a?.reference?.assetId
      ? doc.audio.filter(
          audio => audio.assetId === a.reference!.assetId && (audio.gain ?? 1) > 0 && audio.start <= shot.start,
        )
      : [];
    if (
      !a ||
      !Number.isFinite(a.offsetSeconds) ||
      a.status !== 'matched' ||
      !Number.isFinite(a.confidence) ||
      (a.confidence ?? 0) < (options.thresholds.alignmentConfidence ?? 0) ||
      a.ambiguous ||
      data?.source?.assetId !== shot.assetId ||
      referenceAudio.length !== 1 ||
      a.confidence! < 0 ||
      a.confidence! > 1 ||
      !Number.isFinite(a.resolutionSeconds) ||
      a.resolutionSeconds! <= 0 ||
      a.resolutionSeconds! * doc.fps > (options.thresholds.lipSyncFrames ?? Infinity)
    ) {
      missing.push({
        shotId: id,
        frame: first,
        time: first / doc.fps + songOffset,
        alignment: a ?? null,
        reason:
          'Missing/ambiguous/low-confidence alignment, mismatched source/reference song, or insufficient measurement resolution',
      });
      continue;
    }
    const audio = referenceAudio[0];
    const map = sourceMap(doc, shot),
      residuals: number[] = [];
    let worst: QualityEvidence | undefined;
    for (let f = first; f < last; f++) {
      const sourceTime = interpolate(map, f / doc.fps - shot.start + (shot.offset ?? 0)),
        time = f / doc.fps + songOffset;
      const actualSongTime = (audio.srcIn ?? 0) + f / doc.fps - audio.start;
      const expected = sourceTime + a.offsetSeconds! + (evidence?.songShiftSeconds ?? 0),
        errorFrames = Math.abs(actualSongTime - expected) * doc.fps;
      residuals.push(errorFrames);
      if (!worst || errorFrames > Number(worst.errorFrames))
        worst = {
          shotId: id,
          frame: f,
          time,
          actualSongTime,
          sourceTime,
          expected,
          errorFrames,
          reason: 'Sung source placement exceeds tolerance',
        };
    }
    measuredFrames += residuals.length;
    residuals.sort((a, b) => a - b);
    values.push({
      shotId: id,
      frames: residuals.length,
      maxFrames: residuals.at(-1) ?? null,
      p95Frames: residuals[Math.max(0, Math.ceil(residuals.length * 0.95) - 1)] ?? null,
      confidence: a.confidence,
    });
    if (
      worst &&
      options.thresholds.lipSyncFrames !== undefined &&
      Number(worst.errorFrames) > options.thresholds.lipSyncFrames + 1e-7
    )
      errors.push(worst);
  }
  const value = { shots: values, coverage: { measuredFrames, requiredFrames: sungFrames }, missing };
  return [
    metric(
      'lipSyncPlacement',
      value,
      { frames: options.thresholds.lipSyncFrames, confidence: options.thresholds.alignmentConfidence },
      'audio-alignment-with-entire-output-frame-source-map',
      errors,
      options.thresholds.lipSyncFrames === undefined || options.thresholds.alignmentConfidence === undefined
        ? 'Missing alignment tolerance/confidence threshold'
        : !sungFrames
          ? 'No sung/alignment annotations; mouth coverage is not established'
          : missing.length
            ? 'Incomplete audio alignment coverage'
            : undefined,
    ),
    metric(
      'lipSync',
      { ...value, visualAdapter: 'u28/vision-aperture-vocal-envelope-v1', visual, certifiedFrames: 0 },
      { frames: options.thresholds.lipSyncFrames },
      'visual-mouth-sync-required',
      [],
      'Visual lip-sync measurements unavailable, unsupported or indeterminate/uncalibrated; audio placement is not visual mouth synchrony',
    ),
  ];
}

export function measureTimelineQuality(input: TimelineQualityInput): QualityMetric[] {
  validateQualityFrameGrid(input.doc);
  return [
    ...measureLyricQuality(input),
    ...lipSync(input),
    measureLipClosures(input),
    grid(input),
    pacing(input),
    ...sourceChecks(input),
  ];
}

export function validateQualityFrameGrid(doc: CompositionDocument) {
  const frames = Math.round(compositionDuration(doc) * doc.fps);
  if (
    !Number.isSafeInteger(frames) ||
    frames <= 0 ||
    doc.shots.some(
      s => !Number.isSafeInteger(Math.round(s.start * doc.fps)) || !Number.isSafeInteger(Math.round(s.end * doc.fps)),
    )
  )
    throw Error('Quality output frame grid must contain a positive, safely representable integer frame count');
}

export type Bounds = { left: number; top: number; right: number; bottom: number };
export function alphaBounds(rgba: Uint8Array, width: number, height: number): Bounds | null {
  if (rgba.length !== width * height * 4) throw Error('Invalid RGBA frame dimensions');
  let left = width,
    top = height,
    right = 0,
    bottom = 0;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++)
      if (rgba[(y * width + x) * 4 + 3] > 0) {
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x + 1);
        bottom = Math.max(bottom, y + 1);
      }
  return right ? { left, top, right, bottom } : null;
}
export type SafeSample = {
  time: number;
  frame: number;
  layerId: string;
  bounds: Bounds | null;
  width: number;
  height: number;
  shotId?: string;
  role?: 'content' | 'fullFrame';
  roles?: string[];
  padding?: number;
  overscanClipped?: boolean;
};
export function evaluateSafeArea(
  samples: SafeSample[],
  margin: Bounds | undefined,
  width: number,
  height: number,
  missing: QualityEvidence[] = [],
  warnings: QualityEvidence[] = [],
): QualityMetric {
  const violations: QualityEvidence[] = [];
  if (margin)
    for (const sample of samples) {
      if (!sample.bounds) continue;
      const b = sample.bounds,
        pad = sample.padding ?? 0,
        bounds = {
          left: ((b.left - pad) * width) / sample.width,
          top: ((b.top - pad) * height) / sample.height,
          right: ((b.right - pad) * width) / sample.width,
          bottom: ((b.bottom - pad) * height) / sample.height,
        };
      const m = sample.role === 'fullFrame' ? { left: 0, top: 0, right: 0, bottom: 0 } : margin;
      if (
        bounds.left < m.left ||
        bounds.top < m.top ||
        bounds.right > width - m.right ||
        bounds.bottom > height - m.bottom
      )
        violations.push({
          ...sample,
          bounds,
          appliedMargins: m,
          reason:
            sample.role === 'fullFrame'
              ? 'Full-frame graphic ink cropped by output frame (including stroke/scale)'
              : 'Rendered content alpha pixels outside safe area',
        });
      if (sample.overscanClipped)
        missing.push({
          layerId: sample.layerId,
          frame: sample.frame,
          time: sample.time,
          reason: 'Ink reaches overscan boundary; complete ink extent unknown',
        });
    }
  return metric(
    'textSafeArea',
    {
      samples,
      missing,
      warnings,
      coverage:
        'cue/cut/animation keyframes; full-frame templates sampled every output frame for scale peaks; not arbitrary-script proof',
    },
    { content: margin ?? null, fullFrame: { left: 0, top: 0, right: 0, bottom: 0 } },
    'role-separated/padded-dual-background-alpha-bounds',
    violations,
    !margin
      ? 'Missing style safe margins'
      : missing.length || !samples.length
        ? 'Missing rendered role evidence'
        : undefined,
  );
}
