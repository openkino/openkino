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
const MAX_MEDIA_REDIRECTS = 3;
/** Smaller base64 stubs (e.g. 2-byte dummy fixtures) cannot be valid media files; real images/video/audio are always >= 8 bytes. */
const MIN_BINARY_UPLOAD_BYTES = 8;

const SINGLE_MEDIA_URL_KEYS = [
  "image_url",
  "first_frame_image",
  "last_frame_image",
  "end_image_url",
  "mask_url",
  "markup_url",
  "video_url",
  "audio_url",
] as const;

const ARRAY_MEDIA_URL_KEYS = [
  "image_urls",
  "video_urls",
  "audio_urls",
  "document_urls",
] as const;

function extractMediaSources(
  response: Record<string, unknown>,
  kind: "image" | "video" | "audio",
): Array<{ url?: string; b64_json?: string }> {
  const fromArray = (items: unknown): Array<{ url?: string; b64_json?: string }> => {
    if (!Array.isArray(items)) return [];
    const results: Array<{ url?: string; b64_json?: string }> = [];
    for (const item of items) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const url = typeof rec.url === "string" && rec.url.trim()
        ? rec.url.trim()
        : typeof rec.audio_url === "string" && rec.audio_url.trim()
          ? rec.audio_url.trim()
          : typeof rec.video_url === "string" && rec.video_url.trim()
            ? rec.video_url.trim()
            : undefined;
      const b64 = typeof rec.b64_json === "string" && rec.b64_json.trim()
        ? rec.b64_json.trim()
        : undefined;
      if (url || b64) results.push({ ...(url ? { url } : {}), ...(b64 ? { b64_json: b64 } : {}) });
    }
    return results;
  };

  const dataItems = fromArray(response.data);
  if (dataItems.length > 0) return dataItems;
  const trackItems = fromArray(response.tracks);
  if (trackItems.length > 0) return trackItems;

  const nestedUrl = kind === "video"
    ? (response.video as { url?: unknown } | undefined)?.url
    : kind === "audio"
      ? (response.audio as { url?: unknown } | undefined)?.url
      : (response.image as { url?: unknown } | undefined)?.url;
  if (typeof nestedUrl === "string" && nestedUrl.trim()) {
    return [{ url: nestedUrl.trim() }];
  }
  const directUrl = typeof response.url === "string" && response.url.trim() ? response.url.trim() : undefined;
  const directB64 = typeof response.b64_json === "string" && response.b64_json.trim() ? response.b64_json.trim() : undefined;
  if (directUrl || directB64) {
    return [{ ...(directUrl ? { url: directUrl } : {}), ...(directB64 ? { b64_json: directB64 } : {}) }];
  }
  return [];
}

function detectMediaExtension(
  kind: "image" | "video" | "audio",
  bytes: Buffer,
  contentType: string,
  sourceUrl?: string,
): string {
  const lowerType = contentType.toLowerCase();
  let urlPathLower = "";
  if (sourceUrl && !sourceUrl.startsWith("data:")) {
    try {
      urlPathLower = new URL(sourceUrl).pathname.toLowerCase();
    } catch {
      urlPathLower = "";
    }
  }

  if (kind === "video") {
    if (lowerType.includes("video/quicktime") || lowerType.includes("quicktime") || urlPathLower.endsWith(".mov")) {
      return ".mov";
    }
    if (lowerType.includes("webm") || urlPathLower.endsWith(".webm")) {
      return ".webm";
    }
    return ".mp4";
  }

  if (kind === "audio") {
    if (
      lowerType.includes("wav") ||
      (bytes.length >= 12 && bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WAVE") ||
      urlPathLower.endsWith(".wav")
    ) {
      return ".wav";
    }
    if (lowerType.includes("audio/mp4") || lowerType.includes("m4a") || lowerType.includes("audio/aac") || urlPathLower.endsWith(".m4a")) {
      return ".m4a";
    }
    if (lowerType.includes("ogg") || (bytes.length >= 4 && bytes.subarray(0, 4).toString("ascii") === "OggS") || urlPathLower.endsWith(".ogg")) {
      return ".ogg";
    }
    if (lowerType.includes("flac") || (bytes.length >= 4 && bytes.subarray(0, 4).toString("ascii") === "fLaC") || urlPathLower.endsWith(".flac")) {
      return ".flac";
    }
    return ".mp3";
  }

  if (bytes.length >= 4 && bytes.subarray(0, 4).equals(Buffer.from([137, 80, 78, 71]))) {
    return ".png";
  }
  if ((bytes.length >= 4 && bytes.subarray(0, 4).toString("ascii") === "GIF8") || lowerType.includes("image/gif")) {
    return ".gif";
  }
  if (
    (bytes.length >= 12 && bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP") ||
    lowerType.includes("webp")
  ) {
    return ".webp";
  }
  const headText = bytes.subarray(0, 512).toString("utf8").trimStart();
  if (
    lowerType.includes("image/svg") ||
    urlPathLower.endsWith(".svg") ||
    headText.startsWith("<svg") ||
    /^<\?xml[^>]*>\s*<svg\b/i.test(headText)
  ) {
    return ".svg";
  }
  if (lowerType.includes("image/png")) {
    return ".png";
  }
  return ".jpg";
}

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
    let parsed: Record<string, unknown> | undefined;
    try {
      parsed = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      parsed = undefined;
    }
    if (!response.ok) {
      const errObj = parsed?.error as { message?: string } | string | undefined;
      const msg = typeof errObj === "string"
        ? errObj
        : errObj?.message
          ?? (typeof parsed?.message === "string" ? parsed.message : undefined)
          ?? (raw.trim().slice(0, 240) || `HTTP ${response.status}`);
      const isDefiniteClientError = response.status >= 400 && response.status < 500 && response.status !== 408;
      const retryable = Boolean(body) && !isDefiniteClientError && (response.status >= 500 || response.status === 408);
      throw new FalError(
        redactSecrets(msg, this.secrets),
        isDefiniteClientError ? "PROVIDER" : `HTTP_${response.status}`,
        retryable,
      );
    }
    if (!parsed) {
      throw new FalError(
        redactSecrets(raw.slice(0, 240) || `Upstream HTTP ${response.status}`, this.secrets),
        "PROTOCOL",
        Boolean(body),
      );
    }
    return parsed;
  }

  /**
   * Binary-uploads an inline `data:` URI to OpenKino Cloud `POST /v1/media/upload`
   * and returns the signed HTTPS URL so generation JSON payloads stay compact.
   */
  private async uploadDataUri(dataUri: string, signal?: AbortSignal): Promise<string> {
    if (this.service !== "openkino" || !dataUri.startsWith("data:")) return dataUri;
    const match = /^data:([^;,]+);base64,(.+)$/i.exec(dataUri);
    if (!match) {
      throw new FalError("Invalid inline media data URI", "INPUT");
    }
    const mimeType = match[1].trim().toLowerCase();
    const bytes = Buffer.from(match[2], "base64");
    if (bytes.length < MIN_BINARY_UPLOAD_BYTES) {
      return dataUri;
    }
    const fetchImpl = await this.resolveFetch();
    const activeSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(GENERATE_TIMEOUT_MS)])
      : AbortSignal.timeout(GENERATE_TIMEOUT_MS);
    const response = await byokFetch({
      service: this.service,
      url: `${this.baseUrl}/media/upload`,
      apiKey: this.apiKey,
      method: "POST",
      headers: { "Content-Type": mimeType },
      body: Uint8Array.from(bytes),
      signal: activeSignal,
      fetchImpl,
      dnsLookup: this.options.dnsLookup,
      activeSecrets: this.secrets,
    });
    const raw = await response.text();
    let parsed: Record<string, unknown> | undefined;
    try {
      parsed = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      parsed = undefined;
    }
    if (!response.ok) {
      const errObj = parsed?.error as { message?: string } | string | undefined;
      const msg = typeof errObj === "string"
        ? errObj
        : errObj?.message
          ?? (typeof parsed?.message === "string" ? parsed.message : undefined)
          ?? (raw.trim().slice(0, 240) || `Media upload failed (HTTP ${response.status})`);
      const isDefiniteClientError = response.status >= 400 && response.status < 500 && response.status !== 408;
      throw new FalError(
        redactSecrets(msg, this.secrets),
        isDefiniteClientError ? "PROVIDER" : `HTTP_${response.status}`,
        !isDefiniteClientError && (response.status >= 500 || response.status === 408),
      );
    }
    const uploadedUrl = typeof parsed?.url === "string"
      ? parsed.url.trim()
      : typeof (parsed?.data as { url?: unknown } | undefined)?.url === "string"
        ? ((parsed!.data as { url: string }).url).trim()
        : "";
    if (!uploadedUrl) {
      throw new FalError("Media upload succeeded without returning a URL", "PROTOCOL");
    }
    return uploadedUrl;
  }

  /** Pre-stages all inline `data:` URIs in a generation payload via binary upload (deduplicated per call). */
  private async stagePayloadMedia(
    payload: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    if (this.service !== "openkino") return payload;
    const cache = new Map<string, string>();
    const stageOne = async (value: string): Promise<string> => {
      if (!value.startsWith("data:")) return value;
      const cached = cache.get(value);
      if (cached) return cached;
      const uploaded = await this.uploadDataUri(value, signal);
      cache.set(value, uploaded);
      return uploaded;
    };

    const staged: Record<string, unknown> = { ...payload };
    for (const key of SINGLE_MEDIA_URL_KEYS) {
      const current = staged[key];
      if (typeof current === "string" && current.startsWith("data:")) {
        staged[key] = await stageOne(current);
      }
    }
    for (const key of ARRAY_MEDIA_URL_KEYS) {
      const current = staged[key];
      if (Array.isArray(current)) {
        const next: unknown[] = [];
        for (const item of current) {
          next.push(typeof item === "string" && item.startsWith("data:") ? await stageOne(item) : item);
        }
        staged[key] = next;
      }
    }
    if (Array.isArray(staged.image_with_roles)) {
      const nextRoles: unknown[] = [];
      for (const entry of staged.image_with_roles) {
        if (entry && typeof entry === "object" && typeof (entry as { url?: unknown }).url === "string") {
          const rec = entry as Record<string, unknown>;
          const url = rec.url as string;
          nextRoles.push({ ...rec, url: url.startsWith("data:") ? await stageOne(url) : url });
        } else {
          nextRoles.push(entry);
        }
      }
      staged.image_with_roles = nextRoles;
    }
    if (typeof staged.markup === "string" && staged.markup.startsWith("data:")) {
      staged.markup = await stageOne(staged.markup);
    } else if (staged.markup && typeof staged.markup === "object" && !Array.isArray(staged.markup)) {
      const markupRec = staged.markup as Record<string, unknown>;
      if (typeof markupRec.image_url === "string" && markupRec.image_url.startsWith("data:")) {
        staged.markup = { ...markupRec, image_url: await stageOne(markupRec.image_url) };
      }
    }
    return staged;
  }

  /**
   * Downloads media from an external CDN URL WITHOUT sending the user's API key.
   * Enforces safe URL checks (HTTPS or loopback, no private IP literal) and safely follows
   * up to 3 HTTPS redirects, re-validating every hop (URL + DNS private IP check).
   */
  private async fetchUnauthenticatedMedia(
    source: { url?: string; b64_json?: string },
    kind: "image" | "video" | "audio",
    signal?: AbortSignal,
  ): Promise<FalOutput> {
    let bytes: Buffer | undefined;
    let contentType = kind === "video" ? "video/mp4" : kind === "audio" ? "audio/mpeg" : "image/png";
    let finalUrl = source.url;

    if (typeof source.b64_json === "string" && source.b64_json.trim()) {
      bytes = Buffer.from(source.b64_json, "base64");
    } else if (typeof source.url === "string" && source.url.startsWith("data:")) {
      const match = /^data:([^;,]+);base64,(.+)$/i.exec(source.url);
      if (!match) throw new FalError("Invalid data URI returned by provider", "PROTOCOL");
      contentType = match[1];
      bytes = Buffer.from(match[2], "base64");
    } else if (typeof source.url === "string" && source.url.trim()) {
      const fetchImpl = await this.resolveFetch();
      let currentUrl = source.url.trim();
      for (let hop = 0; hop <= MAX_MEDIA_REDIRECTS; hop++) {
        const checked = validateSafeBaseUrl(currentUrl);
        if (!checked.ok) {
          throw new FalError(`Blocked unsafe media URL: ${checked.reason}`, "UNSAFE_URL");
        }
        if (hop > 0 && checked.url.protocol !== "https:") {
          throw new FalError("Blocked non-HTTPS redirect on media download", "UNSAFE_URL");
        }
        if (!checked.isLoopback && this.options.dnsLookup) {
          const ips = await this.options.dnsLookup(checked.url.hostname);
          if (ips.some(isPrivateOrReservedIp)) {
            throw new FalError("Blocked media URL resolving to private IP", "UNSAFE_URL");
          }
        }
        // Deliberately omit Authorization header when downloading from external media CDNs.
        const response = await fetchImpl(checked.url.toString(), {
          method: "GET",
          signal,
          redirect: "manual",
        });
        if (response.type === "opaqueredirect") {
          await response.body?.cancel().catch(() => undefined);
          throw new FalError("Blocked redirect on media download", "UNSAFE_URL");
        }
        if (response.status >= 300 && response.status <= 399) {
          await response.body?.cancel().catch(() => undefined);
          const location = response.headers.get("location");
          if (!location || hop === MAX_MEDIA_REDIRECTS) {
            throw new FalError("Blocked redirect on media download", "UNSAFE_URL");
          }
          let nextUrl: URL;
          try {
            nextUrl = new URL(location, checked.url);
          } catch {
            throw new FalError("Blocked invalid redirect URL on media download", "UNSAFE_URL");
          }
          if (nextUrl.protocol !== "https:") {
            throw new FalError("Blocked non-HTTPS redirect on media download", "UNSAFE_URL");
          }
          currentUrl = nextUrl.toString();
          continue;
        }
        if (!response.ok) {
          throw new FalError(`Media download failed (HTTP ${response.status})`, "DOWNLOAD");
        }
        finalUrl = checked.url.toString();
        contentType = response.headers.get("content-type") ?? contentType;
        bytes = Buffer.from(await response.arrayBuffer());
        break;
      }
    } else {
      throw new FalError("Provider response contained no media payload", "PROTOCOL");
    }

    if (!bytes || !bytes.length) throw new FalError("Provider returned empty media", "PROTOCOL");
    const token = randomUUID();
    this.bytes.set(token, bytes);
    const extension = detectMediaExtension(kind, bytes, contentType, finalUrl);
    return { url: token, kind, extension };
  }

  async submit(model: string, input: Record<string, unknown>, signal?: AbortSignal): Promise<FalHandle> {
    const parsed = parseByokModelId(model);
    if (!parsed || parsed.service !== this.service) {
      throw new FalError(`Model ${model} does not belong to BYOK service ${this.service}`, "INPUT");
    }
    const kind = input._kind === "video" ? "video" : input._kind === "audio" ? "audio" : "image";
    const prompt = typeof input.prompt === "string" ? input.prompt : "";
    const count = typeof input.count === "number" && input.count >= 1 ? Math.min(Math.round(input.count), 9) : 1;

    if (kind === "audio") {
      const body: Record<string, unknown> = {
        model: parsed.upstreamModel,
        prompt,
        ...(typeof input.custom === "boolean" ? { custom: input.custom } : {}),
        ...(typeof input.instrumental === "boolean" ? { instrumental: input.instrumental } : {}),
        ...(typeof input.custom_model_id === "string" && input.custom_model_id.trim()
          ? { custom_model_id: input.custom_model_id.trim() }
          : typeof input.version === "string" && input.version.trim()
            ? { version: input.version.trim() }
            : {}),
        ...(typeof input.style === "string" && input.style.trim() ? { style: input.style.trim() } : {}),
        ...(typeof input.title === "string" && input.title.trim() ? { title: input.title.trim() } : {}),
        ...(typeof input.negative_tags === "string" && input.negative_tags.trim() ? { negative_tags: input.negative_tags.trim() } : {}),
        ...(typeof input.auto_lyrics === "boolean" ? { auto_lyrics: input.auto_lyrics } : {}),
        ...(typeof input.persona_id === "string" && input.persona_id.trim() ? { persona_id: input.persona_id.trim() } : {}),
        ...(typeof input.max_mode === "boolean" ? { max_mode: input.max_mode } : {}),
        ...(typeof input.vocal_gender === "string" && input.vocal_gender.trim() ? { vocal_gender: input.vocal_gender.trim() } : {}),
        ...(typeof input.variety === "string" && input.variety.trim() ? { variety: input.variety.trim() } : {}),
        ...(typeof input.style_weight === "number" && Number.isFinite(input.style_weight) ? { style_weight: input.style_weight } : {}),
        ...(typeof input.weirdness_constraint === "number" && Number.isFinite(input.weirdness_constraint) ? { weirdness_constraint: input.weirdness_constraint } : {}),
        ...(typeof input.audio_weight === "number" && Number.isFinite(input.audio_weight) ? { audio_weight: input.audio_weight } : {}),
        ...(typeof input.audio_format === "string" && input.audio_format.trim() ? { audio_format: input.audio_format.trim() } : {}),
        ...(typeof input.duration === "number" && input.duration > 0 ? { duration: input.duration } : {}),
        ...(typeof input.nsfw_check === "boolean" ? { nsfw_check: input.nsfw_check } : {}),
      };
      const response = await this.requestJson(`${this.baseUrl}/music/generations`, body, signal);
      const taskId = typeof response.task_id === "string"
        ? response.task_id
        : typeof response.id === "string"
          ? response.id
          : undefined;
      const directSources = extractMediaSources(response, "audio");
      if (directSources.length > 0) {
        const handle = byokHandle(this.service, `audio-${randomUUID()}`);
        const outputs: FalOutput[] = [];
        for (const source of directSources) {
          outputs.push(await this.fetchUnauthenticatedMedia(source, "audio", signal));
        }
        this.outputs.set(handle.requestId, outputs);
        return handle;
      }
      if (!taskId) {
        throw new FalError("Provider did not return an audio URL or task ID; will not auto-resubmit.", "PROTOCOL", true);
      }
      const safeId = taskId.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 240);
      const statusUrl = `${this.baseUrl}/music/tasks/${encodeURIComponent(taskId)}`;
      const handle = byokHandle(this.service, safeId, statusUrl);
      this.pendingTasks.set(handle.requestId, { statusUrl, kind: "audio" });
      return handle;
    }

    if (kind === "video") {
      const imageUrls = Array.isArray(input.image_urls)
        ? input.image_urls.filter((u): u is string => typeof u === "string" && u.length > 0)
        : [];
      const imageUrl = typeof input.image_url === "string" && input.image_url.length > 0
        ? input.image_url
        : undefined;
      const videoUrls = Array.isArray(input.video_urls)
        ? input.video_urls.filter((u): u is string => typeof u === "string" && u.length > 0)
        : [];
      const audioUrls = Array.isArray(input.audio_urls)
        ? input.audio_urls.filter((u): u is string => typeof u === "string" && u.length > 0)
        : [];
      const rawBody: Record<string, unknown> = {
        model: parsed.upstreamModel,
        prompt,
        ...(typeof input.duration === "number" && (input.duration > 0 || input.duration === -1) ? { duration: input.duration } : {}),
        ...(typeof input.aspect_ratio === "string" && input.aspect_ratio.trim() ? { aspect_ratio: input.aspect_ratio.trim() } : {}),
        ...(typeof input.resolution === "string" && input.resolution.trim() ? { resolution: input.resolution.trim() } : {}),
        ...(imageUrls.length > 0 ? { image_urls: imageUrls } : imageUrl ? { image_url: imageUrl } : {}),
        ...(typeof input.first_frame_image === "string" && input.first_frame_image.length > 0 ? { first_frame_image: input.first_frame_image } : {}),
        ...(typeof input.last_frame_image === "string" && input.last_frame_image.length > 0 ? { last_frame_image: input.last_frame_image } : {}),
        ...(typeof input.end_image_url === "string" && input.end_image_url.length > 0 ? { end_image_url: input.end_image_url } : {}),
        ...(Array.isArray(input.image_with_roles) && input.image_with_roles.length > 0 ? { image_with_roles: input.image_with_roles } : {}),
        ...(videoUrls.length > 0 ? { video_urls: videoUrls } : typeof input.video_url === "string" && input.video_url.length > 0 ? { video_url: input.video_url } : {}),
        ...(audioUrls.length > 0 ? { audio_urls: audioUrls } : typeof input.audio_url === "string" && input.audio_url.length > 0 ? { audio_url: input.audio_url } : {}),
        ...(typeof input.omni_reference_task_type === "string" ? { omni_reference_task_type: input.omni_reference_task_type } : {}),
        ...(typeof input.generation_type === "string" ? { generation_type: input.generation_type } : {}),
        ...(typeof input.generate_audio === "boolean" ? { generate_audio: input.generate_audio } : {}),
        ...(typeof input.enhance_prompt === "boolean" ? { enhance_prompt: input.enhance_prompt } : {}),
        ...(typeof input.seed === "number" && Number.isInteger(input.seed) ? { seed: input.seed } : {}),
        ...(typeof input.output_format === "string" && input.output_format.trim() ? { output_format: input.output_format.trim() } : {}),
        ...(typeof input.return_last_frame === "boolean" ? { return_last_frame: input.return_last_frame } : {}),
        ...(typeof input.watermark === "boolean" ? { watermark: input.watermark } : {}),
        ...(typeof input.web_search === "boolean" ? { web_search: input.web_search } : {}),
        ...(Array.isArray(input.tools) && input.tools.length > 0 ? { tools: input.tools } : {}),
        ...(typeof input.draft === "boolean" ? { draft: input.draft } : {}),
        ...(typeof input.draft_task_id === "string" && input.draft_task_id.trim() ? { draft_task_id: input.draft_task_id.trim() } : {}),
        ...(typeof input.audio_setting === "string" && input.audio_setting.trim() ? { audio_setting: input.audio_setting.trim() } : {}),
        ...(typeof input.nsfw_check === "boolean" ? { nsfw_check: input.nsfw_check } : {}),
      };
      const body = await this.stagePayloadMedia(rawBody, signal);
      const response = await this.requestJson(`${this.baseUrl}/videos/generations`, body, signal);
      const taskId = typeof response.task_id === "string"
        ? response.task_id
        : typeof response.id === "string"
          ? response.id
          : undefined;
      const directSources = extractMediaSources(response, "video");
      if (directSources.length > 0) {
        const handle = byokHandle(this.service, `video-${randomUUID()}`);
        const outputs: FalOutput[] = [];
        for (const source of directSources) {
          outputs.push(await this.fetchUnauthenticatedMedia(source, "video", signal));
        }
        if (typeof response.last_frame_url === "string" && response.last_frame_url.trim()) {
          outputs.push({ ...await this.fetchUnauthenticatedMedia({ url: response.last_frame_url }, "image", signal), role: "last-frame" });
        }
        this.outputs.set(handle.requestId, outputs);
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
      const openrouterImages = Array.isArray(input.image_urls)
        ? input.image_urls.filter((u): u is string => typeof u === "string" && u.length > 0)
        : typeof input.image_url === "string" && input.image_url.length > 0
          ? [input.image_url]
          : [];
      const content: unknown = openrouterImages.length > 0
        ? [
            { type: "text", text: prompt },
            ...openrouterImages.map(url => ({ type: "image_url", image_url: { url } })),
          ]
        : prompt;
      const response = await this.requestJson(`${this.baseUrl}/chat/completions`, {
        model: parsed.upstreamModel,
        messages: [{ role: "user", content }],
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
    const imageVideoUrls = Array.isArray(input.video_urls)
      ? input.video_urls.filter((u): u is string => typeof u === "string" && u.length > 0)
      : [];
    const imageDocUrls = Array.isArray(input.document_urls)
      ? input.document_urls.filter((u): u is string => typeof u === "string" && u.length > 0)
      : [];
    const aspectRatioStr = typeof input.aspect_ratio === "string" && input.aspect_ratio.trim() && input.aspect_ratio !== "原图"
      ? input.aspect_ratio.trim()
      : undefined;
    const sizeFields: Record<string, unknown> = typeof input.size === "string" && input.size.trim()
      ? { size: input.size.trim() }
      : aspectRatioStr
        ? aspectRatioStr.toLowerCase() === "auto"
          ? (this.service === "openkino" && imageUrls.length > 0 ? {} : { aspect_ratio: "auto" })
          : { size: aspectRatioStr, aspect_ratio: aspectRatioStr }
        : {};
    const rawBody: Record<string, unknown> = {
      model: parsed.upstreamModel,
      prompt,
      n: count,
      ...(typeof input.resolution === "string" && input.resolution.trim() && input.resolution.trim().toLowerCase() !== "auto"
        ? { resolution: input.resolution.trim() }
        : {}),
      ...sizeFields,
      ...(imageUrls.length > 0 ? { image_urls: imageUrls } : {}),
      ...(imageVideoUrls.length > 0 ? { video_urls: imageVideoUrls } : {}),
      ...(typeof input.video_url === "string" && input.video_url.trim()
        ? { video_url: input.video_url.trim() }
        : Array.isArray(input.video_url) && input.video_url.length > 0
          ? { video_url: input.video_url }
          : {}),
      ...(imageDocUrls.length > 0 ? { document_urls: imageDocUrls } : {}),
      ...(typeof input.quality === "string" ? { quality: input.quality } : {}),
      ...(typeof input.output_format === "string" ? { output_format: input.output_format } : {}),
      ...(typeof input.output_compression === "number" && Number.isInteger(input.output_compression)
        ? { output_compression: input.output_compression }
        : {}),
      ...(typeof input.background === "string" ? { background: input.background } : {}),
      ...(typeof input.moderation === "string" ? { moderation: input.moderation } : {}),
      ...(typeof input.thinking_level === "string" ? { thinking_level: input.thinking_level } : {}),
      ...(typeof input.media_resolution === "string" ? { media_resolution: input.media_resolution } : {}),
      ...(typeof input.task === "string" ? { task: input.task } : {}),
      ...(typeof input.generation_type === "string" ? { generation_type: input.generation_type } : {}),
      ...(typeof input.mime_type === "string" ? { mime_type: input.mime_type } : {}),
      ...(typeof input.system_instruction === "string" ? { system_instruction: input.system_instruction } : {}),
      ...(typeof input.mask_url === "string" ? { mask_url: input.mask_url } : {}),
      ...(typeof input.markup_url === "string" ? { markup_url: input.markup_url } : {}),
      ...(typeof input.markup === "string" || (input.markup && typeof input.markup === "object" && !Array.isArray(input.markup))
        ? { markup: input.markup }
        : {}),
      ...(typeof input.frame_count === "number" && Number.isInteger(input.frame_count) ? { frame_count: input.frame_count } : {}),
      ...(typeof input.frame_duration_ms === "number" && Number.isInteger(input.frame_duration_ms) ? { frame_duration_ms: input.frame_duration_ms } : {}),
      ...(input.svg && typeof input.svg === "object" && !Array.isArray(input.svg) ? { svg: input.svg } : {}),
      ...(typeof input.safety_identifier === "string" ? { safety_identifier: input.safety_identifier } : {}),
      ...(typeof input.google_search === "boolean" ? { google_search: input.google_search } : {}),
      ...(typeof input.google_image_search === "boolean" ? { google_image_search: input.google_image_search } : {}),
      ...(typeof input.image_search === "boolean" ? { image_search: input.image_search } : {}),
      ...(typeof input.layer_decomposition === "boolean" ? { layer_decomposition: input.layer_decomposition } : {}),
      ...(input.layer_decomposition_options && typeof input.layer_decomposition_options === "object" && !Array.isArray(input.layer_decomposition_options)
        ? { layer_decomposition_options: input.layer_decomposition_options }
        : {}),
      ...(input.optimize_prompt_options && typeof input.optimize_prompt_options === "object" && !Array.isArray(input.optimize_prompt_options)
        ? { optimize_prompt_options: input.optimize_prompt_options }
        : {}),
      ...(typeof input.grounding === "boolean" ? { grounding: input.grounding } : {}),
      ...(typeof input.safety_tolerance === "number" && Number.isFinite(input.safety_tolerance) ? { safety_tolerance: input.safety_tolerance } : {}),
      ...(typeof input.sequential_image_generation === "string" ? { sequential_image_generation: input.sequential_image_generation } : {}),
      ...(input.sequential_image_generation_options && typeof input.sequential_image_generation_options === "object" && !Array.isArray(input.sequential_image_generation_options)
        ? { sequential_image_generation_options: input.sequential_image_generation_options }
        : {}),
      ...(typeof input.watermark === "boolean" ? { watermark: input.watermark } : {}),
      ...(typeof input.complexity === "string" ? { complexity: input.complexity } : {}),
      ...(typeof input.nsfw_check === "boolean" ? { nsfw_check: input.nsfw_check } : {}),
    };
    const body = await this.stagePayloadMedia(rawBody, signal);
    const response = await this.requestJson(`${this.baseUrl}/images/generations`, body, signal);
    const directItems = extractMediaSources(response, "image");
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
      const errObj = response.error as { message?: string } | string | undefined;
      const msg = typeof errObj === "string"
        ? errObj
        : errObj?.message ?? (typeof response.message === "string" ? response.message : "Upstream generation failed");
      throw new FalError(redactSecrets(msg, this.secrets), "PROVIDER");
    }
    const sources = extractMediaSources(response, pending.kind);
    if (!sources.length) throw new FalError("Provider completed without a media URL", "PROTOCOL");
    const outputs: FalOutput[] = [];
    for (const source of sources) {
      outputs.push(await this.fetchUnauthenticatedMedia(source, pending.kind, signal));
    }
    if (pending.kind === "video" && typeof response.last_frame_url === "string" && response.last_frame_url.trim()) {
      outputs.push({ ...await this.fetchUnauthenticatedMedia({ url: response.last_frame_url }, "image", signal), role: "last-frame" });
    }
    this.outputs.set(handle.requestId, outputs);
    this.pendingTasks.delete(handle.requestId);
    return { status: "COMPLETED" as const };
  }

  async result(handle: FalHandle, kind: FalOutput["kind"], signal?: AbortSignal): Promise<FalOutput[]> {
    if (!this.outputs.has(handle.requestId)) await this.status(handle, signal);
    const outputs = this.outputs.get(handle.requestId);
    if (!outputs?.some(o => o.kind === kind) || outputs.some(o => o.kind !== kind && !(kind === "video" && o.kind === "image" && o.role === "last-frame"))) {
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
