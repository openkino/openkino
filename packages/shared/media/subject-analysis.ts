import { z } from 'zod';

const finite = z.number().finite(),
  unit = finite.min(0).max(1);
export const subjectKindSchema = z.enum(['face', 'body', 'hand', 'salient']);
export const subjectOptionsSchema = z
  .object({
    start: finite.nonnegative().optional(),
    end: finite.positive().optional(),
    sampleFps: finite.positive().max(30).optional(),
    matte: z.boolean().optional(),
    matteMaxSize: finite.int().min(64).max(512).optional(),
    compute: z.enum(['automatic', 'cpu']).optional(),
  })
  .strict()
  .refine(o => o.end === undefined || o.end > (o.start ?? 0), 'Invalid subject range');
export const subjectTargetSchema = z
  .object({
    targets: z.array(subjectKindSchema).min(1).max(4),
    minConfidence: unit.optional(),
    maxGapSeconds: finite.nonnegative().optional(),
  })
  .strict();
export const subjectObservationSchema = z
  .object({
    version: z.literal(1),
    method: z.literal('apple-vision-subjects-v1'),
    width: finite.int().positive(),
    height: finite.int().positive(),
    start: finite.nonnegative(),
    end: finite.positive(),
    sampleFps: finite.positive(),
    sourceDuration: finite.positive().optional(),
    sourceFps: finite.positive().optional(),
    samples: z
      .array(
        z
          .object({
            seconds: finite.nonnegative(),
            boxes: z
              .array(z.object({ kind: subjectKindSchema, box: z.array(unit).length(4), confidence: unit }).strict())
              .max(100),
            // Portable, bounded grayscale PNG. White is person; black is background.
            matte: z
              .object({
                png: z
                  .string()
                  .min(1)
                  .max(1024 * 1024)
                  .regex(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/),
                width: finite.int().positive().max(512),
                height: finite.int().positive().max(512),
              })
              .strict()
              .optional(),
          })
          .strict(),
      )
      .max(1800),
  })
  .strict()
  .superRefine((o, ctx) => {
    if (
      o.end <= o.start ||
      o.samples.some(
        (s, i) => s.seconds < o.start - 1e-5 || s.seconds >= o.end || (i > 0 && s.seconds <= o.samples[i - 1].seconds),
      )
    )
      ctx.addIssue({ code: 'custom', message: 'Subject timestamps must be ordered within the source range' });
  });
export const subjectAnalysisSchema = subjectObservationSchema.safeExtend({
  schemaVersion: z.literal(1),
  source: z
    .object({
      nodeId: z.string().min(1),
      assetId: z.string().min(1),
      version: z.string().regex(/^[a-f0-9]{64}$/),
      sha256: z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .optional(),
    })
    .strict(),
});
export type SubjectObservation = z.infer<typeof subjectObservationSchema>;
export type SubjectAnalysis = z.infer<typeof subjectAnalysisSchema>;
export type SubjectTarget = z.infer<typeof subjectTargetSchema>;
export type SubjectBox = SubjectObservation['samples'][number]['boxes'][number];

/** Never interpolate over a missing detection or a long gap. Largest subject
 * per kind is explicit; identity tracking is not claimed. */
export function subjectBoxesAt(o: SubjectObservation, time: number, maxGap = 2 / o.sampleFps): SubjectBox[] {
  if (time < o.start || time >= o.end) return [];
  let lo = 0,
    hi = o.samples.length;
  while (lo < hi) {
    const m = (lo + hi) >>> 1;
    if (o.samples[m].seconds <= time) lo = m + 1;
    else hi = m;
  }
  const a = o.samples[lo - 1],
    b = o.samples[lo];
  if (!a || time - a.seconds > maxGap + 1e-6) return [];
  const primary = (boxes: SubjectBox[], kind: SubjectBox['kind']) =>
    boxes.filter(x => x.kind === kind).sort((a, b) => b.box[2] * b.box[3] - a.box[2] * a.box[3])[0];
  return subjectKindSchema.options.flatMap(kind => {
    const x = primary(a.boxes, kind);
    if (!x) return [];
    if (!b || Math.abs(time - a.seconds) < 1e-6) return [x];
    const y = primary(b.boxes, kind);
    if (!y || b.seconds - a.seconds > maxGap + 1e-6) return [];
    const u = (time - a.seconds) / (b.seconds - a.seconds);
    return [
      { kind, box: x.box.map((v, i) => v + (y.box[i] - v) * u), confidence: Math.min(x.confidence, y.confidence) },
    ];
  });
}
export function subjectAt(o: SubjectObservation, time: number, target: SubjectTarget) {
  const boxes = subjectBoxesAt(o, time, target.maxGapSeconds);
  for (const kind of target.targets) {
    const box = boxes.find(b => b.kind === kind && b.confidence >= (target.minConfidence ?? 0));
    if (box) return box;
  }
  return undefined;
}
/** Match the footage reader's source-frame floor and physical EOF hold. */
export function subjectSourceTime(o: SubjectObservation, time: number) {
  if (!o.sourceFps || !o.sourceDuration) return time;
  return Math.max(
    0,
    Math.min(
      Math.floor(time * o.sourceFps + 1e-4) / o.sourceFps,
      (Math.max(1, Math.round(o.sourceDuration * o.sourceFps)) - 1) / o.sourceFps,
    ),
  );
}
