import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import {
  byokService,
  isPrivateOrReservedIp,
  normalizeCustomBaseUrl,
  parseByokModelId,
  validateSafeBaseUrl,
  type ByokServiceId,
} from "../../../../packages/shared/ipc/byok";
import { byokFetch, redactSecrets, type DnsLookup } from "./byok-door";
import { FalError, type FalHandle, type FalOutput, type FalTransport } from "./fal";

const TEST_TIMEOUT_MS = 15_000;
const GENERATE_TIMEOUT_MS = 8 * 60_000;

export interface ByokConnectionTestResult {
  ok: boolean;
  models?: string[];
  error?: string;
}

function resolveServiceBaseUrl(service: ByokServiceId, customBaseUrl?: string): string {
  if (service !== "openai-compatible") return byokService(service).defaultBaseUrl;
  const normalized = normalizeCustomBaseUrl(customBaseUrl ?? "");
  if (!normalized) throw new Error("Custom OpenAI-compatible gateway requires a base URL.");
  return normalized;
}

function extractModelIds(payload: unknown): string[] {
  if (!payload || typeof payload !== "object") return [];
  const data = (payload as { data?: unknown; models?: unknown }).data ?? (payload as { models?: unknown }).models;
  if (!Array.isArray(data)) return [];
  const ids: string[] = [];
  for (const item of data) {
    if (typeof item === "string" && item.trim()) ids.push(item.trim());
    else if (item && typeof item === "object" && typeof (item as { id?: unknown }).id === "string") {
      const id = ((item as { id: string }).id).trim();
      if (id) ids.push(id);
    }
  }
  return ids;
}

/**
 * Zero-cost connectivity and API-key check routed exclusively through byokFetch.
 * Uses free metadata/auth endpoints (never submits billable generations).
 */
export async function testByokConnection(opts: {
  service: ByokServiceId;
  apiKey: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  dnsLookup?: DnsLookup;
  activeSecrets?: Iterable<string>;
  signal?: AbortSignal;
}): Promise<ByokConnectionTestResult> {
  const secrets = [opts.apiKey, ...(opts.activeSecrets ?? [])];
  try {
    const baseUrl = resolveServiceBaseUrl(opts.service, opts.baseUrl);
    // OpenRouter's /models is public even without a valid key; /auth/key validates credentials for free.
    const probeUrl = opts.service === "openrouter"
      ? `${baseUrl}/auth/key`
      : `${baseUrl}/models`;
    const signal = opts.signal
      ? AbortSignal.any([opts.signal, AbortSignal.timeout(TEST_TIMEOUT_MS)])
      : AbortSignal.timeout(TEST_TIMEOUT_MS);

    const response = await byokFetch({
      service: opts.service,
      url: probeUrl,
      apiKey: opts.apiKey,
      customBaseUrl: opts.service === "openai-compatible" ? baseUrl : undefined,
      method: "GET",
      signal,
      fetchImpl: opts.fetchImpl,
      dnsLookup: opts.dnsLookup,
      activeSecrets: secrets,
    });

    const raw = await response.text();
    if (!response.ok) {
      let detail = `HTTP ${response.status}`;
      try {
        const parsed = JSON.parse(raw) as { error?: { message?: string } | string; message?: string };
        const msg = typeof parsed.error === "string" ? parsed.error : parsed.error?.message ?? parsed.message;
        if (msg) detail = `${detail}: ${msg}`;
      } catch {
        if (raw.trim()) detail = `${detail}: ${raw.trim().slice(0, 160)}`;
      }
      return { ok: false, error: redactSecrets(detail, secrets) };
    }

    let payload: unknown;
    try {
      payload = JSON.parse(raw);
    } catch {
      payload = undefined;
    }

    const models = extractModelIds(payload);
    if (opts.service === "openrouter" && models.length === 0) {
      return { ok: true, models: byokService("openrouter").defaultChatModels.map(m => m.id) };
    }
    return { ok: true, models };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, error: redactSecrets(message, secrets) };
  }
}

export function byokHandle(service: ByokServiceId, requestId: string, statusUrl = ""): FalHandle {
  if (!/^[A-Za-z0-9_-]{1,256}$/.test(requestId)) {
    throw new FalError("Invalid BYOK request ID", "INPUT");
  }
  return {
    requestId,
    statusUrl: statusUrl || `byok://${service}/status/${requestId}`,
    responseUrl: statusUrl || `byok://${service}/result/${requestId}`,
    cancelUrl: "",
  };
}

/**
 * Unified BYOK media generation client for OpenKino API, OpenRouter, and custom OpenAI-compatible gateways.
 * All authenticated upstream requests flow through byokFetch; returned media URLs are fetched
 * without attaching the user's API key.
 */
export class ByokMediaClient implements FalTransport {
  private outputs = new Map<string, FalOutput[]>();
  private bytes = new Map<string, Buffer>();
  private pendingTasks = new Map<string, { statusUrl: string; kind: "image" | "video" | "audio" }>();

  constructor(
    private readonly service: ByokServiceId,
    private readonly apiKey: string,
    private readonly customBaseUrl?: string,
    private readonly options: {
      fetchImpl?: typeof fetch;
      dnsLookup?: DnsLookup;
      activeSecrets?: Iterable<string>;
    } = {},
  ) {
    if (!apiKey.trim() || /[\r\n]/.test(apiKey)) {
      throw new FalError(`Invalid API key for ${service}`, "AUTH");
    }
  }

  private get secrets(): string[] {
    return [this.apiKey, ...(this.options.activeSecrets ?? [])];
  }

  private get baseUrl(): string {
    return resolveServiceBaseUrl(this.service, this.customBaseUrl);
  }

  private async resolveFetch(): Promise<typeof fetch> {
    if (this.options.fetchImpl) return this.options.fetchImpl;
    const { net } = await import("electron");
    return (url, init) => net.fetch(url as string, init as Parameters<typeof net.fetch>[1]);
  }

  private async requestJson(
    url: string,
    body?: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    const fetchImpl = await this.resolveFetch();
    const activeSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(GENERATE_TIMEOUT_MS)])
      : AbortSignal.timeout(GENERATE_TIMEOUT_MS);
    const response = await byokFetch({
      service: this.service,
      url,
      apiKey: this.apiKey,
      customBaseUrl: this.service === "openai-compatible" ? this.baseUrl : undefined,
      method: body ? "POST" : "GET",
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      signal: activeSignal,
      fetchImpl,
      dnsLookup: this.options.dnsLookup,
      activeSecrets: this.secrets,
    });
    const raw = await response.text();
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      throw new FalError(
        redactSecrets(raw.slice(0, 240) || `Upstream HTTP ${response.status}`, this.secrets),
        "PROTOCOL",
        Boolean(body),
      );
    }
    if (!response.ok) {
      const errObj = parsed.error as { message?: string } | string | undefined;
      const msg = typeof errObj === "string"
        ? errObj
        : errObj?.message ?? (typeof parsed.message === "string" ? parsed.message : `HTTP ${response.status}`);
      const retryable = Boolean(body) && (response.status >= 500 || response.status === 408);
      throw new FalError(
        redactSecrets(msg, this.secrets),
        body && response.status < 500 && response.status !== 408 ? "PROVIDER" : `HTTP_${response.status}`,
        retryable,
      );
    }
    return parsed;
  }

  /**
   * Downloads media from an external CDN URL WITHOUT sending the user's API key.
   * Enforces safe URL checks (HTTPS or loopback, no private IP literal, manual redirect blocking).
   */
  private async fetchUnauthenticatedMedia(
    source: { url?: string; b64_json?: string },
    kind: "image" | "video" | "audio",
    signal?: AbortSignal,
  ): Promise<FalOutput> {
    let bytes: Buffer;
    let contentType = kind === "video" ? "video/mp4" : kind === "audio" ? "audio/mpeg" : "image/png";

    if (typeof source.b64_json === "string" && source.b64_json.trim()) {
      bytes = Buffer.from(source.b64_json, "base64");
    } else if (typeof source.url === "string" && source.url.startsWith("data:")) {
      const match = /^data:([^;,]+);base64,(.+)$/i.exec(source.url);
      if (!match) throw new FalError("Invalid data URI returned by provider", "PROTOCOL");
      contentType = match[1];
      bytes = Buffer.from(match[2], "base64");
    } else if (typeof source.url === "string" && source.url.trim()) {
      const checked = validateSafeBaseUrl(source.url);
      if (!checked.ok) {
        throw new FalError(`Blocked unsafe media URL: ${checked.reason}`, "UNSAFE_URL");
      }
      if (!checked.isLoopback && this.options.dnsLookup) {
        const ips = await this.options.dnsLookup(checked.url.hostname);
        if (ips.some(isPrivateOrReservedIp)) {
          throw new FalError("Blocked media URL resolving to private IP", "UNSAFE_URL");
        }
      }
      const fetchImpl = await this.resolveFetch();
      // Deliberately omit Authorization header when downloading from external media CDNs.
      const response = await fetchImpl(checked.url.toString(), {
        method: "GET",
        signal,
        redirect: "manual",
      });
      if ((response.status >= 300 && response.status <= 399) || response.type === "opaqueredirect") {
        await response.body?.cancel().catch(() => undefined);
        throw new FalError("Blocked redirect on media download", "UNSAFE_URL");
      }
      if (!response.ok) {
        throw new FalError(`Media download failed (HTTP ${response.status})`, "DOWNLOAD");
      }
      contentType = response.headers.get("content-type") ?? contentType;
      bytes = Buffer.from(await response.arrayBuffer());
    } else {
      throw new FalError("Provider response contained no media payload", "PROTOCOL");
    }

    if (!bytes.length) throw new FalError("Provider returned empty media", "PROTOCOL");
    const token = randomUUID();
    this.bytes.set(token, bytes);
    const extension = kind === "video"
      ? ".mp4"
      : kind === "audio"
        ? (contentType.includes("wav") ? ".wav" : contentType.includes("ogg") ? ".ogg" : ".mp3")
        : bytes.subarray(0, 4).equals(Buffer.from([137, 80, 78, 71]))
          ? ".png"
          : contentType.includes("webp")
            ? ".webp"
            : ".jpg";
    return { url: token, kind, extension };
  }

  async submit(model: string, input: Record<string, unknown>, signal?: AbortSignal): Promise<FalHandle> {
    const parsed = parseByokModelId(model);
    if (!parsed || parsed.service !== this.service) {
      throw new FalError(`Model ${model} does not belong to BYOK service ${this.service}`, "INPUT");
    }
    const kind = input._kind === "video" ? "video" : input._kind === "audio" ? "audio" : "image";
    const prompt = typeof input.prompt === "string" ? input.prompt : "";
    const count = typeof input.count === "number" && input.count >= 1 ? Math.min(input.count, 4) : 1;

    if (kind === "audio") {
      const body: Record<string, unknown> = {
        model: parsed.upstreamModel,
        prompt,
        ...(typeof input.duration === "number" && input.duration > 0 ? { duration: input.duration } : {}),
      };
      const response = await this.requestJson(`${this.baseUrl}/music/generations`, body, signal);
      const taskId = typeof response.task_id === "string"
        ? response.task_id
        : typeof response.id === "string"
          ? response.id
          : undefined;
      const directUrl = (response.audio as { url?: string } | undefined)?.url
        ?? (Array.isArray(response.data) ? (response.data[0] as { url?: string } | undefined)?.url : undefined);
      if (directUrl) {
        const handle = byokHandle(this.service, `audio-${randomUUID()}`);
        this.outputs.set(handle.requestId, [await this.fetchUnauthenticatedMedia({ url: directUrl }, "audio", signal)]);
        return handle;
      }
      if (!taskId) {
        throw new FalError("Provider did not return an audio URL or task ID; will not auto-resubmit.", "PROTOCOL", true);
      }
      const safeId = taskId.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 240);
      const statusUrl = `${this.baseUrl}/music/generations/${encodeURIComponent(taskId)}`;
      const handle = byokHandle(this.service, safeId, statusUrl);
      this.pendingTasks.set(handle.requestId, { statusUrl, kind: "audio" });
      return handle;
    }

    if (kind === "video") {
      const imageUrls = Array.isArray(input.image_urls)
        ? input.image_urls.filter((u): u is string => typeof u === "string" && u.length > 0)
        : typeof input.image_url === "string" && input.image_url.length > 0
          ? [input.image_url]
          : [];
      const videoUrls = Array.isArray(input.video_urls)
        ? input.video_urls.filter((u): u is string => typeof u === "string" && u.length > 0)
        : [];
      const audioUrls = Array.isArray(input.audio_urls)
        ? input.audio_urls.filter((u): u is string => typeof u === "string" && u.length > 0)
        : [];
      const body: Record<string, unknown> = {
        model: parsed.upstreamModel,
        prompt,
        ...(typeof input.duration === "number" && input.duration > 0 ? { duration: input.duration } : {}),
        ...(typeof input.aspect_ratio === "string" ? { aspect_ratio: input.aspect_ratio } : {}),
        ...(typeof input.resolution === "string" ? { resolution: input.resolution } : {}),
        ...(imageUrls[0] ? { image_url: imageUrls[0] } : {}),
        ...(imageUrls.length > 0 ? { image_urls: imageUrls } : {}),
        ...(videoUrls.length > 0 ? { video_urls: videoUrls } : {}),
        ...(audioUrls.length > 0 ? { audio_urls: audioUrls } : {}),
        ...(typeof input.generate_audio === "boolean" ? { generate_audio: input.generate_audio } : {}),
        ...(typeof input.seed === "number" && Number.isInteger(input.seed) ? { seed: input.seed } : {}),
        ...(typeof input.omni_reference_task_type === "string" ? { omni_reference_task_type: input.omni_reference_task_type } : {}),
      };
      const response = await this.requestJson(`${this.baseUrl}/videos/generations`, body, signal);
      const taskId = typeof response.task_id === "string"
        ? response.task_id
        : typeof response.id === "string"
          ? response.id
          : undefined;
      const directUrl = (response.video as { url?: string } | undefined)?.url
        ?? (Array.isArray(response.data) ? (response.data[0] as { url?: string } | undefined)?.url : undefined);
      if (directUrl) {
        const handle = byokHandle(this.service, `video-${randomUUID()}`);
        this.outputs.set(handle.requestId, [await this.fetchUnauthenticatedMedia({ url: directUrl }, "video", signal)]);
        return handle;
      }
      if (!taskId) {
        throw new FalError("Provider did not return a video URL or task ID; will not auto-resubmit.", "PROTOCOL", true);
      }
      const safeId = taskId.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 240);
      const statusUrl = `${this.baseUrl}/videos/generations/${encodeURIComponent(taskId)}`;
      const handle = byokHandle(this.service, safeId, statusUrl);
      this.pendingTasks.set(handle.requestId, { statusUrl, kind: "video" });
      return handle;
    }

    // Image generation: OpenRouter uses /chat/completions with image modalities; OpenKino API & custom use /images/generations.
    if (this.service === "openrouter") {
      const response = await this.requestJson(`${this.baseUrl}/chat/completions`, {
        model: parsed.upstreamModel,
        messages: [{ role: "user", content: prompt }],
        modalities: ["image", "text"],
      }, signal);
      const choices = Array.isArray(response.choices) ? response.choices : [];
      const firstMsg = (choices[0] as { message?: { images?: Array<{ image_url?: { url?: string }; url?: string }> } } | undefined)?.message;
      const images = Array.isArray(firstMsg?.images) ? firstMsg.images : [];
      if (!images.length) {
        throw new FalError("OpenRouter response contained no generated images", "PROVIDER");
      }
      const handle = byokHandle(this.service, `image-${randomUUID()}`);
      const outputs: FalOutput[] = [];
      for (const img of images) {
        const url = img.image_url?.url ?? img.url;
        outputs.push(await this.fetchUnauthenticatedMedia({ url }, "image", signal));
      }
      this.outputs.set(handle.requestId, outputs);
      return handle;
    }

    const imageUrls = Array.isArray(input.image_urls)
      ? input.image_urls.filter((u): u is string => typeof u === "string" && u.length > 0)
      : typeof input.image_url === "string" && input.image_url.length > 0
        ? [input.image_url]
        : [];
    const body: Record<string, unknown> = {
      model: parsed.upstreamModel,
      prompt,
      n: count,
      ...(typeof input.resolution === "string" && input.resolution.trim() ? { resolution: input.resolution.trim() } : {}),
      ...(typeof input.size === "string"
        ? { size: input.size }
        : typeof input.aspect_ratio === "string" && input.aspect_ratio !== "原图"
          ? { size: input.aspect_ratio, aspect_ratio: input.aspect_ratio }
          : {}),
      ...(imageUrls.length > 0 ? { image_urls: imageUrls } : {}),
      ...(typeof input.background === "string" ? { background: input.background } : {}),
      ...(typeof input.thinking_level === "string" ? { thinking_level: input.thinking_level } : {}),
      ...(typeof input.task === "string" ? { task: input.task } : {}),
      ...(typeof input.mask_url === "string" ? { mask_url: input.mask_url } : {}),
    };
    const response = await this.requestJson(`${this.baseUrl}/images/generations`, body, signal);
    const items = Array.isArray(response.data) ? response.data as Array<{ url?: string; b64_json?: string }> : [];
    const directItems = items.filter(item => Boolean(item?.url || item?.b64_json));
    if (directItems.length) {
      const handle = byokHandle(this.service, `image-${randomUUID()}`);
      const outputs: FalOutput[] = [];
      for (const item of directItems) {
        outputs.push(await this.fetchUnauthenticatedMedia(item, "image", signal));
      }
      this.outputs.set(handle.requestId, outputs);
      return handle;
    }
    const taskId = typeof response.task_id === "string"
      ? response.task_id
      : typeof response.id === "string"
        ? response.id
        : undefined;
    if (taskId) {
      const safeId = taskId.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 240);
      const statusUrl = `${this.baseUrl}/tasks/${encodeURIComponent(taskId)}`;
      const handle = byokHandle(this.service, safeId, statusUrl);
      this.pendingTasks.set(handle.requestId, { statusUrl, kind: "image" });
      return handle;
    }
    throw new FalError("Provider response contained no image data", "PROVIDER");
  }

  async status(handle: FalHandle, signal?: AbortSignal) {
    if (this.outputs.has(handle.requestId)) return { status: "COMPLETED" as const };
    const pending = this.pendingTasks.get(handle.requestId);
    if (!pending) throw new FalError("BYOK task status is unavailable; will not resubmit.", "PROTOCOL");
    const response = await this.requestJson(pending.statusUrl, undefined, signal);
    const state = String(response.status ?? "").toLowerCase();
    if (state === "queued" || state === "pending" || state === "submitted" || state === "in_progress" || state === "processing" || state === "running") {
      return { status: "IN_PROGRESS" as const };
    }
    if (state === "failed" || state === "error" || state === "cancelled") {
      const msg = typeof response.error === "string" ? response.error : "Upstream generation failed";
      throw new FalError(redactSecrets(msg, this.secrets), "PROVIDER");
    }
    const url = (response.video as { url?: string } | undefined)?.url
      ?? (response.audio as { url?: string } | undefined)?.url
      ?? (typeof response.url === "string" ? response.url : undefined)
      ?? (Array.isArray(response.data) ? (response.data[0] as { url?: string } | undefined)?.url : undefined);
    if (!url) throw new FalError("Provider completed without a media URL", "PROTOCOL");
    this.outputs.set(handle.requestId, [await this.fetchUnauthenticatedMedia({ url }, pending.kind, signal)]);
    this.pendingTasks.delete(handle.requestId);
    return { status: "COMPLETED" as const };
  }

  async result(handle: FalHandle, kind: FalOutput["kind"], signal?: AbortSignal): Promise<FalOutput[]> {
    if (!this.outputs.has(handle.requestId)) await this.status(handle, signal);
    const outputs = this.outputs.get(handle.requestId);
    if (!outputs?.length || outputs.some(o => o.kind !== kind)) {
      throw new FalError("BYOK result is unavailable; will not resubmit.", "PROTOCOL");
    }
    return outputs;
  }

  async download(output: FalOutput, destination: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const bytes = this.bytes.get(output.url);
    if (!bytes) throw new FalError("BYOK media buffer is no longer available", "DOWNLOAD");
    await fs.writeFile(destination, bytes, { signal });
    this.bytes.delete(output.url);
  }

  async cancel(): Promise<never> {
    throw new FalError("BYOK provider does not expose a cancel endpoint; stopped waiting locally.", "CANCEL_UNSUPPORTED");
  }
}
