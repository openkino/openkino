import { z } from 'zod';
import {
  lyricAlignmentOptionsSchema,
  wordAlignmentOptionsSchema,
  spectralAlignmentOptionsSchema,
  lipSyncThresholdsSchema,
  beatAnalysisOptionsSchema,
} from '../media/media-analysis/options';
import { FAVORITE_TITLE_MAX_LENGTH } from './favorite-title';
import { imageBatchEditSchema } from '../media/image-batch';
import { qualityReportFields, qualityReportOptionsSchema } from '../media/quality-report';
import { compositionRenderFields } from '../media/composition/render';
import { hitOptionsSchema } from '../media/media-analysis/hit-options';
import { subjectOptionsSchema } from '../media/subject-analysis';

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/);
export const stepNodeTarget = z.object({ nodeId: id, expectedVersion: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
const target = z.union([
  stepNodeTarget,
  z.object({ input: z.literal(true) }).strict(),
  z.object({ fromStep: id, output: z.literal('node'), index: z.literal(0) }).strict(),
]);
const title = z
  .string()
  .max(FAVORITE_TITLE_MAX_LENGTH)
  .refine(value => !value.includes('\0'), '名称包含无效字符');
const alignmentNear = z
  .object({ start: z.number().finite(), radius: z.number().finite().nonnegative() })
  .strict()
  .describe(
    'Expected reference/song time of SOURCE TIME ZERO in seconds, plus search radius. Derive from generation audio window/edit plan; not the current trimmed shot start. Search offsets only within start±radius. Omit for global search (all distinct repeated-phrase candidates retained; ambiguous means no unique placement). A prior restricts location, not accuracy.',
  );
const alignmentWord = z
  .object({ text: z.string().min(1), start: z.number().finite().nonnegative(), end: z.number().finite().nonnegative() })
  .strict()
  .refine(w => w.end >= w.start, '词时间结束早于开始');
const alignmentTarget = stepNodeTarget
  .extend({
    wordAlignment: wordAlignmentOptionsSchema.optional(),
    spectralAlignment: spectralAlignmentOptionsSchema.optional(),
    near: alignmentNear.optional(),
    words: z
      .array(alignmentWord)
      .min(2)
      .refine(words => words.every((w, i) => i === 0 || w.start >= words[i - 1].start), '参考词时间必须按序')
      .optional()
      .describe(
        'Optional already lyric-aligned reference/song words, in full-reference SECONDS and chronological order. Prefer measured/known lyric timings over new ASR; do not invent timestamps. Otherwise saved platform lyric times take precedence over bundled local ASR. Word sequence matching strips non-letters and takes median(reference-source). wordAlignment configures sequence evidence and optional skipLeadingWords; default keeps all words.',
      ),
  })
  .strict();
const lipSyncOptions = z
  .object({
    thresholds: lipSyncThresholdsSchema.optional(),
    qualityThresholdFrames: z.number().finite().nonnegative().optional(),
    start: z.number().finite().nonnegative().optional(),
    end: z.number().finite().positive().optional(),
    referenceStart: z.number().finite().nonnegative().optional(),
    maxLagSeconds: z.number().finite().positive().optional(),
    referenceIsolatedVocals: z.boolean().optional(),
  })
  .strict()
  .refine(o => o.start === undefined || o.end === undefined || o.end > o.start, '口型测量结束必须大于开始');
export const mediaStepFields = {
  analyze_subjects: {
    subjects: subjectOptionsSchema
      .optional()
      .describe(
        'Local Apple Vision video boxes (face/body/hand/salient), actual source PTS and optional grayscale person mattes. start/end seconds, sampleFps (default 5, max 30), matte (default false), matteMaxSize (default 256, max 512). Max 1800 samples per operation; split long videos into ranges. Saves portable JSON text; read contentPage or stage analysisFile. No fee/download; no identity tracking claim.',
      ),
  },
  quality_report: qualityReportFields,
  analyze_audio: {
    lyricAlignment: lyricAlignmentOptionsSchema
      .optional()
      .describe('Fuzzy lyric matching edit tolerance/cost; saved with lyric timing evidence.'),
    beatOptions: beatAnalysisOptionsSchema
      .optional()
      .describe(
        'Local tempo search range, beatsPerBar and optional octave preference; no confirmed song tempo is inferred for delivery checks.',
      ),
    lyrics: z
      .string()
      .optional()
      .describe(
        'Original lyric lines for ordered alignment against recognized word times. Unmatched lines remain explicit; timing/beat confidence is evidence, not verified lip sync.',
      ),
    hitOptions: hitOptionsSchema
      .optional()
      .describe(
        'Music hits are detected by default: kick/snare/hat/impact/fill/riser_end. Output top-level hits=[{time,kind,strength}] copies directly to CompositionDocument.hits (source seconds; rebase cropped documents). Beats are a tempo grid; hits are measured transients. Impact >=0.6 drives punch/shake, >=0.85 flash; hits drive decaying chroma, jump reframes and non-sung B-roll ramps. Review by ear/frame; strength is relative salience, not confidence. Optional sections and annotations improve event planning; never infer tape_stop/cut/stutter/key_change.',
      ),
    drumStem: stepNodeTarget
      .optional()
      .describe(
        'Optional saved audio/video drum stem, same time zero and duration as source. Version-checked project media; analysis never downloads or separates stems. Also drives beat/downbeat fitting and phrase-end fill timing, as in v7. Without it, drums/fills are mix-contaminated proxies.',
      ),
    riserStem: stepNodeTarget
      .optional()
      .describe(
        'Optional saved audio/video riser-analysis bus, same time zero/duration as source. V7 uses the SUM of other+drums (no vocals); bind that existing bus for matching riser strength, or inspect the disclosed mix-HF proxy. No automatic separation or downloads.',
      ),
    alignTo: alignmentTarget
      .optional()
      .describe(
        'Version-checked local reference audio/video. Optional near={start,radius}, words=[{text,start,end}]. Ordered word-time alignment is primary; independent spectral correlation is secondary. spectralAlignment configures its overlap, score and ambiguity thresholds; resolved parameters are recorded. offsetSeconds: reference time = source time + offset. Includes both evidence sets and consistency={status:agree|disagree|unavailable,differenceSeconds,toleranceSeconds (from wordAlignment.consistencySeconds)}; disagreement stays ambiguous. Missing ASR is reported, never downloaded. Neither method measures visible mouths.',
      ),
    lipSync: z
      .union([z.boolean(), lipSyncOptions])
      .optional()
      .describe(
        "Optional visible-mouth measurement: true analyzes whole video; {start,end,referenceStart?,maxLagSeconds?,referenceIsolatedVocals?} measures one singing interval (seconds, end exclusive). Native Apple Vision decodes EVERY frame and retains actual PTS + inner/outer lips. Reference audio is alignTo if set, otherwise this video's own soundtrack (rendered-film QA). referenceStart is the reference audio time corresponding to video start, NOT the measured lag; omit to use unique audio alignment or same-video start. Ambiguous alignment requires explicit referenceStart. maxLagSeconds defaults to ±0.5s; boundary peaks request a wider search. Use an isolated vocal reference and mark provenance when available; mixes are contaminated proxies. Result lipSync.offsetFrames >0 means mouth/picture LAGS sound: advance picture by that amount. status measured|ambiguous|insufficient|unavailable, confidence heuristic, uncertaintyFrames from peak width/half-window/onset disagreement; inspect raw evidence curves/contours. qualityGate.status stays indeterminate: aperture-energy correlation is uncalibrated and CANNOT certify a delivery tolerance; qualityThresholdFrames is an optional caller target, thresholds tunes measurement heuristics. Short/hidden mouths return insufficient, never zero error. Offline, cancellable workers; no models downloaded.",
      ),
  },
  process_media: {
    graph: z
      .string()
      .min(1)
      .describe(
        'Safe FFmpeg filter_complex with labelled terminal outputs. Input0 is target; extraInputs follow. Check media_runtime.processMedia.filters intersection before editing. Supports ebur128/astats/blackdetect/freezedetect, inline curves points, blend and geq when installed. No paths/protocols/I/O; lut3d=file=@alias and curves=psfile=@alias require filterAssets. curves plot/positional options are forbidden. Measurement filters pass media through; this step persists media, not a structured QC report.',
      ),
    output: z
      .object({
        kind: z.enum(['audio', 'video']),
        container: z
          .string()
          .regex(/^[a-z0-9]+$/)
          .optional(),
        codec: z
          .string()
          .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/)
          .optional(),
      })
      .strict()
      .describe(
        'Persisted output kind/container/codec. media_runtime.processMedia.outputs lists installed supported combinations/defaults. Graph and codec/container are preflighted before encoding. Omitted codec selects an installed compatible encoder (Ogg can use FLAC); unavailable MP3/WebM fail with executable alternatives. Explicit codecs are never silently replaced or installed.',
      ),
    extraInputs: z
      .array(stepNodeTarget)
      .optional()
      .describe(
        'Additional version-checked project media inputs, ordered as FFmpeg input 1, 2, etc. The graph decides mapped output streams.',
      ),
    filterAssets: z
      .record(
        z.string().regex(/^[A-Za-z][A-Za-z0-9_-]*$/),
        z.union([id, z.object({ ...stepNodeTarget.shape, format: z.enum(['cube', 'acv_base64']) }).strict()]),
      )
      .optional()
      .describe(
        'File option aliases, never paths. Value is a project assetId or a versioned project text node: format=cube stores LUT text, acv_base64 stores Photoshop curve bytes as base64. App resolves read-only temporary copies and version-checks data; outputs still use shared import commands.',
      ),
  },
  render_composition: compositionRenderFields,
};
export const mediaOperationSchema = z.discriminatedUnion('operation', [
  z
    .object({
      operation: z.literal('analyze_subjects'),
      ...mediaStepFields.analyze_subjects,
      ...stepNodeTarget.shape,
      operationId: id,
    })
    .strict(),
  z
    .object({
      operation: z.literal('quality_report'),
      ...mediaStepFields.quality_report,
      ...stepNodeTarget.shape,
      operationId: id,
    })
    .strict(),
  z
    .object({
      operation: z.literal('analyze_audio'),
      ...mediaStepFields.analyze_audio,
      ...stepNodeTarget.shape,
      operationId: id,
    })
    .strict(),
  z
    .object({
      operation: z.literal('process_media'),
      ...mediaStepFields.process_media,
      ...stepNodeTarget.shape,
      operationId: id,
    })
    .strict(),
  z
    .object({
      operation: z.literal('render_composition'),
      ...mediaStepFields.render_composition,
      ...stepNodeTarget.shape,
      operationId: id,
    })
    .strict(),
]);
export const stepProgressSchema = z
  .object({
    done: z.number().finite().nonnegative(),
    total: z.number().finite().positive(),
    stage: z.string(),
    phase: z.string().optional(),
    layer: z.string().optional(),
    shot: z.string().optional(),
    cumulativeFrames: z.number().nonnegative().optional(),
    elapsedSeconds: z.number().nonnegative().optional(),
  })
  .strict();
export type StepProgress = z.infer<typeof stepProgressSchema>;
export const canvasStep = z.discriminatedUnion('operation', [
  z
    .object({ stepId: id, operation: z.literal('analyze_subjects'), target, ...mediaStepFields.analyze_subjects })
    .strict(),
  z.object({ stepId: id, operation: z.literal('quality_report'), target, ...mediaStepFields.quality_report }).strict(),
  z.object({ stepId: id, operation: z.literal('analyze_audio'), target, ...mediaStepFields.analyze_audio }).strict(),
  z.object({ stepId: id, operation: z.literal('process_media'), target, ...mediaStepFields.process_media }).strict(),
  z
    .object({ stepId: id, operation: z.literal('render_composition'), target, ...mediaStepFields.render_composition })
    .strict(),
  z.object({ stepId: id, operation: z.literal('edit_image'), target, edit: imageBatchEditSchema }).strict(),
  z.object({ stepId: id, operation: z.literal('extract_audio'), target }).strict(),
  z
    .object({
      stepId: id,
      operation: z.literal('trim_audio'),
      target,
      range: z
        .object({
          in: z.number().finite().min(0).max(86400).describe('Absolute start time in seconds in the referenced audio.'),
          out: z
            .number()
            .finite()
            .min(0)
            .max(86400)
            .describe(
              'Absolute exclusive end time, NOT duration. From 1 to 1.5 seconds means {in:1,out:1.5}, producing 0.5 seconds.',
            ),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      stepId: id,
      operation: z.literal('rename'),
      target,
      title: title.optional().describe('Literal name. Provide exactly one of title or titleFromItem.'),
      titleFromItem: z
        .literal(true)
        .optional()
        .describe("Use each item's title. Requires items and a title on EVERY item; omit step.title."),
    })
    .strict(),
]);
// Keep the public schema an object for both SDK shape and JSON Schema catalogs.
// Action-specific constraints are validated below, before any operation starts.
export const canvasRunStepsSchema = z
  .object({
    action: z.enum(['start', 'get', 'cancel', 'resume']),
    runId: id,
    steps: z
      .array(canvasStep)
      .min(1)
      .optional()
      .describe('Required for start; forbidden for get/cancel/resume. References must name earlier steps.'),
    items: z
      .array(
        z
          .object({
            itemId: id,
            target: stepNodeTarget,
            title: title.optional().describe('Required when any rename step uses titleFromItem=true.'),
          })
          .strict(),
      )
      .min(1)
      .optional()
      .describe('Start only. Distinct itemId and source nodeId; template targets use input or fromStep.'),
    concurrency: z
      .number()
      .int()
      .positive()
      .optional()
      .describe(
        'Start only; default 1. Any value above 1 requires items; the agent chooses how many objects run at once.',
      ),
    afterRevision: z.number().int().nonnegative().optional().describe('Get only: last returned run revision.'),
    waitMs: z
      .number()
      .int()
      .min(0)
      .max(10000)
      .optional()
      .describe(
        'Get only: wait 0–10000 milliseconds (maximum 10000) for a changed run revision. Omitted means no wait; poll the same runId again after a bounded wait.',
      ),
  })
  .strict();
export type StepRunRequest = z.infer<typeof canvasRunStepsSchema>;
export type CanvasStep = z.infer<typeof canvasStep>;
export type StepTarget = z.infer<typeof stepNodeTarget>;
export type StepPlan = { steps: CanvasStep[]; items?: NonNullable<StepRunRequest['items']>; concurrency: number };

export type StepRunStatus = 'pending' | 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted' | 'uncertain';
export interface DesktopStepRun {
  projectId: string;
  runId: string;
  status: StepRunStatus;
  revision: number;
  updatedAt: string;
  cancelRequested: boolean;
  items: {
    itemId: string;
    status: StepRunStatus;
    steps: {
      stepId: string;
      operation: CanvasStep['operation'];
      edit?: import('../media/image-batch').ImageBatchEdit;
      status: StepRunStatus;
      progress?: StepProgress;
      error?: string;
    }[];
  }[];
  outputs: { nodeId: string; deepLink: string; status: 'current' | 'changed' | 'missing' }[];
}
export interface DesktopStepRunList {
  runs: DesktopStepRun[];
  truncated: boolean;
  unreadable: number;
}
export const desktopStepRunRequestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('list'), projectId: id }).strict(),
  z.object({ action: z.literal('cancel'), projectId: id, runId: id }).strict(),
]);
export type DesktopStepRunRequest = z.infer<typeof desktopStepRunRequestSchema>;

export function parseStepRunRequest(input: unknown): StepRunRequest {
  const args = canvasRunStepsSchema.parse(input);
  const invalid = (path: (string | number)[], message: string): never => {
    throw new z.ZodError([{ code: 'custom', path, message }]);
  };
  if (args.action !== 'start') {
    if (args.steps || args.items || args.concurrency !== undefined)
      invalid([args.steps ? 'steps' : args.items ? 'items' : 'concurrency'], '只有 start 接受运行计划');
    if (args.action !== 'get' && (args.afterRevision !== undefined || args.waitMs !== undefined))
      invalid([args.afterRevision !== undefined ? 'afterRevision' : 'waitMs'], '只有 get 接受状态游标与等待时间');
    return args;
  }
  if (!args.steps) return invalid(['steps'], 'start 必须提供 steps');
  if (args.afterRevision !== undefined || args.waitMs !== undefined)
    invalid([args.afterRevision !== undefined ? 'afterRevision' : 'waitMs'], 'start 不接受查询字段');
  if (!args.items && (args.concurrency ?? 1) > 1) invalid(['concurrency'], '单对象流程不接受并发');
  if (
    args.items &&
    (new Set(args.items.map(item => item.itemId)).size !== args.items.length ||
      new Set(args.items.map(item => item.target.nodeId)).size !== args.items.length)
  )
    invalid(['items'], '重复 itemId 或输入节点；请明确不同对象');
  const previous = new Set<string>();
  for (const [index, step] of args.steps.entries()) {
    if (previous.has(step.stepId)) invalid(['steps', index, 'stepId'], '重复 stepId');
    if ('fromStep' in step.target && !previous.has(step.target.fromStep))
      invalid(['steps', index, 'target', 'fromStep'], '不允许前向引用、循环或未知步骤');
    if ('input' in step.target && !args.items) invalid(['items'], 'input 目标需要 items');
    if (args.items && 'nodeId' in step.target)
      invalid(['steps', index, 'target'], '多对象模板只能使用 input 或前一步输出，不能共用固定目标');
    if (step.operation === 'rename') {
      if ((step.title === undefined) === (step.titleFromItem === undefined))
        invalid(['steps', index, 'title'], 'rename 必须且只能提供 title 或 titleFromItem=true');
      if (step.titleFromItem) {
        if (!args.items) invalid(['items'], 'titleFromItem=true 需要 items 及每个 item 的 title');
        const missing = args.items?.findIndex(item => item.title === undefined) ?? -1;
        if (missing >= 0) invalid(['items', missing, 'title'], 'titleFromItem=true 时每个 item 必须提供 title');
      }
    }
    if (step.operation === 'trim_audio' && step.range.out - step.range.in < 0.1 - 1e-8)
      invalid(['steps', index, 'range'], '音频截取至少保留 0.1 秒');
    if (step.operation === 'quality_report') {
      const { stepId: _stepId, operation: _operation, target: _target, ...options } = step;
      const parsed = qualityReportOptionsSchema.safeParse(options);
      if (!parsed.success)
        throw new z.ZodError(parsed.error.issues.map(issue => ({ ...issue, path: ['steps', index, ...issue.path] })));
    }
    previous.add(step.stepId);
  }
  return args;
}
