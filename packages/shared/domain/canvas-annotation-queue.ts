import { z } from "zod";
import {
  analysisActivationSchema,
  type AnnotationAnalysisConfig,
  type AnnotationAnalysisStart,
  type AnnotationAnalysisStatus,
} from "../media/annotation-analysis-control";

const id = z.string().regex(/^[A-Za-z0-9_-]{1,160}$/);
const {
  projectId: _projectId,
  provider: _provider,
  analysisVersion: _version,
  ...activation
} = analysisActivationSchema.shape;
const requests = z.discriminatedUnion("action", [
  z.object({ action: z.enum(["pause", "resume", "config", "status"]) }).strict(),
  z
    .object({
      action: z.literal("start"),
      operationId: id,
      expectedRevision: z.number().int().nonnegative(),
      ...activation,
    })
    .strict()
    .refine(v => v.perCallUSD <= v.maxCostUSD, "单次预算不能超过总预算"),
  z.object({ action: z.literal("stop"), operationId: id, runId: id }).strict(),
]);
export const canvasAnnotationQueueSchema = z
  .object({
    action: z.enum(["pause", "resume", "config", "status", "start", "stop"]),
    operationId: id.optional(),
    expectedRevision: z.number().int().nonnegative().optional(),
    runId: id.optional(),
    model: activation.model.optional(),
    nodeIds: activation.nodeIds,
    maxCalls: activation.maxCalls.optional(),
    maxCostUSD: activation.maxCostUSD.optional(),
    perCallUSD: activation.perCallUSD.optional(),
    videoTimes: activation.videoTimes,
  })
  .strict()
  .superRefine((input, ctx) => {
    const result = requests.safeParse(input);
    if (!result.success)
      for (const issue of result.error.issues)
        ctx.addIssue({ code: "custom", path: issue.path, message: issue.message });
  });

/** Main owns credentials/model admission and the same executor used by the UI. */
export interface AnnotationAnalysisHost {
  config(): Promise<AnnotationAnalysisConfig>;
  /** Validated in-process activation; retain object identity through approval. */
  prepare(
    input: AnnotationAnalysisStart,
    validate: () => void,
  ): Promise<AnnotationAnalysisStart & { provider: string; analysisVersion: string }>;
  start(
    input: AnnotationAnalysisStart & { provider?: string; analysisVersion?: string },
    validate: () => void,
  ): Promise<AnnotationAnalysisStatus | undefined>;
  status(projectId: string): AnnotationAnalysisStatus | undefined;
  stop(projectId: string, runId: string): AnnotationAnalysisStatus | undefined;
}
