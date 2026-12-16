import type { CanvasEdge, GenerationConfig } from "../../../../../packages/shared/ipc/types";
import type { LocalCli, LocalCliStatus } from "../../../../../packages/shared/media/local-cli-media";

/** One reference image already resolved to an app-managed file. */
export interface LocalCliReference {
  path: string;
  role: Exclude<CanvasEdge["role"], "derived">;
}

/** A directory is the invocation identity: adapters create it non-recursively,
 * persist request.json before submitting and result.json after success, and
 * never run twice for the same directory. */
export interface LocalCliRunRequest {
  taskId: string;
  directory: string;
  assetDirectory: string;
  kind: "image" | "video";
  config: GenerationConfig;
  prompt: string;
  references: LocalCliReference[];
  signal: AbortSignal;
  onStage: (stage: string) => Promise<void>;
  onIdentity: (requestId: string) => Promise<void>;
  beforeSubmit: () => void;
}

export interface LocalCliRunResult {
  file: string;
  requestId: string;
  model: string;
}

export interface LocalCliAdapter {
  cli: LocalCli;
  /** Installation check only: never starts inference or reads credentials. */
  status(): Promise<LocalCliStatus>;
  run(request: LocalCliRunRequest): Promise<LocalCliRunResult>;
  /** Restart recovery reads the receipt only and never contacts the CLI. */
  readResult(directory: string): Promise<LocalCliRunResult>;
}
