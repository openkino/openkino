import { z } from 'zod';
const n = z.number().finite(), unit = n.min(0).max(1);
/** Measurement heuristics, not delivery/style acceptance. Persist resolved
 * parameters with evidence so callers can reproduce or tune the analysis. */
export const wordAlignmentOptionsSchema = z.object({
  skipLeadingWords: n.int().nonnegative().default(0),
  windowPaddingSeconds: n.nonnegative().default(.75),
  minMatchedWords: n.int().min(2).default(2),
  distinctOffsetSeconds: n.nonnegative().default(.5),
  competingScoreRatio: unit.default(.85), minScore: unit.default(.35),
  maxDeviationSeconds: n.nonnegative().default(.1),
  consistencySeconds: n.nonnegative().default(.1),
  ambiguousConfidenceScale: unit.default(.4), disagreementConfidenceCap: unit.default(.25),
}).strict();
export type WordAlignmentOptions = z.input<typeof wordAlignmentOptionsSchema>;
export const lyricAlignmentOptionsSchema = z.object({
  maxEditRatio: unit.default(.5), insertionCost: n.positive().default(.5),
}).strict();
export type LyricAlignmentOptions = z.input<typeof lyricAlignmentOptionsSchema>;
export const spectralAlignmentOptionsSchema = z.object({
  minDurationSeconds: n.nonnegative().default(.5), minEnergy: n.nonnegative().default(1e-10),
  minOverlap: n.positive().max(1).default(.8), peakScore: unit.default(.15), minScore: unit.default(.25),
  distinctOffsetSeconds: n.nonnegative().default(.5), confidenceSeparation: n.positive().default(.15),
  ambiguousSeparation: unit.default(.05),
}).strict();
export type SpectralAlignmentOptions = z.input<typeof spectralAlignmentOptionsSchema>;
export const beatAnalysisOptionsSchema = z.object({
  minBpm: n.positive().default(60), maxBpm: n.positive().default(200),
  beatsPerBar: n.int().positive().default(4),
  resolveOctaveAmbiguity: z.boolean().default(true),
}).strict().refine(p => p.maxBpm >= p.minBpm, 'maxBpm must be >= minBpm');
export type BeatAnalysisOptions = z.input<typeof beatAnalysisOptionsSchema>;
export const lipSyncThresholdsSchema = z.object({
  minSamples: n.int().min(2).default(15), minCoverage: unit.default(.6),
  minDynamicRange: n.positive().default(.003), minCorrelation: unit.default(.25),
  minPeakSeparation: unit.default(.1), maxUncertaintyFrames: n.nonnegative().default(2),
  faceConfidence: unit.default(.5), landmarkConfidence: unit.default(.3),
  minMouthWidthPixels: n.positive().default(8), maxYaw: n.positive().default(.8),
  minCorrelationSamples: n.int().min(2).default(8), minCorrelationCoverage: unit.default(.6),
  frameIntervalTolerance: n.nonnegative().default(.1), maxTrackingGapSeconds: n.nonnegative().default(.2),
  competingFaceAreaRatio: unit.default(.6), maxTrackingDistance: n.nonnegative().default(.15),
  dynamicRangeQuantile: n.min(0).lt(.5).default(.1), competingLagFrames: n.nonnegative().default(2),
  supportScoreDrop: unit.default(.05), confidenceSeparation: n.positive().default(.2),
  confidenceUncertaintyFrames: n.positive().default(3),
}).strict();
