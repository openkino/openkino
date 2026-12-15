import { z } from "zod";

export interface AnnotationAnalysisStart {
  projectId: string;
  nodeIds?: string[];
  model: string;
  maxCalls: number;
  maxCostUSD: number;
  perCallUSD: number;
  videoTimes?: number[];
}
export interface AnnotationAnalysisStatus {
  runId: string;
  projectId: string;
  state: "enabled" | "cancelled" | "budget_exhausted" | "error";
  working: boolean;
  submittedCalls: number;
  reservedUSD: number;
  reportedUSD: number;
  appliedNodes: number;
  unknownRequests: number;
  error?: string;
}
export interface AnnotationAnalysisConfig {
  provider: string;
  models: { id: string; label: string }[];
  defaultModel: string;
  unavailableReason?: string;
}
/** One admission schema for native UI, Agent tools and executor activation. */
export const analysisActivationSchema = z
  .object({
    projectId: z.string().regex(/^[A-Za-z0-9_-]{1,160}$/),
    nodeIds: z.array(z.string().min(1).max(160)).min(1).max(2000).optional(),
    model: z.string().min(1).max(160),
    provider: z.string().min(1).max(80),
    analysisVersion: z.string().min(1).max(80),
    maxCalls: z.number().int().min(1).max(200),
    maxCostUSD: z.number().finite().min(0.01).max(100),
    perCallUSD: z.number().finite().min(0.01).max(5),
    videoTimes: z.array(z.number().finite().min(0).max(86400)).min(1).max(4).optional(),
  })
  .strict()
  .refine(v => v.perCallUSD <= v.maxCostUSD, "单次预算不能超过总预算");
export type AnalysisActivation = z.infer<typeof analysisActivationSchema>;
