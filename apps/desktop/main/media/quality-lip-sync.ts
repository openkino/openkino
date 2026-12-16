import { z } from 'zod';

// Adapter for u28's analyze_audio.lipSync. Do not import or duplicate its
// detector, and do not upgrade its indeterminate qualityGate to a pass.
const finite = z.number().finite();
const proxySchema = z
  .object({
    method: z.literal('vision-aperture-vocal-envelope-v1'),
    status: z.enum(['measured', 'ambiguous', 'insufficient', 'unavailable']),
    offsetFrames: finite.nullable(),
    offsetSeconds: finite.nullable(),
    confidence: finite.min(0).max(1),
    fps: finite.positive(),
    range: z.object({ start: finite, end: finite, referenceStart: finite }),
    uncertaintyFrames: finite.nonnegative().nullable(),
    qualityGate: z.object({ thresholdFrames: finite, status: z.literal('indeterminate'), reason: z.string() }),
    warnings: z.array(z.string()),
    evidence: z
      .object({
        coverage: finite.min(0).max(1),
        usableFrames: finite.nonnegative(),
        totalFrames: finite.nonnegative(),
        expectedFrames: finite.nonnegative(),
        splitOffsetsFrames: z.array(finite.nullable()).optional(),
        referenceIsolatedVocals: z.boolean().optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

export function readVisualLipSync(data: unknown) {
  const value = data && typeof data === 'object' ? (data as { lipSync?: unknown }).lipSync : undefined;
  if (value === undefined)
    return { status: 'unknown' as const, reason: 'No visual lipSync evidence (u28 analyzer may not be installed)' };
  const parsed = proxySchema.safeParse(value);
  if (!parsed.success)
    return { status: 'unknown' as const, reason: 'Unsupported/invalid visual lipSync evidence; no inferred pass' };
  const p = parsed.data;
  return {
    status: 'unknown' as const,
    method: p.method,
    measurementStatus: p.status,
    offsetFrames: p.offsetFrames,
    offsetSeconds: p.offsetSeconds,
    confidence: p.confidence,
    fps: p.fps,
    range: p.range,
    uncertaintyFrames: p.uncertaintyFrames,
    coverage: p.evidence?.coverage ?? null,
    usableFrames: p.evidence?.usableFrames ?? 0,
    expectedFrames: p.evidence?.expectedFrames ?? 0,
    splitOffsetsFrames: p.evidence?.splitOffsetsFrames ?? null,
    warnings: p.warnings,
    reason: p.qualityGate.reason,
  };
}
