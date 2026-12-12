import type { PlatformAudioMetadata } from "../../../../packages/shared/ipc/platform-audio";

export class CloudError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly submissionUncertain = false,
  ) {
    super(message);
    this.name = "CloudError";
  }
}
export interface CloudHandle {
  requestId: string;
  statusUrl?: string;
}
export interface CloudOutput {
  role?: "last-frame";
  url: string;
  kind: "image" | "video" | "audio";
  audioMetadata?: PlatformAudioMetadata;
  extension: string;
}
export interface CloudStatus {
  status: "IN_QUEUE" | "IN_PROGRESS" | "COMPLETED";
}
export interface CloudTransport {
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
  download(
    output: CloudOutput,
    destination: string,
    signal?: AbortSignal,
  ): Promise<void>;
}
