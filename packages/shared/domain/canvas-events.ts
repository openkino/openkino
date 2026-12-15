import { z } from "zod";
import type { GenerationTask } from "../ipc/types";

export const canvasTaskEventTypes = ["task.succeeded", "task.failed", "task.cancelled", "task.interrupted"] as const;
export const canvasWaitEventsSchema = z
  .object({
    afterSeq: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
    types: z.array(z.enum(canvasTaskEventTypes)).min(1).max(4).optional(),
    taskIds: z.array(z.string().min(1).max(200)).min(1).max(50).optional(),
    waitMs: z.number().int().min(0).max(120000).default(30000),
  })
  .strict();
export type CanvasWaitEventsArgs = z.infer<typeof canvasWaitEventsSchema>;
export interface CanvasTaskEvent {
  seq: number;
  projectId: string;
  type: (typeof canvasTaskEventTypes)[number];
  taskId: string;
  nodeId: string;
  nodeTitle?: string;
  kind: GenerationTask["kind"];
  status: "succeeded" | "failed" | "cancelled" | "interrupted";
  resultAssetIds: string[];
  resultNodeIds?: string[];
  error?: string;
  at: string;
  deepLink: string;
}
export interface CanvasWaitEventsResult {
  projectId: string;
  streamId: string;
  events: CanvasTaskEvent[];
  lastSeq: number;
  oldestSeq: number;
  historyLost: boolean;
  timedOut: boolean;
}
