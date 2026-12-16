import { createWriteStream } from 'node:fs';
import { mkdir, open, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import {
  CLOUD_CONNECTORS,
  type CloudConnectorAccount,
  type CloudConnectorId,
  type ConnectorStatus,
  type GoogleDriveFileEntry,
  type GoogleDrivePickedFile,
  type GoogleDrivePickerResult,
} from '../../../../packages/shared/ipc/connectors';
import type { Project } from '../../../../packages/shared/ipc/types';
import { importCanvasFiles } from '../canvas/canvas-import-files';
import type { ProjectStore } from '../canvas/storage';

const DEFAULT_POLL_INTERVAL_MS = 1_500;
const DEFAULT_CONNECT_TIMEOUT_MS = 300_000;
const DEFAULT_PICKER_TIMEOUT_MS = 600_000;
/** Must be a multiple of 256 KiB per Google Drive resumable upload protocol. */
const DEFAULT_UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024;
const MAX_CACHED_PICKED_FILES = 500;
const GOOGLE_DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const GOOGLE_DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';

export const GOOGLE_DRIVE_SCOPE = 'drive.file';
export const GOOGLE_DRIVE_SCOPE_NOTE =
  'Only files you explicitly picked via Google Picker or created/uploaded by OpenKino are accessible under the drive.file scope (full Drive browsing is intentionally not granted).';

export class CloudConnectorError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'CloudConnectorError';
  }
}

export interface CloudConnectorStatusResponse {
  connected: boolean;
  provider: CloudConnectorId;
  configured: boolean;
  pickerConfigured: boolean;
  accounts: CloudConnectorAccount[];
}

export interface CloudConnectorServiceOptions {
  /** Directory for non-secret local metadata (e.g. Picker-authorized file references). Never stores OAuth tokens. */
  root: string;
  /** Cloud API origin, e.g. https://desktop.openkino.app */
  origin: string | (() => string);
  /** Returns the current Desktop OpenKino session Bearer token (never Google OAuth tokens). */
  getAuthToken: () => string | undefined;
  /** Optional current OpenKino user ID to isolate cached Picker file references across accounts. */
  getUserId?: () => string | undefined;
  /** Opens a URL in the user's system browser (`shell.openExternal`). */
  openBrowser: (url: string) => Promise<void>;
  fetch?: typeof fetch;
  onChange?: () => void;
  pollIntervalMs?: number;
  connectTimeoutMs?: number;
  pickerTimeoutMs?: number;
  uploadChunkBytes?: number;
}

interface TransientState {
  connecting?: boolean;
  picking?: boolean;
  expired?: boolean;
  /** Snapshot of account revisions when `connector_reauth_required` occurred, so stale status polls keep `expired` until re-auth bumps revision. */
  expiredRevisions?: Record<string, number>;
  error?: string;
}

interface PickedFileStoreData {
  version: 1;
  byUser: Record<string, GoogleDrivePickedFile[]>;
}

const MIME_TO_EXT: Record<string, string> = {
  'video/mp4': '.mp4',
  'video/quicktime': '.mov',
  'video/webm': '.webm',
  'video/x-matroska': '.mkv',
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/avif': '.avif',
  'image/svg+xml': '.svg',
  'image/heic': '.heic',
  'audio/mpeg': '.mp3',
  'audio/mp3': '.mp3',
  'audio/wav': '.wav',
  'audio/x-wav': '.wav',
  'audio/mp4': '.m4a',
  'audio/x-m4a': '.m4a',
  'audio/ogg': '.ogg',
  'audio/flac': '.flac',
  'application/pdf': '.pdf',
  'text/plain': '.txt',
  'text/markdown': '.md',
  'text/html': '.html',
  'application/json': '.json',
};

const EXT_TO_MIME: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.m4v': 'video/mp4',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.heic': 'image/heic',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.json': 'application/json',
};

export function inferMimeTypeFromFileName(fileName: string): string {
  const ext = path.extname(fileName).toLowerCase();
  return EXT_TO_MIME[ext] ?? 'application/octet-stream';
}

function sanitizeDownloadFileName(rawName: string, mimeType: string, fallbackId: string): string {
  const base =
    path
      .basename(rawName.trim() || fallbackId)
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_')
      .trim() || fallbackId;
  const existingExt = path.extname(base);
  if (existingExt) return base;
  const inferredExt = MIME_TO_EXT[mimeType.toLowerCase()];
  return inferredExt ? `${base}${inferredExt}` : base;
}

function escapeDriveQueryLiteral(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

function parseOptionalByteSize(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) return value;
  if (typeof value === 'string' && /^\d+$/.test(value)) return Number(value);
  return undefined;
}

async function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw signal.reason ?? new Error('Aborted');
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? new Error('Aborted'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function parseJsonSafe<T>(text: string): T | undefined {
  try {
    return JSON.parse(text) as T;
  } catch {
    return undefined;
  }
}

/**
 * Generic Cloud OAuth connector client for OpenKino Desktop (starting with Google Drive `drive.file` + Picker).
 *
 * Security invariant: Desktop NEVER stores or touches Google OAuth refresh_tokens. All OAuth handshakes,
 * token refreshes, and Drive API calls route through `desktop.openkino.app` using the Desktop OpenKino
 * session Bearer token.
 */
export function createCloudConnectorService(options: CloudConnectorServiceOptions) {
  const fetchFn = options.fetch ?? fetch;
  const pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
  const connectTimeoutMs = options.connectTimeoutMs ?? DEFAULT_CONNECT_TIMEOUT_MS;
  const pickerTimeoutMs = options.pickerTimeoutMs ?? DEFAULT_PICKER_TIMEOUT_MS;
  const uploadChunkBytes = options.uploadChunkBytes ?? DEFAULT_UPLOAD_CHUNK_BYTES;

  const transient = new Map<CloudConnectorId, TransientState>();
  const activeConnects = new Map<CloudConnectorId, AbortController>();
  const activePickers = new Map<CloudConnectorId, AbortController>();
  const cachedStatus = new Map<string, CloudConnectorStatusResponse>();
  let pickedStoreCache: PickedFileStoreData | undefined;

  const resolveOrigin = () =>
    (typeof options.origin === 'function' ? options.origin() : options.origin).replace(/\/+$/, '');
  const userBucket = () => options.getUserId?.() || 'default';
  const cacheKey = (provider: CloudConnectorId) => `${userBucket()}:${provider}`;
  const pickedStorePath = () => path.join(options.root, 'google-drive-picked-files.json');
  const notifyChanged = () => options.onChange?.();

  const connectorMeta = (provider: CloudConnectorId) => {
    const found = CLOUD_CONNECTORS.find(item => item.id === provider);
    if (!found) throw new CloudConnectorError('UNKNOWN_CONNECTOR', `Unknown cloud connector: ${provider}`);
    return found;
  };

  const requireAuthToken = (): string => {
    const token = options.getAuthToken();
    if (!token) throw new CloudConnectorError('LOGIN_REQUIRED', '请先登录 OpenKino 账号后再使用云端连接器。');
    return token;
  };

  const assertTrustedOriginUrl = (rawUrl: string, label: string): string => {
    const expected = new URL(resolveOrigin());
    const parsed = new URL(rawUrl);
    if (parsed.origin !== expected.origin || parsed.username || parsed.password) {
      throw new CloudConnectorError('INVALID_REDIRECT_URL', `${label} 地址无效：${parsed.origin}`);
    }
    return parsed.href;
  };

  const cloudFetch = async (routePath: string, init: RequestInit = {}, signal?: AbortSignal): Promise<Response> => {
    const token = requireAuthToken();
    const origin = resolveOrigin();
    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
      Origin: origin,
      ...(init.headers as Record<string, string> | undefined),
    };
    return fetchFn(`${origin}${routePath}`, {
      ...init,
      headers,
      signal: signal ?? init.signal,
    });
  };

  const readJsonResponse = async <T>(response: Response, fallbackMessage: string): Promise<T> => {
    const text = await response.text();
    const data = parseJsonSafe<Record<string, unknown>>(text);
    if (!response.ok) {
      const code = typeof data?.error === 'string' ? data.error : `HTTP_${response.status}`;
      const message =
        typeof data?.message === 'string'
          ? data.message
          : typeof data?.error === 'string'
            ? `${fallbackMessage}: ${data.error}`
            : `${fallbackMessage} (HTTP ${response.status})`;
      throw new CloudConnectorError(code, message, response.status);
    }
    if (data === undefined)
      throw new CloudConnectorError('INVALID_JSON', `${fallbackMessage}: invalid JSON response`, response.status);
    return data as T;
  };

  const loadPickedStore = async (): Promise<PickedFileStoreData> => {
    if (pickedStoreCache) return pickedStoreCache;
    try {
      const raw = await readFile(pickedStorePath(), 'utf8');
      const parsed = JSON.parse(raw) as Partial<PickedFileStoreData>;
      if (parsed?.version === 1 && parsed.byUser && typeof parsed.byUser === 'object') {
        pickedStoreCache = { version: 1, byUser: { ...parsed.byUser } };
        return pickedStoreCache;
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') throw error;
    }
    pickedStoreCache = { version: 1, byUser: {} };
    return pickedStoreCache;
  };

  const savePickedStore = async (data: PickedFileStoreData): Promise<void> => {
    pickedStoreCache = data;
    await mkdir(options.root, { recursive: true, mode: 0o700 });
    const target = pickedStorePath();
    const temp = `${target}.${process.pid}.${Date.now()}.tmp`;
    await writeFile(temp, JSON.stringify(data, null, 2), { mode: 0o600 });
    await rename(temp, target);
  };

  const getPickedFiles = async (accountId?: string): Promise<GoogleDrivePickedFile[]> => {
    const data = await loadPickedStore();
    const list = data.byUser[userBucket()] ?? [];
    return accountId ? list.filter(item => item.accountId === accountId) : [...list];
  };

  const recordPickedFiles = async (files: GoogleDrivePickedFile[]): Promise<void> => {
    if (!files.length) return;
    const data = await loadPickedStore();
    const bucket = userBucket();
    const existing = data.byUser[bucket] ?? [];
    const byKey = new Map<string, GoogleDrivePickedFile>();
    for (const item of [...files, ...existing]) {
      const key = `${item.accountId}:${item.fileId}`;
      if (!byKey.has(key)) byKey.set(key, item);
    }
    data.byUser[bucket] = [...byKey.values()]
      .sort((a, b) => b.authorizedAt - a.authorizedAt)
      .slice(0, MAX_CACHED_PICKED_FILES);
    await savePickedStore(data);
  };

  const clearPickedFilesForAccount = async (accountId: string): Promise<void> => {
    const data = await loadPickedStore();
    const bucket = userBucket();
    const existing = data.byUser[bucket];
    if (!existing?.length) return;
    const next = existing.filter(item => item.accountId !== accountId);
    if (next.length === existing.length) return;
    data.byUser[bucket] = next;
    await savePickedStore(data);
  };

  const getStatus = async (
    provider: CloudConnectorId = 'google-drive',
    signal?: AbortSignal,
  ): Promise<CloudConnectorStatusResponse> => {
    connectorMeta(provider);
    const response = await cloudFetch(
      `/api/connectors/oauth/${encodeURIComponent(provider)}/status`,
      { method: 'GET' },
      signal,
    );
    const data = await readJsonResponse<CloudConnectorStatusResponse>(response, `读取 ${provider} 状态失败`);
    const normalized: CloudConnectorStatusResponse = {
      connected: Boolean(data.connected && Array.isArray(data.accounts) && data.accounts.length > 0),
      provider,
      configured: Boolean(data.configured),
      pickerConfigured: Boolean(data.pickerConfigured),
      accounts: Array.isArray(data.accounts) ? data.accounts : [],
    };
    cachedStatus.set(cacheKey(provider), normalized);
    const current = transient.get(provider);
    if (current?.expired) {
      const expiredRevisions = current.expiredRevisions;
      const reauthenticated =
        !normalized.connected ||
        (expiredRevisions !== undefined &&
          normalized.accounts.some(acc => {
            const prev = expiredRevisions[acc.id];
            return prev === undefined || acc.revision > prev;
          }));
      if (reauthenticated) {
        transient.set(provider, { ...current, expired: false, expiredRevisions: undefined, error: undefined });
      }
    }
    return normalized;
  };

  const buildStatusRow = async (
    provider: CloudConnectorId,
    liveStatus?: CloudConnectorStatusResponse,
  ): Promise<ConnectorStatus> => {
    const meta = connectorMeta(provider);
    const pending = transient.get(provider);
    const signedIn = Boolean(options.getAuthToken());
    const picked = signedIn ? await getPickedFiles() : [];
    if (!signedIn) {
      return {
        id: meta.id,
        name: meta.name,
        homepage: meta.homepage,
        kind: 'cloud_oauth',
        state: 'disconnected',
        accounts: [],
        requiresSignIn: true,
        pickedFileCount: 0,
      };
    }
    const status = liveStatus ?? cachedStatus.get(cacheKey(provider));
    const connected = Boolean(status?.connected && status.accounts.length > 0);
    const state: ConnectorStatus['state'] = pending?.connecting
      ? 'connecting'
      : pending?.expired
        ? 'expired'
        : connected
          ? 'connected'
          : 'disconnected';
    return {
      id: meta.id,
      name: meta.name,
      homepage: meta.homepage,
      kind: 'cloud_oauth',
      state,
      ...(pending?.error ? { error: pending.error } : {}),
      accounts: status?.accounts ?? [],
      ...(status ? { configured: status.configured, pickerConfigured: status.pickerConfigured } : {}),
      ...(pending?.picking ? { picking: true } : {}),
      pickedFileCount: picked.length,
      requiresSignIn: false,
    };
  };

  const list = async (signal?: AbortSignal): Promise<ConnectorStatus[]> => {
    const signedIn = Boolean(options.getAuthToken());
    return Promise.all(
      CLOUD_CONNECTORS.map(async meta => {
        if (!signedIn) return buildStatusRow(meta.id);
        try {
          const live = await getStatus(meta.id, signal);
          return buildStatusRow(meta.id, live);
        } catch (error) {
          const row = await buildStatusRow(meta.id);
          return { ...row, error: error instanceof Error ? error.message : String(error) };
        }
      }),
    );
  };

  const connect = async (
    provider: CloudConnectorId = 'google-drive',
    externalSignal?: AbortSignal,
  ): Promise<CloudConnectorStatusResponse> => {
    const meta = connectorMeta(provider);
    if (activeConnects.has(provider)) {
      throw new CloudConnectorError('CONNECT_IN_PROGRESS', `${meta.name} 正在授权中，请在浏览器中完成`);
    }
    const before = await getStatus(provider, externalSignal);
    const beforeRevisions = new Map(before.accounts.map(account => [account.id, account.revision]));

    const ticketRes = await cloudFetch(
      `/api/connectors/oauth/${encodeURIComponent(provider)}/start-ticket`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      },
      externalSignal,
    );
    const ticket = await readJsonResponse<{ url: string; handoff: string; expiresIn: number; expiresAt: number }>(
      ticketRes,
      `发起 ${meta.name} 授权失败`,
    );
    const launchUrl = assertTrustedOriginUrl(ticket.url, `${meta.name} OAuth`);

    const controller = new AbortController();
    activeConnects.set(provider, controller);
    const beforeTransient = transient.get(provider);
    transient.set(provider, { ...beforeTransient, connecting: true, error: undefined });
    notifyChanged();

    const combinedSignal = externalSignal ? AbortSignal.any([controller.signal, externalSignal]) : controller.signal;
    const deadline = Date.now() + connectTimeoutMs;

    try {
      await options.openBrowser(launchUrl);
      while (Date.now() < deadline) {
        await sleep(pollIntervalMs, combinedSignal);
        const current = await getStatus(provider, combinedSignal);
        const updated = current.accounts.some(account => {
          const prevRevision = beforeRevisions.get(account.id);
          return prevRevision === undefined || account.revision > prevRevision;
        });
        if (current.connected && updated) {
          transient.delete(provider);
          return current;
        }
      }
      throw new CloudConnectorError('OAUTH_TIMEOUT', `${meta.name} 授权超时：浏览器中未完成授权`);
    } catch (error) {
      if (controller.signal.aborted) {
        transient.set(provider, { ...(beforeTransient?.expired ? { expired: true } : {}) });
        return before;
      }
      const message = error instanceof Error ? error.message : String(error);
      transient.set(provider, { ...(beforeTransient?.expired ? { expired: true } : {}), error: message });
      throw error;
    } finally {
      if (activeConnects.get(provider) === controller) activeConnects.delete(provider);
      notifyChanged();
    }
  };

  const cancel = (provider: CloudConnectorId = 'google-drive') => {
    const connectController = activeConnects.get(provider);
    if (connectController) connectController.abort(new CloudConnectorError('OAUTH_CANCELLED', '授权已取消'));
    const pickerController = activePickers.get(provider);
    if (pickerController) pickerController.abort(new CloudConnectorError('PICKER_CANCELLED', '选文件已取消'));
  };

  const disconnect = async (
    provider: CloudConnectorId = 'google-drive',
    accountId?: string,
    signal?: AbortSignal,
  ): Promise<{ ok: true; disconnectedAccountIds: string[] }> => {
    connectorMeta(provider);
    cancel(provider);
    const targetIds: string[] = [];
    if (accountId) {
      targetIds.push(accountId);
    } else {
      const status = await getStatus(provider, signal);
      for (const account of status.accounts) targetIds.push(account.id);
    }
    for (const id of targetIds) {
      const response = await cloudFetch(
        `/api/connectors/oauth/${encodeURIComponent(provider)}/${encodeURIComponent(id)}`,
        { method: 'DELETE' },
        signal,
      );
      await readJsonResponse<{ ok: boolean }>(response, `断开 ${provider} 账号失败`);
      if (provider === 'google-drive') await clearPickedFilesForAccount(id);
    }
    transient.delete(provider);
    await getStatus(provider, signal).catch(() => undefined);
    notifyChanged();
    return { ok: true, disconnectedAccountIds: targetIds };
  };

  const openGoogleDrivePicker = async (
    params: { accountId?: string; signal?: AbortSignal } = {},
  ): Promise<GoogleDrivePickerResult> => {
    const provider: CloudConnectorId = 'google-drive';
    if (activePickers.has(provider)) {
      throw new CloudConnectorError('PICKER_IN_PROGRESS', 'Google Drive 文件选择器已打开，请在浏览器中完成选择');
    }
    const createRes = await cloudFetch(
      '/api/connectors/google-drive/picker/session',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params.accountId ? { accountId: params.accountId } : {}),
      },
      params.signal,
    );
    const session = await readJsonResponse<{
      sessionId: string;
      url: string;
      accountId: string;
      pickerConfigured: boolean;
      expiresIn: number;
      expiresAt: number;
    }>(createRes, '创建 Google Picker 会话失败');
    const launchUrl = assertTrustedOriginUrl(session.url, 'Google Picker');

    const controller = new AbortController();
    activePickers.set(provider, controller);
    transient.set(provider, { ...transient.get(provider), picking: true, error: undefined });
    notifyChanged();

    const combinedSignal = params.signal ? AbortSignal.any([controller.signal, params.signal]) : controller.signal;
    const deadline = Math.min(Date.now() + pickerTimeoutMs, session.expiresAt * 1000 + 5_000);

    try {
      await options.openBrowser(launchUrl);
      while (Date.now() < deadline) {
        await sleep(pollIntervalMs, combinedSignal);
        const pollRes = await cloudFetch(
          `/api/connectors/google-drive/picker/session/${encodeURIComponent(session.sessionId)}`,
          { method: 'GET' },
          combinedSignal,
        );
        const poll = await readJsonResponse<{
          sessionId: string;
          status: 'pending' | 'completed' | 'cancelled' | 'consumed';
          consumed: boolean;
          accountId: string;
          files: Array<{
            fileId: string;
            name: string;
            mimeType: string;
            sizeBytes?: number;
            iconUrl?: string;
            url?: string;
          }>;
        }>(pollRes, '轮询 Google Picker 结果失败');

        if (poll.status === 'pending') continue;
        if (poll.status === 'cancelled') {
          return { status: 'cancelled', accountId: poll.accountId || session.accountId, files: [] };
        }
        if (poll.status === 'completed') {
          const now = Date.now();
          const authorizedFiles: GoogleDrivePickedFile[] = (poll.files ?? []).map(file => ({
            fileId: file.fileId,
            name: file.name,
            mimeType: file.mimeType,
            ...(file.sizeBytes !== undefined ? { sizeBytes: file.sizeBytes } : {}),
            ...(file.iconUrl ? { iconUrl: file.iconUrl } : {}),
            ...(file.url ? { url: file.url } : {}),
            accountId: poll.accountId || session.accountId,
            authorizedAt: now,
          }));
          await recordPickedFiles(authorizedFiles);
          return { status: 'completed', accountId: poll.accountId || session.accountId, files: authorizedFiles };
        }
        return { status: 'cancelled', accountId: poll.accountId || session.accountId, files: [] };
      }
      throw new CloudConnectorError('PICKER_TIMEOUT', 'Google Picker 选择文件超时');
    } catch (error) {
      if (controller.signal.aborted) {
        return { status: 'cancelled', accountId: session.accountId, files: [] };
      }
      throw error;
    } finally {
      if (activePickers.get(provider) === controller) activePickers.delete(provider);
      const current = transient.get(provider);
      if (current) {
        const { picking: _picking, ...rest } = current;
        if (Object.keys(rest).length) transient.set(provider, rest);
        else transient.delete(provider);
      }
      notifyChanged();
    }
  };

  const proxyGoogleDrive = async (request: {
    url: string;
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD';
    accountId?: string;
    revision?: number;
    headers?: Record<string, string>;
    body?: BodyInit | Uint8Array | null;
    signal?: AbortSignal;
  }): Promise<Response> => {
    const headers: Record<string, string> = {
      ...(request.headers ?? {}),
      'x-connector-url': request.url,
      'x-connector-method': request.method ?? 'GET',
      ...(request.accountId ? { 'x-connector-account-id': request.accountId } : {}),
      ...(request.revision !== undefined ? { 'x-connector-revision': String(request.revision) } : {}),
    };
    const response = await cloudFetch(
      '/api/connectors/oauth/google-drive/proxy',
      {
        method: 'POST',
        headers,
        ...(request.body !== undefined ? { body: request.body as BodyInit } : {}),
      },
      request.signal,
    );
    if (response.status === 401) {
      const text = await response.text();
      const detail = parseJsonSafe<{ error?: string; reauthRequired?: boolean }>(text);
      if (detail?.reauthRequired || detail?.error === 'connector_reauth_required') {
        const snapshot = cachedStatus.get(cacheKey('google-drive'));
        const expiredRevisions: Record<string, number> = {};
        for (const acc of snapshot?.accounts ?? []) expiredRevisions[acc.id] = acc.revision;
        transient.set('google-drive', {
          ...transient.get('google-drive'),
          expired: true,
          expiredRevisions,
          error: 'Google Drive 授权已失效，请重新连接',
        });
        notifyChanged();
        throw new CloudConnectorError(
          'connector_reauth_required',
          'Google Drive 授权已失效，请重新连接 Google Drive。',
          401,
        );
      }
      throw new CloudConnectorError(detail?.error ?? 'UNAUTHORIZED', text || 'Google Drive 代理请求未授权', 401);
    }
    return response;
  };

  const resolveGoogleDriveAccount = async (
    accountId?: string,
    signal?: AbortSignal,
  ): Promise<CloudConnectorAccount> => {
    const status = await getStatus('google-drive', signal);
    if (!status.connected || !status.accounts.length) {
      throw new CloudConnectorError('NOT_CONNECTED', '尚未连接 Google Drive。请先在设置 → 连接器中连接 Google Drive。');
    }
    if (accountId) {
      const matched = status.accounts.find(account => account.id === accountId);
      if (!matched) throw new CloudConnectorError('ACCOUNT_NOT_FOUND', `找不到指定的 Google Drive 账号：${accountId}`);
      return matched;
    }
    return status.accounts[0]!;
  };

  const listGoogleDriveFiles = async (
    params: {
      accountId?: string;
      query?: string;
      pageSize?: number;
      signal?: AbortSignal;
    } = {},
  ): Promise<{
    accountId: string;
    accountEmail: string;
    scope: typeof GOOGLE_DRIVE_SCOPE;
    scopeNote: string;
    files: GoogleDriveFileEntry[];
  }> => {
    const account = await resolveGoogleDriveAccount(params.accountId, params.signal);
    const trimmedQuery = params.query?.trim() || undefined;
    const qParts = ['trashed = false'];
    if (trimmedQuery) qParts.push(`name contains '${escapeDriveQueryLiteral(trimmedQuery)}'`);
    const search = new URLSearchParams({
      q: qParts.join(' and '),
      fields: 'files(id,name,mimeType,size,modifiedTime,webViewLink,iconLink)',
      orderBy: 'modifiedTime desc',
      pageSize: String(Math.min(Math.max(params.pageSize ?? 50, 1), 100)),
    });
    const proxyRes = await proxyGoogleDrive({
      url: `${GOOGLE_DRIVE_API_BASE}/files?${search.toString()}`,
      method: 'GET',
      accountId: account.id,
      signal: params.signal,
    });
    const payload = await readJsonResponse<{
      files?: Array<{
        id: string;
        name: string;
        mimeType: string;
        size?: string | number;
        modifiedTime?: string;
        webViewLink?: string;
        iconLink?: string;
      }>;
    }>(proxyRes, '读取 Google Drive 文件列表失败');

    const picked = await getPickedFiles(account.id);
    const pickedById = new Map(picked.map(item => [item.fileId, item]));
    const merged = new Map<string, GoogleDriveFileEntry>();

    for (const file of payload.files ?? []) {
      const fromPicker = pickedById.get(file.id);
      merged.set(file.id, {
        fileId: file.id,
        name: file.name,
        mimeType: file.mimeType,
        sizeBytes: parseOptionalByteSize(file.size) ?? fromPicker?.sizeBytes,
        ...(file.modifiedTime ? { modifiedTime: file.modifiedTime } : {}),
        ...(file.webViewLink || fromPicker?.url ? { webViewLink: file.webViewLink ?? fromPicker?.url } : {}),
        ...(file.iconLink || fromPicker?.iconUrl ? { iconUrl: file.iconLink ?? fromPicker?.iconUrl } : {}),
        accountId: account.id,
        source: fromPicker ? 'both' : 'drive_api',
        ...(fromPicker ? { authorizedAt: fromPicker.authorizedAt } : {}),
      });
    }

    const loweredQuery = trimmedQuery?.toLowerCase();
    for (const item of picked) {
      if (merged.has(item.fileId)) continue;
      if (loweredQuery && !item.name.toLowerCase().includes(loweredQuery)) continue;
      merged.set(item.fileId, {
        fileId: item.fileId,
        name: item.name,
        mimeType: item.mimeType,
        ...(item.sizeBytes !== undefined ? { sizeBytes: item.sizeBytes } : {}),
        ...(item.url ? { webViewLink: item.url } : {}),
        ...(item.iconUrl ? { iconUrl: item.iconUrl } : {}),
        accountId: item.accountId,
        source: 'picker_cache',
        authorizedAt: item.authorizedAt,
      });
    }

    return {
      accountId: account.id,
      accountEmail: account.email,
      scope: GOOGLE_DRIVE_SCOPE,
      scopeNote: GOOGLE_DRIVE_SCOPE_NOTE,
      files: [...merged.values()],
    };
  };

  const importGoogleDriveFile = async (params: {
    fileId: string;
    store: ProjectStore;
    projectId: string;
    operationId: string;
    stableId: string;
    validate: (project: Project) => void;
    accountId?: string;
    x?: number;
    y?: number;
    signal?: AbortSignal;
  }) => {
    const account = await resolveGoogleDriveAccount(params.accountId, params.signal);
    const metaRes = await proxyGoogleDrive({
      url: `${GOOGLE_DRIVE_API_BASE}/files/${encodeURIComponent(params.fileId)}?fields=id,name,mimeType,size,webViewLink`,
      method: 'GET',
      accountId: account.id,
      signal: params.signal,
    });
    const metadata = await readJsonResponse<{
      id: string;
      name: string;
      mimeType: string;
      size?: string | number;
      webViewLink?: string;
    }>(metaRes, '读取 Google Drive 文件信息失败');

    if (metadata.mimeType.startsWith('application/vnd.google-apps.')) {
      throw new CloudConnectorError(
        'UNSUPPORTED_GOOGLE_WORKSPACE_FILE',
        `“${metadata.name}” 是 Google 在线文档（${metadata.mimeType}），无法直接按二进制媒体下载。请先在 Google Drive 导出为 PDF/图片/文本后再导入。`,
      );
    }

    const workDir = path.join(params.store.root, 'downloads', params.stableId);
    const safeName = sanitizeDownloadFileName(metadata.name, metadata.mimeType, metadata.id);
    const localPath = path.join(workDir, safeName);

    try {
      await mkdir(workDir, { recursive: true, mode: 0o700 });
      const mediaRes = await proxyGoogleDrive({
        url: `${GOOGLE_DRIVE_API_BASE}/files/${encodeURIComponent(params.fileId)}?alt=media`,
        method: 'GET',
        accountId: account.id,
        signal: params.signal,
      });
      if (!mediaRes.ok) {
        const errText = await mediaRes.text().catch(() => '');
        throw new CloudConnectorError(
          'DOWNLOAD_FAILED',
          `下载 Google Drive 文件失败（HTTP ${mediaRes.status}）${errText ? `: ${errText}` : ''}`,
          mediaRes.status,
        );
      }
      if (mediaRes.body) {
        const source = Readable.fromWeb(mediaRes.body as import('node:stream/web').ReadableStream);
        await pipeline(source, createWriteStream(localPath, { mode: 0o600 }), { signal: params.signal });
      } else {
        const bytes = new Uint8Array(await mediaRes.arrayBuffer());
        await writeFile(localPath, bytes, { mode: 0o600 });
      }

      const imported = await importCanvasFiles(
        params.store,
        params.projectId,
        {
          operationId: params.operationId,
          paths: [localPath],
          x: params.x ?? 0,
          y: params.y ?? 0,
        },
        params.stableId,
        params.validate,
        {
          name: metadata.name,
          ...(metadata.webViewLink ? { webSource: { url: metadata.webViewLink } } : {}),
        },
      );

      return {
        imported: true as const,
        fileId: metadata.id,
        name: metadata.name,
        mimeType: metadata.mimeType,
        sizeBytes: parseOptionalByteSize(metadata.size),
        ...(metadata.webViewLink ? { webViewLink: metadata.webViewLink } : {}),
        accountId: account.id,
        accountEmail: account.email,
        ...imported,
      };
    } finally {
      await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
    }
  };

  const uploadGoogleDriveFile = async (params: {
    sourcePath: string;
    fileName?: string;
    mimeType?: string;
    folderId?: string;
    accountId?: string;
    signal?: AbortSignal;
  }): Promise<{
    uploaded: true;
    fileId: string;
    name: string;
    mimeType: string;
    sizeBytes: number;
    webViewLink?: string;
    accountId: string;
    accountEmail: string;
    chunksUploaded: number;
  }> => {
    const account = await resolveGoogleDriveAccount(params.accountId, params.signal);
    const fileInfo = await stat(params.sourcePath);
    if (!fileInfo.isFile()) {
      throw new CloudConnectorError('INVALID_SOURCE', `上传路径不是普通文件：${params.sourcePath}`);
    }
    const totalBytes = fileInfo.size;
    const fileName = params.fileName?.trim() || path.basename(params.sourcePath);
    const mimeType = params.mimeType?.trim() || inferMimeTypeFromFileName(fileName);

    const initMetadata: Record<string, unknown> = {
      name: fileName,
      ...(params.folderId ? { parents: [params.folderId] } : {}),
    };

    const initRes = await proxyGoogleDrive({
      url: `${GOOGLE_DRIVE_UPLOAD_BASE}/files?uploadType=resumable&fields=id,name,mimeType,size,webViewLink`,
      method: 'POST',
      accountId: account.id,
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': mimeType,
        'X-Upload-Content-Length': String(totalBytes),
      },
      body: JSON.stringify(initMetadata),
      signal: params.signal,
    });

    if (!initRes.ok) {
      const errText = await initRes.text().catch(() => '');
      throw new CloudConnectorError(
        'UPLOAD_INIT_FAILED',
        `初始化 Google Drive 上传失败（HTTP ${initRes.status}）${errText ? `: ${errText}` : ''}`,
        initRes.status,
      );
    }

    const uploadUrl = initRes.headers.get('location');
    if (!uploadUrl || !uploadUrl.startsWith(`${GOOGLE_DRIVE_UPLOAD_BASE}/`)) {
      throw new CloudConnectorError('INVALID_UPLOAD_LOCATION', 'Google Drive 未返回有效的 resumable 上传地址');
    }

    const resolvedAccountId = initRes.headers.get('x-connector-account-id') || account.id;
    let uploadedResult:
      { id: string; name?: string; mimeType?: string; size?: string | number; webViewLink?: string } | undefined;
    let chunksUploaded = 0;

    if (totalBytes === 0) {
      const res = await proxyGoogleDrive({
        url: uploadUrl,
        method: 'PUT',
        accountId: resolvedAccountId,
        headers: {
          'Content-Type': mimeType,
          'Content-Length': '0',
        },
        body: new Uint8Array(0),
        signal: params.signal,
      });
      uploadedResult = await readJsonResponse(res, '上传空文件到 Google Drive 失败');
      chunksUploaded = 1;
    } else {
      const handle = await open(params.sourcePath, 'r');
      try {
        let offset = 0;
        while (offset < totalBytes) {
          params.signal?.throwIfAborted();
          const remaining = totalBytes - offset;
          const length = Math.min(uploadChunkBytes, remaining);
          const buffer = Buffer.allocUnsafe(length);
          let bytesReadTotal = 0;
          while (bytesReadTotal < length) {
            const { bytesRead } = await handle.read(
              buffer,
              bytesReadTotal,
              length - bytesReadTotal,
              offset + bytesReadTotal,
            );
            if (bytesRead === 0) break;
            bytesReadTotal += bytesRead;
          }
          const chunk = bytesReadTotal === length ? buffer : buffer.subarray(0, bytesReadTotal);
          const end = offset + chunk.byteLength - 1;
          const chunkRes = await proxyGoogleDrive({
            url: uploadUrl,
            method: 'PUT',
            accountId: resolvedAccountId,
            headers: {
              'Content-Type': mimeType,
              'Content-Length': String(chunk.byteLength),
              'Content-Range': `bytes ${offset}-${end}/${totalBytes}`,
            },
            body: chunk,
            signal: params.signal,
          });
          chunksUploaded += 1;

          if (chunkRes.status === 308) {
            const rangeHeader = chunkRes.headers.get('range');
            const rangeMatch = rangeHeader ? /^bytes=0-(\d+)$/i.exec(rangeHeader.trim()) : null;
            offset = rangeMatch ? Number(rangeMatch[1]) + 1 : end + 1;
            continue;
          }
          if (chunkRes.status === 200 || chunkRes.status === 201) {
            uploadedResult = await readJsonResponse(chunkRes, '完成 Google Drive 分片上传失败');
            break;
          }
          const errText = await chunkRes.text().catch(() => '');
          throw new CloudConnectorError(
            'UPLOAD_CHUNK_FAILED',
            `上传文件分片失败（HTTP ${chunkRes.status}）${errText ? `: ${errText}` : ''}`,
            chunkRes.status,
          );
        }
      } finally {
        await handle.close();
      }
    }

    if (!uploadedResult?.id) {
      throw new CloudConnectorError('UPLOAD_INCOMPLETE', 'Google Drive 上传未返回文件 ID');
    }

    const finalName = uploadedResult.name || fileName;
    const finalMime = uploadedResult.mimeType || mimeType;
    const finalSize = parseOptionalByteSize(uploadedResult.size) ?? totalBytes;

    await recordPickedFiles([
      {
        fileId: uploadedResult.id,
        name: finalName,
        mimeType: finalMime,
        sizeBytes: finalSize,
        ...(uploadedResult.webViewLink ? { url: uploadedResult.webViewLink } : {}),
        accountId: resolvedAccountId,
        authorizedAt: Date.now(),
      },
    ]);
    notifyChanged();

    return {
      uploaded: true,
      fileId: uploadedResult.id,
      name: finalName,
      mimeType: finalMime,
      sizeBytes: finalSize,
      ...(uploadedResult.webViewLink ? { webViewLink: uploadedResult.webViewLink } : {}),
      accountId: resolvedAccountId,
      accountEmail: account.email,
      chunksUploaded,
    };
  };

  return {
    list,
    getStatus,
    connect,
    cancel,
    disconnect,
    openGoogleDrivePicker,
    getPickedFiles,
    proxyGoogleDrive,
    resolveGoogleDriveAccount,
    listGoogleDriveFiles,
    importGoogleDriveFile,
    uploadGoogleDriveFile,
    invalidateCache() {
      cachedStatus.clear();
      transient.clear();
      notifyChanged();
    },
  };
}

export type CloudConnectorService = ReturnType<typeof createCloudConnectorService>;
