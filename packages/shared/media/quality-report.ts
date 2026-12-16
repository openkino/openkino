import { z } from 'zod';

const finite = z.number().finite(),
  positive = finite.positive(),
  nonnegative = finite.nonnegative();
export const qualityNodeTarget = z
  .object({ nodeId: z.string().min(1), expectedVersion: z.string().regex(/^[a-f0-9]{64}$/) })
  .strict();
export const qualitySectionSchema = z
  .object({ name: z.string().min(1), start: nonnegative, end: positive })
  .strict()
  .refine(s => s.end > s.start);
export const qualityTempoSchema = z
  .object({
    bpm: positive,
    downbeat: finite,
    subdivision: positive
      .optional()
      .describe('Grid divisions per beat, default 1; e.g. 2 for half-beat cuts. Caller/style chooses the grid.'),
  })
  .strict();
export const qualityAlignmentSchema = z
  .object({
    ...qualityNodeTarget.shape,
    songShiftSeconds: finite
      .optional()
      .describe('Explicit shift for a repeated chorus: measured reference time + this shift = target song time.'),
  })
  .strict();
export const qualityReportFields = {
  render: z
    .object({ ...qualityNodeTarget.shape, assetId: z.string().min(1) })
    .strict()
    .describe(
      'Persisted final video bound to this node. Asset must be its current displayed asset. No rendering or paid calls occur.',
    ),
  lyrics: z
    .union([z.string(), qualityNodeTarget])
    .optional()
    .describe(
      "Approved verbatim original lyrics or a versioned text node. Full-song text is scoped by songAnalysis word anchors; without analysis supply this render's range. Already-visible carried text is retained but its cropped onset stays unknown. STYLE_DATA is compared word by word; typography case/punctuation normalized, raw strings retained.",
    ),
  songAnalysis: qualityNodeTarget
    .optional()
    .describe(
      'Persisted analyze_audio JSON with transcript.words in song seconds and optional sections. Detected beats are NEVER used as the cut grid.',
    ),
  alignments: z
    .array(z.object({ shotId: z.string().min(1), ...qualityAlignmentSchema.shape }).strict())
    .optional()
    .describe(
      'Versioned analyze_audio JSON per sung shot: audio alignment and/or visual lipSync with accepted curves + native inner-lip contours/PTS. Source assetId must match the shot. Audio reference time = source time + offsetSeconds + songShiftSeconds; may instead use shot.alignment. Missing/ambiguous/low-confidence audio stays unknown. lipClosures independently tests relative aperture at ORIGINAL p/b/m onsets; correlation lag/status is not used to invent closure or visual synchrony.',
    ),
  tempo: qualityTempoSchema
    .optional()
    .describe(
      'Confirmed generator/song BPM and downbeat in SONG seconds, not detected beats; overrides composition.quality.tempo.',
    ),
  sections: z
    .array(qualitySectionSchema)
    .optional()
    .describe('Section boundaries in SONG seconds; fallback composition.quality.sections, then songAnalysis.sections.'),
  pacing: z
    .array(
      z
        .object({
          section: z.string().min(1),
          averageSeconds: positive,
          tolerance: nonnegative,
          bands: z
            .array(nonnegative)
            .optional()
            .describe('Caller-supplied increasing shot-length band edges in seconds.'),
          minBands: positive.int().optional(),
          minSectionSeconds: nonnegative.default(0),
        })
        .strict(),
    )
    .optional()
    .describe(
      'Style-owned pacing table. Whole shot durations grouped by shot start; boundary-clipped sections are unknown, with separate overlap/clipped statistics. No global aesthetic limits.',
    ),
  thresholds: z
    .object({
      lyricFrames: nonnegative.optional(),
      lipSyncFrames: nonnegative.optional(),
      cutFrames: nonnegative.optional(),
      maxHeldFrames: nonnegative
        .int()
        .optional()
        .describe(
          'Allowed total EOF/flat-source-map held frames; omitted means inventory only, so authored freeze frames are not automatically rejected.',
        ),
      lipClosures: z
        .object({
          windowFrames: nonnegative.int(),
          quantile: finite.min(0).max(0.5),
          minShotSamples: positive.int(),
          minDynamicRange: positive,
        })
        .strict()
        .optional()
        .describe(
          'p/b/m ORIGINAL lyric word onsets, ±windowFrames on output grid. Closed iff minimum usable inner-lip aperture <= supplied shot quantile. Minimum sample count and dynamic range are caller-supplied; incomplete window/flat or missing Vision evidence stays unknown. Relative closure only, not phoneme-sync certification.',
        ),
      alignmentConfidence: finite.min(0).max(1).optional(),
      lufs: finite.optional(),
      lufsTolerance: nonnegative.optional(),
      truePeakDbtp: finite.optional(),
      lra: z.object({ min: nonnegative, max: nonnegative }).strict().optional(),
      safeArea: z
        .object({ left: nonnegative, top: nonnegative, right: nonnegative, bottom: nonnegative })
        .strict()
        .optional()
        .describe(
          'Output-pixel margins for content. Explicit data-quality-role=fullFrame uses full-frame bounds including stroke/scale peaks. Decoration excluded. Unmarked content measured conservatively and warned; padded alpha captures detect clipping.',
        ),
      encoding: z
        .object({
          codec: z.string().optional(),
          width: positive.int().optional(),
          height: positive.int().optional(),
          fps: positive.optional(),
          minBitrate: positive.optional(),
          bt709: z.boolean().optional(),
        })
        .strict()
        .optional(),
    })
    .strict()
    .default({}),
};
export const qualityReportOptionsSchema = z
  .object(qualityReportFields)
  .strict()
  .superRefine((v, ctx) => {
    for (const [i, row] of (v.pacing ?? []).entries())
      if (row.bands?.some((b, j) => j > 0 && b <= row.bands![j - 1]))
        ctx.addIssue({ code: 'custom', path: ['pacing', i, 'bands'], message: 'Band edges must increase' });
    if ((v.thresholds.lufs === undefined) !== (v.thresholds.lufsTolerance === undefined))
      ctx.addIssue({ code: 'custom', path: ['thresholds', 'lufs'], message: 'Supply lufs and lufsTolerance together' });
    for (const [i, row] of (v.pacing ?? []).entries())
      if (row.minBands && !row.bands?.length)
        ctx.addIssue({
          code: 'custom',
          path: ['pacing', i, 'bands'],
          message: 'minBands requires explicit band edges',
        });
    if (v.thresholds.lra && v.thresholds.lra.max < v.thresholds.lra.min)
      ctx.addIssue({ code: 'custom', path: ['thresholds', 'lra'], message: 'Invalid LRA range' });
  });
export type QualityOptions = z.infer<typeof qualityReportOptionsSchema>;
export type QualityEvidence = {
  time?: number;
  frame?: number;
  shotId?: string;
  word?: string;
  layerId?: string;
  reason: string;
  [key: string]: unknown;
};
export type QualityMetric = {
  id: string;
  value: unknown;
  threshold: unknown;
  status: 'pass' | 'fail' | 'unknown';
  method: string;
  violations: QualityEvidence[];
  reason?: string;
};
const hash = z.string().regex(/^[a-f0-9]{64}$/);
export const qualityBindingSchema = z
  .object({
    compositionNodeId: z.string().min(1),
    compositionHash: hash,
    renderNodeId: z.string().min(1),
    renderAssetId: z.string().min(1),
    renderHash: hash,
    dependencies: z.array(z.object({ nodeId: z.string().min(1), version: hash }).strict()),
    assets: z.array(
      z.object({ assetId: z.string().min(1), metadataHash: hash, sha256: hash, fileStamp: z.string().min(1) }).strict(),
    ),
  })
  .strict();
export type QualityBinding = z.infer<typeof qualityBindingSchema>;
export type QualityReport = {
  kind: 'openkino-quality-report';
  schemaVersion: 1;
  createdAt: string;
  binding: QualityBinding;
  inputManifestHash: string;
  parameters: QualityOptions;
  measurement: { engine: 'quality-report-v1'; ffmpegVersion: string };
  scope: {
    songStart: number;
    songEnd: number;
    fps: number;
    frames: number;
    compositionTimeOffset: number;
    clock: { offset: number; status: string; source: string; reason?: string };
  };
  metrics: QualityMetric[];
  verdict: 'fail' | 'needs_review' | 'machine_checks_passed';
  visualReview: 'pending';
  humanComparableToReference: 'pending';
};
