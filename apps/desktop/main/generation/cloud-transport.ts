import type { PlatformAudioMetadata } from '../../../../packages/shared/ipc/platform-audio';

export class CloudError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly submissionUncertain = false,
  ) {
    super(message);
    this.name = 'CloudError';
  }
}
export interface CloudHandle {
  requestId: string;
  statusUrl?: string;
  /** True when submit() already received a completed remote payload (no polling needed). */
  remoteCompleted?: boolean;
  kind?: 'image' | 'video' | 'audio';
}
export interface CloudOutput {
  role?: 'last-frame';
  url: string;
  kind: 'image' | 'video' | 'audio';
  audioMetadata?: PlatformAudioMetadata;
  /** Optional display label for multi-track outputs (e.g. stem separation track type/description). */
  label?: string;
  extension: string;
  /** Present when a secondary output (e.g. video last frame) failed to fetch while primary media succeeded. */
  downloadError?: string;
}
export interface CloudStatus {
  status: 'IN_QUEUE' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
}
export interface CloudSubmitOptions {
  /** Called after preparing the actual request. No await is allowed between
   * the synchronous final check and the network send. */
  authorize?: () => Promise<void>;
  beforeSend?: () => void;
  /** Stable per-task intent key sent as Idempotency-Key so the gateway deduplicates retries. */
  idempotencyKey?: string;
  /** True when prepare() already staged reference media for this payload. */
  alreadyPrepared?: boolean;
}
export interface CloudResultOptions {
  onlyRole?: 'last-frame';
  /** Verify any previously persisted primary before fetching its body again. */
  savedPrimary?: (index: number) => Promise<Pick<CloudOutput, 'url' | 'extension'> | undefined>;
}
export interface CloudTransport {
  /** Only implement when supported by the provider. Never probe by resubmitting. */
  lookup?(idempotencyKey: string, signal?: AbortSignal): Promise<CloudHandle | null>;
  /** This requests cancellation. Only a subsequent original-order status is authoritative. */
  cancel?(handle: CloudHandle, signal?: AbortSignal): Promise<unknown>;
  /** Optional pre-submit media upload stage; runs before final validation and paid submission. */
  prepare?(model: string, input: Record<string, unknown>, signal?: AbortSignal): Promise<Record<string, unknown>>;
  submit(
    model: string,
    input: Record<string, unknown>,
    signal?: AbortSignal,
    options?: CloudSubmitOptions,
  ): Promise<CloudHandle>;
  status(handle: CloudHandle, signal?: AbortSignal): Promise<CloudStatus>;
  result(
    handle: CloudHandle,
    kind: 'image' | 'video' | 'audio',
    signal?: AbortSignal,
    options?: CloudResultOptions,
  ): Promise<CloudOutput[]>;
  download(output: CloudOutput, destination: string, signal?: AbortSignal): Promise<void>;
}
