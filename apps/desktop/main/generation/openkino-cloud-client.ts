import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import { openkinoCloud } from "../../../../packages/shared/ipc/openkino-cloud";
import { isPrivateOrReservedIp, validateSafeBaseUrl } from "./media-url";
import { openkinoFetch, redactSecrets, type DnsLookup } from "./openkino-cloud-request";
import { CloudError, type CloudHandle, type CloudOutput, type CloudTransport } from "./cloud-transport";
import { buildOpenkinoGenerationRequest } from "./openkino-generation-request";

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

export function openkinoHandle(requestId: string, statusUrl = ""): CloudHandle {
  if (!/^[A-Za-z0-9_-]{1,256}$/.test(requestId)) {
    throw new CloudError("Invalid OpenKino request ID", "INPUT");
  }
  return {
    requestId,
    statusUrl: statusUrl || `openkino://status/${requestId}`,
    responseUrl: statusUrl || `openkino://result/${requestId}`,
    cancelUrl: "",
  };
}

export class OpenkinoMediaClient implements CloudTransport {
  private outputs = new Map<string, CloudOutput[]>();
  private bytes = new Map<string, Buffer>();
  private pendingTasks = new Map<string, { statusUrl: string; kind: "image" | "video" | "audio" }>();

  constructor(
    private readonly sessionToken: string,
    private readonly options: {
      fetchImpl?: typeof fetch;
      dnsLookup?: DnsLookup;
      activeSecrets?: Iterable<string>;
    } = {},
  ) {
    if (!sessionToken.trim() || /[\r\n]/.test(sessionToken)) {
      throw new CloudError("Invalid OpenKino session token", "AUTH");
    }
  }

  private get secrets(): string[] {
    return [this.sessionToken, ...(this.options.activeSecrets ?? [])];
  }

  private get baseUrl(): string {
    return openkinoCloud.defaultBaseUrl;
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
    const response = await openkinoFetch({
      url,
      sessionToken: this.sessionToken,
      method: body ? "POST" : "GET",
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      signal: activeSignal,
      fetchImpl,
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
      throw new CloudError(
        redactSecrets(msg, this.secrets),
        isDefiniteClientError ? "PROVIDER" : `HTTP_${response.status}`,
        retryable,
      );
    }
    if (!parsed) {
      throw new CloudError(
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
    if (!dataUri.startsWith("data:")) return dataUri;
    const match = /^data:([^;,]+);base64,(.+)$/i.exec(dataUri);
    if (!match) {
      throw new CloudError("Invalid inline media data URI", "INPUT");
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
    const response = await openkinoFetch({
      url: `${this.baseUrl}/media/upload`,
      sessionToken: this.sessionToken,
      method: "POST",
      headers: { "Content-Type": mimeType },
      body: Uint8Array.from(bytes),
      signal: activeSignal,
      fetchImpl,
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
      throw new CloudError(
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
      throw new CloudError("Media upload succeeded without returning a URL", "PROTOCOL");
    }
    return uploadedUrl;
  }

  /** Shared binary reference staging for quotes and generation (deduplicated per call). */
  async stagePayloadMedia(
    payload: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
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
  ): Promise<CloudOutput> {
    let bytes: Buffer | undefined;
    let contentType = kind === "video" ? "video/mp4" : kind === "audio" ? "audio/mpeg" : "image/png";
    let finalUrl = source.url;

    if (typeof source.b64_json === "string" && source.b64_json.trim()) {
      bytes = Buffer.from(source.b64_json, "base64");
    } else if (typeof source.url === "string" && source.url.startsWith("data:")) {
      const match = /^data:([^;,]+);base64,(.+)$/i.exec(source.url);
      if (!match) throw new CloudError("Invalid data URI returned by provider", "PROTOCOL");
      contentType = match[1];
      bytes = Buffer.from(match[2], "base64");
    } else if (typeof source.url === "string" && source.url.trim()) {
      const fetchImpl = await this.resolveFetch();
      let currentUrl = source.url.trim();
      for (let hop = 0; hop <= MAX_MEDIA_REDIRECTS; hop++) {
        const checked = validateSafeBaseUrl(currentUrl);
        if (!checked.ok) {
          throw new CloudError(`Blocked unsafe media URL: ${checked.reason}`, "UNSAFE_URL");
        }
        if (hop > 0 && checked.url.protocol !== "https:") {
          throw new CloudError("Blocked non-HTTPS redirect on media download", "UNSAFE_URL");
        }
        if (!checked.isLoopback && this.options.dnsLookup) {
          const ips = await this.options.dnsLookup(checked.url.hostname);
          if (ips.some(isPrivateOrReservedIp)) {
            throw new CloudError("Blocked media URL resolving to private IP", "UNSAFE_URL");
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
          throw new CloudError("Blocked redirect on media download", "UNSAFE_URL");
        }
        if (response.status >= 300 && response.status <= 399) {
          await response.body?.cancel().catch(() => undefined);
          const location = response.headers.get("location");
          if (!location || hop === MAX_MEDIA_REDIRECTS) {
            throw new CloudError("Blocked redirect on media download", "UNSAFE_URL");
          }
          let nextUrl: URL;
          try {
            nextUrl = new URL(location, checked.url);
          } catch {
            throw new CloudError("Blocked invalid redirect URL on media download", "UNSAFE_URL");
          }
          if (nextUrl.protocol !== "https:") {
            throw new CloudError("Blocked non-HTTPS redirect on media download", "UNSAFE_URL");
          }
          currentUrl = nextUrl.toString();
          continue;
        }
        if (!response.ok) {
          throw new CloudError(`Media download failed (HTTP ${response.status})`, "DOWNLOAD");
        }
        finalUrl = checked.url.toString();
        contentType = response.headers.get("content-type") ?? contentType;
        bytes = Buffer.from(await response.arrayBuffer());
        break;
      }
    } else {
      throw new CloudError("Provider response contained no media payload", "PROTOCOL");
    }

    if (!bytes || !bytes.length) throw new CloudError("Provider returned empty media", "PROTOCOL");
    const token = randomUUID();
    this.bytes.set(token, bytes);
    const extension = detectMediaExtension(kind, bytes, contentType, finalUrl);
    return { url: token, kind, extension };
  }

  async submit(model: string, input: Record<string, unknown>, signal?: AbortSignal): Promise<CloudHandle> {
    const request = buildOpenkinoGenerationRequest(model, input);

    if (kind === "audio") {
      const response = await this.requestJson(`${this.baseUrl}${request.path}`, request.body, signal);
      const taskId = typeof response.task_id === "string"
        ? response.task_id
        : typeof response.id === "string"
          ? response.id
          : undefined;
      const directSources = extractMediaSources(response, "audio");
      if (directSources.length > 0) {
        const handle = openkinoHandle(`audio-${randomUUID()}`);
        const outputs: CloudOutput[] = [];
        for (const source of directSources) {
          outputs.push(await this.fetchUnauthenticatedMedia(source, "audio", signal));
        }
        this.outputs.set(handle.requestId, outputs);
        return handle;
      }
      if (!taskId) {
        throw new CloudError("Provider did not return an audio URL or task ID; will not auto-resubmit.", "PROTOCOL", true);
      }
      const safeId = taskId.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 240);
      const statusUrl = `${this.baseUrl}/music/tasks/${encodeURIComponent(taskId)}`;
      const handle = openkinoHandle(safeId, statusUrl);
      this.pendingTasks.set(handle.requestId, { statusUrl, kind: "audio" });
      return handle;
    }

    if (kind === "video") {
      const body = await this.stagePayloadMedia(request.body, signal);
      const response = await this.requestJson(`${this.baseUrl}${request.path}`, body, signal);
      const taskId = typeof response.task_id === "string"
        ? response.task_id
        : typeof response.id === "string"
          ? response.id
          : undefined;
      const directSources = extractMediaSources(response, "video");
      if (directSources.length > 0) {
        const handle = openkinoHandle(`video-${randomUUID()}`);
        const outputs: CloudOutput[] = [];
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
        throw new CloudError("Provider did not return a video URL or task ID; will not auto-resubmit.", "PROTOCOL", true);
      }
      const safeId = taskId.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 240);
      const statusUrl = `${this.baseUrl}/videos/generations/${encodeURIComponent(taskId)}`;
      const handle = openkinoHandle(safeId, statusUrl);
      this.pendingTasks.set(handle.requestId, { statusUrl, kind: "video" });
      return handle;
    }

    const body = await this.stagePayloadMedia(request.body, signal);
    const response = await this.requestJson(`${this.baseUrl}${request.path}`, body, signal);
    const directItems = extractMediaSources(response, "image");
    if (directItems.length) {
      const handle = openkinoHandle(`image-${randomUUID()}`);
      const outputs: CloudOutput[] = [];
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
      const handle = openkinoHandle(safeId, statusUrl);
      this.pendingTasks.set(handle.requestId, { statusUrl, kind: "image" });
      return handle;
    }
    throw new CloudError("Provider response contained no image data", "PROVIDER");
  }

  async status(handle: CloudHandle, signal?: AbortSignal) {
    if (this.outputs.has(handle.requestId)) return { status: "COMPLETED" as const };
    const pending = this.pendingTasks.get(handle.requestId);
    if (!pending) throw new CloudError("OpenKino task status is unavailable; will not resubmit.", "PROTOCOL");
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
      throw new CloudError(redactSecrets(msg, this.secrets), "PROVIDER");
    }
    const sources = extractMediaSources(response, pending.kind);
    if (!sources.length) throw new CloudError("Provider completed without a media URL", "PROTOCOL");
    const outputs: CloudOutput[] = [];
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

  async result(handle: CloudHandle, kind: CloudOutput["kind"], signal?: AbortSignal): Promise<CloudOutput[]> {
    if (!this.outputs.has(handle.requestId)) await this.status(handle, signal);
    const outputs = this.outputs.get(handle.requestId);
    if (!outputs?.some(o => o.kind === kind) || outputs.some(o => o.kind !== kind && !(kind === "video" && o.kind === "image" && o.role === "last-frame"))) {
      throw new CloudError("OpenKino result is unavailable; will not resubmit.", "PROTOCOL");
    }
    return outputs;
  }

  async download(output: CloudOutput, destination: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const bytes = this.bytes.get(output.url);
    if (!bytes) throw new CloudError("OpenKino media buffer is no longer available", "DOWNLOAD");
    await fs.writeFile(destination, bytes, { signal });
    this.bytes.delete(output.url);
  }

  async cancel(): Promise<never> {
    throw new CloudError("OpenKino provider does not expose a cancel endpoint; stopped waiting locally.", "CANCEL_UNSUPPORTED");
  }
}
