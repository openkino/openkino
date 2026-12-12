import { constants as fsConstants, promises as fs } from "node:fs";
import { Readable } from "node:stream";
import type { FalLocalFileReference } from "../../../../packages/shared/models/fal-models";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import { falDiagnosticMessage, falUpstreamDetails } from "../../../../packages/shared/models/fal-diagnostics";
import {falAudioMetadata, type PlatformAudioMetadata} from '../../../../packages/shared/ipc/platform-audio';

const QUEUE_ORIGIN = "https://queue.fal.run";
const JSON_LIMIT = 2 * 1024 * 1024;
const ERROR_JSON_LIMIT = JSON_LIMIT;
const REQUEST_ID = /^[A-Za-z0-9_-]{1,256}$/;

export class FalError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly submissionUncertain = false,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = "FalError";
  }
}
export interface FalHandle {
  requestId: string;
  statusUrl: string;
  responseUrl: string;
  cancelUrl: string;
}
export interface FalOutput {
  role?: "last-frame";
  draftId?: string;
  seed?: number;
  url: string;
  kind: "image" | "video" | "audio";
  audioMetadata?: PlatformAudioMetadata;
  extension: string;
}
export interface FalStatus {
  status: "IN_QUEUE" | "IN_PROGRESS" | "COMPLETED";
  queuePosition?: number;
}
export type FalCancellation =
  "CANCELLATION_REQUESTED" | "ALREADY_COMPLETED" | "NOT_FOUND";
export interface FalTransport {
  /** Hosted jobs know their idempotency identity before POST. Persist it first. */
  preparedHandle?: FalHandle;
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
  ): Promise<FalHandle>;
  status(handle: FalHandle, signal?: AbortSignal): Promise<FalStatus>;
  result(
    handle: FalHandle,
    kind: "image" | "video" | "audio",
    signal?: AbortSignal,
  ): Promise<FalOutput[]>;
  cancel(handle: FalHandle, signal?: AbortSignal): Promise<FalCancellation>;
  download(
    output: FalOutput,
    destination: string,
    signal?: AbortSignal,
  ): Promise<void>;
}

function validateModel(model: string): void {
  if (
    typeof model !== "string" ||
    model.length > 200 ||
    !/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_.-]+)+$/.test(model) ||
    model.includes("..") ||
    ["workflows", "comfy"].includes(model.split("/")[0])
  )
    throw new FalError("无效 fal 模型路径", "INPUT");
}

/** Official fal-js queue.ts drops the sub-endpoint when retrieving existing jobs.
 * https://github.com/fal-ai/fal-js/blob/main/libs/client/src/queue.ts
 * No POST is performed by this helper or by status/result/cancel.
 */
export function recoverFalHandle(model: string, requestId: string): FalHandle {
  validateModel(model);
  if (typeof requestId !== "string" || !REQUEST_ID.test(requestId))
    throw new FalError("无效 fal 任务标识", "INPUT");
  const base = `${QUEUE_ORIGIN}/${model.split("/").slice(0, 2).join("/")}/requests/${requestId}`;
  return {
    requestId,
    statusUrl: `${base}/status`,
    responseUrl: base,
    cancelUrl: `${base}/cancel`,
  };
}

function queueUrl(raw: unknown, requestId?: string): string {
  if (typeof raw !== "string" || raw.length > 2048 || /[\\\s%]/.test(raw))
    throw new FalError("fal 返回不安全的任务地址", "UNSAFE_URL");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new FalError("fal 返回无效任务地址", "UNSAFE_URL");
  }
  if (
    url.origin !== QUEUE_ORIGIN ||
    url.username ||
    url.password ||
    url.hash ||
    url.search ||
    (requestId && !url.pathname.includes(`/requests/${requestId}`))
  )
    throw new FalError("fal 返回不安全的任务地址", "UNSAFE_URL");
  return url.href;
}

function mediaUrl(raw: unknown): string {
  if (typeof raw !== "string" || raw.length > 8192 || /[\\\s]/.test(raw))
    throw new FalError("fal 返回无效媒体地址", "UNSAFE_URL");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new FalError("fal 返回无效媒体地址", "UNSAFE_URL");
  }
  if (
    url.protocol !== "https:" ||
    url.port ||
    url.username ||
    url.password ||
    url.hash ||
    !(url.hostname === "fal.media" || url.hostname.endsWith(".fal.media"))
  )
    throw new FalError("只允许从 fal HTTPS 媒体存储下载结果", "UNSAFE_URL");
  return url.href;
}

function checkHandle(handle: FalHandle): void {
  if (
    !handle ||
    typeof handle.requestId !== "string" ||
    !REQUEST_ID.test(handle.requestId)
  )
    throw new FalError("无效 fal 任务标识", "INPUT");
  for (const [key, suffix] of [
    ["statusUrl", "/status"],
    ["cancelUrl", "/cancel"],
    ["responseUrl", ""],
  ] as const) {
    const url = new URL(queueUrl(handle[key], handle.requestId));
    const marker = `/requests/${handle.requestId}`;
    if (!(
      url.pathname.endsWith(`${marker}${suffix}`) ||
      (key === "responseUrl" && url.pathname.endsWith(`${marker}/response`))
    ))
      throw new FalError("fal 任务地址与操作不匹配", "UNSAFE_URL");
  }
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new FalError("fal 返回了无效响应", "PROTOCOL");
  return value as Record<string, unknown>;
}

/** Stem separators return one File per named field (demucs vocals/drums/…,
 * SAM Audio target/residual); keep each, tagged with the field it came from. */
function namedAudioFiles(value: Record<string, unknown>): Record<string, unknown>[] {
  return Object.entries(value).flatMap(([field, item]) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) return [];
    const file = item as Record<string, unknown>;
    if (typeof file.url !== "string") return [];
    const type = typeof file.content_type === "string" ? file.content_type : "";
    const audio = type.startsWith("audio/") || /\.(mp3|wav|ogg|m4a|flac)$/i.test(file.url.split("?")[0]);
    return audio ? [{ ...file, output_field: field }] : [];
  });
}

async function abortable<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) {
    void work.catch(() => {});
    throw new FalError("fal 请求已停止", "ABORTED");
  }
  return new Promise<T>((resolve, reject) => {
    const aborted = () => reject(new FalError("fal 请求已停止", "ABORTED"));
    signal.addEventListener("abort", aborted, { once: true });
    work
      .then(resolve, reject)
      .finally(() => signal.removeEventListener("abort", aborted));
  });
}

async function readBytes(
  response: Response,
  maxBytes: number,
  signal: AbortSignal,
): Promise<Uint8Array> {
  const declared = response.headers.get("content-length");
  if (declared && (!/^\d+$/.test(declared) || Number(declared) > maxBytes)) {
    void response.body?.cancel().catch(() => {});
    throw new FalError("fal 响应超过安全大小限制", "SIZE_LIMIT");
  }
  if (!response.body) throw new FalError("fal 返回空响应", "PROTOCOL");
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const chunk = await abortable(reader.read(), signal);
      if (chunk.done) break;
      total += chunk.value.byteLength;
      if (total > maxBytes)
        throw new FalError("fal 响应超过安全大小限制", "SIZE_LIMIT");
      parts.push(chunk.value);
    }
    return Buffer.concat(parts, total);
  } finally {
    void reader.cancel().catch(() => {});
  }
}

/** Read bounded upstream diagnostics and remove credentials and echoed inputs. */
async function outputAudioPolicyMessage(
  response: Response,
  signal: AbortSignal,
  key: string,
): Promise<string | undefined> {
  try {
    const bytes = await readBytes(response, ERROR_JSON_LIMIT, signal);
    const text = Buffer.from(bytes).toString("utf8");
    let decoded: unknown;
    try { decoded = JSON.parse(text); }
    catch {
      decoded = { message: text };
    }
    const value = typeof decoded === "string" ? { message: decoded } : record(decoded);
    const details = falUpstreamDetails(value, [key]);
    const append = (summary?: string) => [summary, details ? `上游错误详情：\n${details}` : undefined].filter(Boolean).join("\n");
    if (!Array.isArray(value.detail) || value.detail.length > 20) return append() || undefined;
    const inputDiagnostic = falDiagnosticMessage(value);
    if (inputDiagnostic) return append(inputDiagnostic);
    const audioRejected = value.detail.some((entry: unknown) => {
      const detail = record(entry);
      if (
        !Array.isArray(detail.loc) ||
        detail.loc.length !== 2 ||
        detail.loc[0] !== "body" ||
        detail.loc[1] !== "generated_video" ||
        detail.type !== "content_policy_violation" ||
        detail.msg !== "Output audio has sensitive content."
      )
        return false;
      return (
        record(record(detail.ctx).extra_info).reason ===
        "partner_validation_failed"
      );
    });
    if (audioRejected)
      return append("fal 生成结果的音轨未通过供应商内容审核；请勿自动重试。");
    return append() || undefined;
  } catch (error) {
    // Invalid/oversized diagnostics retain the authoritative HTTP classification.
    // Cancellation/timeout must still stop a stalled body reader promptly.
    if (signal.aborted) throw error;
  }
}

export interface FalUploadDiagnostic {
  uploadId: string;
  field: string;
  referenceNumber: number;
  attempt: number;
  phase: "start" | "response" | "error" | "retry" | "complete" | "failed";
  stage: string;
  elapsedMs: number;
  bytes: number;
  host?: string;
  code?: string;
}

export interface FalClientOptions {
  onUploadDiagnostic?: (event: FalUploadDiagnostic) => void;
  fetch?: typeof fetch;
  timeoutMs?: number;
  submitTimeoutMs?: number;
  uploadTimeoutMs?: number;
  downloadTimeoutMs?: number;
  downloadAttempts?: number;
  maxDownloadBytes?: number;
}

/** Native-process only. Never log input, request headers, or provider error bodies. */
export class FalClient implements FalTransport {
  #key: string;
  private readonly fetcher: typeof fetch;
  private readonly timeoutMs: number;
  private readonly submitTimeoutMs: number;
  private readonly uploadTimeoutMs: number | null;
  private readonly downloadTimeoutMs: number;
  private readonly downloadAttempts: number;
  private readonly maxDownloadBytes: number;
  private readonly onUploadDiagnostic?: (event: FalUploadDiagnostic) => void;
  constructor(key: string, options: FalClientOptions = {}) {
    if (
      typeof key !== "string" ||
      !key.trim() ||
      key.length > 4096 ||
      /[\r\n]/.test(key)
    )
      throw new FalError("无效 fal API Key", "AUTH");
    this.#key = key;
    this.onUploadDiagnostic = options.onUploadDiagnostic;
    this.fetcher = options.fetch ?? globalThis.fetch;
    this.timeoutMs = options.timeoutMs ?? 30_000;
    this.submitTimeoutMs =
      options.submitTimeoutMs ?? options.timeoutMs ?? 120_000;
    // Upload duration depends on the user's connection. No desktop deadline by
    // default; cancellation and remote transport failures still stop the upload.
    this.uploadTimeoutMs = options.uploadTimeoutMs ?? null;
    this.downloadTimeoutMs = options.downloadTimeoutMs ?? 600_000;
    this.downloadAttempts = options.downloadAttempts ?? 2;
    this.maxDownloadBytes = options.maxDownloadBytes ?? 512 * 1024 * 1024;
    if (
      ![
        this.timeoutMs,
        this.submitTimeoutMs,
        this.downloadTimeoutMs,
        this.maxDownloadBytes,
      ].every((v) => Number.isSafeInteger(v) && v > 0) ||
      this.timeoutMs > 180_000 ||
      this.submitTimeoutMs > 180_000 ||
      (this.uploadTimeoutMs !== null &&
        (!Number.isSafeInteger(this.uploadTimeoutMs) || this.uploadTimeoutMs <= 0)) ||
      !Number.isInteger(this.downloadAttempts) ||
      this.downloadAttempts < 1 ||
      this.downloadAttempts > 3 ||
      this.downloadTimeoutMs > 600_000 ||
      this.maxDownloadBytes > 2 * 1024 * 1024 * 1024
    )
      throw new FalError("无效 fal 传输限制", "INPUT");
  }
  private async bounded<T>(
    run: (signal: AbortSignal) => Promise<T>,
    signal?: AbortSignal,
    download = false,
    timeoutOverride?: number | null,
  ): Promise<T> {
    const controller = new AbortController();
    let timedOut = false;
    const cancel = () => controller.abort();
    signal?.addEventListener("abort", cancel, { once: true });
    if (signal?.aborted) controller.abort();
    const timer = timeoutOverride === null ? undefined : setTimeout(
      () => {
        timedOut = true;
        controller.abort();
      },
      timeoutOverride ?? (download ? this.downloadTimeoutMs : this.timeoutMs),
    );
    try {
      if (controller.signal.aborted)
        throw new FalError("fal 请求已停止", "ABORTED");
      return await run(controller.signal);
    } catch (error) {
      if (timedOut)
        throw new FalError("fal 请求超时；远端任务可能仍在运行", "TIMEOUT");
      if (controller.signal.aborted)
        throw new FalError("fal 请求已停止；远端任务可能仍在运行", "ABORTED");
      if (error instanceof FalError) throw error;
      // Do not reflect fetch errors: their text may contain credentials or URL parameters.
      throw new FalError("fal 网络或本地文件操作失败", "NETWORK");
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
    }
  }
  private async json(
    url: string,
    method: "GET" | "POST" | "PUT",
    signal: AbortSignal,
    input?: string,
    cancel = false,
  ): Promise<Record<string, unknown>> {
    queueUrl(url);
    const response = await abortable(
      this.fetcher(url, {
        method,
        redirect: "manual",
        signal,
        headers: {
          Authorization: `Key ${this.#key}`,
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        ...(input ? { body: input } : {}),
      }),
      signal,
    );
    // Never replay a paid POST by following a redirect. Queue operations have a fixed origin.
    if (response.status >= 300 && response.status < 400) {
      void response.body?.cancel().catch(() => {});
      throw new FalError(
        "fal 队列发生重定向，已拒绝转发凭证或重复提交",
        "REDIRECT",
        method === "POST",
      );
    }
    if (response.url) {
      try {
        queueUrl(response.url);
      } catch (error) {
        void response.body?.cancel().catch(() => {});
        throw error;
      }
    }
    if (!response.ok && !(cancel && [400, 404].includes(response.status))) {
      const policyMessage = await outputAudioPolicyMessage(response, signal, this.#key);
      throw new FalError(
        (response.status === 401 || response.status === 403
          ? "fal API Key 无效或没有此模型权限"
          : response.status === 402
            ? "fal 账户余额不足"
            : response.status === 422
              ? (policyMessage?.startsWith("fal ") ? policyMessage : "fal 拒绝模型输入参数")
              : `fal 请求失败（HTTP ${response.status}）`) + (policyMessage && !(response.status === 422 && policyMessage.startsWith("fal ")) ? `\n${policyMessage}` : ""),
        `HTTP_${response.status}`,
        method === "POST" &&
          (response.status >= 500 || response.status === 408),
      );
    }
    const bytes = await readBytes(response, JSON_LIMIT, signal);
    try {
      return record(JSON.parse(Buffer.from(bytes).toString("utf8")));
    } catch {
      throw new FalError("fal 返回了无法解析的响应", "PROTOCOL");
    }
  }
  /** Upload only reference fields. Never mutate the saved prompt or attachment identity.
   * Protocol: fal-ai/fal-js libs/client/src/storage.ts (fal-cdn-v3).
   * This runs before the paid queue submission; uploads never replay that POST.
   */
  async prepareInput(
    input: Record<string, unknown>,
    signal?: AbortSignal,
    onProgress?: (message: string) => Promise<void>,
  ): Promise<Record<string, unknown>> {
    const prepared = { ...input };
    const uploaded = new Map<string, string>();
    const upload = async (value: unknown, field: string): Promise<unknown> => {
      const local =
        value &&
        typeof value === "object" &&
        !Array.isArray(value) &&
        (value as Record<string, unknown>).type === "fal-local-file"
          ? (value as FalLocalFileReference)
          : undefined;
      if (!local && (typeof value !== "string" || !value.startsWith("data:")))
        return value;
      const cacheKey = local ? JSON.stringify(local) : (value as string);
      if (uploaded.has(cacheKey)) return uploaded.get(cacheKey)!;
      const match =
        !local &&
        typeof value === "string"
          ? /^data:((?:image|video|audio)\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(
              value,
            )
          : null;
      if (!local && !match) throw new FalError("参考素材编码无效", "INPUT");
      let stage = "初始化上传";
      const uploadId = randomUUID();
      const startedAt = Date.now();
      let attemptNumber = 1;
      const report = (phase: FalUploadDiagnostic["phase"], code?: string, host?: string) => {
        try {
          this.onUploadDiagnostic?.({ uploadId, field, referenceNumber: uploaded.size + 1, attempt: attemptNumber, phase, stage,
            elapsedMs: Date.now() - startedAt, bytes: local?.size ?? Buffer.byteLength(match![2], "base64"), code, host });
        } catch { /* Diagnostics must never interrupt generation. */ }
      };
      try {
        const url = await this.bounded(
          async (active) => {
            const uploadFetch: typeof fetch = async (url, init) => {
              const host = new URL(String(url)).hostname;
              report("start", undefined, host);
              try {
                const response = await this.fetcher(url, init);
                report("response", `HTTP_${response.status}`, host);
                return response;
              } catch (error) {
                const networkCode = error instanceof Error
                  ? /\bnet::(ERR_[A-Z_]+)\b/.exec(error.message)?.[1]
                  : undefined;
                report("error", active.aborted ? "ABORTED" : networkCode ?? "NETWORK", host);
                // Classify only fetch failures as retryable transport errors;
                // local file validation and receipt parsing must not be retried.
                throw new FalError("素材上传连接失败", "NETWORK");
              }
            };
            const attemptUpload = async () => {
              stage = "初始化上传";
              await onProgress?.(`准备上传第 ${uploaded.size + 1} 个参考素材`);
              let handle: Awaited<ReturnType<typeof fs.open>> | undefined;
              let bodyStream:
                | ReturnType<NonNullable<typeof handle>["createReadStream"]>
                | undefined;
              const abortStream = () => bodyStream?.destroy();
              try {
                let contentType = match?.[1] ?? "";
                let fileName = `reference.${contentType.split("/")[1]}`;
                if (local) {
                  const extension = (
                    {
                      "video/mp4": ".mp4",
                      "video/webm": ".webm",
                      "video/x-matroska": ".mkv",
                      "video/x-msvideo": ".avi",
                      "audio/mp4": ".m4a",
                      "audio/aac": ".aac",
                      "audio/ogg": ".ogg",
                      "audio/flac": ".flac",
                      "audio/aiff": ".aiff",
                      "video/quicktime": ".mov",
                      "audio/mpeg": ".mp3",
                      "audio/wav": ".wav",
                    } as Record<string, string>
                  )[local.mimeType];
                  if (
                    !extension ||
                    (/(?:^|_)video_urls?$/.test(field)
                      ? !local.mimeType.startsWith("video/")
                      : /(?:^|_)audio_urls?$/.test(field)
                        ? !local.mimeType.startsWith("audio/")
                        : true) ||
                    typeof local.path !== "string" ||
                    !path.isAbsolute(local.path) ||
                    (path.extname(local.path).toLowerCase() !== extension && !(local.mimeType === "video/mp4" && path.extname(local.path).toLowerCase() === ".m4v")) ||
                    !Number.isSafeInteger(local.size) ||
                    local.size <= 0 ||
                    input.task !== "editing" && local.size >
                      (/(?:^|_)video_urls?$/.test(field) || field === "audio_url"
                        ? 200
                        : 15) *
                        1_000_000 ||
                    !(typeof local.dev === "bigint" || Number.isSafeInteger(local.dev)) ||
                    !(typeof local.ino === "bigint" || Number.isSafeInteger(local.ino)) ||
                    !Number.isFinite(local.mtimeMs)
                  )
                    throw new FalError("参考媒体来源无效", "INPUT");
                  if ((await fs.realpath(local.path)) !== local.path)
                    throw new FalError("参考媒体路径已变化", "INPUT");
                  handle = await fs.open(
                    local.path,
                    fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW,
                  );
                  const stat = await handle.stat({ bigint: true });
                  if (
                    !stat.isFile() ||
                    Number(stat.size) !== local.size ||
                    stat.dev !== BigInt(local.dev) ||
                    stat.ino !== BigInt(local.ino) ||
                    Math.abs(Number(stat.mtimeMs) - local.mtimeMs) > 1
                  )
                    throw new FalError("参考媒体已变化，请重新选择", "INPUT");
                  contentType = local.mimeType;
                  fileName = `reference${extension}`;
                }
                const response = await abortable(
                  uploadFetch(
                    "https://rest.fal.ai/storage/upload/initiate?storage_type=fal-cdn-v3",
                    {
                      method: "POST",
                      redirect: "manual",
                      signal: active,
                      headers: {
                        Authorization: `Key ${this.#key}`,
                        "Content-Type": "application/json",
                      },
                      body: JSON.stringify({
                        content_type: contentType,
                        file_name: fileName,
                      }),
                    },
                  ),
                  active,
                );
                if (!response.ok) {
                const details = await outputAudioPolicyMessage(response, active, this.#key);
                  throw new FalError(
                  "素材上传初始化失败" + (details ? `\n${details}` : ""),
                    `HTTP_${response.status}`,
                  );
                }
                const receipt = JSON.parse(
                  Buffer.from(
                    await readBytes(response, JSON_LIMIT, active),
                  ).toString("utf8"),
                );
                const uploadUrl = mediaUrl(receipt.upload_url);
                const fileUrl = mediaUrl(receipt.file_url);
                stage = "上传文件";
              await onProgress?.(`上传第 ${uploaded.size + 1} 个参考素材 · ${((local?.size ?? Buffer.byteLength(match![2], "base64")) / 1_000_000).toFixed(2)} MB${attemptNumber > 1 ? ` · 第 ${attemptNumber} 次尝试` : ""}`);
                let result: Response;
                if (local) {
                  bodyStream = handle!.createReadStream({ autoClose: false });
                  active.addEventListener("abort", abortStream, { once: true });
                  const request: RequestInit & { duplex: "half" } = {
                    method: "PUT",
                    redirect: "manual",
                    signal: active,
                    headers: {
                      "Content-Type": contentType,
                    },
                    body: Readable.toWeb(bodyStream) as unknown as BodyInit,
                    duplex: "half",
                  };
                  result = await abortable(
                    uploadFetch(uploadUrl, request),
                    active,
                  );
                  const stat = await handle!.stat({ bigint: true });
                  if (
                    Number(stat.size) !== local.size ||
                    stat.dev !== BigInt(local.dev) ||
                    stat.ino !== BigInt(local.ino) ||
                    Math.abs(Number(stat.mtimeMs) - local.mtimeMs) > 1
                  )
                    throw new FalError("上传期间参考媒体已变化", "INPUT");
                } else {
                  const bytes = Buffer.from(match![2], "base64");
                  result = await abortable(
                    uploadFetch(uploadUrl, {
                      method: "PUT",
                      redirect: "manual",
                      signal: active,
                      headers: { "Content-Type": contentType },
                      body: new Uint8Array(bytes),
                    }),
                    active,
                  );
                }
              if (!result.ok) {
                const details = await outputAudioPolicyMessage(result, active, this.#key);
                throw new FalError("素材上传失败" + (details ? `\n${details}` : ""), `HTTP_${result.status}`);
              }
              void result.body?.cancel().catch(() => {});
                return fileUrl;
              } finally {
                active.removeEventListener("abort", abortStream);
                bodyStream?.destroy();
                await handle?.close();
              }
            };
            // Only storage operations may be replayed. Honor cancellation and any
            // explicitly configured deadline; never replay a paid queue POST.
            for (let attempt = 0; ; attempt++) {
              attemptNumber = attempt + 1;
              try {
                return await attemptUpload();
              } catch (error) {
                if (
                  active.aborted ||
                  attempt >= 2 ||
                  !(error instanceof FalError) ||
                  ![
                    "NETWORK",
                    "HTTP_408",
                    "HTTP_429",
                    "HTTP_500",
                    "HTTP_502",
                    "HTTP_503",
                    "HTTP_504",
                  ].includes(error.code)
                )
                  throw error;
                report("retry", error.code);
                await delay(1000 * (attempt + 1), undefined, {
                  signal: active,
                });
              }
            }
          },
          signal,
          false,
          this.uploadTimeoutMs,
        );
        report("complete");
        uploaded.set(cacheKey, url);
        return url;
      } catch (error) {
        const code = error instanceof FalError ? error.code : "NETWORK";
        report("failed", code);
        throw new FalError(
          `参考素材${stage}失败（${code}），尚未提交视频/图片生成任务。` +
            (error instanceof FalError && error.message.includes("上游错误详情：") ? `\n${error.message}` : ""),
          `UPLOAD_${code}`,
        );
      }
    };
    for (const field of [
      "image_url",
      "first_frame_url",
      "last_frame_url",
      "reference_image_urls",
      "video_url",
      "end_image_url",
      "mask_url",
      "image_urls",
      "video_urls",
      "audio_url",
      "audio_urls",
      "start_image_url",
      "reference_image_urls",
      "reference_video_urls",
      "reference_audio_urls",
      "target_audio_url",
    ]) {
      if (!(field in prepared)) continue;
      const value = prepared[field];
      if (Array.isArray(value)) {
        const values: unknown[] = [];
        for (const item of value) values.push(await upload(item, field));
        prepared[field] = values;
      } else prepared[field] = await upload(value, field);
    }
    if ("elements" in prepared) {
      if (!Array.isArray(prepared.elements))
        throw new FalError("Kling O3 elements 输入无效", "INPUT");
      prepared.elements = await Promise.all(
        prepared.elements.map(async (item) => {
          if (!item || typeof item !== "object" || Array.isArray(item))
            throw new FalError("Kling O3 element 输入无效", "INPUT");
          const element = { ...(item as Record<string, unknown>) };
          if ("frontal_image_url" in element)
            element.frontal_image_url = await upload(
              element.frontal_image_url,
              "frontal_image_url",
            );
          if ("reference_image_urls" in element) {
            if (!Array.isArray(element.reference_image_urls))
              throw new FalError("Kling O3 角色参考图片列表无效", "INPUT");
            const urls: unknown[] = [];
            for (const value of element.reference_image_urls)
              urls.push(await upload(value, "reference_image_urls"));
            element.reference_image_urls = urls;
          }
          return element;
        }),
      );
    }
    return prepared;
  }

  async submit(
    model: string,
    input: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<FalHandle> {
    validateModel(model);
    for (const field of [
      "image_url",
      "first_frame_url",
      "last_frame_url",
      "reference_image_urls",
      "video_url",
      "end_image_url",
      "mask_url",
      "image_urls",
      "video_urls",
      "audio_url",
      "audio_urls",
      "start_image_url",
      "reference_image_urls",
      "reference_video_urls",
      "reference_audio_urls",
      "target_audio_url",
    ]) {
      const value = input[field];
      if (value === undefined) continue;
      const refs = Array.isArray(value) ? value : [value];
      if (
        refs.some((ref) => typeof ref !== "string" || ref.startsWith("data:"))
      )
        throw new FalError("参考素材尚未完成上传，不会提交生成任务", "INPUT");
    }
    if ("elements" in input) {
      if (!Array.isArray(input.elements))
        throw new FalError("Kling O3 elements 输入无效", "INPUT");
      for (const item of input.elements) {
        if (!item || typeof item !== "object" || Array.isArray(item))
          throw new FalError("Kling O3 element 输入无效", "INPUT");
        const element = item as Record<string, unknown>;
        const urls = [
          ...(element.frontal_image_url === undefined
            ? []
            : [element.frontal_image_url]),
          ...(Array.isArray(element.reference_image_urls)
            ? element.reference_image_urls
            : [element.reference_image_urls]),
        ];
        if (
          urls.some((url) => typeof url !== "string" || url.startsWith("data:"))
        )
          throw new FalError(
            "Kling O3 角色参考尚未完成上传，不会提交生成任务",
            "INPUT",
          );
      }
    }
    let body: string;
    try {
      body = JSON.stringify(input);
    } catch {
      throw new FalError("无效 fal 输入", "INPUT");
    }
    if (!body)
      throw new FalError("fal 输入无效", "INPUT");
    if (signal?.aborted) throw new FalError("任务在提交前已停止", "ABORTED");
    let acceptedRequestId: string | undefined;
    try {
      return await this.bounded(
        async (active) => {
          const value = await this.json(
            `${QUEUE_ORIGIN}/${model}`,
            "POST",
            active,
            body,
          );
          if (
            typeof value.request_id !== "string" ||
            !REQUEST_ID.test(value.request_id)
          )
            throw new FalError(
              "fal 未返回有效任务编号，请勿自动重试以免重复扣费",
              "PROTOCOL",
            );
          acceptedRequestId = value.request_id;
          const canonical = recoverFalHandle(model, value.request_id);
          const handle = {
            requestId: value.request_id,
            statusUrl:
              value.status_url === undefined
                ? canonical.statusUrl
                : queueUrl(value.status_url, value.request_id),
            responseUrl:
              value.response_url === undefined
                ? canonical.responseUrl
                : queueUrl(value.response_url, value.request_id),
            cancelUrl:
              value.cancel_url === undefined
                ? canonical.cancelUrl
                : queueUrl(value.cancel_url, value.request_id),
          };
          checkHandle(handle);
          return handle;
        },
        signal,
        false,
        this.submitTimeoutMs,
      );
    } catch (error) {
      if (error instanceof FalError) {
        const definite =
          /^HTTP_4\d\d$/.test(error.code) && error.code !== "HTTP_408";
        throw new FalError(
          error.message,
          error.code,
          !definite,
          acceptedRequestId,
        );
      }
      throw new FalError(
        "无法确认 fal 是否接收任务，请勿自动重试以免重复扣费",
        "NETWORK",
        true,
        acceptedRequestId,
      );
    }
  }
  async status(handle: FalHandle, signal?: AbortSignal): Promise<FalStatus> {
    checkHandle(handle);
    return this.bounded(async (active) => {
      const value = await this.json(handle.statusUrl, "GET", active);
      if (
        value.request_id !== undefined &&
        value.request_id !== handle.requestId
      )
        throw new FalError("fal 状态与任务不匹配", "PROTOCOL");
      if (
        !["IN_QUEUE", "IN_PROGRESS", "COMPLETED"].includes(String(value.status))
      )
        throw new FalError("fal 返回未知任务状态", "PROTOCOL");
      if (value.error || value.error_type)
        throw new FalError(
          "fal 模型执行失败；COMPLETED 不代表生成成功" + `\n${falUpstreamDetails(value, [this.#key]) ?? ""}`,
          "PROVIDER",
        );
      return {
        status: value.status as FalStatus["status"],
        ...(Number.isSafeInteger(value.queue_position) &&
        Number(value.queue_position) >= 0
          ? { queuePosition: Number(value.queue_position) }
          : {}),
      };
    }, signal);
  }
  async result(
    handle: FalHandle,
    kind: "image" | "video" | "audio",
    signal?: AbortSignal,
  ): Promise<FalOutput[]> {
    checkHandle(handle);
    if (!["image", "video", "audio"].includes(kind))
      throw new FalError("无效 fal 输出类型", "INPUT");
    return this.bounded(async (active) => {
      const value = await this.json(handle.responseUrl, "GET", active);
      if (value.error || value.error_type)
        throw new FalError("fal 模型执行失败\n" + (falUpstreamDetails(value, [this.#key]) ?? ""), "PROVIDER");
      const audioValue = kind === 'audio' && value.data && typeof value.data === 'object' && !Array.isArray(value.data) ? record(value.data) : value;
      const audioItems = audioValue.audios ?? audioValue.audio_files ?? audioValue.outputs ?? audioValue.results ?? audioValue.files ?? (Array.isArray(audioValue.audio) ? audioValue.audio : undefined) ?? (Array.isArray(value.data) ? value.data : undefined);
      const single = audioValue.audio ?? audioValue.audio_file ?? (audioValue.url || audioValue.audio_url ? audioValue : undefined);
      const items = kind === "image" ? value.images??(value.image?[value.image]:[]) : kind === 'audio'
        ? (Array.isArray(audioItems) ? audioItems : single ? [single] : namedAudioFiles(audioValue)) : (Array.isArray(value.videos)?value.videos:[value.video]);
      if (!Array.isArray(items) || items.length < 1)
        throw new FalError("fal 未返回预期媒体结果", "PROTOCOL");
      return items.map((item) => {
        const entry = kind === 'audio' && typeof item === 'string' ? {url:item} : record(item);
        const candidate = kind === 'audio' ? entry.audio ?? entry.audio_file ?? entry : entry;
        const file = typeof candidate === 'string' ? {url:candidate} : record(candidate);
        const url = mediaUrl(file.url ?? (kind === 'audio' ? file.audio_url : undefined));
        const contentType =
          typeof file.content_type === "string"
            ? file.content_type.split(";")[0].toLowerCase()
            : "";
        const ext = path.extname(new URL(url).pathname).toLowerCase();
        const extension =
          kind === 'audio' ? (['.mp3','.wav','.ogg','.m4a','.flac'].includes(ext) ? ext : ({'audio/wav':'.wav','audio/x-wav':'.wav','audio/ogg':'.ogg','audio/mp4':'.m4a','audio/flac':'.flac'} as Record<string,string>)[contentType] ?? '.mp3') : kind === "video"
            ? (contentType==="video/webm"||ext===".webm"?".webm":contentType==="video/quicktime"||ext===".mov"?".mov":".mp4")
            : contentType === "image/jpeg"
              ? ".jpg"
              : contentType === "image/webp"
                ? ".webp"
                : contentType === "image/png"
                  ? ".png"
                  : [".png", ".jpg", ".jpeg", ".webp"].includes(ext)
                    ? ext
                    : ".png";
        if (
          contentType &&
          !(
            kind === "image"
              ? ["image/png", "image/jpeg", "image/webp"]
              : kind === 'audio' ? ['audio/mpeg','audio/mp3','audio/wav','audio/x-wav','audio/ogg','audio/mp4','audio/flac','application/octet-stream'] : ["video/mp4","video/webm","video/quicktime"]
          ).includes(contentType)
        )
          throw new FalError("fal 返回不支持的媒体类型", "PROTOCOL");
        const draftId = kind === "video" ? value.draft_id : undefined;
        if (
          draftId != null &&
          (typeof draftId !== "string" ||
            !draftId.trim() ||
            draftId.length > 8192)
        )
          throw new FalError("fal 返回无效草稿标识", "PROTOCOL");
        return {
          url,
          kind,
          ...(kind === 'audio' ? { audioMetadata: falAudioMetadata({...audioValue,...entry}, new URL(handle.responseUrl).pathname.startsWith('/mureka/')) } : {}),
          extension,
          ...(typeof draftId === "string"
            ? {
                draftId,
                ...(Number.isSafeInteger(value.seed)
                  ? { seed: value.seed as number }
                  : {}),
              }
            : {}),
        };
      });
    }, signal);
  }
  async cancel(
    handle: FalHandle,
    signal?: AbortSignal,
  ): Promise<FalCancellation> {
    checkHandle(handle);
    return this.bounded(async (active) => {
      const value = await this.json(
        handle.cancelUrl,
        "PUT",
        active,
        undefined,
        true,
      );
      if (
        !["CANCELLATION_REQUESTED", "ALREADY_COMPLETED", "NOT_FOUND"].includes(
          String(value.status),
        )
      )
        throw new FalError(
          "fal 未确认取消请求；远端任务可能仍在运行",
          "PROTOCOL",
        );
      return value.status as FalCancellation;
    }, signal);
  }
  /** Caller supplies a fresh path inside its own temporary directory, then imports it.
   * Download is streamed, exclusive-create, fsynced, and removed on failure.
   * No auth header ever leaves queue.fal.run. Every CDN redirect is validated.
   */
  async download(
    output: FalOutput,
    destination: string,
    signal?: AbortSignal,
  ): Promise<void> {
    for (let attempt = 0; attempt < this.downloadAttempts; attempt++) {
      try {
        return await this.downloadOnce(output, destination, signal);
      } catch (error) {
        if (
          signal?.aborted ||
          attempt + 1 === this.downloadAttempts ||
          !(error instanceof FalError) ||
          !["TIMEOUT", "NETWORK", "DOWNLOAD_TRANSIENT"].includes(error.code)
        )
          throw error;
        // Only retry this credential-free GET, after partial-file cleanup.
        // Never retry a queue POST, unsafe URL, invalid content or local file error.
        await delay(1000 * (attempt + 1), undefined, { signal });
      }
    }
  }
  private async downloadOnce(
    output: FalOutput,
    destination: string,
    signal?: AbortSignal,
  ): Promise<void> {
    if (!path.isAbsolute(destination))
      throw new FalError("媒体下载路径必须是绝对路径", "INPUT");
    const firstUrl = mediaUrl(output.url);
    return this.bounded(
      async (active) => {
        let url = firstUrl;
        let response: Response | undefined;
        for (let hops = 0; hops <= 3; hops++) {
          response = await abortable(
            this.fetcher(url, {
              method: "GET",
              redirect: "manual",
              signal: active,
            }),
            active,
          );
          if (response.url) {
            try {
              mediaUrl(response.url);
            } catch (error) {
              void response.body?.cancel().catch(() => {});
              throw error;
            }
          }
          if (response.status >= 300 && response.status < 400) {
            const location = response.headers.get("location");
            void response.body?.cancel().catch(() => {});
            if (!location || hops === 3)
              throw new FalError("fal 媒体重定向过多或无效", "REDIRECT");
            url = mediaUrl(new URL(location, url).href);
            continue;
          }
          break;
        }
        if (response?.status !== 200 || !response.body) {
          void response?.body?.cancel().catch(() => {});
          throw new FalError(
            "fal 媒体下载失败",
            response && [408, 429, 500, 502, 503, 504].includes(response.status)
              ? "DOWNLOAD_TRANSIENT"
              : "DOWNLOAD",
          );
        }
        const declared = response.headers.get("content-length");
        if (
          declared &&
          (!/^\d+$/.test(declared) || Number(declared) > this.maxDownloadBytes)
        ) {
          void response.body.cancel().catch(() => {});
          throw new FalError("fal 媒体超过安全大小限制", "SIZE_LIMIT");
        }
        const type = response.headers
          .get("content-type")
          ?.split(";")[0]
          .toLowerCase();
        if (
          type &&
          ![
            "application/octet-stream",
            ...(output.kind === "image"
              ? ["image/png", "image/jpeg", "image/webp"]
              : output.kind === 'audio' ? ['audio/mpeg','audio/mp3','audio/wav','audio/x-wav','audio/ogg','audio/mp4','audio/flac'] : ["video/mp4","video/webm","video/quicktime"]),
          ].includes(type)
        ) {
          void response.body.cancel().catch(() => {});
          throw new FalError("fal 下载内容不是预期媒体类型", "PROTOCOL");
        }
        if (active.aborted) {
          void response.body.cancel().catch(() => {});
          throw new FalError("fal 下载已停止", "ABORTED");
        }
        const file = await fs.open(destination, "wx", 0o600).catch((error) => {
          void response!.body?.cancel().catch(() => {});
          throw new FalError("无法创建本地下载文件；不会覆盖现有文件", "FILE");
        });
        const reader = response.body.getReader();
        let total = 0;
        let success = false;
        try {
          while (true) {
            const chunk = await abortable(reader.read(), active);
            if (chunk.done) break;
            total += chunk.value.byteLength;
            if (total > this.maxDownloadBytes)
              throw new FalError("fal 媒体超过安全大小限制", "SIZE_LIMIT");
            await file.writeFile(chunk.value);
          }
          if (!total || (declared && Number(declared) !== total))
            throw new FalError("fal 媒体下载不完整", "DOWNLOAD");
          if (active.aborted) throw new FalError("fal 下载已停止", "ABORTED");
          await file.sync();
          success = true;
        } finally {
          void reader.cancel().catch(() => {});
          await file.close();
          if (!success) await fs.unlink(destination).catch(() => {});
        }
      },
      signal,
      true,
    );
  }
}
