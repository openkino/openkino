import type {
  GenerationConfig,
  GenerationReference,
  GenerationTask,
  MediaAsset,
  Project,
  TaskStatus,
} from "../ipc/types";
import type { PromptDocument } from "../media/prompt-document";

export const HISTORY_PAGE_LIMIT = 100;
export const HISTORY_SELECTION_LIMIT = 100;
/** A saved fal request may still finish remotely; query it before any new paid submission. */
export const hasUnresolvedFalRequest = (
  task: Pick<GenerationTask, "config" | "status" | "providerRequestId">,
): boolean =>
  ["fal", "byteplus", "local_cli", "xai", "vertex"].includes(task.config.provider) &&
  task.status === "interrupted" &&
  Boolean(task.providerRequestId);
export const HISTORY_SKIP_REASONS = [
  "no-result",
  "missing-source",
  "missing-task",
  "stale",
  "missing-asset",
  "missing-file",
  "unsafe-file",
  "invalid-kind",
] as const;
export type HistorySkipReason = (typeof HISTORY_SKIP_REASONS)[number];
export interface HistoryQuery {
  scope: "current" | "all";
  /** Explicit context even for all-project queries; never inferred from active state. */
  projectId: string;
  search?: string;
  kind?: "all" | "text" | "image" | "video" | "audio";
  limit?: number;
  cursor?: string;
}
export interface HistorySelection {
  sourceProjectId: string;
  /** Stable history record handle; Agent image records do not create native tasks. */
  taskId: string;
  assetId?: string;
  fingerprint: string;
}
export type HistoryAsset = Pick<
  MediaAsset,
  "id" | "name" | "kind" | "url" | "width" | "height" | "duration"
>;
export type HistoryStatusNote =
  | { code: "localInterrupted" | "byteplusUnknown" | "textUnknown" | "googleUnsubmitted" | "googleUnknown" }
  | { code: "savedRequest"; provider: "fal" | "xAI" | "BytePlus" | "Google" }
  | { code: "diagnostic"; detail: string };
export type HistoryRestoreWarning = "referencesChanged";

export interface HistoryItem extends HistorySelection {
  /** JSON tuple identity, independent of pagination, source node deletion and title. */
  id: string;
  sourceProjectName: string;
  nodeId: string;
  sourceNodeId: string;
  kind: "text" | "image" | "video" | "audio";
  title?: string;
  prompt: string;
  promptDocument?: PromptDocument;
  inputReferences?: GenerationReference[];
  config: GenerationConfig | { provider: "agent"; model: string; ratio?: never; resolution?: never };
  status: TaskStatus;
  recoveringLocalResult?: true;
  /** Safe, user-facing explanation of a provider's interrupted billing state. */
  statusNote?: HistoryStatusNote;
  progress: number;
  createdAt: string;
  updatedAt: string;
  asset?: HistoryAsset;
  resultText?: string;
  recoverable: boolean;
  reason?: HistorySkipReason;
  canResume: boolean;
  /** Native rechecks the full selection before any newly billed request. */
  canRetry: boolean;
}
export interface HistoryPage {
  items: HistoryItem[];
  total: number;
  nextCursor?: string;
}
export interface HistorySkipped {
  selection: HistorySelection;
  reason: HistorySkipReason;
}
export interface HistoryRestoreRequest {
  destinationProjectId: string;
  destinationRevision: number;
  /** Canvas-space center of the restored one-node or three-column layout. */
  point: { x: number; y: number };
  selections: HistorySelection[];
}
export interface HistoryRestoreResult {
  project: Project;
  nodeIds: string[];
  /** Exactly parallel to nodeIds; remove only these from retained UI selection. */
  appliedSelections: HistorySelection[];
  skipped: HistorySkipped[];
  warnings?: HistoryRestoreWarning[];
}
/** Keep this original value when later pages refresh; never silently replace its fingerprint. */
export function selectionFromHistory(item: HistorySelection): HistorySelection {
  return {
    sourceProjectId: item.sourceProjectId,
    taskId: item.taskId,
    ...(item.assetId === undefined ? {} : { assetId: item.assetId }),
    fingerprint: item.fingerprint,
  };
}
