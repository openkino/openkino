import { z } from 'zod';
import { qualityAlignmentSchema, qualitySectionSchema, qualityTempoSchema } from '../quality-report';
import { subjectTargetSchema } from '../subject-analysis';

// Default and v7 use 4; allow 16x oversampling without unbounded allocations.
export const MAX_SOURCE_MAP_SAMPLES_PER_FRAME = 64;
export const MAX_SOURCE_MAP_POINTS = 2_000_000; // ~4.6 h of one shot at the default 4 samples per frame

const number = z.number().finite();
const time = number.nonnegative();
const text = z
  .string()
  .min(1)
  .refine(value => !value.includes('\0'), '不能包含空字符');
const range = { start: time, end: time };
const unit = number.min(0).max(1);
// Some model providers reject JSON Schema tuples, so pairs are fixed-length arrays checked per element.
const pair = <A extends z.ZodTypeAny, B extends z.ZodTypeAny>(a: A, b: B) =>
  z
    .array(z.number())
    .length(2)
    .superRefine((value, ctx) => {
      for (const [index, item] of [a, b].entries()) {
        const result = item.safeParse(value[index]);
        if (!result.success)
          ctx.addIssue({ code: 'custom', path: [index], message: result.error.issues[0]?.message ?? 'invalid' });
      }
    })
    .transform(value => value as [z.infer<A>, z.infer<B>]);
const points = z
  .array(pair(unit, unit))
  .min(2)
  .superRefine((points, ctx) => {
    points.forEach((p, i) => {
      if (i && p[0] <= points[i - 1][0]) ctx.addIssue({ code: 'custom', path: [i], message: '曲线横坐标必须递增' });
    });
  });
export const compositionGradeSchema = z
  .object({
    contrast: time.optional(),
    saturation: time.optional(),
    gamma: number.positive().optional(),
    curves: z
      .object({ rgb: points.optional(), r: points.optional(), g: points.optional(), b: points.optional() })
      .strict()
      .optional(),
    splitTone: z
      .object({
        coolShadow: number,
        warmHighlight: number,
        highlightBlueCut: number,
        shadowRedCut: number.optional(),
        highlightGreenScale: number.optional(),
        shadowPower: number.positive().optional(),
        highlightPower: number.positive().optional(),
      })
      .strict()
      .optional(),
    // Resolved exclusively through the owning project's assets; never a filename or filter expression.
    lutAssetId: text.optional(),
  })
  .strict();
export const compositionPrintSchema = z
  .object({
    preset: text
      .optional()
      .describe(
        'Caller-defined key in printPresets; no built-in style presets. Resolve legacy presets with the originating style Skill.',
      ),
    screen: z.enum(['dots', 'lines']).optional(),
    cell: number.positive().optional(),
    amount: unit.optional(),
    misregistration: time.optional(),
    angles: z.array(number).length(3).optional(),
    saturationBoost: number.optional(),
    misregistrationY: number.optional(),
    minimumCell: number.positive().optional().describe('Minimum raster cell size in output pixels; default one pixel.'),
  })
  .strict();
const bloom = z.object({ amount: time, sigma: number.positive(), threshold: unit }).strict();
const chroma = z.object({ shift: time, scale: number.optional(), dy: number.optional() }).strict();
const grain = z
  .object({
    amount: time,
    refreshHz: number.positive().optional(),
    seed: number.int().optional(),
    sigma: time.optional(),
    energyMultiplier: z.object({ offset: number, scale: number }).strict().optional(),
  })
  .strict();
const vignette = z
  .object({
    amount: unit,
    inner: time.optional(),
    feather: number.positive().optional(),
    power: number.positive().optional(),
  })
  .strict();
export const compositionEffectSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('push'),
      amount: number.min(-0.99),
      direction: z.enum(['in', 'out']).optional(),
      minimumDuration: time.optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('shake'),
      amplitude: time,
      frequency: number.positive(),
      rotation: time.optional(),
      seed: number.int().optional(),
      yAmplitudeRatio: number.optional(),
      yFrequencyRatio: number.positive().optional(),
      seeds: z.array(number.int()).length(3).optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('speedRamp'),
      at: number,
      pre: number.positive(),
      post: number.positive(),
      attack: time.optional(),
      preHold: time.optional(),
      postHold: time.optional(),
      release: time.optional(),
    })
    .strict(),
  z.object({ kind: z.literal('print'), ...compositionPrintSchema.shape }).strict(),
  z.object({ kind: z.literal('bloom'), ...bloom.shape }).strict(),
  z.object({ kind: z.literal('chroma'), ...chroma.shape }).strict(),
  z.object({ kind: z.literal('grain'), ...grain.shape }).strict(),
  z.object({ kind: z.literal('vignette'), ...vignette.shape }).strict(),
]);
const flash = z
  .object({
    amount: unit,
    decay: number.positive().optional(),
    leadFrames: time.int().optional(),
    duration: time.optional(),
  })
  .strict();
const rgb = z.array(unit).length(3);
const bitmap = z
  .object({
    amount: unit,
    power: number.positive().optional(),
    paper: rgb.optional(),
    ink: rgb.optional(),
    contrast: time.optional(),
    brightness: number.optional(),
    cell: number.int().positive().optional(),
  })
  .strict();
const hit = z
  .object({
    time: number,
    kind: text.describe('Authored event label; never implies visual effects.'),
    strength: unit,
    priority: number.optional(),
    flash: flash.optional(),
    invert: z
      .object({ amount: unit, frames: number.int().positive().optional(), leadFlash: z.array(unit).optional() })
      .strict()
      .optional(),
    punch: z
      .object({
        amount: time,
        decay: number.positive(),
        duration: time.optional(),
        energyAmount: number.optional(),
        target: subjectTargetSchema.optional(),
      })
      .strict()
      .optional(),
    reframe: z
      .object({
        zoom: number.positive(),
        target: subjectTargetSchema.optional(),
        center: pair(unit, unit).optional(),
        strength: unit.optional(),
      })
      .strict()
      .optional()
      .describe(
        "Explicit held jump reframe until next reframe or shot end; target uses the shot's bound subjectAnalysis.",
      ),
    shake: z
      .object({
        amplitude: time,
        decay: number.positive(),
        rotation: time.optional(),
        duration: time.optional(),
        frequencies: z.array(number.positive()).length(3).optional(),
        seeds: z.array(number.int()).length(3).optional(),
      })
      .strict()
      .optional(),
    chroma: z
      .object({
        amount: time,
        decay: number.positive().optional(),
        duration: time.optional(),
        delayFrames: time.optional(),
        energyAmount: number.optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export const compositionDocumentSchema = z
  .object({
    schemaVersion: z.literal(1),
    width: number.int().positive(),
    height: number.int().positive(),
    fps: number.positive(),
    shots: z.array(
      z
        .object({
          id: text.optional(),
          sung: z
            .boolean()
            .optional()
            .describe(
              'Marks a source expected to show singing/speaking mouth movement. quality_report requires measured song placement and separate visual lip-sync evidence; this flag does not certify either.',
            ),
          alignment: qualityAlignmentSchema
            .optional()
            .describe(
              'Versioned analyze_audio JSON for this shot; optional explicit repeat-chorus shift. Consumed by quality_report, not by the renderer.',
            ),
          ...range,
          assetId: text,
          srcIn: time,
          speed: number.positive().optional(),
          transition: z
            .union([
              z.enum(['cut', 'flash', 'whip', 'dither']),
              z
                .object({
                  kind: z.enum(['cut', 'flash', 'whip', 'dither']),
                  duration: number.positive().optional(),
                  direction: z.enum(['left', 'right']).optional(),
                  blur: time.optional(),
                  maxBlur: time.optional(),
                  ditherCell: number.int().positive().optional(),
                  flash: flash.optional(),
                  priority: number.optional(),
                  chroma: time.optional(),
                  bitmap: bitmap.optional(),
                })
                .strict(),
            ])
            .optional(),
          // Fractional increase in zoom over the shot, e.g. 0.08 means 1 → 1.08.
          push: time.optional(),
          grade: compositionGradeSchema.optional(),
          look: text.optional(),
          effects: z.array(compositionEffectSchema).optional(),
          zoom: number.positive().optional(),
          center: pair(unit, unit).optional(),
          subjectAnalysis: z
            .object({ nodeId: text, expectedVersion: z.string().regex(/^[a-f0-9]{64}$/) })
            .strict()
            .optional(),
          follow: subjectTargetSchema
            .extend({ strength: unit, smoothingSeconds: time.optional(), offset: pair(number, number).optional() })
            .strict()
            .optional()
            .describe(
              'Source-normalized target center + offset, blended from authored center by explicit strength. Stateless symmetric smoothing in source seconds; absent detection uses authored center.',
            ),
          // Cropped exports retain the original shot's local clock and duration.
          offset: number.optional(),
          duration: number.positive().optional(),
          timeMap: z
            .array(pair(number, time))
            .min(2)
            .optional()
            .describe(
              'Optional ordered [shotLocalTime,sourceSeconds] controls. Large maps can be read with canvas_read_nodes compositionPage={part:timeMap,shotIndex,offset,limit}; shot pages report timeMapPointCount.',
            ),
        })
        .strict(),
    ),
    audio: z.array(
      z
        .object({
          id: text.optional(),
          assetId: text,
          start: time,
          end: time.optional(),
          srcIn: time.optional(),
          srcOut: time.optional(),
          gain: time.optional(),
          fadeIn: time.optional(),
          fadeOut: time.optional(),
        })
        .strict(),
    ),
    graphics: z.array(
      z
        .object({
          id: text.optional(),
          ...range,
          behind: z.boolean().optional(),
          behindOptions: z
            .object({ coverageLimit: unit.optional(), featherPixels: time.optional() })
            .strict()
            .optional()
            .describe(
              'Optional explicit occlusion coverage limit (above it this layer stays in front) and matte feather in design pixels. No coverage fallback or feather by default.',
            ),
          tracking: z
            .boolean()
            .optional()
            .describe(
              'Expose window.__openkinoComposition to browser code drafts before each seek; source PTS, camera and screen-pixel boxes. No appearance or trigger rules implied.',
            ),
          source: z.discriminatedUnion('kind', [
            z.object({ kind: z.literal('png_sequence'), dir: text, startFrame: time.int().optional() }).strict(),
            z.object({ kind: z.literal('code_draft'), nodeId: text }).strict(),
          ]),
        })
        .strict(),
    ),
    looks: z
      .record(
        text,
        z
          .object({ grade: compositionGradeSchema.optional(), effects: z.array(compositionEffectSchema).optional() })
          .strict(),
      )
      .optional(),
    printPresets: z.record(text, compositionPrintSchema.omit({ preset: true })).optional(),
    effectSettings: z
      .object({
        energyDefault: unit.optional(),
        sourceMapPadding: time.optional(),
        sourceMapSamplesPerFrame: number.int().positive().max(MAX_SOURCE_MAP_SAMPLES_PER_FRAME).optional(),
        flashSpacing: time.optional(),
        flashWindow: number.positive().optional(),
        flashMaxPerWindow: number.int().positive().optional(),
        flashAppearance: z
          .object({
            exposure: time.optional(),
            lift: time.optional(),
            paper: rgb.optional(),
            mixStart: number.min(0).lt(1).optional(),
            minimum: unit.optional(),
            invertMinimum: unit.optional(),
          })
          .strict()
          .optional(),
        chromaScale: time.optional(),
        chromaY: number.optional(),
        chromaMinimum: time.optional(),
      })
      .strict()
      .optional(),
    hits: z.array(hit).optional(),
    energy: z.array(z.object({ ...range, value: unit }).strict()).optional(),
    timeOffset: time.optional(),
    seed: number.int().optional(),
    quality: z
      .object({ tempo: qualityTempoSchema.optional(), sections: z.array(qualitySectionSchema).optional() })
      .strict()
      .optional(),
    finish: z
      .object({
        print: compositionPrintSchema.optional(),
        bloom: bloom.optional(),
        chroma: chroma.optional(),
        grain: z.union([time, grain]).optional(),
        vignette: z.union([z.boolean(), vignette]).optional(),
        loudness: z.object({ lufs: number, truePeak: number }).strict().optional(),
        audioMastering: z
          .object({
            mode: z.enum(['preserve', 'normalize']),
            lufs: number.min(-70).max(-5).optional(),
            truePeak: number.min(-9).max(0).optional(),
            lra: number.min(1).max(50).optional(),
            limiter: z.boolean().optional(),
          })
          .strict()
          .optional()
          .describe(
            'preserve (default) keeps authored gain/dynamics, optional limiter only. normalize measures the whole film first and uses reproducible measured loudnorm parameters; range previews reuse the whole-film master.',
          ),
      })
      .strict(),
  })
  .strict()
  .superRefine((doc, ctx) => {
    const mastering = doc.finish.audioMastering;
    if (
      mastering?.mode === 'normalize' &&
      (mastering.lufs === undefined || mastering.truePeak === undefined || mastering.lra === undefined)
    )
      ctx.addIssue({
        code: 'custom',
        path: ['finish', 'audioMastering'],
        message: 'normalize requires explicit lufs, truePeak and lra delivery targets',
      });
    for (const key of ['shots', 'graphics'] as const)
      doc[key].forEach((item, i) => {
        if (item.end <= item.start)
          ctx.addIssue({ code: 'custom', path: [key, i, 'end'], message: '结束时间必须晚于开始时间' });
      });
    for (const key of ['shots', 'audio', 'graphics'] as const)
      doc[key].forEach((item, i) => {
        if (i && item.start < doc[key][i - 1].start)
          ctx.addIssue({ code: 'custom', path: [key, i, 'start'], message: '片段必须按开始时间排序' });
      });
    doc.audio.forEach((a, i) => {
      if (a.end !== undefined && a.end <= a.start)
        ctx.addIssue({ code: 'custom', path: ['audio', i, 'end'], message: '音频结束时间必须晚于开始' });
      if (a.srcOut !== undefined && a.srcOut <= (a.srcIn ?? 0))
        ctx.addIssue({ code: 'custom', path: ['audio', i, 'srcOut'], message: '音频源出点必须晚于入点' });
    });
    doc.shots.forEach((shot, i) => {
      if (shot.follow && !shot.subjectAnalysis)
        ctx.addIssue({ code: 'custom', path: ['shots', i, 'follow'], message: 'follow requires subjectAnalysis' });
      if (i && shot.start < doc.shots[i - 1].end)
        ctx.addIssue({ code: 'custom', path: ['shots', i, 'start'], message: '镜头不能重叠' });
      if (shot.look && !Object.hasOwn(doc.looks ?? {}, shot.look))
        ctx.addIssue({ code: 'custom', path: ['shots', i, 'look'], message: '未定义的 look' });
      shot.timeMap?.forEach((p, j) => {
        if (j && p[0] <= shot.timeMap![j - 1][0])
          ctx.addIssue({ code: 'custom', path: ['shots', i, 'timeMap', j], message: '时间映射横坐标必须递增' });
      });
    });
  });
export type CompositionDocument = z.infer<typeof compositionDocumentSchema>;
/** Assets are immutable; node references follow a copied group when present. */
export function remapComposition(
  doc: CompositionDocument,
  assetId: (id: string) => string,
  nodeId: (id: string) => string = id => id,
): CompositionDocument {
  return {
    ...doc,
    shots: doc.shots.map(shot => ({
      ...shot,
      assetId: assetId(shot.assetId),
      ...(shot.subjectAnalysis
        ? { subjectAnalysis: { ...shot.subjectAnalysis, nodeId: nodeId(shot.subjectAnalysis.nodeId) } }
        : {}),
      ...(shot.grade ? { grade: remapGrade(shot.grade, assetId) } : {}),
      ...(shot.alignment ? { alignment: { ...shot.alignment, nodeId: nodeId(shot.alignment.nodeId) } } : {}),
    })),
    ...(doc.looks
      ? {
          looks: Object.fromEntries(
            Object.entries(doc.looks).map(([name, look]) => [
              name,
              { ...look, ...(look.grade ? { grade: remapGrade(look.grade, assetId) } : {}) },
            ]),
          ),
        }
      : {}),
    audio: doc.audio.map(audio => ({ ...audio, assetId: assetId(audio.assetId) })),
    graphics: doc.graphics.map(graphic => ({
      ...graphic,
      source:
        graphic.source.kind === 'code_draft'
          ? { ...graphic.source, nodeId: nodeId(graphic.source.nodeId) }
          : { ...graphic.source },
    })),
  };
}
const remapGrade = (grade: z.infer<typeof compositionGradeSchema>, assetId: (id: string) => string) => ({
  ...grade,
  ...(grade.lutAssetId ? { lutAssetId: assetId(grade.lutAssetId) } : {}),
});
export function compositionAssetIds(doc: CompositionDocument): string[] {
  return [
    ...new Set([
      ...doc.shots.map(s => s.assetId),
      ...doc.audio.map(a => a.assetId),
      ...doc.shots.flatMap(s => (s.grade?.lutAssetId ? [s.grade.lutAssetId] : [])),
      ...Object.values(doc.looks ?? {}).flatMap(l => (l.grade?.lutAssetId ? [l.grade.lutAssetId] : [])),
    ]),
  ];
}
/** Public documents never resolve caller-supplied filesystem paths. */
export const publicCompositionDocumentSchema = compositionDocumentSchema.safeExtend({
  graphics: z.array(
    compositionDocumentSchema.shape.graphics.element.safeExtend({
      source: z.object({ kind: z.literal('code_draft'), nodeId: text }).strict(),
    }),
  ),
});
/** Audio beds end at the visual document boundary. */
export const compositionDuration = (doc: CompositionDocument) =>
  doc.graphics.reduce(
    (end, graphic) => Math.max(end, graphic.end),
    doc.shots.reduce((end, shot) => Math.max(end, shot.end), 0),
  );
