import { fetchOpenkinoCatalog } from '../generation/openkino-catalog';
import { openkinoCatalog } from '../../../../packages/shared/models/openkino-catalog';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createWriteStream } from 'node:fs';
import type { ProjectStore } from '../canvas/storage';
import {
  platformAuthSchema,
  platformCommandSchema,
  type PlatformResult,
} from '../../../../packages/shared/ipc/platform';
import { PlatformDeviceLogin } from './platform-device-login';
import { developmentPlatformOrigin } from '../../../../packages/shared/ipc/platform-development';
import { isLocalHost } from '../agent/app-browser-policy';

const defaultPlatformOrigin = 'https://desktop.openkino.app';
type Session = {
  token: string;
  userId: string;
  email: string;
  name?: string;
  avatarUrl?: string;
  analyticsDistinctId?: string;
};
const AVATAR_MAX_BYTES = 512 * 1024;
const AVATAR_FETCH_TIMEOUT_MS = 8000;
const AVATAR_INLINE_WAIT_MS = 1200;
const AVATAR_MAX_REDIRECTS = 3;

function sniffAvatarMime(bytes: Uint8Array): string | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  )
    return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  )
    return 'image/gif';
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  )
    return 'image/webp';
  if (bytes.length >= 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
    if (brand === 'avif' || brand === 'avis') return 'image/avif';
  }
  return null;
}

function isSafeHttpsAvatarUrl(raw: string): string | undefined {
  if (!raw || raw.length > 2048) return undefined;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' && !parsed.username && !parsed.password && !isLocalHost(parsed.hostname))
      return parsed.href;
  } catch {}
  return undefined;
}

async function fetchSafeAvatarDataUrl(startUrl: string, request: typeof fetch): Promise<string | undefined> {
  let current = isSafeHttpsAvatarUrl(startUrl);
  if (!current) return undefined;
  for (let hop = 0; hop <= AVATAR_MAX_REDIRECTS; hop++) {
    let res: Response;
    try {
      res = await request(current, {
        method: 'GET',
        redirect: 'manual',
        headers: { Accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif,*/*;q=0.5' },
        signal: AbortSignal.timeout(AVATAR_FETCH_TIMEOUT_MS),
      });
    } catch {
      return undefined;
    }
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc || hop === AVATAR_MAX_REDIRECTS) return undefined;
      let next: string | undefined;
      try {
        next = isSafeHttpsAvatarUrl(new URL(loc, current).href);
      } catch {
        return undefined;
      }
      if (!next) return undefined;
      current = next;
      continue;
    }
    if (!res.ok) return undefined;
    const len = Number(res.headers.get('content-length'));
    if (Number.isFinite(len) && len > AVATAR_MAX_BYTES) return undefined;
    const reader = res.body?.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    if (reader) {
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (!value) continue;
          total += value.byteLength;
          if (total > AVATAR_MAX_BYTES) {
            void reader.cancel().catch(() => {});
            return undefined;
          }
          chunks.push(value);
        }
      } catch {
        return undefined;
      }
    } else {
      const buf = new Uint8Array(await res.arrayBuffer());
      if (!buf.byteLength || buf.byteLength > AVATAR_MAX_BYTES) return undefined;
      chunks.push(buf);
      total = buf.byteLength;
    }
    if (total === 0) return undefined;
    const bytes = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks, total);
    const mime = sniffAvatarMime(bytes);
    if (!mime) return undefined;
    return `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
  }
  return undefined;
}

function extractUserProfile(user: unknown): { name?: string; avatarUrl?: string } {
  if (!user || typeof user !== 'object') return {};
  const record = user as Record<string, unknown>;
  const rawName = typeof record.name === 'string' ? record.name.trim() : '';
  const name = rawName ? rawName.slice(0, 120) : undefined;
  const rawAvatar =
    typeof record.image === 'string'
      ? record.image
      : typeof record.avatarUrl === 'string'
        ? record.avatarUrl
        : typeof record.picture === 'string'
          ? record.picture
          : '';
  const avatarUrl = isSafeHttpsAvatarUrl(rawAvatar);
  return { ...(name ? { name } : {}), ...(avatarUrl ? { avatarUrl } : {}) };
}

const e2eSessionExpired = 'E2E 会话已过期，请重新取 token';
/** Transport used by the manual cloud backup core. Kept small so the sync
 * implementation can be tested with an in-memory fake. */
export interface CloudSnapshotSummary {
  id: string;
  projectLocalId: string;
  projectName: string;
  revision: number;
  createdAt: number;
  bytesTotal: number;
  assetCount: number;
}
export interface CloudTransport {
  checkBlobs(hashes: string[], signal?: AbortSignal): Promise<{ missing: string[] }>;
  putBlob(hash: string, body: Uint8Array, mime: string, signal?: AbortSignal): Promise<unknown>;
  createMultipart(
    hash: string,
    bytes: number,
    mime: string,
    signal?: AbortSignal,
  ): Promise<{ uploadId: string; partSize: number }>;
  putPart(
    hash: string,
    uploadId: string,
    part: number,
    body: Uint8Array,
    signal?: AbortSignal,
  ): Promise<{ partNumber: number; etag: string }>;
  completeMultipart(
    hash: string,
    uploadId: string,
    parts: { partNumber: number; etag: string }[],
    signal?: AbortSignal,
  ): Promise<unknown>;
  createSnapshot(
    body: {
      projectLocalId: string;
      projectName: string;
      revision: number;
      manifestHash: string;
      blobHashes: string[];
      bytesTotal: number;
      assetCount: number;
      deviceLabel?: string;
    },
    signal?: AbortSignal,
  ): Promise<{ snapshot: CloudSnapshotSummary }>;
  listProjects(signal?: AbortSignal): Promise<{
    projects: {
      projectLocalId: string;
      projectName: string;
      latestSnapshotId: string;
      latestRevision: number;
      updatedAt: number;
      snapshotCount: number;
    }[];
  }>;
  listSnapshots(projectLocalId: string, signal?: AbortSignal): Promise<{ snapshots: CloudSnapshotSummary[] }>;
  getSnapshot(
    id: string,
    signal?: AbortSignal,
  ): Promise<{
    snapshot: CloudSnapshotSummary;
    manifestHash: string;
    manifestUrl: string;
    blobs: { hash: string; bytes: number; url: string }[];
  }>;
  deleteSnapshot(id: string, signal?: AbortSignal): Promise<unknown>;
  usage(
    signal?: AbortSignal,
  ): Promise<{ usedBytes: number; quotaBytes: number; blobCount: number; snapshotCount: number }>;
  /** Streams a signed URL to `file` and returns the sha256 of what was written. */
  downloadTo(url: string, file: string, signal?: AbortSignal): Promise<string>;
}
// A dropped local connection (Electron net::ERR_*, socket resets, DNS hiccups) says nothing about the request.
const networkBlip = (error: unknown) =>
  error instanceof Error &&
  error.name !== 'TimeoutError' &&
  error.name !== 'AbortError' &&
  /net::ERR_|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up|fetch failed/i.test(
    error.message + ' ' + String((error as { cause?: unknown }).cause ?? ''),
  );
const transientPlatformRead = (error: unknown) => {
  const { code, status } = error as { code?: string; status?: number };
  return (
    code === 'upstream_unavailable' ||
    (typeof status === 'number' && status >= 500) ||
    (error instanceof TypeError && /fetch/i.test(error.message)) ||
    networkBlip(error)
  );
};
export class PlatformService {
  /** Base backoff for retrying read-only requests after a Cloudflare edge error; tests set it to 0. */
  edgeRetryMs = 400;

  private session?: Session;

  private device?: PlatformDeviceLogin;

  private authRevision = 0;

  private googleLogin?: { revision: number; controller: AbortController; receipt: PlatformResult; error?: Error };

  private authWork: Promise<unknown> = Promise.resolve();

  private credentialWork: Promise<unknown> = Promise.resolve();

  private checkoutUrls = new Set<string>();

  private profileSyncedForUser?: string;

  private profileSyncInFlight?: { session: Session; promise: Promise<void> };

  private avatarCache = new Map<string, string>();

  private avatarFetchInFlight = new Map<string, Promise<string | undefined>>();

  private get avatarCacheFile() {
    return path.join(this.root, 'avatar-cache.json');
  }

  private sessionProfile() {
    if (!this.session) return {};
    const avatarDataUrl = this.session.avatarUrl ? this.avatarCache.get(this.session.avatarUrl) : undefined;
    return {
      email: this.session.email,
      ...(this.session.name ? { name: this.session.name } : {}),
      ...(this.session.avatarUrl ? { avatarUrl: this.session.avatarUrl } : {}),
      ...(avatarDataUrl ? { avatarDataUrl } : {}),
    };
  }

  private persistAvatarCache(url: string, dataUrl: string, revision: number, session: Session): Promise<void> {
    const work = this.credentialWork.then(async () => {
      if (this.authRevision !== revision || this.session !== session || this.session.avatarUrl !== url) return;
      const file = this.avatarCacheFile;
      try {
        await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
        await fs.writeFile(file + '.tmp', JSON.stringify({ url, dataUrl }), { mode: 0o600 });
        if (this.authRevision !== revision || this.session !== session || this.session.avatarUrl !== url) {
          await fs.rm(file + '.tmp', { force: true });
          return;
        }
        await fs.rename(file + '.tmp', file);
      } catch {
        await fs.rm(file + '.tmp', { force: true }).catch(() => {});
        /* Avatar cache is an optimization; keep in-memory copy on write error. */
      }
    });
    this.credentialWork = work.catch(() => {});
    return work;
  }

  private ensureAvatarDataUrl(avatarUrl: string, notifyOnReady = false): Promise<string | undefined> {
    const cached = this.avatarCache.get(avatarUrl);
    if (cached) return Promise.resolve(cached);
    const pending = this.avatarFetchInFlight.get(avatarUrl);
    if (pending) return pending;
    const revision = this.authRevision;
    const session = this.session;
    if (!session || session.avatarUrl !== avatarUrl) return Promise.resolve(undefined);
    const promise = (async () => {
      const dataUrl = await fetchSafeAvatarDataUrl(avatarUrl, this.request);
      if (!dataUrl) return undefined;
      if (this.authRevision !== revision || this.session !== session || this.session.avatarUrl !== avatarUrl)
        return undefined;
      this.avatarCache.set(avatarUrl, dataUrl);
      await this.persistAvatarCache(avatarUrl, dataUrl, revision, session);
      if (
        notifyOnReady &&
        this.authRevision === revision &&
        this.session === session &&
        this.session.avatarUrl === avatarUrl
      ) {
        this.options?.onAccountChanged?.();
      }
      return dataUrl;
    })().finally(() => {
      if (this.avatarFetchInFlight.get(avatarUrl) === promise) this.avatarFetchInFlight.delete(avatarUrl);
    });
    this.avatarFetchInFlight.set(avatarUrl, promise);
    return promise;
  }

  private pickAccountFields(
    balance: Record<string, unknown>,
    ledger?: Record<string, unknown>,
    orders?: Record<string, unknown>,
  ): Partial<PlatformResult> {
    const out: Partial<PlatformResult> = {};
    if (balance.environment === 'test' || balance.environment === 'prod') out.environment = balance.environment;
    if (typeof balance.purchaseEnabled === 'boolean') out.purchaseEnabled = balance.purchaseEnabled;
    if (balance.pack && typeof balance.pack === 'object') out.pack = balance.pack as PlatformResult['pack'];
    if (Array.isArray(balance.packs)) out.packs = balance.packs as PlatformResult['packs'];
    if (balance.wallet && typeof balance.wallet === 'object') out.wallet = balance.wallet as PlatformResult['wallet'];
    if (balance.subscription === null || (balance.subscription && typeof balance.subscription === 'object'))
      out.subscription = balance.subscription as PlatformResult['subscription'];
    if (ledger && Array.isArray(ledger.entries)) out.entries = ledger.entries as PlatformResult['entries'];
    if (orders && Array.isArray(orders.orders)) out.orders = orders.orders as PlatformResult['orders'];
    return out;
  }

  trustedCheckoutUrl(value: string) {
    try {
      const url = new URL(value);
      return (
        url.protocol === 'https:' &&
        url.hostname === 'pancake.waffo.ai' &&
        !url.username &&
        !url.password &&
        this.checkoutUrls.has(url.href)
      );
    } catch {
      return false;
    }
  }

  private rememberCheckout(value: unknown) {
    if (typeof value !== 'string') return;
    try {
      const url = new URL(value);
      if (url.protocol === 'https:' && url.hostname === 'pancake.waffo.ai' && !url.username && !url.password)
        this.checkoutUrls.add(url.href);
    } catch {}
  }

  constructor(
    private root: string,
    private store: ProjectStore,
    private encryption: { encryptString(s: string): Buffer; decryptString(b: Buffer): string },
    private request: typeof fetch,
    private options?: {
      origin: string;
      openExternal: (url: string) => Promise<unknown>;
      onAuthenticated?: () => void;
      onAccountChanged?: () => void;
      development?: boolean;
    },
  ) {
    if (options) {
      if (options.development) developmentPlatformOrigin(options.origin);
      else {
        if (options.origin !== 'https://desktop.openkino.app') throw Error('Invalid platform origin');
        this.device = new PlatformDeviceLogin(options.origin, request, options.openExternal);
      }
    }
  }

  private get origin() {
    return this.options?.origin ?? defaultPlatformOrigin;
  }

  get platformOrigin(): string {
    return this.origin;
  }

  /** Resolve a platform-owned media path for renderer consumers. */
  mediaUrl(value: string): string {
    return new URL(value, this.origin).href;
  }

  /** Unauthenticated request to a public platform route under /api/ (the Skill catalog). */
  publicFetch(route: string): Promise<Response> {
    return this.request(this.origin + '/api/' + route, { signal: AbortSignal.timeout(30000) });
  }

  /** Authenticated raw request to /api/account/<route> for cloud backup and
   * sharing. Errors carry the server `code` (QUOTA_EXCEEDED, MISSING_BLOBS…). */
  async accountFetch(route: string, init: RequestInit = {}, signal?: AbortSignal): Promise<Response> {
    const token = this.session?.token;
    if (!token) throw this.loginRequired();
    const headers = {
      'X-OpenKino-Billing-Protocol': '2',
      Origin: this.origin,
      Authorization: 'Bearer ' + token,
      ...(init.headers as Record<string, string>),
    };
    const response = await this.request(this.origin + '/api/account/' + route, {
      ...init,
      headers,
      signal: signal ?? AbortSignal.timeout(300000),
    });
    if (response.status === 401) {
      await this.clearSession(token);
      throw Error('登录已过期，请重新登录');
    }
    if (!response.ok) {
      const detail = (await response.json().catch(() => ({}))) as {
        error?: string;
        code?: string;
        usedBytes?: number;
        quotaBytes?: number;
        missing?: string[];
      };
      const errorCode =
        typeof detail.code === 'string'
          ? detail.code
          : typeof detail.error === 'string' && /^[A-Za-z0-9_-]+$/.test(detail.error)
            ? detail.error
            : undefined;
      const message =
        errorCode === 'QUOTA_EXCEEDED'
          ? '云端空间不足'
          : errorCode
            ? '云端请求失败（HTTP ' + response.status + '），请稍后重试'
            : detail.error || '云端请求失败（HTTP ' + response.status + '），请稍后重试';
      throw Object.assign(Error(message), {
        ...detail,
        status: response.status,
        ...(errorCode ? { code: errorCode } : {}),
      });
    }
    return response;
  }

  cloudTransport(): CloudTransport {
    const call = (route: string, init?: RequestInit, signal?: AbortSignal) =>
      this.accountFetch('cloud/' + route, init, signal);
    const get = async <T>(route: string, signal?: AbortSignal) => (await call(route, {}, signal)).json() as Promise<T>;
    const post = async <T>(route: string, body: unknown, signal?: AbortSignal) =>
      (
        await call(
          route,
          { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
          signal,
        )
      ).json() as Promise<T>;
    const put = async <T>(route: string, body: Uint8Array, mime: string, signal?: AbortSignal) =>
      (
        await call(
          route,
          { method: 'PUT', headers: { 'Content-Type': mime }, body: body as unknown as BodyInit },
          signal,
        )
      ).json() as Promise<T>;
    const request = this.request;
    return {
      checkBlobs: (hashes, signal) => post('blobs/check', { hashes }, signal),
      putBlob: (hash, body, mime, signal) => put('blobs/' + hash, body, mime, signal),
      createMultipart: (hash, bytes, mime, signal) => post(`blobs/${hash}/multipart`, { bytes, mime }, signal),
      putPart: (hash, uploadId, part, body, signal) =>
        put(
          `blobs/${hash}/multipart/${encodeURIComponent(uploadId)}/parts/${part}`,
          body,
          'application/octet-stream',
          signal,
        ),
      completeMultipart: (hash, uploadId, parts, signal) =>
        post(`blobs/${hash}/multipart/${encodeURIComponent(uploadId)}/complete`, { parts }, signal),
      createSnapshot: (body, signal) => post('snapshots', body, signal),
      listProjects: signal => get('projects', signal),
      listSnapshots: (id, signal) => get('projects/' + encodeURIComponent(id) + '/snapshots', signal),
      getSnapshot: (id, signal) => get('snapshots/' + encodeURIComponent(id), signal),
      deleteSnapshot: async (id, signal) =>
        (await call('snapshots/' + encodeURIComponent(id), { method: 'DELETE' }, signal)).json(),
      usage: signal => get('usage', signal),
      downloadTo: async (url, file, signal) => {
        {
          const target = new URL(url);
          if (target.origin !== this.origin && target.protocol !== 'https:') throw Error('云端下载地址无效');
        }
        const response = await request(url, { redirect: 'error', signal });
        if (!response.ok || !response.body) throw Error('云端文件下载失败（' + response.status + '）');
        const hash = createHash('sha256'),
          out = createWriteStream(file, { flags: 'wx', mode: 0o600 });
        const source = Readable.fromWeb(response.body as import('node:stream/web').ReadableStream);
        source.on('data', chunk => hash.update(chunk));
        await pipeline(source, out, { signal });
        return hash.digest('hex');
      },
    };
  }

  private loginRequired() {
    return Error('请先登录 OpenKino 账号。');
  }

  async accountWebsiteUrl() {
    const session = this.session,
      revision = this.authRevision;
    if (!session) throw Error('请先登录平台账号');
    const result = await this.api('auth/desktop-account/link', {}, session.token);
    if (this.session !== session || this.authRevision !== revision) throw Error('账号已切换，请重新打开账户');
    const url = new URL(result.url);
    if (
      url.origin !== this.origin ||
      url.pathname !== '/account' ||
      url.search ||
      url.username ||
      url.password ||
      !/^#desktop_link=[a-f0-9]{64}$/.test(url.hash)
    )
      throw Error('账户连接地址无效');
    return url.href;
  }

  get signedIn() {
    return Boolean(this.session);
  }

  get accountSummary(): { email: string; name?: string; avatarDataUrl?: string } | undefined {
    if (!this.session) return undefined;
    const avatarDataUrl = this.session.avatarUrl ? this.avatarCache.get(this.session.avatarUrl) : undefined;
    return {
      email: this.session.email,
      ...(this.session.name ? { name: this.session.name } : {}),
      ...(avatarDataUrl ? { avatarDataUrl } : {}),
    };
  }

  get userId(): string | undefined {
    return this.session?.userId;
  }

  get analyticsDistinctId(): string | undefined {
    return this.session?.analyticsDistinctId;
  }

  sessionToken(): string | undefined {
    return this.session?.token;
  }

  async load(e2eSessionFile?: string) {
    if (e2eSessionFile !== undefined) {
      const { access_token: token } = JSON.parse(await fs.readFile(e2eSessionFile, 'utf8'));
      if (typeof token !== 'string' || !token) throw Error('E2E session file must contain access_token');
      const data = await this.api('auth/get-session', undefined, token, true);
      const analyticsDistinctId =
        typeof data?.analyticsDistinctId === 'string'
          ? data.analyticsDistinctId
          : typeof data?.user?.analyticsDistinctId === 'string'
            ? data.user.analyticsDistinctId
            : undefined;
      await this.saveSession({
        token,
        userId: data.user.id,
        email: data.user.email,
        ...extractUserProfile(data.user),
        ...(analyticsDistinctId ? { analyticsDistinctId } : {}),
      });
      return;
    }
    try {
      const raw = JSON.parse(
        this.encryption.decryptString(await fs.readFile(path.join(this.root, 'session.bin'))),
      ) as Partial<Session>;
      if (typeof raw?.token === 'string' && typeof raw?.userId === 'string' && typeof raw?.email === 'string') {
        const cleanProfile = extractUserProfile({ name: raw.name, avatarUrl: raw.avatarUrl });
        this.session = {
          token: raw.token,
          userId: raw.userId,
          email: raw.email,
          ...cleanProfile,
          ...(typeof raw.analyticsDistinctId === 'string' ? { analyticsDistinctId: raw.analyticsDistinctId } : {}),
        };
      } else {
        this.session = undefined;
      }
    } catch {
      this.session = undefined;
    }
    try {
      const cachedAvatar = JSON.parse(await fs.readFile(this.avatarCacheFile, 'utf8')) as {
        url?: unknown;
        dataUrl?: unknown;
      };
      if (
        typeof cachedAvatar?.url === 'string' &&
        typeof cachedAvatar?.dataUrl === 'string' &&
        cachedAvatar.dataUrl.startsWith('data:image/') &&
        cachedAvatar.url === this.session?.avatarUrl
      ) {
        this.avatarCache.set(cachedAvatar.url, cachedAvatar.dataUrl);
      }
    } catch {}
  }

  private async api(route: string, body?: unknown, token = this.session?.token, e2eSession = false) {
    // Reads retry Cloudflare edge failures such as "error code: 1102"
    // (CPU limit); anything that can reserve or charge is sent exactly once.
    const readOnly = body === undefined;
    let response!: Response,
      text = '';
    for (let attempt = 0; ; attempt++) {
      try {
        response = await this.request(this.origin + '/api/' + route, {
          method: body === undefined ? 'GET' : 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-OpenKino-Billing-Protocol': '2',
            'X-OpenKino-Model-Catalog': '7',
            Origin: this.origin,
            ...(token ? { Authorization: 'Bearer ' + token } : {}),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
          signal: AbortSignal.timeout(90000),
        });
      } catch (error) {
        // Read-only requests survive a dropped local connection; a charging request is never re-sent.
        if (!readOnly || attempt >= 4 || !networkBlip(error)) throw error;
        await new Promise(resolve => setTimeout(resolve, this.edgeRetryMs * 2 ** attempt));
        continue;
      }
      text = await response.text();
      if (!readOnly || attempt >= 4 || response.status < 500 || !/^error code: \d+/.test(text.trim())) break;
      await new Promise(resolve => setTimeout(resolve, this.edgeRetryMs * 2 ** attempt));
    }
    if (e2eSession && response.status === 401) throw Error(e2eSessionExpired);
    if (response.status === 401) {
      await this.clearSession(token);
      throw Error('登录已过期，请重新登录');
    }
    let data: any;
    try {
      data = JSON.parse(text);
    } catch {
      throw Object.assign(Error(`平台暂时不可用（HTTP ${response.status}）：${text.slice(0, 120)}`), {
        code: 'upstream_unavailable',
        status: response.status,
      });
    }
    if (e2eSession && response.ok && data === null) throw Error(e2eSessionExpired);
    if (!response.ok)
      throw Object.assign(Error(data.message || data.error || '平台请求失败'), {
        code: data.error,
        status: response.status,
      });
    return data;
  }

  authenticate(input: unknown) {
    const args = platformAuthSchema.parse(input);
    if (['logout', 'google-cancel', 'google-start'].includes(args.action)) {
      this.authRevision++;
      this.googleLogin?.controller.abort();
      this.googleLogin = undefined;
      this.device?.cancel();
    }
    const revision = this.authRevision;
    const result = this.authWork.then(() => {
      if (revision !== this.authRevision && !['logout', 'google-cancel'].includes(args.action))
        throw Error('登录已取消');
      return this.authenticateNow(args);
    });
    this.authWork = result.catch(() => {});
    return result;
  }

  private async authenticateNow(input: unknown): Promise<PlatformResult> {
    const args = platformAuthSchema.parse(input);
    if (args.action === 'logout') {
      try {
        if (this.session) await this.api('auth/sign-out', {});
      } finally {
        await this.clearSession();
      }
      return { authenticated: false };
    }
    if (args.action === 'google-cancel') return { authenticated: false };
    if (args.action === 'google-start') {
      if (!this.device) throw Error('此版本不支持 Google 登录');
      const receipt = await this.device.start(args.openBrowser);
      const login = { revision: this.authRevision, controller: new AbortController(), receipt };
      this.googleLogin = login;
      void this.waitForGoogle(login);
      return receipt;
    }
    if (args.action === 'google-poll') {
      if (!this.device) throw Error('此版本不支持 Google 登录');
      if (this.googleLogin?.error) throw this.googleLogin.error;
      return this.googleLogin?.receipt ?? { authenticated: !!this.session, ...this.sessionProfile() };
    }
    if (this.device) throw Error('请使用 Google 登录 OpenKino');
    if (args.action !== 'login' && args.action !== 'signup') throw Error('登录操作无效');
    const data = await this.api(
      'auth/' + (args.action === 'signup' ? 'sign-up/email' : 'sign-in/email'),
      { email: args.email, password: args.password, ...(args.action === 'signup' ? { name: 'OpenKino User' } : {}) },
      undefined,
    );
    const analyticsDistinctId =
      typeof data?.analyticsDistinctId === 'string'
        ? data.analyticsDistinctId
        : typeof data?.user?.analyticsDistinctId === 'string'
          ? data.user.analyticsDistinctId
          : undefined;
    const session = {
      token: data.token,
      userId: data.user.id,
      email: data.user.email,
      ...extractUserProfile(data.user),
      ...(analyticsDistinctId ? { analyticsDistinctId } : {}),
    };
    if (typeof session.token !== 'string' || typeof session.userId !== 'string') throw Error('登录响应无效');
    await this.saveSession(session);
    return { authenticated: true, ...this.sessionProfile() };
  }

  /** Ephemeral local OAuth waiting only: no cloud task or persistent scheduler. */
  private async waitForGoogle(login: NonNullable<PlatformService['googleLogin']>) {
    try {
      while (this.googleLogin === login && login.revision === this.authRevision) {
        await new Promise<void>((resolve, reject) => {
          const signal = login.controller.signal;
          const stop = () => {
            clearTimeout(timer);
            reject(Error('登录已取消'));
          };
          const timer = setTimeout(() => {
            signal.removeEventListener('abort', stop);
            resolve();
          }, login.receipt.deviceLogin?.intervalMs ?? 5000);
          timer.unref?.();
          signal.addEventListener('abort', stop, { once: true });
          if (signal.aborted) stop();
        });
        if (this.googleLogin !== login || login.revision !== this.authRevision) return;
        const result = await this.device!.poll(async token => {
          const data = await this.api('auth/get-session', undefined, token);
          if (this.googleLogin !== login || login.revision !== this.authRevision) throw Error('登录已取消');
          const analyticsDistinctId =
            typeof data?.analyticsDistinctId === 'string'
              ? data.analyticsDistinctId
              : typeof data?.user?.analyticsDistinctId === 'string'
                ? data.user.analyticsDistinctId
                : undefined;
          await this.saveSession(
            {
              token,
              userId: data?.user?.id,
              email: data?.user?.email,
              ...extractUserProfile(data?.user),
              ...(analyticsDistinctId ? { analyticsDistinctId } : {}),
            },
            () => {
              if (this.googleLogin !== login || login.revision !== this.authRevision) throw Error('登录已取消');
            },
          );
        });
        if (this.googleLogin !== login || login.revision !== this.authRevision) return;
        login.receipt = { ...result, ...(result.authenticated ? this.sessionProfile() : {}) };
        if (result.authenticated) {
          try {
            this.options?.onAuthenticated?.();
          } catch {
            /* Authentication is saved even if its originating window closed. */
          }
          return;
        }
      }
    } catch (error) {
      if (this.googleLogin === login && !login.controller.signal.aborted)
        login.error = error instanceof Error ? error : Error('登录未完成，请重试');
    }
  }

  private async saveSession(session: Session, validate: () => void = () => {}) {
    if (typeof session.token !== 'string' || typeof session.userId !== 'string' || typeof session.email !== 'string')
      throw Error('登录响应无效');
    const work = this.credentialWork.then(async () => {
      validate();
      const previous = this.session;
      await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
      const file = path.join(this.root, 'session.bin');
      await fs.writeFile(file + '.tmp', this.encryption.encryptString(JSON.stringify(session)), { mode: 0o600 });
      try {
        validate();
      } catch (error) {
        await fs.rm(file + '.tmp', { force: true });
        throw error;
      }
      await fs.rename(file + '.tmp', file);
      try {
        validate();
      } catch (error) {
        if (previous) {
          await fs.writeFile(file + '.tmp', this.encryption.encryptString(JSON.stringify(previous)), { mode: 0o600 });
          await fs.rename(file + '.tmp', file);
        } else await fs.rm(file, { force: true });
        throw error;
      }
      const userChanged = previous?.userId !== session.userId;
      this.checkoutUrls.clear();
      this.profileSyncInFlight = undefined;
      if (userChanged) this.profileSyncedForUser = undefined;
      this.session = session;
      if (userChanged || previous?.avatarUrl !== session.avatarUrl) {
        const kept = session.avatarUrl ? this.avatarCache.get(session.avatarUrl) : undefined;
        this.avatarCache.clear();
        this.avatarFetchInFlight.clear();
        if (session.avatarUrl && kept) {
          this.avatarCache.set(session.avatarUrl, kept);
        } else {
          await fs.rm(this.avatarCacheFile, { force: true });
          await fs.rm(this.avatarCacheFile + '.tmp', { force: true });
        }
      }
      if (session.avatarUrl && !this.avatarCache.has(session.avatarUrl)) {
        void this.ensureAvatarDataUrl(session.avatarUrl, true);
      }
      if (userChanged || previous?.avatarUrl !== session.avatarUrl || previous?.name !== session.name) {
        this.options?.onAccountChanged?.();
      }
    });
    this.credentialWork = work.catch(() => {});
    await work;
  }

  /** Persist profile-only updates (name/avatar) in place without replacing session object identity or clearing checkout URLs. */
  private async persistSessionProfile(
    session: Session,
    profile: { name?: string; avatarUrl?: string },
    validate: () => void = () => {},
  ) {
    const work = this.credentialWork.then(async () => {
      validate();
      if (this.session !== session) return;
      const next: Session = { ...session, ...profile };
      await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
      const file = path.join(this.root, 'session.bin');
      await fs.writeFile(file + '.tmp', this.encryption.encryptString(JSON.stringify(next)), { mode: 0o600 });
      try {
        validate();
        if (this.session !== session) throw Error('账号已切换');
      } catch (error) {
        await fs.rm(file + '.tmp', { force: true });
        throw error;
      }
      await fs.rename(file + '.tmp', file);
      if (profile.name !== undefined) session.name = profile.name;
      if (profile.avatarUrl !== undefined) session.avatarUrl = profile.avatarUrl;
    });
    this.credentialWork = work.catch(() => {});
    await work;
  }

  private async clearSession(token = this.session?.token) {
    const work = this.credentialWork.then(async () => {
      if (this.session?.token !== token) return;
      this.session = undefined;
      this.profileSyncedForUser = undefined;
      this.profileSyncInFlight = undefined;
      if (this.googleLogin?.receipt.authenticated) {
        this.googleLogin.controller.abort();
        this.googleLogin = undefined;
      }
      this.checkoutUrls.clear();
      this.avatarCache.clear();
      this.avatarFetchInFlight.clear();
      await fs.rm(path.join(this.root, 'session.bin'), { force: true });
      await fs.rm(this.avatarCacheFile, { force: true });
      await fs.rm(this.avatarCacheFile + '.tmp', { force: true });
      this.options?.onAccountChanged?.();
    });
    this.credentialWork = work.catch(() => {});
    await work;
  }

  async command(input: unknown, validate: () => void = () => {}): Promise<PlatformResult> {
    const args = platformCommandSchema.parse(input);
    validate();
    if (args.action === 'account' && !this.session)
      return {
        authenticated: false,
        authMode: this.device ? 'google' : 'password',
        ...(this.googleLogin && !this.googleLogin.error && this.googleLogin.receipt.deviceLogin
          ? { deviceLogin: this.googleLogin.receipt.deviceLogin }
          : {}),
      };
    if (args.action === 'models') {
      const apiKey = this.session?.token;
      const gatewayCatalog = apiKey
        ? await fetchOpenkinoCatalog({ apiKey, fetchImpl: this.request })
        : openkinoCatalog();
      return {
        gatewayCatalog: args.kind
          ? { ...gatewayCatalog, data: gatewayCatalog.data.filter(model => model.kind === args.kind) }
          : gatewayCatalog,
      };
    }
    if (!this.session) throw this.loginRequired();
    const owner = this.session.userId;
    const check = () => {
      validate();
      if (this.session?.userId !== owner) throw Error('账号已切换，请重新操作');
    };
    if (args.action === 'account') {
      const currentSession = this.session!;
      try {
        const balance = await this.api('account/wallet');
        check();
        if (!currentSession.avatarUrl && this.profileSyncedForUser !== owner && this.session === currentSession) {
          if (!this.profileSyncInFlight || this.profileSyncInFlight.session !== currentSession) {
            const syncPromise = (async () => {
              let profile: ReturnType<typeof extractUserProfile> = {};
              try {
                const profileData = await this.api('auth/get-session', undefined, currentSession.token);
                if (this.session !== currentSession) return;
                profile = extractUserProfile(profileData?.user);
              } catch (firstError) {
                if (this.session !== currentSession) return;
                try {
                  const meData = await this.api('account/me', undefined, currentSession.token);
                  if (this.session !== currentSession) return;
                  profile = extractUserProfile(meData?.user);
                } catch {
                  throw firstError;
                }
              }
              let meFailedTransient = false;
              if (!profile.avatarUrl && this.session === currentSession) {
                try {
                  const meData = await this.api('account/me', undefined, currentSession.token);
                  if (this.session !== currentSession) return;
                  const meProfile = extractUserProfile(meData?.user);
                  profile = { ...profile, ...meProfile };
                } catch (meError) {
                  if (transientPlatformRead(meError)) meFailedTransient = true;
                  /* Keep auth/get-session profile if /api/account/me is unavailable. */
                }
              }
              if (
                (profile.avatarUrl && profile.avatarUrl !== currentSession.avatarUrl) ||
                (profile.name && profile.name !== currentSession.name)
              ) {
                await this.persistSessionProfile(currentSession, profile, () => {
                  if (this.session !== currentSession) throw Error('账号已切换，请重新操作');
                });
              }
              if (this.session === currentSession && !meFailedTransient) this.profileSyncedForUser = owner;
            })()
              .catch(() => {
                /* Retry on next account refresh after transient profile endpoint errors. */
              })
              .finally(() => {
                if (
                  this.profileSyncInFlight?.session === currentSession &&
                  this.profileSyncInFlight.promise === syncPromise
                ) {
                  this.profileSyncInFlight = undefined;
                }
              });
            this.profileSyncInFlight = { session: currentSession, promise: syncPromise };
          }
          await this.profileSyncInFlight.promise;
          check();
        }
        if (
          currentSession.avatarUrl &&
          !this.avatarCache.has(currentSession.avatarUrl) &&
          this.session === currentSession
        ) {
          const fetchPromise = this.ensureAvatarDataUrl(currentSession.avatarUrl, true);
          let waitTimer: ReturnType<typeof setTimeout> | undefined;
          await Promise.race([
            fetchPromise,
            new Promise<void>(resolve => {
              waitTimer = setTimeout(resolve, AVATAR_INLINE_WAIT_MS);
              waitTimer.unref?.();
            }),
          ]);
          if (waitTimer) clearTimeout(waitTimer);
          check();
        }
        // Normal desktop refresh only needs a balance. Full records stay on
        // the web account; explicit Agent/history callers can still inspect them.
        if (!args.includeHistory)
          return { authenticated: true, ...this.pickAccountFields(balance), ...this.sessionProfile() };
        const [ledger, orders] = await Promise.all([this.api('account/ledger'), this.api('account/orders')]);
        check();
        for (const order of orders.orders ?? []) this.rememberCheckout(order.checkout_url);
        return { authenticated: true, ...this.pickAccountFields(balance, ledger, orders), ...this.sessionProfile() };
      } catch (error) {
        if (!this.session) return { authenticated: false, authMode: this.device ? 'google' : 'password' };
        throw error;
      }
    }
    if (args.action === 'purchase') {
      const { order } = await this.api('account/orders', {
        operationId: args.operationId,
        ...(args.packId ? { packId: args.packId } : {}),
      });
      check();
      this.rememberCheckout(order.checkout_url);
      if (!this.trustedCheckoutUrl(order.checkout_url)) throw Error('收银台地址无效');
      return { checkoutUrl: new URL(order.checkout_url).href };
    }
    throw Error('Unknown platform command');
  }
}
