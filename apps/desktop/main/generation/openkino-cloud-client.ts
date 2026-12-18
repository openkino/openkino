import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import sharp from 'sharp';
import { openkinoCloud } from '../../../../packages/shared/ipc/openkino-cloud';
import { isLocalMediaHandle } from '../../../../packages/shared/models/generation-submission';
import { isPrivateOrReservedIp, validateSafeBaseUrl } from './media-url';
import { openkinoFetch, redactSecrets, type DnsLookup } from './openkino-cloud-request';
import {
  CloudError,
  type CloudHandle,
  type CloudOutput,
  type CloudResultOptions,
  type CloudSubmitOptions,
  type CloudTransport,
} from './cloud-transport';
import { buildOpenkinoGenerationRequest } from './openkino-generation-request';
import { CONTENT_REJECTED, STATUS_ROUTE, isContentRejection } from './cloud-failure';

const GENERATE_TIMEOUT_MS = 8 * 60_000;
const MEDIA_DOWNLOAD_TIMEOUT_MS = 10 * 60_000;
const MAX_MEDIA_REDIRECTS = 3;
/** Smaller base64 stubs (e.g. 2-byte dummy fixtures) cannot be valid media files; real images/video/audio are always >= 8 bytes. */
const MIN_BINARY_UPLOAD_BYTES = 8;
/** Compress large reference images to at most 2048px on the long edge as JPEG before uploading. */
const MAX_REFERENCE_IMAGE_EDGE = 2048;
const REFERENCE_JPEG_QUALITY = 88;
const REENCODE_JPEG_THRESHOLD_BYTES = 512 * 1024;
/** Platform temporary upload URLs remain valid for 2 hours; reuse within 90 minutes. */
const STAGED_MEDIA_TTL_MS = 90 * 60_000;
const STAGED_MEDIA_MAX_ENTRIES = 500;

const SINGLE_MEDIA_URL_KEYS = [
  'image_url',
  'first_frame_image',
  'last_frame_image',
  'end_image_url',
  'mask_url',
  'markup_url',
  'video_url',
  'audio_url',
] as const;

const ARRAY_MEDIA_URL_KEYS = ['image_urls', 'video_urls', 'audio_urls', 'document_urls'] as const;

interface StagedRequestEnvelope {
  kind: 'image' | 'video' | 'audio';
  path: string;
  body: Record<string, unknown>;
}

interface MediaSourceItem {
  url?: string;
  b64_json?: string;
  label?: string;
}

const STEM_TYPE_LABELS: Readonly<Record<string, string>> = {
  speaker: '人声',
  speech: '人声',
  voice: '人声',
  dialogue: '人声',
  vocal: '人声',
  vocals: '人声',
  sfx: '音效',
  'sound effect': '音效',
  'sound effects': '音效',
  bgm: '背景音乐',
  music: '背景音乐',
  'background music': '背景音乐',
  accompaniment: '背景音乐',
  instrumental: '背景音乐',
  composite: '合成轨',
};

function extractMediaItemLabel(rec: Record<string, unknown>): string | undefined {
  const type = typeof rec.type === 'string' && rec.type.trim() ? rec.type.trim().toLowerCase() : undefined;
  const mappedType = type ? (STEM_TYPE_LABELS[type] ?? type) : undefined;
  const description =
    typeof rec.description === 'string' && rec.description.trim()
      ? rec.description.trim().slice(0, 48)
      : typeof rec.title === 'string' && rec.title.trim()
        ? rec.title.trim().slice(0, 48)
        : undefined;
  const mappedDesc = description ? STEM_TYPE_LABELS[description.toLowerCase()] : undefined;
  if (
    mappedType &&
    description &&
    description.toLowerCase() !== type &&
    description !== mappedType &&
    mappedDesc !== mappedType
  ) {
    return `${mappedType}（${description}）`;
  }
  return mappedType ?? mappedDesc ?? description;
}

interface ResolvedRemoteSources {
  kind: 'image' | 'video' | 'audio';
  sources: MediaSourceItem[];
  lastFrameUrl?: string;
}

/** Account-scoped, content-addressed cache of uploaded reference URLs shared across quotes and batch subtasks. */
export class StagedMediaCache {
  private entries = new Map<string, { url: string; expiresAt: number }>();

  constructor(
    private readonly ttlMs = STAGED_MEDIA_TTL_MS,
    private readonly maxEntries = STAGED_MEDIA_MAX_ENTRIES,
  ) {}

  private key(sessionToken: string, contentHash: string): string {
    const accountHash = createHash('sha256').update(sessionToken.trim()).digest('hex');
    return `${accountHash}:${contentHash}`;
  }

  get(sessionToken: string, contentHash: string, now = Date.now()): string | undefined {
    const cacheKey = this.key(sessionToken, contentHash);
    const entry = this.entries.get(cacheKey);
    if (!entry) return undefined;
    if (entry.expiresAt <= now) {
      this.entries.delete(cacheKey);
      return undefined;
    }
    return entry.url;
  }

  set(sessionToken: string, contentHash: string, url: string, now = Date.now()): void {
    const cacheKey = this.key(sessionToken, contentHash);
    if (this.entries.has(cacheKey)) this.entries.delete(cacheKey);
    this.entries.set(cacheKey, { url, expiresAt: now + this.ttlMs });
    if (this.entries.size > this.maxEntries) {
      for (const [key, entry] of this.entries) {
        if (entry.expiresAt <= now) this.entries.delete(key);
      }
      while (this.entries.size > this.maxEntries) {
        const oldest = this.entries.keys().next().value;
        if (!oldest) break;
        this.entries.delete(oldest);
      }
    }
  }
}

export function openkinoStatusUrl(baseUrl: string, kind: 'image' | 'video' | 'audio', requestId: string): string {
  const root = baseUrl.replace(/\/$/, '');
  const encoded = encodeURIComponent(requestId);
  if (kind === 'video') return `${root}/videos/generations/${encoded}`;
  if (kind === 'audio') return `${root}/music/tasks/${encoded}`;
  return `${root}/tasks/${encoded}`;
}

/** The gateway's generic async-task route: `GET /v1/tasks/:id` reads any task the gateway issued, whatever its kind or mode. */
export function openkinoTaskStatusUrl(baseUrl: string, requestId: string): string {
  return `${baseUrl.replace(/\/$/, '')}/tasks/${encodeURIComponent(requestId)}`;
}

/**
 * The status URL to try after `statusUrl` failed with `error`, or undefined. A kind-specific route (e.g.
 * `/videos/generations/:id`) does not read every task: Kling 4.0 video-edit tasks, for one, answer 404 "Invalid URL …
 * To query an async task, use GET /v1/tasks/:id instead". Such a route miss moves the poll to the generic task route.
 */
export function openkinoStatusFallbackUrl(
  error: unknown,
  statusUrl: string,
  baseUrl: string,
  requestId: string,
): string | undefined {
  if (!(error instanceof CloudError) || !['HTTP_404', 'HTTP_405'].includes(error.code)) return undefined;
  const generic = openkinoTaskStatusUrl(baseUrl, requestId);
  return statusUrl === generic ? undefined : generic;
}

export function openkinoResumeHandle(
  requestId: string,
  kind: 'image' | 'video' | 'audio',
  _model?: string,
  baseUrl = openkinoCloud.defaultBaseUrl,
): CloudHandle {
  if (isLocalMediaHandle(requestId)) {
    throw new CloudError('平台没有返回任务号，无法取回该结果；请到账户用量里核对是否已扣费。', 'PROTOCOL');
  }
  const safe = openkinoHandle(requestId, openkinoStatusUrl(baseUrl, kind, requestId));
  return { ...safe, kind };
}

function inferKindFromStatusUrl(statusUrl: string): 'image' | 'video' | 'audio' {
  if (statusUrl.includes('/videos/generations/')) return 'video';
  if (
    statusUrl.includes('/music/tasks/') ||
    statusUrl.includes('/music/generations/') ||
    statusUrl.includes('/audio/generations/')
  ) {
    return 'audio';
  }
  return 'image';
}

function hasRasterImageMagic(bytes: Buffer): boolean {
  if (bytes.length < 12) return false;
  // PNG
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return true;
  // JPEG
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return true;
  // WebP
  if (bytes.subarray(0, 4).toString('ascii') === 'RIFF' && bytes.subarray(8, 12).toString('ascii') === 'WEBP')
    return true;
  // TIFF
  if (
    (bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00) ||
    (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a)
  ) {
    return true;
  }
  // AVIF / HEIC (ISO BMFF ftyp box)
  if (bytes.subarray(4, 8).toString('ascii') === 'ftyp') return true;
  return false;
}

async function compressReferenceImageIfNeeded(
  bytes: Buffer,
  mimeType: string,
  preserveOriginal: boolean,
): Promise<{ bytes: Buffer; mimeType: string }> {
  if (
    preserveOriginal ||
    bytes.length < 128 ||
    !mimeType.startsWith('image/') ||
    mimeType === 'image/svg+xml' ||
    mimeType === 'image/gif' ||
    !hasRasterImageMagic(bytes)
  ) {
    return { bytes, mimeType };
  }
  const metadata = await sharp(bytes, { limitInputPixels: 100_000_000 }).metadata();
  const width = metadata.width ?? 0;
  const height = metadata.height ?? 0;
  const maxEdge = Math.max(width, height);
  const needsResize = maxEdge > MAX_REFERENCE_IMAGE_EDGE;
  const isJpeg = metadata.format === 'jpeg' || mimeType === 'image/jpeg' || mimeType === 'image/jpg';
  if (!needsResize && isJpeg && bytes.length <= REENCODE_JPEG_THRESHOLD_BYTES) {
    return { bytes, mimeType: 'image/jpeg' };
  }
  let pipeline = sharp(bytes, { limitInputPixels: 100_000_000 }).rotate();
  if (needsResize) {
    pipeline = pipeline.resize({
      width: MAX_REFERENCE_IMAGE_EDGE,
      height: MAX_REFERENCE_IMAGE_EDGE,
      fit: 'inside',
      withoutEnlargement: true,
    });
  }
  if (metadata.hasAlpha) {
    pipeline = pipeline.flatten({ background: '#ffffff' });
  }
  const compressed = await pipeline.jpeg({ quality: REFERENCE_JPEG_QUALITY, mozjpeg: true }).toBuffer();
  if (needsResize || compressed.length < bytes.length) {
    return { bytes: compressed, mimeType: 'image/jpeg' };
  }
  return { bytes, mimeType };
}

function extractMediaSources(response: Record<string, unknown>, kind: 'image' | 'video' | 'audio'): MediaSourceItem[] {
  const fromArray = (items: unknown): MediaSourceItem[] => {
    if (!Array.isArray(items)) return [];
    const results: MediaSourceItem[] = [];
    for (const item of items) {
      if (!item || typeof item !== 'object') continue;
      const rec = item as Record<string, unknown>;
      const url =
        typeof rec.url === 'string' && rec.url.trim()
          ? rec.url.trim()
          : typeof rec.audio_url === 'string' && rec.audio_url.trim()
            ? rec.audio_url.trim()
            : typeof rec.video_url === 'string' && rec.video_url.trim()
              ? rec.video_url.trim()
              : undefined;
      const b64 = typeof rec.b64_json === 'string' && rec.b64_json.trim() ? rec.b64_json.trim() : undefined;
      const label = kind === 'audio' ? extractMediaItemLabel(rec) : undefined;
      if (url || b64) {
        results.push({
          ...(url ? { url } : {}),
          ...(b64 ? { b64_json: b64 } : {}),
          ...(label ? { label } : {}),
        });
      }
    }
    return results;
  };

  const dataItems = fromArray(response.data);
  if (dataItems.length > 0) return dataItems;
  const trackItems = fromArray(response.tracks);
  if (trackItems.length > 0) return trackItems;

  const nestedUrl =
    kind === 'video'
      ? (response.video as { url?: unknown } | undefined)?.url
      : kind === 'audio'
        ? (response.audio as { url?: unknown } | undefined)?.url
        : (response.image as { url?: unknown } | undefined)?.url;
  if (typeof nestedUrl === 'string' && nestedUrl.trim()) {
    return [{ url: nestedUrl.trim() }];
  }
  const directUrl = typeof response.url === 'string' && response.url.trim() ? response.url.trim() : undefined;
  const directB64 =
    typeof response.b64_json === 'string' && response.b64_json.trim() ? response.b64_json.trim() : undefined;
  if (directUrl || directB64) {
    return [{ ...(directUrl ? { url: directUrl } : {}), ...(directB64 ? { b64_json: directB64 } : {}) }];
  }
  return [];
}

function detectMediaExtension(
  kind: 'image' | 'video' | 'audio',
  bytes: Buffer,
  contentType: string,
  sourceUrl?: string,
): string {
  const lowerType = contentType.toLowerCase();
  let urlPathLower = '';
  if (sourceUrl && !sourceUrl.startsWith('data:')) {
    try {
      urlPathLower = new URL(sourceUrl).pathname.toLowerCase();
    } catch {
      urlPathLower = '';
    }
  }

  if (kind === 'video') {
    if (lowerType.includes('video/quicktime') || lowerType.includes('quicktime') || urlPathLower.endsWith('.mov')) {
      return '.mov';
    }
    if (lowerType.includes('webm') || urlPathLower.endsWith('.webm')) {
      return '.webm';
    }
    return '.mp4';
  }

  if (kind === 'audio') {
    if (
      lowerType.includes('wav') ||
      (bytes.length >= 12 &&
        bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
        bytes.subarray(8, 12).toString('ascii') === 'WAVE') ||
      urlPathLower.endsWith('.wav')
    ) {
      return '.wav';
    }
    if (
      lowerType.includes('audio/mp4') ||
      lowerType.includes('m4a') ||
      lowerType.includes('audio/aac') ||
      urlPathLower.endsWith('.m4a')
    ) {
      return '.m4a';
    }
    if (
      lowerType.includes('ogg') ||
      lowerType.includes('opus') ||
      (bytes.length >= 4 && bytes.subarray(0, 4).toString('ascii') === 'OggS') ||
      urlPathLower.endsWith('.ogg') ||
      urlPathLower.endsWith('.opus')
    ) {
      return '.ogg';
    }
    if (lowerType.includes('pcm') || urlPathLower.endsWith('.pcm')) {
      return '.pcm';
    }
    if (
      lowerType.includes('flac') ||
      (bytes.length >= 4 && bytes.subarray(0, 4).toString('ascii') === 'fLaC') ||
      urlPathLower.endsWith('.flac')
    ) {
      return '.flac';
    }
    return '.mp3';
  }

  if (bytes.length >= 4 && bytes.subarray(0, 4).equals(Buffer.from([137, 80, 78, 71]))) {
    return '.png';
  }
  if ((bytes.length >= 4 && bytes.subarray(0, 4).toString('ascii') === 'GIF8') || lowerType.includes('image/gif')) {
    return '.gif';
  }
  if (
    (bytes.length >= 12 &&
      bytes.subarray(0, 4).toString('ascii') === 'RIFF' &&
      bytes.subarray(8, 12).toString('ascii') === 'WEBP') ||
    lowerType.includes('webp')
  ) {
    return '.webp';
  }
  const headText = bytes.subarray(0, 512).toString('utf8').trimStart();
  if (
    lowerType.includes('image/svg') ||
    urlPathLower.endsWith('.svg') ||
    headText.startsWith('<svg') ||
    /^<\?xml[^>]*>\s*<svg\b/i.test(headText)
  ) {
    return '.svg';
  }
  if (lowerType.includes('image/png')) {
    return '.png';
  }
  return '.jpg';
}

function openkinoHandle(requestId: string, statusUrl?: string): CloudHandle {
  if (!/^[A-Za-z0-9_.:@~-]{1,256}$/.test(requestId) || requestId.includes('..')) {
    throw new CloudError('Invalid OpenKino request ID', 'INPUT');
  }
  return { requestId, statusUrl };
}

function extractResponseTaskId(response: Record<string, unknown>, headerRequestId?: string | null): string | undefined {
  const fromBody =
    typeof response.task_id === 'string' && response.task_id.trim()
      ? response.task_id.trim()
      : typeof response.id === 'string' && response.id.trim()
        ? response.id.trim()
        : undefined;
  if (fromBody) return fromBody;
  if (typeof headerRequestId === 'string' && headerRequestId.trim()) {
    return headerRequestId.trim();
  }
  return undefined;
}

export class OpenkinoMediaClient implements CloudTransport {
  private outputs = new Map<string, CloudOutput[]>();

  private bytes = new Map<string, Buffer>();

  private pendingTasks = new Map<string, { statusUrl: string; kind: 'image' | 'video' | 'audio' }>();

  private resolvedSources = new Map<string, ResolvedRemoteSources>();

  private preparedRequests = new WeakMap<Record<string, unknown>, StagedRequestEnvelope>();

  constructor(
    private readonly sessionToken: string,
    private readonly options: {
      fetchImpl?: typeof fetch;
      dnsLookup?: DnsLookup;
      activeSecrets?: Iterable<string>;
      stagedMediaCache?: StagedMediaCache;
    } = {},
  ) {
    if (!sessionToken.trim() || /[\r\n]/.test(sessionToken)) {
      throw new CloudError('Invalid OpenKino session token', 'AUTH');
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
    const { net } = await import('electron');
    return (url, init) => net.fetch(url as string, init);
  }

  private async requestJson(
    url: string,
    body?: Record<string, unknown>,
    signal?: AbortSignal,
    options: CloudSubmitOptions = {},
  ): Promise<{ parsed: Record<string, unknown>; requestIdHeader: string | null }> {
    const fetchImpl = await this.resolveFetch();
    const activeSignal = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(GENERATE_TIMEOUT_MS)])
      : AbortSignal.timeout(GENERATE_TIMEOUT_MS);
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (body && options.idempotencyKey?.trim()) {
      headers['Idempotency-Key'] = options.idempotencyKey.trim().slice(0, 256);
    }
    if (options.authorize) await options.authorize();
    options.beforeSend?.();
    const response = await openkinoFetch({
      url,
      sessionToken: this.sessionToken,
      method: body ? 'POST' : 'GET',
      headers,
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
      const msg =
        typeof errObj === 'string'
          ? errObj
          : (errObj?.message ??
            (typeof parsed?.message === 'string' ? parsed.message : undefined) ??
            (raw.trim().slice(0, 240) || `HTTP ${response.status}`));
      const isDefiniteClientError =
        response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429;
      const retryable = Boolean(body) && !isDefiniteClientError;
      const errCode = typeof errObj === 'object' && errObj ? (errObj as { code?: unknown }).code : undefined;
      const contentRejected =
        Boolean(body) &&
        isDefiniteClientError &&
        isContentRejection(msg, typeof errCode === 'string' ? errCode : undefined);
      throw new CloudError(
        redactSecrets(msg, this.secrets),
        contentRejected ? CONTENT_REJECTED : body && isDefiniteClientError ? 'PROVIDER' : `HTTP_${response.status}`,
        retryable,
      );
    }
    if (!parsed) {
      throw new CloudError(
        redactSecrets(raw.slice(0, 240) || `Upstream HTTP ${response.status}`, this.secrets),
        'PROTOCOL',
        Boolean(body),
      );
    }
    return { parsed, requestIdHeader: response.headers.get('X-OpenKino-Request-Id') };
  }

  /**
   * Binary-uploads an inline `data:` URI to OpenKino Cloud `POST /v1/media/upload`
   * and returns the signed HTTPS URL so generation JSON payloads stay compact.
   */
  private async uploadDataUri(
    dataUri: string,
    signal: AbortSignal | undefined,
    meta: { index: number; preserveOriginal?: boolean },
  ): Promise<string> {
    if (!dataUri.startsWith('data:')) return dataUri;
    const match = /^data:([^;,]+);base64,(.+)$/i.exec(dataUri);
    if (!match) {
      throw new CloudError('Invalid inline media data URI', 'INPUT');
    }
    const originalMimeType = match[1].trim().toLowerCase();
    const originalBytes = Buffer.from(match[2], 'base64');
    if (originalBytes.length < MIN_BINARY_UPLOAD_BYTES) {
      return dataUri;
    }

    const { bytes, mimeType } = await compressReferenceImageIfNeeded(
      originalBytes,
      originalMimeType,
      Boolean(meta.preserveOriginal),
    );
    const contentHash = createHash('sha256').update(mimeType).update('\0').update(bytes).digest('hex');
    const cachedUrl = this.options.stagedMediaCache?.get(this.sessionToken, contentHash);
    if (cachedUrl) return cachedUrl;

    const label = mimeType.startsWith('image/') ? `第 ${meta.index} 张参考图` : `第 ${meta.index} 个参考素材`;

    try {
      const fetchImpl = await this.resolveFetch();
      const activeSignal = signal
        ? AbortSignal.any([signal, AbortSignal.timeout(GENERATE_TIMEOUT_MS)])
        : AbortSignal.timeout(GENERATE_TIMEOUT_MS);
      const response = await openkinoFetch({
        url: `${this.baseUrl}/media/upload`,
        sessionToken: this.sessionToken,
        method: 'POST',
        headers: { 'Content-Type': mimeType },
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
        const msg =
          typeof errObj === 'string'
            ? errObj
            : (errObj?.message ??
              (typeof parsed?.message === 'string' ? parsed.message : undefined) ??
              (raw.trim().slice(0, 240) || `HTTP ${response.status}`));
        throw new Error(msg);
      }
      const uploadedUrl =
        typeof parsed?.url === 'string'
          ? parsed.url.trim()
          : typeof (parsed?.data as { url?: unknown } | undefined)?.url === 'string'
            ? (parsed!.data as { url: string }).url.trim()
            : '';
      if (!uploadedUrl) {
        throw new Error('Media upload succeeded without returning a URL');
      }
      this.options.stagedMediaCache?.set(this.sessionToken, contentHash, uploadedUrl);
      return uploadedUrl;
    } catch (error) {
      if (signal?.aborted) throw error;
      const reason = redactSecrets(error instanceof Error ? error.message : String(error), this.secrets);
      throw new CloudError(`${label}上传失败，未扣费，可重试（${reason}）`, 'UPLOAD', false);
    }
  }

  /** Shared binary reference staging for quotes and generation (deduplicated per call and across shared cache). */
  async stagePayloadMedia(payload: Record<string, unknown>, signal?: AbortSignal): Promise<Record<string, unknown>> {
    const cache = new Map<string, string>();
    let uploadIndex = 0;
    const stageOne = async (value: string, preserveOriginal = false): Promise<string> => {
      if (!value.startsWith('data:')) return value;
      const cacheKey = `${preserveOriginal ? 'raw:' : ''}${value}`;
      const cached = cache.get(cacheKey);
      if (cached) return cached;
      uploadIndex += 1;
      const uploaded = await this.uploadDataUri(value, signal, { index: uploadIndex, preserveOriginal });
      cache.set(cacheKey, uploaded);
      return uploaded;
    };

    const staged: Record<string, unknown> = { ...payload };
    // Preserve source image exact dimensions during inpainting so it stays aligned with mask_url.
    const preserveImageDimensions = typeof payload.mask_url === 'string' && payload.mask_url.trim().length > 0;
    for (const key of SINGLE_MEDIA_URL_KEYS) {
      const current = staged[key];
      if (typeof current === 'string' && current.startsWith('data:')) {
        staged[key] = await stageOne(current, key === 'mask_url' || (preserveImageDimensions && key === 'image_url'));
      }
    }
    for (const key of ARRAY_MEDIA_URL_KEYS) {
      const current = staged[key];
      if (Array.isArray(current)) {
        const next: unknown[] = [];
        for (const [itemIndex, item] of current.entries()) {
          const skipCompress = preserveImageDimensions && key === 'image_urls' && itemIndex === 0;
          next.push(typeof item === 'string' && item.startsWith('data:') ? await stageOne(item, skipCompress) : item);
        }
        staged[key] = next;
      }
    }
    if (Array.isArray(staged.image_with_roles)) {
      const nextRoles: unknown[] = [];
      for (const entry of staged.image_with_roles) {
        if (entry && typeof entry === 'object' && typeof (entry as { url?: unknown }).url === 'string') {
          const rec = entry as Record<string, unknown>;
          const url = rec.url as string;
          nextRoles.push({ ...rec, url: url.startsWith('data:') ? await stageOne(url) : url });
        } else {
          nextRoles.push(entry);
        }
      }
      staged.image_with_roles = nextRoles;
    }
    if (typeof staged.markup === 'string' && staged.markup.startsWith('data:')) {
      staged.markup = await stageOne(staged.markup);
    } else if (staged.markup && typeof staged.markup === 'object' && !Array.isArray(staged.markup)) {
      const markupRec = staged.markup as Record<string, unknown>;
      if (typeof markupRec.image_url === 'string' && markupRec.image_url.startsWith('data:')) {
        staged.markup = { ...markupRec, image_url: await stageOne(markupRec.image_url) };
      }
    }
    return staged;
  }

  /** Pre-submit reference upload stage so upload errors never look like uncertain billing and input can be revalidated before POST. */
  async prepare(model: string, input: Record<string, unknown>, signal?: AbortSignal): Promise<Record<string, unknown>> {
    const request = buildOpenkinoGenerationRequest(model, input);
    const body = await this.stagePayloadMedia(request.body, signal);
    const envelope: StagedRequestEnvelope = {
      kind: request.kind,
      path: request.path,
      body,
    };
    const preparedInput: Record<string, unknown> = { ...input };
    this.preparedRequests.set(preparedInput, envelope);
    return preparedInput;
  }

  /**
   * Downloads media from an external CDN URL WITHOUT sending the user's session token.
   * Enforces safe URL checks (HTTPS or loopback, no private IP literal) and safely follows
   * up to 3 HTTPS redirects, re-validating every hop (URL + DNS private IP check).
   */
  private async fetchUnauthenticatedMedia(
    source: MediaSourceItem,
    kind: 'image' | 'video' | 'audio',
    signal?: AbortSignal,
  ): Promise<CloudOutput> {
    let bytes: Buffer | undefined;
    let contentType = kind === 'video' ? 'video/mp4' : kind === 'audio' ? 'audio/mpeg' : 'image/png';
    let finalUrl = source.url;

    if (typeof source.b64_json === 'string' && source.b64_json.trim()) {
      bytes = Buffer.from(source.b64_json, 'base64');
    } else if (typeof source.url === 'string' && source.url.startsWith('data:')) {
      const match = /^data:([^;,]+);base64,(.+)$/i.exec(source.url);
      if (!match) throw new CloudError('Invalid data URI returned by provider', 'PROTOCOL');
      contentType = match[1];
      bytes = Buffer.from(match[2], 'base64');
    } else if (typeof source.url === 'string' && source.url.trim()) {
      const fetchImpl = await this.resolveFetch();
      const activeSignal = signal
        ? AbortSignal.any([signal, AbortSignal.timeout(MEDIA_DOWNLOAD_TIMEOUT_MS)])
        : AbortSignal.timeout(MEDIA_DOWNLOAD_TIMEOUT_MS);
      let currentUrl = source.url.trim();
      for (let hop = 0; hop <= MAX_MEDIA_REDIRECTS; hop++) {
        const checked = validateSafeBaseUrl(currentUrl);
        if (!checked.ok) {
          throw new CloudError(`Blocked unsafe media URL: ${checked.reason}`, 'UNSAFE_URL');
        }
        if (hop > 0 && checked.url.protocol !== 'https:') {
          throw new CloudError('Blocked non-HTTPS redirect on media download', 'UNSAFE_URL');
        }
        if (!checked.isLoopback && this.options.dnsLookup) {
          const ips = await this.options.dnsLookup(checked.url.hostname);
          if (ips.some(isPrivateOrReservedIp)) {
            throw new CloudError('Blocked media URL resolving to private IP', 'UNSAFE_URL');
          }
        }
        // Deliberately omit Authorization header when downloading from external media CDNs.
        const response = await fetchImpl(checked.url.toString(), {
          method: 'GET',
          signal: activeSignal,
          redirect: 'manual',
        });
        if (response.type === 'opaqueredirect') {
          await response.body?.cancel().catch(() => undefined);
          throw new CloudError('Blocked redirect on media download', 'UNSAFE_URL');
        }
        if (response.status >= 300 && response.status <= 399) {
          await response.body?.cancel().catch(() => undefined);
          const location = response.headers.get('location');
          if (!location || hop === MAX_MEDIA_REDIRECTS) {
            throw new CloudError('Blocked redirect on media download', 'UNSAFE_URL');
          }
          let nextUrl: URL;
          try {
            nextUrl = new URL(location, checked.url);
          } catch {
            throw new CloudError('Blocked invalid redirect URL on media download', 'UNSAFE_URL');
          }
          if (nextUrl.protocol !== 'https:') {
            throw new CloudError('Blocked non-HTTPS redirect on media download', 'UNSAFE_URL');
          }
          currentUrl = nextUrl.toString();
          continue;
        }
        if (!response.ok) {
          throw new CloudError(`Media download failed (HTTP ${response.status})`, 'DOWNLOAD');
        }
        finalUrl = checked.url.toString();
        contentType = response.headers.get('content-type') ?? contentType;
        bytes = Buffer.from(await response.arrayBuffer());
        break;
      }
    } else {
      throw new CloudError('Provider response contained no media payload', 'PROTOCOL');
    }

    if (!bytes || !bytes.length) throw new CloudError('Provider returned empty media', 'PROTOCOL');
    const token = randomUUID();
    this.bytes.set(token, bytes);
    const extension = detectMediaExtension(kind, bytes, contentType, finalUrl);
    return { url: token, kind, extension, ...(source.label ? { label: source.label } : {}) };
  }

  async submit(
    model: string,
    input: Record<string, unknown>,
    signal?: AbortSignal,
    options?: CloudSubmitOptions,
  ): Promise<CloudHandle> {
    const stagedEnvelope = this.preparedRequests.get(input);
    const request = stagedEnvelope ?? buildOpenkinoGenerationRequest(model, input);
    const body =
      stagedEnvelope || options?.alreadyPrepared ? request.body : await this.stagePayloadMedia(request.body, signal);

    const { parsed: response, requestIdHeader } = await this.requestJson(
      `${this.baseUrl}${request.path}`,
      body,
      signal,
      options,
    );
    const realTaskId = extractResponseTaskId(response, requestIdHeader);
    const directSources = extractMediaSources(response, request.kind);
    const validRealTaskId =
      realTaskId && /^[A-Za-z0-9_.:@~-]{1,256}$/.test(realTaskId) && !realTaskId.includes('..')
        ? realTaskId
        : undefined;

    if (directSources.length > 0) {
      const handleId = validRealTaskId ?? `${request.kind}-${randomUUID()}`;
      const statusUrl = validRealTaskId ? openkinoStatusUrl(this.baseUrl, request.kind, validRealTaskId) : undefined;
      const handle: CloudHandle = {
        ...openkinoHandle(handleId, statusUrl),
        remoteCompleted: true,
        kind: request.kind,
      };
      const lastFrameUrl =
        request.kind === 'video' && typeof response.last_frame_url === 'string' && response.last_frame_url.trim()
          ? response.last_frame_url.trim()
          : undefined;
      this.resolvedSources.set(handle.requestId, {
        kind: request.kind,
        sources: directSources,
        ...(lastFrameUrl ? { lastFrameUrl } : {}),
      });
      return handle;
    }

    if (validRealTaskId) {
      const statusUrl = openkinoStatusUrl(this.baseUrl, request.kind, validRealTaskId);
      const handle: CloudHandle = {
        ...openkinoHandle(validRealTaskId, statusUrl),
        kind: request.kind,
      };
      this.pendingTasks.set(handle.requestId, { statusUrl, kind: request.kind });
      return handle;
    }

    if (request.kind === 'audio') {
      throw new CloudError(
        'Provider did not return an audio URL or task ID; will not auto-resubmit.',
        'PROTOCOL',
        true,
      );
    }
    if (request.kind === 'video') {
      throw new CloudError('Provider did not return a video URL or task ID; will not auto-resubmit.', 'PROTOCOL', true);
    }
    throw new CloudError('Provider did not return an image URL or task ID; will not auto-resubmit.', 'PROTOCOL', true);
  }

  async status(handle: CloudHandle, signal?: AbortSignal) {
    if (this.outputs.has(handle.requestId) || this.resolvedSources.has(handle.requestId)) {
      return { status: 'COMPLETED' as const };
    }
    const pending =
      this.pendingTasks.get(handle.requestId) ??
      (handle.statusUrl
        ? { statusUrl: handle.statusUrl, kind: handle.kind ?? inferKindFromStatusUrl(handle.statusUrl) }
        : undefined);
    if (!pending) throw new CloudError('OpenKino task status is unavailable; will not resubmit.', 'PROTOCOL');
    const response = await this.readTaskStatus(handle, pending, signal);
    const state = String(response.status ?? '').toLowerCase();
    if (
      state === 'queued' ||
      state === 'pending' ||
      state === 'submitted' ||
      state === 'created' ||
      state === 'waiting'
    ) {
      return { status: 'IN_QUEUE' as const };
    }
    if (state === 'in_progress' || state === 'processing' || state === 'running') {
      return { status: 'IN_PROGRESS' as const };
    }
    if (state === 'cancelled' || state === 'canceled') return { status: 'CANCELLED' as const };
    if (state === 'failed' || state === 'error') {
      const errObj = response.error as { message?: string; code?: unknown; type?: unknown } | string | undefined;
      const msg =
        typeof errObj === 'string'
          ? errObj
          : (errObj?.message ??
            (typeof response.message === 'string' ? response.message : 'Upstream generation failed'));
      const rejected = isContentRejection(
        msg,
        typeof errObj === 'object' && typeof errObj?.code === 'string' ? errObj.code : undefined,
        typeof errObj === 'object' && typeof errObj?.type === 'string' ? errObj.type : undefined,
        typeof response.fail_reason === 'string' ? response.fail_reason : undefined,
      );
      throw new CloudError(redactSecrets(msg, this.secrets), rejected ? CONTENT_REJECTED : 'PROVIDER');
    }
    const sources = extractMediaSources(response, pending.kind);
    if (sources.length > 0) {
      const lastFrameUrl =
        pending.kind === 'video' && typeof response.last_frame_url === 'string' && response.last_frame_url.trim()
          ? response.last_frame_url.trim()
          : undefined;
      this.resolvedSources.set(handle.requestId, {
        kind: pending.kind,
        sources,
        ...(lastFrameUrl ? { lastFrameUrl } : {}),
      });
      this.pendingTasks.delete(handle.requestId);
      return { status: 'COMPLETED' as const };
    }
    if (['completed', 'succeeded', 'success', 'done'].includes(state)) {
      throw new CloudError('Provider completed without a media URL', 'PROTOCOL');
    }
    throw new CloudError(`Unrecognized OpenKino task status: ${state || 'empty'}`, 'PROTOCOL');
  }

  /**
   * GETs a task's status, moving to the gateway's generic task route when the kind-specific one cannot read the task
   * (openkinoStatusFallbackUrl). The working route is remembered for later polls of the same task. A status route that
   * still cannot read the task is an OpenKino API fault (STATUS_ROUTE), never the content's.
   */
  private async readTaskStatus(
    handle: CloudHandle,
    pending: { statusUrl: string; kind: 'image' | 'video' | 'audio' },
    signal?: AbortSignal,
  ): Promise<Record<string, unknown>> {
    try {
      return (await this.requestJson(pending.statusUrl, undefined, signal)).parsed;
    } catch (error) {
      const fallback = openkinoStatusFallbackUrl(error, pending.statusUrl, this.baseUrl, handle.requestId);
      if (!fallback) throw this.statusRouteError(error);
      let parsed: Record<string, unknown>;
      try {
        ({ parsed } = await this.requestJson(fallback, undefined, signal));
      } catch (fallbackError) {
        throw this.statusRouteError(fallbackError);
      }
      this.pendingTasks.set(handle.requestId, { statusUrl: fallback, kind: pending.kind });
      handle.statusUrl = fallback;
      return parsed;
    }
  }

  private statusRouteError(error: unknown): unknown {
    if (!(error instanceof CloudError) || !['HTTP_404', 'HTTP_405'].includes(error.code)) return error;
    return new CloudError(
      `OpenKino 任务状态查询接口无法读取该任务（${error.code.replace('HTTP_', 'HTTP ')}）：${error.message}`,
      STATUS_ROUTE,
    );
  }

  async result(
    handle: CloudHandle,
    kind: CloudOutput['kind'],
    signal?: AbortSignal,
    options?: CloudResultOptions,
  ): Promise<CloudOutput[]> {
    if (options?.onlyRole === 'last-frame') {
      if (!this.resolvedSources.has(handle.requestId)) {
        const pollState = await this.status(handle, signal);
        if (pollState.status !== 'COMPLETED') {
          throw new CloudError('远端任务尚未完成，暂无法补取尾帧。', 'IN_PROGRESS');
        }
      }
      const resolved = this.resolvedSources.get(handle.requestId);
      if (!resolved?.lastFrameUrl) {
        throw new CloudError('远端结果未包含尾帧链接，无法补取尾帧。', 'PROTOCOL');
      }
      const frame = await this.fetchUnauthenticatedMedia({ url: resolved.lastFrameUrl }, 'image', signal);
      return [{ ...frame, role: 'last-frame' }];
    }

    if (!this.outputs.has(handle.requestId)) {
      if (!this.resolvedSources.has(handle.requestId)) {
        const pollState = await this.status(handle, signal);
        if (pollState.status !== 'COMPLETED') {
          throw new CloudError('OpenKino result is unavailable; will not resubmit.', 'PROTOCOL');
        }
      }
      const resolved = this.resolvedSources.get(handle.requestId);
      if (!resolved) {
        throw new CloudError('OpenKino result is unavailable; will not resubmit.', 'PROTOCOL');
      }
      const outputs: CloudOutput[] = [];
      for (const [index, source] of resolved.sources.entries()) {
        const saved = await options?.savedPrimary?.(index);
        outputs.push(
          saved
            ? { ...saved, kind: resolved.kind, label: source.label }
            : await this.fetchUnauthenticatedMedia(source, resolved.kind, signal),
        );
      }
      if (resolved.kind === 'video' && resolved.lastFrameUrl) {
        try {
          outputs.push({
            ...(await this.fetchUnauthenticatedMedia({ url: resolved.lastFrameUrl }, 'image', signal)),
            role: 'last-frame',
          });
        } catch (error) {
          if (signal?.aborted) throw error;
          const detail = redactSecrets(error instanceof Error ? error.message : String(error), this.secrets);
          outputs.push({
            role: 'last-frame',
            url: '',
            kind: 'image',
            extension: '.png',
            downloadError: detail,
          });
        }
      }
      this.outputs.set(handle.requestId, outputs);
    }

    const outputs = this.outputs.get(handle.requestId);
    if (
      !outputs?.some(o => o.kind === kind) ||
      outputs.some(o => o.kind !== kind && !(kind === 'video' && o.kind === 'image' && o.role === 'last-frame'))
    ) {
      throw new CloudError('OpenKino result is unavailable; will not resubmit.', 'PROTOCOL');
    }
    return outputs;
  }

  async download(output: CloudOutput, destination: string, signal?: AbortSignal) {
    signal?.throwIfAborted();
    const bytes = this.bytes.get(output.url);
    if (!bytes) throw new CloudError('OpenKino media buffer is no longer available', 'DOWNLOAD');
    await fs.writeFile(destination, bytes, { signal });
    this.bytes.delete(output.url);
  }
}
