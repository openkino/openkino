import type { PlatformAudioMetadata } from "../../../../packages/shared/ipc/platform-audio";

export class CloudError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly submissionUncertain = false,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = "CloudError";
  }
}
export interface CloudHandle {
  requestId: string;
  statusUrl: string;
  responseUrl: string;
  cancelUrl: string;
}
export interface CloudOutput {
  role?: "last-frame";
  seed?: number;
  url: string;
  kind: "image" | "video" | "audio";
  audioMetadata?: PlatformAudioMetadata;
  extension: string;
}
export interface CloudStatus {
  status: "IN_QUEUE" | "IN_PROGRESS" | "COMPLETED";
  queuePosition?: number;
}
export type CloudCancellation =
  "CANCELLATION_REQUESTED" | "ALREADY_COMPLETED" | "NOT_FOUND";
export interface CloudTransport {
  /** Hosted jobs know their idempotency identity before POST. Persist it first. */
  preparedHandle?: CloudHandle;
  textResult?(signal?: AbortSignal): Promise<string>;
  prepareInput?(
    input: Record<string, unknown>,
    signal?: AbortSignal,
    onProgress?: (message: string) => Promise<void>,
  ): Promise<Record<string, unknown>>;
  submit(
    model: string,
    input: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<CloudHandle>;
  status(handle: CloudHandle, signal?: AbortSignal): Promise<CloudStatus>;
  result(
    handle: CloudHandle,
    kind: "image" | "video" | "audio",
    signal?: AbortSignal,
  ): Promise<CloudOutput[]>;
  cancel(handle: CloudHandle, signal?: AbortSignal): Promise<CloudCancellation>;
  download(
    output: CloudOutput,
    destination: string,
    signal?: AbortSignal,
  ): Promise<void>;
}
