import { execFileSync, spawn } from 'node:child_process';
import {
  existsSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  mkdirSync,
  writeFileSync,
  chmodSync,
  rmSync,
  renameSync,
} from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';
import { access, mkdir, mkdtemp, readFile, readdir, rm, unlink, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type {
  BrowserAccount,
  BrowserBatchImportInput,
  BrowserBatchImportResult,
  BrowserBatchImportSiteResult,
  BrowserImportInput,
  BrowserImportResult,
  BrowserImportScanInput,
  BrowserImportScanResult,
} from '../../../../packages/shared/ipc/types';
import { SUPPORTED_BROWSER_SITES, canonicalSiteScopeDomain } from '../../../../packages/shared/domain/browser-sites';
import { h264EncoderArgs, mediaRuntimeInfo } from '../media/media';
import { ownLoopback } from '../app/own-loopback';
import {
  cookieMatchesTargetSite,
  detectBrowserImportSources,
  normalizeCookieImportTargetUrl,
  readBrowserImportCookies,
  readBrowserImportCookiesBatch,
  readBrowserProfileAvatarDataUrl,
  scanBrowserImportSites,
  targetSiteScopeDomain,
  type AgentBrowserCookie,
  type CookieImportTargetSite,
} from './browser-cookie-import';

/** Host bridge letting Browser Accounts store and use credentials directly in OpenKino's built-in browser session. */
export interface EmbeddedBrowserCredentials {
  /** Open `url` inside OpenKino's built-in browser tab and show it to the user (replaces external Chrome). */
  openLoginTab: (url: string) => void;
  /** Write imported site cookies into the built-in browser session. Reloads happen separately after full commit. */
  importCookies: (
    cookies: AgentBrowserCookie[],
    targetSite: CookieImportTargetSite,
    options?: { reload?: boolean },
  ) => Promise<{ imported: number; rejected: number; firstError?: string }>;
  /** Clear one site's cookies from the built-in browser session when its account is removed or switched. */
  clearSiteCookies: (targetSite: CookieImportTargetSite, options?: { reload?: boolean }) => Promise<void>;
  /** Read live cookies from the built-in browser session for `canvas_download_url` (yt-dlp / direct fetch) and vault snapshots. */
  readCookies: (targetSite?: CookieImportTargetSite) => Promise<AgentBrowserCookie[]>;
  /** Reload open tabs matching `targetSite` across all projects (called only after vault + index commit). */
  reloadSite?: (targetSite: CookieImportTargetSite) => void;
  /** Reload all open browser tabs across all projects (e.g. after clearing browsing data). */
  reloadAllTabs?: () => void;
  /** Clear the built-in browser partition storage, cache, and site permissions. */
  clearBrowserStorage?: () => Promise<void>;
  /** Broadcast account list changes to open windows so Settings and Speed Dial refresh immediately. */
  onAccountsChanged?: () => void;
  /** OS-backed encryption for multi-account cookie snapshots stored on disk. */
  vault?: {
    encrypt: (plaintext: string) => Buffer;
    decrypt: (ciphertext: Buffer) => string;
  };
}

// Web access for agents: a thin pass-through to the bundled agent-browser CLI attached over CDP to a Google Chrome
// OpenKino launches itself, one per account, on a persistent profile (browser-accounts/<id>/chrome-profile).
// Chrome keeps cookies, storage and the site's device identity there, so a login is done once and never replayed:
// replaying saved device/risk cookies into a fresh browser is what made Douyin show its captcha on every visit.
// Each project session drives its own tab. Chrome starts headless; a site that rejects headless Chrome
// (or an explicit `visible`) relaunches the account's Chrome headed on the same profile.
// Only page-level commands are allowed; commands that touch local files (except upload, whose files the
// caller confines to the project), swap the browser, or reuse the user's own Chrome profile stay out.
export const browserCommands = [
  'open',
  'visible',
  'read',
  'snapshot',
  'click',
  'dblclick',
  'type',
  'fill',
  'press',
  'keyboard',
  'hover',
  'focus',
  'check',
  'uncheck',
  'select',
  'upload',
  'scroll',
  'scrollintoview',
  'wait',
  'screenshot',
  'get',
  'is',
  'find',
  'eval',
  'set',
  'back',
  'forward',
  'reload',
  'network',
  'close',
  'skills',
  'install',
  'accounts',
  'login',
  'login_done',
  'record',
] as const;
const blockedFlags =
  /^--(executable-path|profile|state|auto-connect|cdp|session|namespace|extension|init-script|allow-file-access|args|proxy|headed|provider|ca-cert|restore|session-name|headers|user-agent|enable)\b/;

export type BrowserClick = { timeSec: number; kind: 'click'; x: number; y: number };
export type BrowserRunResult = { output: string; screenshot?: Buffer; recordingPath?: string; clicks?: BrowserClick[] };
export type BrowserRunner = (
  input: { args: string[]; session: string },
  signal: AbortSignal,
) => Promise<BrowserRunResult>;

function accountArgs(input: string[]): { args: string[]; account?: string } {
  for (const arg of input) if (blockedFlags.test(arg)) throw new Error(`canvas_browser 不允许参数 ${arg}`);
  const args = [...input];
  const index = args.indexOf('--account');
  if (index < 0) return { args };
  const account = args[index + 1];
  if (!account?.trim() || account.startsWith('--')) throw new Error('--account 需要账号名称');
  args.splice(index, 2);
  if (args.some(arg => arg.startsWith('--account'))) throw new Error('只能指定一个 --account 名称');
  return { args, account };
}

/** yt-dlp reads Netscape cookies.txt; convert the saved browser state into one. */
export async function writeNetscapeCookies(stateFile: string, output: string): Promise<void> {
  const state = JSON.parse(await readFile(stateFile, 'utf8')) as {
    cookies: { name: string; value: string; domain: string; path: string; expires: number; secure: boolean }[];
  };
  const lines = state.cookies.map(c =>
    [
      c.domain,
      c.domain.startsWith('.') ? 'TRUE' : 'FALSE',
      c.path,
      c.secure ? 'TRUE' : 'FALSE',
      String(c.expires > 0 ? Math.floor(c.expires) : 0),
      c.name,
      c.value,
    ].join('\t'),
  );
  await writeFile(output, ['# Netscape HTTP Cookie File', ...lines, ''].join('\n'), { mode: 0o600 });
}

const MAC_CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

export function resolveSystemChrome(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  exists: (target: string) => boolean = existsSync,
): string | undefined {
  if (env.AGENT_BROWSER_EXECUTABLE_PATH) return env.AGENT_BROWSER_EXECUTABLE_PATH;
  if (platform === 'win32') {
    const roots = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter((value): value is string =>
      Boolean(value),
    );
    const candidates = [
      ...roots.map(root => path.win32.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe')),
      ...roots.map(root => path.win32.join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe')),
    ];
    return candidates.find(candidate => exists(candidate)) ?? candidates[0];
  }
  if (platform === 'linux') {
    const candidates = [
      '/usr/bin/google-chrome',
      '/usr/bin/google-chrome-stable',
      '/usr/bin/chromium',
      '/usr/bin/chromium-browser',
    ];
    return candidates.find(candidate => exists(candidate)) ?? candidates[0];
  }
  return MAC_CHROME;
}

export function resolveAgentBrowserExecutable(): string {
  const override = process.env.OPENKINO_AGENT_BROWSER_PATH;
  if (override) return override;
  const root =
    process.resourcesPath && !process.defaultApp
      ? path.join(process.resourcesPath, 'agent-browser')
      : path.resolve(__dirname, '../release/agent-browser');
  const manifestPath = path.join(root, 'manifest.json');
  if (!existsSync(manifestPath)) {
    throw new Error(
      process.platform === 'win32'
        ? '当前 Windows 安装包暂未内置网页浏览引擎（agent-browser），暂不支持 canvas_browser。'
        : `未找到网页浏览引擎清单：${manifestPath}`,
    );
  }
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { executable: string };
  return path.join(root, manifest.executable);
}

export function validateBrowserArgs(input: string[]): void {
  const { args } = accountArgs(input);
  const command = args[0];
  if (!browserCommands.includes(command as (typeof browserCommands)[number]))
    throw new Error(`canvas_browser 不支持命令 ${command}；可用：${browserCommands.join(' ')}`);
  if (command === 'login' && (args.length !== 2 || !/^https?:\/\//i.test(args[1])))
    throw new Error('login 需要一个 http/https 网址');
  if (command === 'visible' && args.length > 2) throw new Error('visible 只接受一个可选网址');
  if (
    (command === 'open' || command === 'login' || command === 'visible') &&
    args.slice(1).some(arg => !arg.startsWith('-') && !/^https?:\/\//i.test(arg))
  )
    throw new Error('open 只支持 http/https 网址');
  if (command === 'upload' && args.slice(2).filter(arg => !arg.startsWith('-')).length < 1)
    throw new Error('upload 需要选择器和至少一个文件路径');
  if (command === 'network' && args[1] !== 'requests') throw new Error('network 只支持 requests');
  if (command === 'screenshot' && args.slice(1).some(arg => !arg.startsWith('-') && !arg.startsWith('@')))
    throw new Error('screenshot 不接受保存路径，截图会直接返回');
  if (command === 'set' && args[1] !== 'viewport') throw new Error('canvas_browser 只支持 set viewport');
  if (command === 'record') {
    if (args[1] === 'stop') {
      if (args.length !== 2) throw new Error('record stop 不接受参数');
    } else if (args[1] === 'start') {
      for (let index = 2; index < args.length; index++) {
        // These agent-browser flags take a separate value (e.g. --fps 24), which is not a path.
        if (['--viewport', '--fps'].includes(args[index])) {
          index++;
          continue;
        }
        if (/^https?:\/\//i.test(args[index]) || /^--(viewport|fps)=/.test(args[index])) continue;
        if (args[index].startsWith('--'))
          throw new Error(`record start 只支持 URL、--viewport 和 --fps，不支持 ${args[index]}`);
        throw new Error('record 路径由 OpenKino 决定，不接受路径');
      }
    } else throw new Error('record 只支持 start 或 stop');
  }
}

type Cookie = {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires: number;
  httpOnly: boolean;
  secure: boolean;
  sameSite?: string;
};
type Chrome = { pid: number; port: number; headless: boolean };

/** One CDP command on the browser endpoint (cookies live in the browser, not in a tab). */
async function browserCdp<T>(port: number, method: string, params: object = {}): Promise<T> {
  const { webSocketDebuggerUrl } = (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()) as {
    webSocketDebuggerUrl: string;
  };
  const socket = new WebSocket(webSocketDebuggerUrl);
  try {
    await new Promise((resolve, reject) => {
      socket.onopen = resolve;
      socket.onerror = () => reject(new Error(`无法连接浏览器调试端口 ${port}`));
    });
    const reply = await new Promise<{ result?: T; error?: { message: string } }>(resolve => {
      socket.onmessage = event => resolve(JSON.parse(String(event.data)));
      socket.send(JSON.stringify({ id: 1, method, params }));
    });
    if (reply.error) throw new Error(`${method}：${reply.error.message}`);
    return reply.result!;
  } finally {
    socket.close();
  }
}

/** Records one tab through CDP screencast into an mp4 at a fixed frame rate (each tick repeats the latest frame). */
async function startScreencast(
  port: number,
  targetId: string,
  file: string,
  size: { width: number; height: number },
  fps: number,
) {
  const { ffmpeg } = await mediaRuntimeInfo();
  const encoding = await h264EncoderArgs({ pixFmt: 'yuv420p' });
  const socket = new WebSocket(`ws://127.0.0.1:${port}/devtools/page/${targetId}`);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error('无法连接录屏标签页'));
  });
  const encoder = spawn(
    ffmpeg,
    [
      '-y',
      '-v',
      'error',
      '-f',
      'image2pipe',
      '-framerate',
      String(fps),
      '-c:v',
      'mjpeg',
      '-i',
      '-',
      '-vf',
      'pad=ceil(iw/2)*2:ceil(ih/2)*2',
      ...encoding,
      '-movflags',
      '+faststart',
      file,
    ],
    { shell: false, windowsHide: true, stdio: ['pipe', 'ignore', 'pipe'] },
  );
  let stderr = '',
    latest: Buffer | undefined,
    id = 1,
    firstFrame!: () => void;
  const framed = new Promise<void>(resolve => {
    firstFrame = resolve;
  });
  encoder.stderr.on('data', chunk => {
    stderr = (stderr + String(chunk)).slice(-4000);
  });
  const exited = new Promise<void>((resolve, reject) =>
    encoder.once('exit', code =>
      code === 0 ? resolve() : reject(new Error(`录屏编码失败：${stderr.trim() || `ffmpeg 退出码 ${code}`}`)),
    ),
  );
  const send = (method: string, params: object = {}) => socket.send(JSON.stringify({ id: id++, method, params }));
  socket.onmessage = event => {
    const message = JSON.parse(String(event.data)) as { method?: string; params?: { data: string; sessionId: number } };
    if (message.method !== 'Page.screencastFrame') return;
    latest = Buffer.from(message.params!.data, 'base64');
    firstFrame();
    send('Page.screencastFrameAck', { sessionId: message.params!.sessionId });
  };
  // A background tab does not paint; bring the session's tab to the front before capturing.
  await fetch(`http://127.0.0.1:${port}/json/activate/${targetId}`);
  send('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: size.width, maxHeight: size.height });
  // Chrome sends the current picture right away; the recording starts with it.
  await Promise.race([
    framed,
    delay(5000).then(() => {
      throw new Error('录屏标签页 5 秒内没有画面');
    }),
  ]);
  // Frames follow the wall clock: a late timer tick writes every frame it missed, so video time stays equal to real time
  // (click times are measured on the wall clock).
  const startedAt = Date.now();
  let written = 0;
  const catchUp = () => {
    for (const due = Math.floor(((Date.now() - startedAt) * fps) / 1000) + 1; written < due; written++)
      encoder.stdin.write(latest!);
  };
  catchUp();
  const timer = setInterval(catchUp, 1000 / fps);
  const stop = async () => {
    clearInterval(timer);
    catchUp();
    send('Page.stopScreencast');
    socket.close();
    encoder.stdin.end();
    await exited;
  };
  return { startedAt, stop };
}

/** Commands share an account's Chrome (read); relaunching or quitting it waits for them and runs alone (write). */
class Gate {
  private readers = 0;

  private writer: Promise<void> | undefined;

  private drained: (() => void) | undefined;

  async read<T>(task: () => Promise<T>): Promise<T> {
    while (this.writer) await this.writer;
    this.readers++;
    try {
      return await task();
    } finally {
      if (--this.readers === 0) this.drained?.();
    }
  }

  async write<T>(task: () => Promise<T>): Promise<T> {
    while (this.writer) await this.writer;
    let release!: () => void;
    this.writer = new Promise(resolve => {
      release = resolve;
    });
    try {
      if (this.readers)
        await new Promise<void>(resolve => {
          this.drained = resolve;
        });
      this.drained = undefined;
      return await task();
    } finally {
      this.writer = undefined;
      release();
    }
  }
}

const alive = (pid: number) => {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

type StoredBrowserAccount = BrowserAccount & {
  pendingRestoreAccountId?: string;
  pendingLoginUrl?: string;
};

/** One namespace per data directory and account; uses the built-in browser when attached, else external Chrome. */
export function createAgentBrowserRunner(
  dataRoot: string,
  options: { embeddedBrowser?: EmbeddedBrowserCredentials; importHome?: string } = {},
) {
  const embedded = options.embeddedBrowser;
  const importReadOptions = options.importHome ? { home: options.importHome } : {};
  const accountsDir = path.join(dataRoot, 'browser-accounts');
  const indexFile = path.join(accountsDir, 'index.json');
  let accountStoreQueue: Promise<unknown> = Promise.resolve();
  const withAccountStoreLock = <T>(task: () => Promise<T>): Promise<T> => {
    const next = accountStoreQueue.then(task, task);
    accountStoreQueue = next.catch(() => undefined);
    return next;
  };
  const atomicWriteFileSync = (filePath: string, data: string | Buffer) => {
    mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
    const tmp = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
    try {
      writeFileSync(tmp, data, { mode: 0o600 });
      renameSync(tmp, filePath);
    } catch (error) {
      try {
        rmSync(tmp, { force: true });
      } catch {
        /* ignore cleanup failure */
      }
      throw error;
    }
  };
  const sanitizeAvatarDataUrl = (raw?: string): string | undefined =>
    typeof raw === 'string' &&
    raw.length <= 400_000 &&
    /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/.test(raw)
      ? raw
      : undefined;
  const sanitizeAccount = (account: StoredBrowserAccount): StoredBrowserAccount => {
    let next = account;
    if (account.url) {
      const clean = normalizeCookieImportTargetUrl(account.url)?.url;
      if (clean && clean !== account.url) next = { ...next, url: clean };
    }
    if (account.pendingLoginUrl) {
      const cleanPending = normalizeCookieImportTargetUrl(account.pendingLoginUrl)?.url;
      if (cleanPending && cleanPending !== account.pendingLoginUrl) next = { ...next, pendingLoginUrl: cleanPending };
    }
    if (account.avatarDataUrl !== undefined) {
      const cleanAvatar = sanitizeAvatarDataUrl(account.avatarDataUrl);
      if (cleanAvatar !== account.avatarDataUrl) {
        const { avatarDataUrl: _drop, ...rest } = next;
        next = cleanAvatar ? { ...rest, avatarDataUrl: cleanAvatar } : rest;
      }
    }
    return next;
  };
  const toPublicAccount = (account: StoredBrowserAccount): BrowserAccount => {
    const { pendingRestoreAccountId: _restore, pendingLoginUrl: _pendingUrl, ...pub } = account;
    return pub;
  };
  const listRaw = (): StoredBrowserAccount[] =>
    existsSync(indexFile)
      ? (JSON.parse(readFileSync(indexFile, 'utf8')) as StoredBrowserAccount[]).map(sanitizeAccount)
      : [];
  const save = (accounts: StoredBrowserAccount[]) => {
    atomicWriteFileSync(indexFile, JSON.stringify(accounts));
  };
  const byIdRaw = (accountsList: StoredBrowserAccount[], id: string) => {
    const account = accountsList.find(entry => entry.id === id);
    if (!account) throw new Error(`Browser account not found: ${id}`);
    return account;
  };
  const select = (name?: string) => {
    const accounts = listRaw();
    if (name !== undefined) {
      const account = accounts.find(account => account.name === name);
      if (!account) throw new Error(`Browser account not found: ${name}`);
      return account;
    }
    if (accounts.length > 1)
      throw new Error(
        `Please specify a browser account with --account: ${accounts.map(account => account.name).join(', ')}`,
      );
    return accounts[0];
  };
  const validName = (accountsList: StoredBrowserAccount[], name: string, id?: string) => {
    if (!name.trim()) throw new Error('Account name cannot be empty.');
    if (accountsList.some(account => account.name === name && account.id !== id))
      throw new Error(`Account name already exists: ${name}`);
  };
  // Browsing without an account uses its own persistent profile, so a captcha passed there is also remembered.
  const accountDir = (id?: string) => path.join(accountsDir, id ?? 'anonymous');
  const profileDir = (id?: string) => path.join(accountDir(id), 'chrome-profile');
  const vaultFile = (id: string) => path.join(accountDir(id), 'cookies.vault');
  const scopeDomainOf = (url?: string) => {
    const site = url ? normalizeCookieImportTargetUrl(url) : null;
    return site ? targetSiteScopeDomain(site) : undefined;
  };
  const encryptVaultPayload = (scopeDomain: string, cookies: AgentBrowserCookie[]): Buffer | null => {
    if (!embedded?.vault) return null;
    return embedded.vault.encrypt(JSON.stringify({ siteDomain: scopeDomain, cookies }));
  };
  const writeVaultBytes = (id: string, bytes: Buffer) => {
    atomicWriteFileSync(vaultFile(id), bytes);
  };
  const readVaultRaw = (id: string): Buffer | null => (existsSync(vaultFile(id)) ? readFileSync(vaultFile(id)) : null);
  const resolveImportedAccountUrl = (targetSite: CookieImportTargetSite, cookies: AgentBrowserCookie[]): string => {
    const ownMatches = cookies.some(c => {
      const host = c.domain.replace(/^\.+/, '').toLowerCase();
      return host === targetSite.siteDomain || host.endsWith(`.${targetSite.siteDomain}`);
    });
    if (ownMatches || !cookies.length) return targetSite.url;
    const aliasDomains = new Set<string>();
    for (const c of cookies) {
      const parsed = normalizeCookieImportTargetUrl(c.domain.replace(/^\.+/, ''));
      if (parsed && targetSiteScopeDomain(parsed) === targetSiteScopeDomain(targetSite)) {
        aliasDomains.add(parsed.siteDomain);
      }
    }
    if (aliasDomains.size === 1) {
      const [onlyAlias] = aliasDomains;
      return `https://${onlyAlias}/`;
    }
    return targetSite.url;
  };
  const clearVault = (id: string) => {
    rmSync(vaultFile(id), { force: true });
  };
  const restoreVaultRaw = (id: string, previous: Buffer | null) => {
    if (previous) writeVaultBytes(id, previous);
    else clearVault(id);
  };
  const readVault = (id: string, expectedSite: CookieImportTargetSite): AgentBrowserCookie[] | null => {
    if (!embedded?.vault || !existsSync(vaultFile(id))) return null;
    const raw = JSON.parse(embedded.vault.decrypt(readFileSync(vaultFile(id)))) as unknown;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const payload = raw as { siteDomain?: unknown; cookies?: unknown };
    const expectedScope = targetSiteScopeDomain(expectedSite);
    const payloadScope = typeof payload.siteDomain === 'string' ? canonicalSiteScopeDomain(payload.siteDomain) : '';
    if (payloadScope !== expectedScope || !Array.isArray(payload.cookies)) return null;
    return (payload.cookies as AgentBrowserCookie[]).filter(
      c => c && typeof c.domain === 'string' && cookieMatchesTargetSite(c.domain, expectedSite),
    );
  };
  const clearPendingFields = (entry: StoredBrowserAccount): StoredBrowserAccount => {
    if (!entry.pendingLogin && !entry.pendingRestoreAccountId && !entry.pendingLoginUrl) return entry;
    const { pendingRestoreAccountId: _r, pendingLoginUrl: _u, ...rest } = entry;
    return { ...rest, pendingLogin: false };
  };
  const setSiteActive = (
    accountsList: StoredBrowserAccount[],
    activeId: string,
    scopeDomain: string,
  ): StoredBrowserAccount[] =>
    accountsList.map(entry => {
      if (entry.id === activeId) return { ...entry, active: true };
      const entryScope = scopeDomainOf(entry.url);
      const pendingScope = scopeDomainOf(entry.pendingLoginUrl);
      if (entryScope === scopeDomain) {
        return { ...clearPendingFields(entry), active: false };
      }
      if (pendingScope === scopeDomain) {
        return clearPendingFields(entry);
      }
      return entry;
    });
  const activeSiblingForSite = (
    accountsList: StoredBrowserAccount[],
    scopeDomain: string,
    excludeId?: string,
  ): StoredBrowserAccount | undefined => {
    const siblings = accountsList.filter(
      entry =>
        entry.id !== excludeId &&
        (scopeDomainOf(entry.url) === scopeDomain || scopeDomainOf(entry.pendingLoginUrl) === scopeDomain),
    );
    return (
      siblings.find(entry => entry.active === true) ??
      siblings.find(entry => entry.pendingLogin === true && scopeDomainOf(entry.pendingLoginUrl) === scopeDomain) ??
      (siblings.length === 1 && siblings[0].active !== false && Boolean(siblings[0].lastLoginAt)
        ? siblings[0]
        : undefined)
    );
  };
  const restoreLiveCookies = async (targetSite: CookieImportTargetSite, previousLive: AgentBrowserCookie[]) => {
    if (!embedded) return;
    await embedded.clearSiteCookies(targetSite, { reload: false });
    if (previousLive.length > 0) {
      const restored = await embedded.importCookies(previousLive, targetSite, { reload: false });
      if (restored.imported !== previousLive.length || restored.rejected > 0) {
        throw new Error(
          restored.firstError ??
            `Incomplete cookie restoration for ${targetSite.siteDomain} (${restored.imported}/${previousLive.length} restored).`,
        );
      }
    }
  };
  /** Transactional live-cookie + vault + index commit: prepares encrypted data first and rolls back both live & persisted state on any error. */
  const commitEmbeddedSiteCookies = async (params: {
    targetSite: CookieImportTargetSite;
    cookies: AgentBrowserCookie[];
    targetAccountId: string;
    excludeSiblingId?: string;
    buildNextList: (previousList: StoredBrowserAccount[]) => StoredBrowserAccount[];
    notify?: boolean;
    requireComplete?: boolean;
  }): Promise<{ imported: number; rejected: number; firstError?: string }> => {
    if (!embedded) throw new Error('Built-in browser is not available.');
    const {
      targetSite,
      cookies,
      targetAccountId,
      excludeSiblingId,
      buildNextList,
      notify = true,
      requireComplete = false,
    } = params;
    const scopeDomain = targetSiteScopeDomain(targetSite);
    const rawPreviousList = listRaw();
    const previousList = await reconcileLegacyMultiActive(rawPreviousList);
    const sibling = activeSiblingForSite(previousList, scopeDomain, excludeSiblingId);
    const previousLive = await embedded.readCookies(targetSite);
    const shouldSnapshotSibling = Boolean(
      sibling && !sibling.pendingLogin && (previousLive.length > 0 || !readVaultRaw(sibling.id)),
    );
    // Encrypt candidate vaults BEFORE mutating live cookies so encryption failures leave all state untouched.
    const targetVaultBuf = encryptVaultPayload(scopeDomain, cookies);
    const siblingVaultBuf = shouldSnapshotSibling && sibling ? encryptVaultPayload(scopeDomain, previousLive) : null;
    const prevTargetVault = readVaultRaw(targetAccountId);
    const prevSiblingVault = shouldSnapshotSibling && sibling ? readVaultRaw(sibling.id) : null;

    let liveMutated = false;
    let siblingVaultWritten = false;
    let targetVaultWritten = false;
    let indexWritten = false;
    try {
      // Mark liveMutated BEFORE calling clearSiteCookies so partial removal / flush errors still restore previousLive.
      liveMutated = true;
      await embedded.clearSiteCookies(targetSite, { reload: false });
      const written = await embedded.importCookies(cookies, targetSite, { reload: false });
      if (
        written.imported === 0 ||
        (requireComplete && (written.imported !== cookies.length || written.rejected > 0))
      ) {
        throw new Error(
          written.firstError
            ? `Failed to import cookies into the built-in browser: ${written.firstError}`
            : requireComplete
              ? `Incomplete cookie restoration for ${targetSite.siteDomain} (${written.imported}/${cookies.length} restored).`
              : `No cookies for ${targetSite.siteDomain} were accepted by the built-in browser.`,
        );
      }
      if (siblingVaultBuf && sibling) {
        writeVaultBytes(sibling.id, siblingVaultBuf);
        siblingVaultWritten = true;
      }
      if (targetVaultBuf) {
        writeVaultBytes(targetAccountId, targetVaultBuf);
        targetVaultWritten = true;
      }
      save(buildNextList(previousList));
      indexWritten = true;
      embedded.reloadSite?.(targetSite);
      if (notify) embedded.onAccountsChanged?.();
      return written;
    } catch (error) {
      const rollbackErrors: string[] = [];
      if (indexWritten) {
        try {
          save(previousList);
        } catch (e) {
          rollbackErrors.push(`index restore failed: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      if (targetVaultWritten) {
        try {
          restoreVaultRaw(targetAccountId, prevTargetVault);
        } catch (e) {
          rollbackErrors.push(`vault restore failed: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      if (siblingVaultWritten && sibling) {
        try {
          restoreVaultRaw(sibling.id, prevSiblingVault);
        } catch (e) {
          rollbackErrors.push(`sibling vault restore failed: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      if (liveMutated) {
        try {
          await restoreLiveCookies(targetSite, previousLive);
        } catch (e) {
          rollbackErrors.push(`live cookie restore failed: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      if (rollbackErrors.length) {
        const orig = error instanceof Error ? error.message : String(error);
        throw new Error(`${orig} (rollback failed: ${rollbackErrors.join('; ')})`);
      }
      throw error;
    }
  };
  /**
   * Reconcile legacy stores where alias accounts (e.g. x.com + twitter.com) were both saved active:
   * restores live browser cookies for each conflicted scope to the single normalized winner's vault
   * BEFORE persisting normalized single-active flags, preventing cross-account contamination.
   */
  const reconcileLegacyMultiActive = async (rawList: StoredBrowserAccount[]): Promise<StoredBrowserAccount[]> => {
    const normalized = normalizeActiveFlagsRaw(rawList);
    if (!embedded) return normalized;
    const activeCountByScope = new Map<string, number>();
    for (const entry of rawList) {
      if (entry.active !== true) continue;
      const scope = scopeDomainOf(entry.url);
      if (scope) activeCountByScope.set(scope, (activeCountByScope.get(scope) ?? 0) + 1);
    }
    const legacyScopes = [...activeCountByScope.entries()].filter(([, count]) => count > 1).map(([scope]) => scope);
    if (!legacyScopes.length) return normalized;
    for (const scope of legacyScopes) {
      const winner = normalized.find(entry => scopeDomainOf(entry.url) === scope && entry.active === true);
      const winnerSite = winner?.url ? normalizeCookieImportTargetUrl(winner.url) : null;
      if (!winner || !winnerSite) continue;
      const winnerVault = readVault(winner.id, winnerSite);
      await embedded.clearSiteCookies(winnerSite, { reload: false });
      if (winnerVault?.length) {
        const restored = await embedded.importCookies(winnerVault, winnerSite, { reload: false });
        if (restored.imported !== winnerVault.length || restored.rejected > 0) {
          throw new Error(restored.firstError ?? `Failed to reconcile legacy cookies for ${winnerSite.siteDomain}.`);
        }
      }
      embedded.reloadSite?.(winnerSite);
    }
    save(normalized);
    return normalized;
  };
  const uniqueAccountName = (desired: string, existingNames: Set<string>): string => {
    const base = desired.trim() || 'Account';
    if (!existingNames.has(base)) return base;
    for (let i = 2; i < 100; i++) {
      const next = `${base} (${i})`;
      if (!existingNames.has(next)) return next;
    }
    return `${base} (${Date.now()})`;
  };
  const normalizeActiveFlagsRaw = (accountsList: StoredBrowserAccount[]): StoredBrowserAccount[] => {
    const byScope = new Map<string, StoredBrowserAccount[]>();
    for (const item of accountsList) {
      const scope = scopeDomainOf(item.url);
      if (scope) {
        const group = byScope.get(scope) ?? [];
        group.push(item);
        byScope.set(scope, group);
      }
    }
    const chosenActive = new Map<string, string>();
    for (const [scope, group] of byScope) {
      const explicit = group.filter(item => item.active === true);
      if (explicit.length === 1) {
        chosenActive.set(scope, explicit[0].id);
      } else if (explicit.length > 1) {
        // Legacy alias data could have two active entries in one site scope (e.g. x.com + twitter.com); keep the latest one.
        const winner = [...explicit].sort(
          (a, b) => Date.parse(b.lastLoginAt ?? '') - Date.parse(a.lastLoginAt ?? ''),
        )[0];
        chosenActive.set(scope, winner.id);
      } else if (
        group.length === 1 &&
        group[0].active !== false &&
        (Boolean(group[0].lastLoginAt) || group[0].pendingLogin === true)
      ) {
        chosenActive.set(scope, group[0].id);
      }
    }
    return accountsList.map(item => {
      const scope = scopeDomainOf(item.url);
      if (!scope) return item;
      const activeId = chosenActive.get(scope);
      if (activeId === item.id) return item.active === true ? item : { ...item, active: true };
      if (item.active === true) return { ...item, active: false };
      return item;
    });
  };
  const normalizeActiveFlags = (accountsList: StoredBrowserAccount[]): BrowserAccount[] =>
    normalizeActiveFlagsRaw(accountsList).map(toPublicAccount);
  const namespace = 'ps' + createHash('sha1').update(dataRoot).digest('hex').slice(0, 8);
  const accountNamespace = (id?: string) => (id ? `${namespace}-${id}` : namespace);
  // Unix socket paths are capped at 103 bytes, so the socket dir must stay short.
  const socketDir =
    process.platform === 'win32'
      ? path.join(tmpdir(), 'openkino-ab')
      : path.join('/tmp', `openkino-ab-${process.getuid?.() ?? 0}`);
  const env = { ...process.env, AGENT_BROWSER_NAMESPACE: namespace, AGENT_BROWSER_SOCKET_DIR: socketDir };
  // Always the user's installed Google Chrome (or Edge on Windows), launched plain (no automation defaults):
  // Chrome for Testing reports Chromium brands and an en-GB locale, which sites' risk control flags.
  const chromeExecutable = () => {
    const executable = resolveSystemChrome();
    if (!executable || !existsSync(executable))
      throw new Error(
        `网页浏览需要 Google Chrome，未找到 ${executable ?? 'chrome'}；请先安装 Google Chrome（https://www.google.com/chrome/）`,
      );
    return executable;
  };
  // Headless Chrome announces itself as "HeadlessChrome" in its user agent, and Douyin answers that with its captcha even on
  // a logged-in profile; headless sessions send the reduced user agent a headed Chrome of the same major version sends.
  const headedUserAgent = () => {
    const executable = chromeExecutable();
    if (process.platform === 'win32') {
      // On Windows, chrome.exe / msedge.exe is a GUI subsystem binary whose --version writes nothing to stdout;
      // its versioned directory (e.g. 131.0.6778.205) sits directly beside the executable.
      const versionDir = readdirSync(path.dirname(executable)).find(name => /^\d+\.\d+\.\d+\.\d+$/.test(name));
      const major = versionDir?.split('.')[0] ?? '131';
      return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
    }
    const major = /(\d+)\./.exec(execFileSync(executable, ['--version'], { encoding: 'utf8', windowsHide: true }))![1];
    return `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
  };
  const recordings = new Map<
    string,
    { path: string; startedAt: number; clicks: BrowserClick[]; stop: () => Promise<void> }
  >();
  const recordingDir = path.join(dataRoot, 'browser-recordings');
  const execute = async (args: string[], signal?: AbortSignal, accountId?: string) => {
    await mkdir(socketDir, { recursive: true, mode: 0o700 });
    const executable = resolveAgentBrowserExecutable();
    return new Promise<string>((resolve, reject) => {
      const child = spawn(executable, args, {
        env: { ...env, AGENT_BROWSER_NAMESPACE: accountNamespace(accountId) },
        shell: false,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stdout = '',
        stderr = '';
      child.stdout.on('data', chunk => {
        stdout += String(chunk);
      });
      child.stderr.on('data', chunk => {
        stderr = (stderr + String(chunk)).slice(-4000);
      });
      const abort = () => {
        child.kill('SIGTERM');
        reject(new Error('浏览器操作已取消'));
      };
      signal?.addEventListener('abort', abort, { once: true });
      child.once('error', reject);
      child.once('exit', code => {
        signal?.removeEventListener('abort', abort);
        if (code === 0) resolve(stdout);
        else reject(new Error((stderr || stdout).trim() || `agent-browser 退出码 ${code}`));
      });
    });
  };
  // close returns before the daemon has exited; a command sent meanwhile reaches the dying daemon and gets no reply.
  const runDirectory = (id?: string) => path.join(socketDir, 'namespaces', accountNamespace(id), 'run');
  const closed = async (accountId?: string, session?: string) => {
    for (let i = 0; i < 50; i++) {
      const sockets = (await readdir(runDirectory(accountId)).catch(() => [] as string[])).filter(
        name => name.endsWith('.sock') && (!session || name === `${session}.sock`),
      );
      if (!sockets.length) return;
      await delay(100);
    }
    throw new Error('浏览器会话关闭超时');
  };

  // ---- Chrome per account (the single owner of login state) ----
  const chromes = new Map<string, Chrome>();
  const starting = new Map<string, Promise<Chrome>>();
  // Each project session is its own agent-browser session attached to its own tab's page endpoint, so projects
  // sharing an account never steal each other's page or snapshot refs. Key: `${account}/${session}`.
  const pages = new Map<string, { targetId: string }>();
  // Pages to reopen after the account's Chrome was relaunched (switch to a visible window).
  const reopen = new Map<string, string>();
  const keyOf = (id?: string) => id ?? 'anonymous';
  const gates = new Map<string, Gate>();
  const gateOf = (id?: string) => gates.get(keyOf(id)) ?? gates.set(keyOf(id), new Gate()).get(keyOf(id))!;
  // Commands of one project session run one at a time (a recorded click measures only its own command).
  const queues = new Map<string, Promise<unknown>>();
  const serialized = <T>(key: string, task: () => Promise<T>): Promise<T> => {
    const result = (queues.get(key) ?? Promise.resolve()).then(task, task);
    queues.set(
      key,
      result.catch(() => undefined),
    );
    return result;
  };
  // Chrome writes its pid into the profile lock (a symlink "<host>-<pid>") on POSIX; Windows uses a lock file, not a symlink.
  const lockPid = (profile: string) =>
    process.platform === 'win32' ? NaN : Number(readlinkSync(path.join(profile, 'SingletonLock')).split('-').pop());
  const versionOf = (port: number) =>
    fetch(`http://127.0.0.1:${port}/json/version`).then(
      response => response.json() as Promise<{ 'User-Agent': string }>,
    );
  const launch = async (accountId: string | undefined, headless: boolean): Promise<Chrome> => {
    const executable = chromeExecutable();
    const profile = profileDir(accountId);
    await mkdir(profile, { recursive: true, mode: 0o700 });
    const portFile = path.join(profile, 'DevToolsActivePort');
    // Daemons left by an earlier OpenKino run point at tabs this run does not know.
    await execute(['close', '--all'], undefined, accountId);
    await closed(accountId);
    // Crash recovery: a Chrome left running on this profile by an earlier OpenKino run is adopted, not duplicated.
    if (existsSync(portFile)) {
      const port = Number((await readFile(portFile, 'utf8')).split('\n')[0]);
      const version = await versionOf(port).catch(() => undefined);
      // Headless Chrome reports a rewritten user agent, so the mode is read from its command line.
      if (version) {
        const pid = lockPid(profile);
        const detectedHeadless =
          process.platform === 'darwin'
            ? execFileSync('ps', ['-o', 'args=', '-p', String(pid)], { encoding: 'utf8' }).includes('--headless')
            : headless;
        ownLoopback(`http://127.0.0.1:${port}`);
        return { pid, port, headless: detectedHeadless };
      }
      await unlink(portFile);
    }
    // --use-mock-keychain: with the macOS keychain, encrypting the profile's cookies made Chrome take 10-13 s to quit
    // (measured 4/5 runs; 0/3 with the mock). The profile is OpenKino's own, under its data directory.
    // --window-size: headless defaults to 800x600, where desktop sites switch to narrow layouts and screenshots cut the
    // header (login state) off. Visible windows are sized again per page (see pageFor).
    // --restore-last-session: without it a relaunch (visible switch, app restart) drops session cookies (logins without
    // Expires), measured headed and headless. The tabs it restores are bound to no project and closed on the next attach.
    const child = spawn(
      executable,
      [
        `--user-data-dir=${profile}`,
        '--remote-debugging-port=0',
        '--no-first-run',
        '--no-default-browser-check',
        '--use-mock-keychain',
        '--restore-last-session',
        '--disable-blink-features=AutomationControlled',
        '--lang=en-US',
        '--accept-lang=en-US,en',
        '--window-size=1440,900',
        ...(headless ? ['--headless=new', `--user-agent=${headedUserAgent()}`] : []),
        'about:blank',
      ],
      { shell: false, stdio: 'ignore', detached: true, windowsHide: headless },
    );
    child.unref();
    for (let i = 0; i < 150 && !existsSync(portFile); i++) await delay(100);
    if (!existsSync(portFile)) throw new Error(`Google Chrome 未能启动（配置目录 ${profile}）`);
    const port = Number((await readFile(portFile, 'utf8')).split('\n')[0]);
    ownLoopback(`http://127.0.0.1:${port}`);
    return { pid: child.pid!, port, headless };
  };
  const ensureChrome = (accountId: string | undefined, headless = true): Promise<Chrome> => {
    const key = keyOf(accountId);
    const known = chromes.get(key);
    if (known) return Promise.resolve(known);
    if (!starting.has(key))
      starting.set(
        key,
        launch(accountId, headless)
          .then(chrome => {
            chromes.set(key, chrome);
            return chrome;
          })
          .finally(() => starting.delete(key)),
      );
    return starting.get(key)!;
  };
  const projectsOf = (key: string) => [...pages.keys()].filter(page => page.startsWith(`${key}/`));
  // Quit through CDP Browser.close, the graceful path that flushes cookies and storage to the profile
  // (SIGTERM on macOS does not), then wait for the process to go. Callers hold the account's gate exclusively.
  const quitChrome = async (accountId: string | undefined) => {
    const key = keyOf(accountId);
    await starting.get(key)?.catch(() => undefined);
    const chrome = chromes.get(key);
    await execute(['close', '--all'], undefined, accountId);
    await closed(accountId);
    for (const page of projectsOf(key)) pages.delete(page);
    if (!chrome) return;
    chromes.delete(key);
    await browserCdp(chrome.port, 'Browser.close');
    if (Number.isInteger(chrome.pid) && chrome.pid > 0) {
      for (let i = 0; i < 100 && alive(chrome.pid); i++) await delay(100);
      if (alive(chrome.pid)) throw new Error(`Google Chrome 进程 ${chrome.pid} 未退出`);
    } else {
      for (let i = 0; i < 50 && (await versionOf(chrome.port).catch(() => undefined)); i++) await delay(100);
    }
  };
  // The project's page, created on first use: a new tab in the account's Chrome and an agent-browser session on it.
  const pageFor = async (accountId: string | undefined, session: string, headless?: boolean, signal?: AbortSignal) => {
    const key = `${keyOf(accountId)}/${session}`;
    const known = pages.get(key);
    if (known) return known;
    // Pages of one account are created one at a time: the spare-tab cleanup below must see every other project's page.
    return serialized(`${keyOf(accountId)}:create`, async () => {
      const chrome = await ensureChrome(accountId, headless);
      const target = (await (
        await fetch(`http://127.0.0.1:${chrome.port}/json/new?about:blank`, { method: 'PUT' })
      ).json()) as { id: string };
      // A relaunched visible Chrome restores the last session's window size (500x375 was seen), overriding --window-size.
      if (!chrome.headless) {
        const { windowId } = await browserCdp<{ windowId: number }>(chrome.port, 'Browser.getWindowForTarget', {
          targetId: target.id,
        });
        await browserCdp(chrome.port, 'Browser.setWindowBounds', {
          windowId,
          bounds: { windowState: 'normal', width: 1440, height: 900 },
        });
      }
      // agent-browser ignores the page in a page-level CDP URL and drives whichever tab it picks, so the session attaches to
      // the browser and pins its own tab by CDP target id (it then never follows tabs other projects open).
      await execute(
        ['--session', session, '--cdp', String(chrome.port), '--pin-tab', 'tab', target.id],
        signal,
        accountId,
      );
      // Attaching opens a spare about:blank tab; the Chrome holds only project pages.
      const bound = new Set([target.id, ...[...pages.values()].map(entry => entry.targetId)]);
      const targets = (await (await fetch(`http://127.0.0.1:${chrome.port}/json/list`)).json()) as {
        id: string;
        type: string;
      }[];
      for (const spare of targets.filter(entry => entry.type === 'page' && !bound.has(entry.id)))
        await fetch(`http://127.0.0.1:${chrome.port}/json/close/${spare.id}`);
      const url = reopen.get(key);
      if (url) await execute(['--session', session, 'open', url], signal, accountId);
      reopen.delete(key);
      // Published only once bound, so a failed attach is retried by the next command instead of reusing an unbound page.
      const page = { targetId: target.id };
      pages.set(key, page);
      return page;
    });
  };
  // Runs `body` as one entry of the session's queue: commands that belong together (navigate, then read its status)
  // cannot be split by a concurrent close of the same session.
  const withPage = <T>(
    accountId: string | undefined,
    session: string,
    body: (run: (args: string[]) => Promise<string>) => Promise<T>,
    signal?: AbortSignal,
    headless?: boolean,
  ) =>
    gateOf(accountId).read(() =>
      serialized(`${keyOf(accountId)}/${session}`, async () => {
        await pageFor(accountId, session, headless, signal);
        return body(args => execute(['--session', session, ...args], signal, accountId));
      }),
    );
  const inPage = (
    accountId: string | undefined,
    session: string,
    args: string[],
    signal?: AbortSignal,
    headless?: boolean,
  ) => withPage(accountId, session, run => run(args), signal, headless);
  // Queued behind the session's running command, like every other command of the session.
  const closePage = (accountId: string | undefined, session: string, signal?: AbortSignal) =>
    gateOf(accountId).read(() =>
      serialized(`${keyOf(accountId)}/${session}`, async () => {
        const key = `${keyOf(accountId)}/${session}`;
        const page = pages.get(key);
        pages.delete(key);
        reopen.delete(key);
        if (!page) return '';
        await execute(['--session', session, 'close'], signal, accountId);
        await closed(accountId, session);
        await fetch(`http://127.0.0.1:${chromes.get(keyOf(accountId))!.port}/json/close/${page.targetId}`);
        return '已关闭本会话的页面';
      }),
    );
  // Headed is a property of the account's Chrome: switching relaunches it on the same profile (login state stays).
  // Every project page of the account reopens at its current URL on its next command (history and form input do not).
  const relaunchHeaded = (accountId: string | undefined) =>
    gateOf(accountId).write(async () => {
      const key = keyOf(accountId);
      if (chromes.get(key)?.headless === false) return;
      const recording = [...recordings.keys()].find(entry => entry.startsWith(`${key}:`));
      if (recording)
        throw new Error(`录屏进行中不能切换可见窗口（会话 ${recording.slice(key.length + 1)}），先 ["record","stop"]`);
      const chrome = chromes.get(key);
      if (chrome) {
        const targets = (await (await fetch(`http://127.0.0.1:${chrome.port}/json/list`)).json()) as {
          id: string;
          url: string;
        }[];
        for (const page of projectsOf(key)) {
          const url = targets.find(target => target.id === pages.get(page)!.targetId)?.url;
          if (url && /^https?:\/\//i.test(url)) reopen.set(page, url);
        }
      }
      await quitChrome(accountId);
      await ensureChrome(accountId, false);
    });
  const cookiesOf = async (accountId: string | undefined) =>
    (await browserCdp<{ cookies: Cookie[] }>((await ensureChrome(accountId)).port, 'Storage.getCookies')).cookies;

  const openLogin = async (account: StoredBrowserAccount, signal?: AbortSignal) => {
    if (!account.url) throw new Error(`Account "${account.name}" has no saved sign-in URL; re-import it instead.`);
    if (embedded) {
      embedded.openLoginTab(account.url);
      return toPublicAccount(account);
    }
    if (chromes.get(account.id)?.headless) await relaunchHeaded(account.id);
    await inPage(account.id, 'login', ['open', account.url], signal, false);
    return toPublicAccount(account);
  };
  const saveNew = (account: StoredBrowserAccount) => {
    const current = listRaw();
    validName(current, account.name);
    save([...current, account]);
    return account;
  };
  const createAccount = (name: string, url: string) => {
    const site = normalizeCookieImportTargetUrl(url);
    if (!site) throw new Error('Please enter a valid http/https website URL.');
    return saveNew({ id: randomUUID(), name, url: site.url, lastLoginAt: null });
  };
  const markLoggedIn = (account: StoredBrowserAccount) => {
    const updated: StoredBrowserAccount = {
      ...clearPendingFields(account),
      lastLoginAt: new Date().toISOString(),
      credentialSource: 'signin',
    };
    save(listRaw().map(entry => (entry.id === account.id ? updated : entry)));
    return toPublicAccount(updated);
  };
  let avatarsBackfilled = false;
  const backfillImportedProfileAvatars = async (current: StoredBrowserAccount[]): Promise<StoredBrowserAccount[]> => {
    if (avatarsBackfilled || process.platform !== 'darwin') return current;
    avatarsBackfilled = true;
    const missing = current.filter(
      entry => !entry.avatarDataUrl && entry.credentialSource === 'imported' && entry.name.includes('·'),
    );
    if (!missing.length) return current;
    const sources = await detectBrowserImportSources(importReadOptions.home).catch(() => []);
    const avatarByProfileName = new Map<string, string | null>();
    for (const source of sources) {
      for (const profile of source.profiles) {
        const key = profile.name.trim().toLowerCase();
        if (!key || !profile.avatarDataUrl) continue;
        const prev = avatarByProfileName.get(key);
        if (prev === undefined) avatarByProfileName.set(key, profile.avatarDataUrl);
        else if (prev !== profile.avatarDataUrl) avatarByProfileName.set(key, null);
      }
    }
    let changed = false;
    const next = current.map(entry => {
      if (entry.avatarDataUrl || entry.credentialSource !== 'imported' || !entry.name.includes('·')) return entry;
      const suffix = entry.name
        .split('·')
        .slice(1)
        .join('·')
        .trim()
        .replace(/\s*\(\d+\)$/, '')
        .toLowerCase();
      const matched = suffix ? avatarByProfileName.get(suffix) : undefined;
      const clean = matched ? sanitizeAvatarDataUrl(matched) : undefined;
      if (!clean) return entry;
      changed = true;
      return { ...entry, avatarDataUrl: clean };
    });
    if (changed) save(next);
    return next;
  };
  const accounts = {
    async list() {
      return withAccountStoreLock(async () => {
        const reconciled = await reconcileLegacyMultiActive(listRaw());
        const enriched = await backfillImportedProfileAvatars(reconciled);
        return enriched.map(toPublicAccount);
      });
    },
    importSources: detectBrowserImportSources,
    async scanImportSources(input: BrowserImportScanInput): Promise<BrowserImportScanResult> {
      const targetPairs = SUPPORTED_BROWSER_SITES.map(site => ({
        site,
        target: normalizeCookieImportTargetUrl(site.url)!,
      }));
      const scanned = scanBrowserImportSites(
        {
          browser: input.browser,
          profileDirectory: input.profileDirectory,
          targetSites: targetPairs.map(item => item.target),
        },
        importReadOptions,
      );
      const countByDomain = new Map(scanned.map(item => [item.siteDomain, item.cookieCount]));
      return {
        sites: targetPairs.map(({ site, target }) => ({
          siteId: site.id,
          siteDomain: target.siteDomain,
          cookieCount: countByDomain.get(target.siteDomain) ?? 0,
        })),
      };
    },
    // Only cookies matching the target site's scope (including curated aliases) are decrypted and imported into OpenKino's
    // built-in browser session (or isolated profile when headless-only), preventing unrelated personal cookies from being copied.
    async importCookies(input: BrowserImportInput): Promise<BrowserImportResult> {
      return withAccountStoreLock(async () => {
        const current = listRaw();
        const existing = 'accountId' in input ? byIdRaw(current, input.accountId) : undefined;
        let newName: string | undefined;
        if (!('accountId' in input)) {
          validName(current, input.name);
          newName = input.name;
        }
        const rawUrl = existing?.url ?? input.url ?? '';
        const targetSite = normalizeCookieImportTargetUrl(rawUrl);
        if (!targetSite) {
          throw new Error(
            "Please enter a valid website URL (for example, https://example.com) so only that site's cookies are copied.",
          );
        }
        const result = await readBrowserImportCookies(
          { browser: input.browser, profileDirectory: input.profileDirectory, targetSite },
          importReadOptions,
        );
        const profileAvatarDataUrl = sanitizeAvatarDataUrl(
          readBrowserProfileAvatarDataUrl(input.browser, input.profileDirectory, importReadOptions.home),
        );
        if (embedded) {
          const scopeDomain = targetSiteScopeDomain(targetSite);
          const now = new Date().toISOString();
          const accountId = existing?.id ?? randomUUID();
          const savedUrl = resolveImportedAccountUrl(targetSite, result.cookies);
          const effectiveUrl = savedUrl !== targetSite.url ? savedUrl : (existing?.url ?? targetSite.url);
          const savedAccount: StoredBrowserAccount = existing
            ? {
                ...clearPendingFields(existing),
                url: effectiveUrl,
                lastLoginAt: now,
                active: true,
                credentialSource: 'imported',
                ...(profileAvatarDataUrl ? { avatarDataUrl: profileAvatarDataUrl } : {}),
              }
            : {
                id: accountId,
                name: newName!,
                url: savedUrl,
                lastLoginAt: now,
                active: true,
                credentialSource: 'imported',
                ...(profileAvatarDataUrl ? { avatarDataUrl: profileAvatarDataUrl } : {}),
              };
          const written = await commitEmbeddedSiteCookies({
            targetSite,
            cookies: result.cookies,
            targetAccountId: accountId,
            excludeSiblingId: existing?.id,
            buildNextList: prev => {
              const updatedList = existing
                ? prev.map(entry => (entry.id === existing.id ? savedAccount : entry))
                : [...prev, savedAccount];
              return setSiteActive(updatedList, accountId, scopeDomain);
            },
          });
          return {
            account: toPublicAccount(savedAccount),
            imported: written.imported,
            skipped: result.skipped + written.rejected,
            undecryptable: result.undecryptable,
          };
        }
        const account = existing
          ? existing.url
            ? existing
            : { ...existing, url: targetSite.url }
          : saveNew({ id: randomUUID(), name: newName!, url: targetSite.url, lastLoginAt: null });
        const cookies = result.cookies.map(({ expires, ...cookie }) => (expires > 0 ? { ...cookie, expires } : cookie));
        await browserCdp((await ensureChrome(account.id)).port, 'Storage.setCookies', { cookies });
        return {
          account: markLoggedIn(account),
          imported: result.cookies.length,
          skipped: result.skipped,
          undecryptable: result.undecryptable,
        };
      });
    },
    /** Batch-import multiple user-checked sites from one browser profile with a single Keychain read. */
    async importBatch(input: BrowserBatchImportInput): Promise<BrowserBatchImportResult> {
      return withAccountStoreLock(async () => {
        if (!Array.isArray(input.sites) || input.sites.length === 0) {
          throw new Error('Please select at least one website to import.');
        }
        const MAX_BATCH_SITES = 30;
        const rawItems = input.sites;
        const results: Array<BrowserBatchImportSiteResult | null> = rawItems.map(() => null);
        const seenScopes = new Set<string>();
        const targets: { index: number; targetSite: CookieImportTargetSite; scopeDomain: string; name: string }[] = [];
        for (let index = 0; index < rawItems.length; index++) {
          const item = rawItems[index];
          if (index >= MAX_BATCH_SITES) {
            results[index] = {
              url: item.url,
              siteDomain: normalizeCookieImportTargetUrl(item.url)?.siteDomain ?? (item.url.trim() || '(invalid)'),
              imported: 0,
              skipped: 0,
              undecryptable: 0,
              error: `Batch import is limited to ${MAX_BATCH_SITES} websites at a time.`,
              errorCode: 'limit_exceeded',
            };
            continue;
          }
          const targetSite = normalizeCookieImportTargetUrl(item.url);
          if (!targetSite) {
            results[index] = {
              url: item.url,
              siteDomain: item.url.trim() || '(invalid)',
              imported: 0,
              skipped: 0,
              undecryptable: 0,
              error: `Invalid http/https website URL: ${item.url}`,
              errorCode: 'invalid_url',
            };
            continue;
          }
          const scopeDomain = targetSiteScopeDomain(targetSite);
          if (seenScopes.has(scopeDomain)) {
            results[index] = {
              url: targetSite.url,
              siteDomain: targetSite.siteDomain,
              imported: 0,
              skipped: 0,
              undecryptable: 0,
              error: `Duplicate website selection for ${scopeDomain}.`,
              errorCode: 'duplicate_site',
            };
            continue;
          }
          seenScopes.add(scopeDomain);
          targets.push({ index, targetSite, scopeDomain, name: item.name.trim() || targetSite.siteDomain });
        }
        if (!targets.length) {
          return {
            results: results.filter((entry): entry is BrowserBatchImportSiteResult => Boolean(entry)),
            accounts: normalizeActiveFlags(listRaw()),
          };
        }
        const batches = await readBrowserImportCookiesBatch(
          {
            browser: input.browser,
            profileDirectory: input.profileDirectory,
            targetSites: targets.map(t => t.targetSite),
          },
          importReadOptions,
        );
        const profileAvatarDataUrl = sanitizeAvatarDataUrl(
          readBrowserProfileAvatarDataUrl(input.browser, input.profileDirectory, importReadOptions.home),
        );
        let anyCommitted = false;
        for (let i = 0; i < targets.length; i++) {
          const { index, targetSite, scopeDomain, name } = targets[i];
          const batch = batches[i];
          if (!batch.cookies.length) {
            results[index] = {
              url: targetSite.url,
              siteDomain: targetSite.siteDomain,
              imported: 0,
              skipped: batch.skipped,
              undecryptable: batch.undecryptable,
              error: `No active decryptable cookies found for ${targetSite.siteDomain}.`,
              errorCode: 'no_cookies',
            };
            continue;
          }
          try {
            const current = listRaw();
            const existingNames = new Set(current.map(entry => entry.name));
            const finalName = uniqueAccountName(name, existingNames);
            if (embedded) {
              const now = new Date().toISOString();
              const accountId = randomUUID();
              const savedUrl = resolveImportedAccountUrl(targetSite, batch.cookies);
              const savedAccount: StoredBrowserAccount = {
                id: accountId,
                name: finalName,
                url: savedUrl,
                lastLoginAt: now,
                active: true,
                credentialSource: 'imported',
                ...(profileAvatarDataUrl ? { avatarDataUrl: profileAvatarDataUrl } : {}),
              };
              const written = await commitEmbeddedSiteCookies({
                targetSite,
                cookies: batch.cookies,
                targetAccountId: accountId,
                buildNextList: prev => setSiteActive([...prev, savedAccount], accountId, scopeDomain),
                notify: false,
              });
              anyCommitted = true;
              results[index] = {
                url: targetSite.url,
                siteDomain: targetSite.siteDomain,
                account: toPublicAccount(savedAccount),
                imported: written.imported,
                skipped: batch.skipped + written.rejected,
                undecryptable: batch.undecryptable,
              };
            } else {
              const account = saveNew({ id: randomUUID(), name: finalName, url: targetSite.url, lastLoginAt: null });
              const cookies = batch.cookies.map(({ expires, ...cookie }) =>
                expires > 0 ? { ...cookie, expires } : cookie,
              );
              await browserCdp((await ensureChrome(account.id)).port, 'Storage.setCookies', { cookies });
              anyCommitted = true;
              results[index] = {
                url: targetSite.url,
                siteDomain: targetSite.siteDomain,
                account: markLoggedIn(account),
                imported: batch.cookies.length,
                skipped: batch.skipped,
                undecryptable: batch.undecryptable,
              };
            }
          } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            results[index] = {
              url: targetSite.url,
              siteDomain: targetSite.siteDomain,
              imported: 0,
              skipped: batch.skipped,
              undecryptable: batch.undecryptable,
              error: msg,
              errorCode: /were accepted|Failed to import cookies/i.test(msg) ? 'rejected' : 'unknown',
            };
          }
        }
        if (anyCommitted) embedded?.onAccountsChanged?.();
        return {
          results: results.filter((entry): entry is BrowserBatchImportSiteResult => Boolean(entry)),
          accounts: normalizeActiveFlags(listRaw()),
        };
      });
    },
    /** Import parsed cookies from an exported cookie file, grouping by validated site scope with explicit account identity. */
    async importCookieFile(
      parsed: { cookies: AgentBrowserCookie[]; skipped: number },
      sourceLabel = 'cookie-file',
    ): Promise<{
      imported: number;
      rejected: number;
      skipped: number;
      firstError?: string;
      accounts: BrowserAccount[];
    }> {
      return withAccountStoreLock(async () => {
        if (!embedded) throw new Error('Built-in browser is not available.');
        const groups = new Map<string, { targetSite: CookieImportTargetSite; cookies: AgentBrowserCookie[] }>();
        let skipped = parsed.skipped;
        for (const cookie of parsed.cookies) {
          const host = cookie.domain.replace(/^\.+/, '');
          const targetSite = normalizeCookieImportTargetUrl(host);
          if (!targetSite) {
            skipped++;
            continue;
          }
          const scopeDomain = targetSiteScopeDomain(targetSite);
          const existing = groups.get(scopeDomain);
          if (existing) existing.cookies.push(cookie);
          else groups.set(scopeDomain, { targetSite, cookies: [cookie] });
        }
        let imported = 0;
        let rejected = 0;
        let firstError: string | undefined;
        let anyCommitted = false;
        for (const [scopeDomain, group] of groups) {
          const current = listRaw();
          const finalName = uniqueAccountName(
            `${group.targetSite.siteDomain} · ${sourceLabel}`,
            new Set(current.map(entry => entry.name)),
          );
          const now = new Date().toISOString();
          const accountId = randomUUID();
          const savedAccount: StoredBrowserAccount = {
            id: accountId,
            name: finalName,
            url: group.targetSite.url,
            lastLoginAt: now,
            active: true,
            credentialSource: 'imported',
          };
          try {
            const written = await commitEmbeddedSiteCookies({
              targetSite: group.targetSite,
              cookies: group.cookies,
              targetAccountId: accountId,
              buildNextList: prev => setSiteActive([...prev, savedAccount], accountId, scopeDomain),
              notify: false,
            });
            imported += written.imported;
            rejected += written.rejected;
            if (written.firstError) firstError ??= written.firstError;
            anyCommitted = true;
          } catch (error) {
            rejected += group.cookies.length;
            firstError ??= error instanceof Error ? error.message : String(error);
          }
        }
        if (anyCommitted) embedded.onAccountsChanged?.();
        return {
          imported,
          rejected,
          skipped,
          ...(firstError ? { firstError } : {}),
          accounts: normalizeActiveFlags(listRaw()),
        };
      });
    },
    async add(name: string, url: string) {
      return withAccountStoreLock(async () => {
        if (embedded) {
          const previousList = await reconcileLegacyMultiActive(listRaw());
          validName(previousList, name);
          const site = normalizeCookieImportTargetUrl(url);
          if (!site) throw new Error('Please enter a valid http/https website URL.');
          const scopeDomain = targetSiteScopeDomain(site);
          const sibling = activeSiblingForSite(previousList, scopeDomain);
          const previousLive = await embedded.readCookies(site);
          const shouldSnapshotSibling = Boolean(
            sibling && !sibling.pendingLogin && (previousLive.length > 0 || !readVaultRaw(sibling.id)),
          );
          const siblingVaultBuf =
            shouldSnapshotSibling && sibling ? encryptVaultPayload(scopeDomain, previousLive) : null;
          const prevSiblingVault = shouldSnapshotSibling && sibling ? readVaultRaw(sibling.id) : null;
          let siblingVaultWritten = false;
          let liveCleared = false;
          const created: StoredBrowserAccount = {
            id: randomUUID(),
            name,
            url: site.url,
            lastLoginAt: null,
            active: true,
            pendingLogin: true,
            ...(sibling && !sibling.pendingLogin ? { pendingRestoreAccountId: sibling.id } : {}),
          };
          try {
            if (siblingVaultBuf && sibling) {
              writeVaultBytes(sibling.id, siblingVaultBuf);
              siblingVaultWritten = true;
            }
            if (sibling) {
              liveCleared = true;
              await embedded.clearSiteCookies(site, { reload: false });
            }
            embedded.openLoginTab(site.url);
            save(setSiteActive([...previousList, created], created.id, scopeDomain));
          } catch (error) {
            const rollbackErrors: string[] = [];
            if (siblingVaultWritten && sibling) {
              try {
                restoreVaultRaw(sibling.id, prevSiblingVault);
              } catch (e) {
                rollbackErrors.push(`sibling vault restore failed: ${e instanceof Error ? e.message : String(e)}`);
              }
            }
            if (liveCleared) {
              try {
                await restoreLiveCookies(site, previousLive);
              } catch (e) {
                rollbackErrors.push(`live cookie restore failed: ${e instanceof Error ? e.message : String(e)}`);
              }
            }
            if (rollbackErrors.length) {
              throw new Error(
                `${error instanceof Error ? error.message : String(error)} (rollback failed: ${rollbackErrors.join('; ')})`,
              );
            }
            throw error;
          }
          embedded.onAccountsChanged?.();
          return toPublicAccount(created);
        }
        chromeExecutable();
        return openLogin(createAccount(name, url));
      });
    },
    // The login already lives in the built-in browser session (or profile); finishing snapshots it and records the timestamp.
    async finishLogin(id: string) {
      return withAccountStoreLock(async () => {
        const previousList = await reconcileLegacyMultiActive(listRaw());
        const account = byIdRaw(previousList, id);
        const effectiveUrl = account.pendingLoginUrl ?? account.url;
        if (embedded && effectiveUrl) {
          const site = normalizeCookieImportTargetUrl(effectiveUrl);
          if (site) {
            if (account.active !== true && account.pendingLogin !== true) {
              throw new Error(
                `"${account.name}" is no longer the active sign-in tab for ${site.siteDomain}; click "Sign in again" before confirming.`,
              );
            }
            const live = await embedded.readCookies(site);
            if (!live.length) {
              throw new Error(
                `No sign-in cookies found for ${site.siteDomain} yet. Finish signing in inside the built-in browser tab first.`,
              );
            }
            const scopeDomain = targetSiteScopeDomain(site);
            const vaultBuf = encryptVaultPayload(scopeDomain, live);
            const prevVault = readVaultRaw(account.id);
            let vaultWritten = false;
            try {
              if (vaultBuf) {
                writeVaultBytes(account.id, vaultBuf);
                vaultWritten = true;
              }
              const updated: StoredBrowserAccount = {
                ...clearPendingFields(account),
                url: site.url,
                lastLoginAt: new Date().toISOString(),
                active: true,
                credentialSource: 'signin',
              };
              save(
                setSiteActive(
                  previousList.map(entry => (entry.id === account.id ? updated : entry)),
                  account.id,
                  scopeDomain,
                ),
              );
              embedded.onAccountsChanged?.();
              return toPublicAccount(updated);
            } catch (error) {
              if (vaultWritten) restoreVaultRaw(account.id, prevVault);
              throw error;
            }
          }
        }
        if (!embedded) await closePage(id, 'login');
        return markLoggedIn(account);
      });
    },
    async cancelLogin(id: string): Promise<BrowserAccount[]> {
      return withAccountStoreLock(async () => {
        const previousList = await reconcileLegacyMultiActive(listRaw());
        const account = byIdRaw(previousList, id);
        if (!account.pendingLogin) return previousList.map(toPublicAccount);
        const targetUrl = account.pendingLoginUrl ?? account.url;
        const targetSite = targetUrl ? normalizeCookieImportTargetUrl(targetUrl) : null;
        const restoreId = account.pendingRestoreAccountId;
        const restoreTarget = restoreId ? previousList.find(entry => entry.id === restoreId) : undefined;
        if (embedded && targetSite) {
          const scopeDomain = targetSiteScopeDomain(targetSite);
          if (restoreTarget) {
            const saved = readVault(restoreTarget.id, targetSite);
            if (saved?.length) {
              await commitEmbeddedSiteCookies({
                targetSite,
                cookies: saved,
                targetAccountId: restoreTarget.id,
                excludeSiblingId: restoreTarget.id,
                requireComplete: true,
                buildNextList: prev =>
                  setSiteActive(
                    prev.map(entry =>
                      entry.id === account.id
                        ? {
                            ...clearPendingFields(entry),
                            active: Boolean(account.pendingLoginUrl) ? entry.active : false,
                          }
                        : entry,
                    ),
                    restoreTarget.id,
                    scopeDomain,
                  ),
              });
              return normalizeActiveFlags(listRaw());
            }
          } else if (!account.pendingLoginUrl && account.lastLoginAt) {
            const ownSaved = readVault(account.id, targetSite);
            if (ownSaved?.length) {
              await commitEmbeddedSiteCookies({
                targetSite,
                cookies: ownSaved,
                targetAccountId: account.id,
                excludeSiblingId: account.id,
                requireComplete: true,
                buildNextList: prev =>
                  setSiteActive(
                    prev.map(entry => (entry.id === account.id ? clearPendingFields(entry) : entry)),
                    account.id,
                    scopeDomain,
                  ),
              });
              return normalizeActiveFlags(listRaw());
            }
          }
          // Unfinished cross-site or brand-new login with no previous account to restore: clear unfinished target cookies.
          if (account.pendingLoginUrl || !account.lastLoginAt) {
            await embedded.clearSiteCookies(targetSite, { reload: true });
          }
        }
        const cleaned = previousList.map(entry =>
          entry.id === account.id
            ? { ...clearPendingFields(entry), ...(entry.lastLoginAt ? {} : { active: false }) }
            : entry,
        );
        save(cleaned);
        embedded?.onAccountsChanged?.();
        return normalizeActiveFlags(listRaw());
      });
    },
    async relogin(id: string, overrideUrl?: string) {
      return withAccountStoreLock(async () => {
        const previousList = await reconcileLegacyMultiActive(listRaw());
        const account = byIdRaw(previousList, id);
        const targetUrl = overrideUrl ?? account.url;
        if (embedded && targetUrl) {
          const site = normalizeCookieImportTargetUrl(targetUrl);
          if (site) {
            const targetScope = targetSiteScopeDomain(site);
            const oldScope = scopeDomainOf(account.url);
            const isRetarget = Boolean(overrideUrl && oldScope && oldScope !== targetScope);
            // Prepare old-site vault snapshot in memory only; write it AFTER openLoginTab succeeds so tab-limit errors leave the original vault untouched.
            let oldVaultBuf: Buffer | null = null;
            let prevAccountVault: Buffer | null = null;
            if (isRetarget && account.active === true && !account.pendingLogin && account.url) {
              const oldSite = normalizeCookieImportTargetUrl(account.url);
              if (oldSite && oldScope) {
                const oldLive = await embedded.readCookies(oldSite);
                if (oldLive.length > 0) {
                  oldVaultBuf = encryptVaultPayload(oldScope, oldLive);
                  prevAccountVault = readVaultRaw(account.id);
                }
              }
            }
            const sibling = activeSiblingForSite(previousList, targetScope, account.id);
            const previousLive = sibling ? await embedded.readCookies(site) : [];
            const shouldSnapshotSibling = Boolean(
              sibling && !sibling.pendingLogin && (previousLive.length > 0 || !readVaultRaw(sibling.id)),
            );
            const siblingVaultBuf =
              shouldSnapshotSibling && sibling ? encryptVaultPayload(targetScope, previousLive) : null;
            const prevSiblingVault = shouldSnapshotSibling && sibling ? readVaultRaw(sibling.id) : null;
            const samePendingScope =
              account.pendingLogin === true && targetScope === scopeDomainOf(account.pendingLoginUrl ?? account.url);
            const effectiveRestoreId = samePendingScope
              ? (account.pendingRestoreAccountId ?? (sibling && !sibling.pendingLogin ? sibling.id : undefined))
              : sibling && !sibling.pendingLogin
                ? sibling.id
                : undefined;
            const updated: StoredBrowserAccount = {
              ...account,
              pendingLogin: true,
              pendingRestoreAccountId: effectiveRestoreId,
              ...(isRetarget ? { pendingLoginUrl: site.url } : { pendingLoginUrl: undefined }),
            };
            const nextList = previousList.map(entry => {
              if (entry.id === account.id) return isRetarget ? updated : { ...updated, active: true };
              if (scopeDomainOf(entry.url) === targetScope) {
                return { ...clearPendingFields(entry), active: false };
              }
              if (scopeDomainOf(entry.pendingLoginUrl) === targetScope) {
                return clearPendingFields(entry);
              }
              return entry;
            });
            let siblingVaultWritten = false;
            let oldVaultWritten = false;
            let liveCleared = false;
            try {
              if (siblingVaultBuf && sibling) {
                writeVaultBytes(sibling.id, siblingVaultBuf);
                siblingVaultWritten = true;
              }
              if (sibling) {
                liveCleared = true;
                await embedded.clearSiteCookies(site, { reload: false });
              }
              embedded.openLoginTab(site.url);
              if (oldVaultBuf) {
                writeVaultBytes(account.id, oldVaultBuf);
                oldVaultWritten = true;
              }
              save(nextList);
            } catch (error) {
              const rollbackErrors: string[] = [];
              if (oldVaultWritten) {
                try {
                  restoreVaultRaw(account.id, prevAccountVault);
                } catch (e) {
                  rollbackErrors.push(`account vault restore failed: ${e instanceof Error ? e.message : String(e)}`);
                }
              }
              if (siblingVaultWritten && sibling) {
                try {
                  restoreVaultRaw(sibling.id, prevSiblingVault);
                } catch (e) {
                  rollbackErrors.push(`sibling vault restore failed: ${e instanceof Error ? e.message : String(e)}`);
                }
              }
              if (liveCleared) {
                try {
                  await restoreLiveCookies(site, previousLive);
                } catch (e) {
                  rollbackErrors.push(`live cookie restore failed: ${e instanceof Error ? e.message : String(e)}`);
                }
              }
              if (rollbackErrors.length) {
                throw new Error(
                  `${error instanceof Error ? error.message : String(error)} (rollback failed: ${rollbackErrors.join('; ')})`,
                );
              }
              throw error;
            }
            embedded.onAccountsChanged?.();
            return toPublicAccount(isRetarget ? updated : { ...updated, active: true });
          }
        }
        return openLogin(overrideUrl ? { ...account, url: overrideUrl } : account);
      });
    },
    /** Switch the built-in browser session for this account's website to this saved account's encrypted cookie snapshot. */
    async activate(id: string): Promise<BrowserAccount[]> {
      return withAccountStoreLock(async () => {
        const normalized = await reconcileLegacyMultiActive(listRaw());
        const account = byIdRaw(normalized, id);
        if (!embedded) return normalized.map(toPublicAccount);
        const site = account.url ? normalizeCookieImportTargetUrl(account.url) : null;
        if (!site) throw new Error(`Account "${account.name}" has no saved website URL.`);
        if (account.active === true && !account.pendingLogin) return normalized.map(toPublicAccount);
        const savedCookies = readVault(account.id, site);
        if (!savedCookies?.length) {
          throw new Error(
            `No saved sign-in snapshot for "${account.name}" yet; click "Sign in again" or re-import from Chrome.`,
          );
        }
        const scopeDomain = targetSiteScopeDomain(site);
        await commitEmbeddedSiteCookies({
          targetSite: site,
          cookies: savedCookies,
          targetAccountId: account.id,
          excludeSiblingId: account.id,
          requireComplete: true,
          buildNextList: prev =>
            setSiteActive(
              prev.map(entry => (entry.id === account.id ? clearPendingFields(entry) : entry)),
              account.id,
              scopeDomain,
            ),
        });
        return normalizeActiveFlags(listRaw());
      });
    },
    async openUrl(url: string) {
      const site = normalizeCookieImportTargetUrl(url);
      if (!site) throw new Error('Please provide a valid http/https website URL.');
      if (!embedded) throw new Error('Built-in browser is not available.');
      embedded.openLoginTab(site.url);
    },
    async rename(id: string, name: string) {
      return withAccountStoreLock(async () => {
        const current = await reconcileLegacyMultiActive(listRaw());
        const account = byIdRaw(current, id);
        validName(current, name, id);
        const updated = { ...account, name };
        save(current.map(entry => (entry.id === id ? updated : entry)));
        embedded?.onAccountsChanged?.();
        return toPublicAccount(updated);
      });
    },
    async remove(id: string) {
      return withAccountStoreLock(async () => {
        const current = await reconcileLegacyMultiActive(listRaw());
        const account = byIdRaw(current, id);
        let remaining = current.filter(entry => entry.id !== id);
        if (embedded) {
          // If this account had a pending retarget login on another site, clean or completely restore that pending target site first.
          if (account.pendingLogin && account.pendingLoginUrl) {
            const pendingSite = normalizeCookieImportTargetUrl(account.pendingLoginUrl);
            if (pendingSite) {
              const pendingScope = targetSiteScopeDomain(pendingSite);
              const restoreTarget = account.pendingRestoreAccountId
                ? remaining.find(entry => entry.id === account.pendingRestoreAccountId)
                : undefined;
              const restoreCookies = restoreTarget ? readVault(restoreTarget.id, pendingSite) : null;
              if (restoreTarget && restoreCookies?.length) {
                const previousPendingLive = await embedded.readCookies(pendingSite);
                try {
                  await restoreLiveCookies(pendingSite, restoreCookies);
                } catch (error) {
                  try {
                    await restoreLiveCookies(pendingSite, previousPendingLive);
                  } catch (e) {
                    throw new Error(
                      `${error instanceof Error ? error.message : String(error)} (rollback failed: ${e instanceof Error ? e.message : String(e)})`,
                    );
                  }
                  throw error;
                }
                embedded.reloadSite?.(pendingSite);
                remaining = setSiteActive(remaining, restoreTarget.id, pendingScope);
              } else {
                await embedded.clearSiteCookies(pendingSite, { reload: true });
              }
            }
          }
          if (account.url) {
            const targetSite = normalizeCookieImportTargetUrl(account.url);
            const isActiveOnOwnSite =
              account.active === true || (account.pendingLogin === true && !account.pendingLoginUrl);
            if (targetSite && isActiveOnOwnSite) {
              await embedded.clearSiteCookies(targetSite, { reload: true });
            }
          }
        }
        if (!embedded || chromes.has(keyOf(id)) || starting.has(keyOf(id))) {
          await gateOf(id).write(() => quitChrome(id));
        }
        await rm(accountDir(id), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        save(remaining);
        embedded?.onAccountsChanged?.();
      });
    },
    /** Clear all browser storage/cache/permissions AND invalidate all saved account vaults and login metadata. */
    async clearAll() {
      return withAccountStoreLock(async () => {
        if (embedded?.clearBrowserStorage) {
          await embedded.clearBrowserStorage();
        }
        const current = listRaw();
        for (const entry of current) {
          clearVault(entry.id);
        }
        // Also remove any orphaned cookies.vault files left behind in browser-accounts subdirectories.
        if (existsSync(accountsDir)) {
          for (const dirent of readdirSync(accountsDir, { withFileTypes: true })) {
            if (!dirent.isDirectory()) continue;
            rmSync(path.join(accountsDir, dirent.name, 'cookies.vault'), { force: true });
          }
        }
        const cleared: StoredBrowserAccount[] = current.map(entry => {
          const { pendingRestoreAccountId: _r, pendingLoginUrl: _u, credentialSource: _cs, ...rest } = entry;
          return { ...rest, lastLoginAt: null, active: false, pendingLogin: false };
        });
        save(cleared);
        embedded?.reloadAllTabs?.();
        embedded?.onAccountsChanged?.();
      });
    },
  };
  const run: BrowserRunner = async ({ args: input, session }, signal) => {
    validateBrowserArgs(input);
    const { args, account: name } = accountArgs(input);
    if (args[0] === 'accounts') return { output: JSON.stringify(await accounts.list()) };
    if (args[0] === 'login') {
      if (!embedded) chromeExecutable();
      const site = normalizeCookieImportTargetUrl(args[1] ?? '');
      if (!site) throw new Error('Please enter a valid http/https website URL.');
      const existing = name === undefined ? select() : listRaw().find(account => account.name === name);
      if (existing) {
        await accounts.relogin(existing.id, site.url);
      } else {
        if (name === undefined) throw new Error('login 需要 --account 名称');
        await accounts.add(name, site.url);
      }
      return {
        output: embedded
          ? `Opened ${site.url} in OpenKino's built-in browser; once the user signs in, call ["login_done","--account",${JSON.stringify(name ?? existing!.name)}] to record the sign-in.`
          : `已打开可见登录窗口；用户完成后调用 ["login_done","--account",${JSON.stringify(name ?? existing!.name)}] 记录登录。`,
      };
    }
    const account = select(name);
    if (args[0] === 'login_done') {
      if (!account) throw new Error('没有可保存的浏览器账号');
      await accounts.finishLogin(account.id);
      return { output: `浏览器账号 ${account.name} 登录状态已保存。` };
    }
    const id = account?.id;
    const exec = (args: string[], signal?: AbortSignal) => inPage(id, session, args, signal);
    const sessionKey = `${keyOf(id)}:${session}`;
    if (args[0] === 'skills' || args[0] === 'install') return { output: await execute(args, signal, id) };
    if (args[0] === 'record') {
      if (args[1] === 'start') {
        await mkdir(recordingDir, { recursive: true });
        const file = path.join(recordingDir, `${session}-${randomUUID()}.mp4`);
        const viewportIndex = args.findIndex(arg => arg === '--viewport');
        const viewport =
          args.find(arg => arg.startsWith('--viewport='))?.slice('--viewport='.length) ??
          (viewportIndex >= 0 ? args[viewportIndex + 1] : undefined);
        const fpsIndex = args.findIndex(arg => arg === '--fps');
        const fps = Number(
          args.find(arg => arg.startsWith('--fps='))?.slice('--fps='.length) ??
            (fpsIndex >= 0 ? args[fpsIndex + 1] : 30),
        );
        const [width, height] = (viewport ?? '1920x1080').split('x').map(Number) as [number, number];
        const url = args.slice(2).find(arg => /^https?:\/\//i.test(arg));
        const output = await exec(['set', 'viewport', String(width), String(height)], signal);
        if (url) await exec(['open', url], signal);
        const { startedAt, stop } = await startScreencast(
          chromes.get(keyOf(id))!.port,
          pages.get(`${keyOf(id)}/${session}`)!.targetId,
          file,
          { width, height },
          fps,
        );
        recordings.set(sessionKey, { path: file, startedAt, clicks: [], stop });
        return { output };
      }
      const recording = recordings.get(sessionKey)!;
      await recording.stop();
      recordings.delete(sessionKey);
      const output = `录屏已保存：${recording.path}`;
      const { ffprobe } = await mediaRuntimeInfo();
      const probe = JSON.parse(
        execFileSync(
          ffprobe,
          [
            '-v',
            'error',
            '-select_streams',
            'v:0',
            '-read_intervals',
            '%+#1',
            '-show_entries',
            'frame=best_effort_timestamp_time',
            '-of',
            'json',
            recording.path,
          ],
          { encoding: 'utf8', windowsHide: true },
        ),
      ) as { frames: { best_effort_timestamp_time: string }[] };
      const firstFrameOffset = Number(probe.frames[0].best_effort_timestamp_time);
      return {
        output,
        recordingPath: recording.path,
        clicks: recording.clicks.map(click => ({ ...click, timeSec: Math.max(0, click.timeSec - firstFrameOffset) })),
      };
    }
    const recording = recordings.get(sessionKey);
    if (recording && (args[0] === 'click' || args[0] === 'dblclick')) {
      const target = args[1];
      await exec(['scrollintoview', target], signal);
      const box = JSON.parse(await exec(['get', 'box', target, '--json'], signal)) as {
        data: { x: number; y: number; width: number; height: number };
      };
      const viewport = JSON.parse(
        await exec(['eval', 'JSON.stringify({width:innerWidth,height:innerHeight})', '--json'], signal),
      ) as { data: { result: string } };
      const dimensions = JSON.parse(viewport.data.result) as { width: number; height: number };
      const point = box.data;
      const click = {
        kind: 'click' as const,
        x: (point.x + point.width / 2) / dimensions.width,
        y: (point.y + point.height / 2) / dimensions.height,
      };
      // Timed inside the session's queue, around the click command alone.
      const { output, timeSec } = await withPage(
        id,
        session,
        async run => {
          const timeBefore = Date.now();
          const output = await run(args);
          return { output, timeSec: ((timeBefore + Date.now()) / 2 - recording.startedAt) / 1000 };
        },
        signal,
      );
      recording.clicks.push({ ...click, timeSec });
      return { output };
    }
    // Move the session to a headed Chrome and run `command` there (default: reopen the page it was on).
    // Relaunching reopens every project page of the account at its URL, this one included.
    const toHeaded = async (command: string[] | undefined) => {
      if (recordings.has(sessionKey)) throw new Error('录屏进行中不能切换可见窗口，先 ["record","stop"]');
      await relaunchHeaded(id);
      return inPage(id, session, command ?? ['get', 'url'], signal, false);
    };
    if (args[0] === 'visible')
      return {
        output: `${await toHeaded(args[1] ? ['open', args[1]] : undefined)}\n已切换到可见浏览器窗口；本会话后续命令都在这个窗口执行，用户可在窗口里登录或过验证，登录会保留在该账号的浏览器里。`,
      };
    if (args[0] === 'close') {
      if (!args.includes('--all')) return { output: await closePage(id, session, signal) };
      if (!embedded || chromes.has(keyOf(id)) || starting.has(keyOf(id))) {
        await gateOf(id).write(() => quitChrome(id));
      }
      return { output: '已关闭该账号的浏览器' };
    }
    if (args[0] === 'open') {
      const { output, status } = await withPage(
        id,
        session,
        async run => {
          const output = await run(args);
          const state = JSON.parse(
            JSON.parse(
              await run([
                'eval',
                "JSON.stringify({status:performance.getEntriesByType('navigation')[0]?.responseStatus ?? 0})",
                '--json',
              ]),
            ).data.result,
          ) as { status: number };
          return { output, status: state.status };
        },
        signal,
      );
      if ((status !== 401 && status !== 403) || !chromes.get(keyOf(id))?.headless) return { output };
      return {
        output: `${await toHeaded(args)}\n站点拒绝无界面浏览器（HTTP ${status}），已切换到可见浏览器窗口；本会话后续命令都在这个窗口执行。`,
      };
    }
    if (args[0] !== 'screenshot') return { output: await exec(args, signal) };
    const dir = await mkdtemp(path.join(tmpdir(), 'openkino-shot-'));
    try {
      const file = path.join(dir, 'shot.png');
      const output = await exec([...args, file], signal);
      return { output, screenshot: await readFile(file) };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };
  return {
    run,
    accounts,
    /** Cookies for a download, read live from the built-in browser session (scoped to account or target URLs) or legacy Chrome profile. */
    async downloadState(name: string | undefined, _session: string, file: string, targetUrls?: string[]) {
      if (embedded) {
        // Serialize credential selection and cookie reads with account mutations so a concurrent switch never leaks another account's cookies.
        const cookies = await withAccountStoreLock(async (): Promise<AgentBrowserCookie[] | undefined> => {
          const normalized = await reconcileLegacyMultiActive(listRaw());
          let account: StoredBrowserAccount | undefined;
          if (name !== undefined) {
            account = normalized.find(entry => entry.name === name);
            if (!account) throw new Error(`Browser account not found: ${name}`);
          }
          if (account?.url) {
            const site = normalizeCookieImportTargetUrl(account.url);
            if (!site || !account.lastLoginAt) return [];
            if (account.active === false || account.pendingLogin === true) {
              return readVault(account.id, site) ?? [];
            }
            return embedded.readCookies(site);
          }
          if (targetUrls?.length) {
            const sites = targetUrls
              .map(u => normalizeCookieImportTargetUrl(u))
              .filter((s): s is CookieImportTargetSite => Boolean(s));
            if (!sites.length) return undefined;
            const all = await embedded.readCookies();
            return all.filter(c => sites.some(site => cookieMatchesTargetSite(c.domain, site)));
          }
          return undefined;
        });
        if (!cookies?.length) return undefined;
        await writeFile(
          file,
          JSON.stringify({ cookies: cookies.map(({ expires, ...c }) => (expires > 0 ? { ...c, expires } : c)) }),
          { mode: 0o600 },
        );
        chmodSync(file, 0o600);
        return file;
      }
      const account = select(name);
      if (!chromes.has(keyOf(account?.id)) && !account?.lastLoginAt) return undefined;
      await writeFile(file, JSON.stringify({ cookies: await cookiesOf(account?.id) }), { mode: 0o600 });
      chmodSync(file, 0o600);
      return file;
    },
    async closeAll() {
      await Promise.allSettled(starting.values());
      for (const key of [...chromes.keys()]) {
        const id = key === 'anonymous' ? undefined : key;
        await gateOf(id).write(() => quitChrome(id));
      }
    },
  };
}
