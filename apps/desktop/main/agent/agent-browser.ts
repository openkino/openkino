import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync, readdirSync, readlinkSync, mkdirSync, writeFileSync, chmodSync, rmSync } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { access, mkdir, mkdtemp, readFile, readdir, rm, unlink, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { BrowserAccount, BrowserBatchImportInput, BrowserBatchImportResult, BrowserBatchImportSiteResult, BrowserImportInput, BrowserImportResult, BrowserImportScanInput, BrowserImportScanResult } from "../../../../packages/shared/ipc/types";
import { SUPPORTED_BROWSER_SITES } from "../../../../packages/shared/domain/browser-sites";
import { h264EncoderArgs, mediaRuntimeInfo } from "../media/media";
import { ownLoopback } from "../app/own-loopback";
import { cookieMatchesTargetSite, detectBrowserImportSources, normalizeCookieImportTargetUrl, readBrowserImportCookies, readBrowserImportCookiesBatch, scanBrowserImportSites, type AgentBrowserCookie, type CookieImportTargetSite } from "./browser-cookie-import";

/** Host bridge letting Browser Accounts store and use credentials directly in OpenKino's built-in browser session. */
export interface EmbeddedBrowserCredentials {
  /** Open `url` inside OpenKino's built-in browser tab and show it to the user (replaces external Chrome). */
  openLoginTab: (url: string) => void;
  /** Write imported site cookies into the built-in browser session and reload matching open tabs. */
  importCookies: (cookies: AgentBrowserCookie[], targetSite: CookieImportTargetSite) => Promise<{ imported: number; rejected: number; firstError?: string }>;
  /** Clear one site's cookies from the built-in browser session when its account is removed or switched. */
  clearSiteCookies: (targetSite: CookieImportTargetSite, options?: { reload?: boolean }) => Promise<void>;
  /** Read live cookies from the built-in browser session for `canvas_download_url` (yt-dlp / direct fetch) and vault snapshots. */
  readCookies: (targetSite?: CookieImportTargetSite) => Promise<AgentBrowserCookie[]>;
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
export const browserCommands = ["open", "visible", "read", "snapshot", "click", "dblclick", "type", "fill", "press", "keyboard", "hover", "focus", "check", "uncheck", "select", "upload",
  "scroll", "scrollintoview", "wait", "screenshot", "get", "is", "find", "eval", "set", "back", "forward", "reload", "network", "close", "skills", "install", "accounts", "login", "login_done", "record"] as const;
const blockedFlags = /^--(executable-path|profile|state|auto-connect|cdp|session|namespace|extension|init-script|allow-file-access|args|proxy|headed|provider|ca-cert|restore|session-name|headers|user-agent|enable)\b/;

export type BrowserClick = { timeSec: number; kind: "click"; x: number; y: number };
export type BrowserRunResult = { output: string; screenshot?: Buffer; recordingPath?: string; clicks?: BrowserClick[] };
export type BrowserRunner = (input: { args: string[]; session: string }, signal: AbortSignal) => Promise<BrowserRunResult>;

function accountArgs(input: string[]): { args: string[]; account?: string } {
  for (const arg of input) if (blockedFlags.test(arg)) throw new Error(`canvas_browser 不允许参数 ${arg}`);
  const args = [...input];
  const index = args.indexOf("--account");
  if (index < 0) return { args };
  const account = args[index + 1];
  if (!account?.trim() || account.startsWith("--")) throw new Error("--account 需要账号名称");
  args.splice(index, 2);
  if (args.some(arg => arg.startsWith("--account"))) throw new Error("只能指定一个 --account 名称");
  return { args, account };
}

/** yt-dlp reads Netscape cookies.txt; convert the saved browser state into one. */
export async function writeNetscapeCookies(stateFile: string, output: string): Promise<void> {
  const state = JSON.parse(await readFile(stateFile, "utf8")) as { cookies: { name: string; value: string; domain: string; path: string; expires: number; secure: boolean }[] };
  const lines = state.cookies.map(c => [c.domain, c.domain.startsWith(".") ? "TRUE" : "FALSE", c.path, c.secure ? "TRUE" : "FALSE", String(c.expires > 0 ? Math.floor(c.expires) : 0), c.name, c.value].join("\t"));
  await writeFile(output, ["# Netscape HTTP Cookie File", ...lines, ""].join("\n"), { mode: 0o600 });
}

const MAC_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

export function resolveSystemChrome(
  platform: NodeJS.Platform = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  exists: (target: string) => boolean = existsSync,
): string | undefined {
  if (env.AGENT_BROWSER_EXECUTABLE_PATH) return env.AGENT_BROWSER_EXECUTABLE_PATH;
  if (platform === "win32") {
    const roots = [env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA].filter((value): value is string => Boolean(value));
    const candidates = [
      ...roots.map(root => path.win32.join(root, "Google", "Chrome", "Application", "chrome.exe")),
      ...roots.map(root => path.win32.join(root, "Microsoft", "Edge", "Application", "msedge.exe")),
    ];
    return candidates.find(candidate => exists(candidate)) ?? candidates[0];
  }
  if (platform === "linux") {
    const candidates = ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"];
    return candidates.find(candidate => exists(candidate)) ?? candidates[0];
  }
  return MAC_CHROME;
}

export function resolveAgentBrowserExecutable(): string {
  const override = process.env.OPENKINO_AGENT_BROWSER_PATH;
  if (override) return override;
  const root = process.resourcesPath && !process.defaultApp ? path.join(process.resourcesPath, "agent-browser") : path.resolve(__dirname, "../release/agent-browser");
  const manifestPath = path.join(root, "manifest.json");
  if (!existsSync(manifestPath)) {
    throw new Error(process.platform === "win32"
      ? "当前 Windows 安装包暂未内置网页浏览引擎（agent-browser），暂不支持 canvas_browser。"
      : `未找到网页浏览引擎清单：${manifestPath}`);
  }
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { executable: string };
  return path.join(root, manifest.executable);
}

export function validateBrowserArgs(input: string[]): void {
  const { args } = accountArgs(input);
  const command = args[0];
  if (!browserCommands.includes(command as typeof browserCommands[number])) throw new Error(`canvas_browser 不支持命令 ${command}；可用：${browserCommands.join(" ")}`);
  if (command === "login" && (args.length !== 2 || !/^https?:\/\//i.test(args[1]))) throw new Error("login 需要一个 http/https 网址");
  if (command === "visible" && args.length > 2) throw new Error("visible 只接受一个可选网址");
  if ((command === "open" || command === "login" || command === "visible") && args.slice(1).some(arg => !arg.startsWith("-") && !/^https?:\/\//i.test(arg))) throw new Error("open 只支持 http/https 网址");
  if (command === "upload" && args.slice(2).filter(arg => !arg.startsWith("-")).length < 1) throw new Error("upload 需要选择器和至少一个文件路径");
  if (command === "network" && args[1] !== "requests") throw new Error("network 只支持 requests");
  if (command === "screenshot" && args.slice(1).some(arg => !arg.startsWith("-") && !arg.startsWith("@"))) throw new Error("screenshot 不接受保存路径，截图会直接返回");
  if (command === "set" && args[1] !== "viewport") throw new Error("canvas_browser 只支持 set viewport");
  if (command === "record") {
    if (args[1] === "stop") {
      if (args.length !== 2) throw new Error("record stop 不接受参数");
    } else if (args[1] === "start") {
      for (let index = 2; index < args.length; index++) {
        // These agent-browser flags take a separate value (e.g. --fps 24), which is not a path.
        if (["--viewport", "--fps"].includes(args[index])) { index++; continue; }
        if (/^https?:\/\//i.test(args[index]) || /^--(viewport|fps)=/.test(args[index])) continue;
        if (args[index].startsWith("--")) throw new Error(`record start 只支持 URL、--viewport 和 --fps，不支持 ${args[index]}`);
        throw new Error("record 路径由 OpenKino 决定，不接受路径");
      }
    } else throw new Error("record 只支持 start 或 stop");
  }
}

type Cookie = { name: string; value: string; domain: string; path: string; expires: number; httpOnly: boolean; secure: boolean; sameSite?: string };
type Chrome = { pid: number; port: number; headless: boolean };

/** One CDP command on the browser endpoint (cookies live in the browser, not in a tab). */
async function browserCdp<T>(port: number, method: string, params: object = {}): Promise<T> {
  const { webSocketDebuggerUrl } = await (await fetch(`http://127.0.0.1:${port}/json/version`)).json() as { webSocketDebuggerUrl: string };
  const socket = new WebSocket(webSocketDebuggerUrl);
  try {
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = () => reject(new Error(`无法连接浏览器调试端口 ${port}`)); });
    const reply = await new Promise<{ result?: T; error?: { message: string } }>(resolve => {
      socket.onmessage = event => resolve(JSON.parse(String(event.data)));
      socket.send(JSON.stringify({ id: 1, method, params }));
    });
    if (reply.error) throw new Error(`${method}：${reply.error.message}`);
    return reply.result!;
  } finally { socket.close(); }
}

/** Records one tab through CDP screencast into an mp4 at a fixed frame rate (each tick repeats the latest frame). */
async function startScreencast(port: number, targetId: string, file: string, size: { width: number; height: number }, fps: number) {
  const { ffmpeg } = await mediaRuntimeInfo();
  const encoding = await h264EncoderArgs({ pixFmt: "yuv420p" });
  const socket = new WebSocket(`ws://127.0.0.1:${port}/devtools/page/${targetId}`);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = () => reject(new Error("无法连接录屏标签页")); });
  const encoder = spawn(ffmpeg, ["-y", "-v", "error", "-f", "image2pipe", "-framerate", String(fps), "-c:v", "mjpeg", "-i", "-",
    "-vf", "pad=ceil(iw/2)*2:ceil(ih/2)*2", ...encoding, "-movflags", "+faststart", file], { shell: false, windowsHide: true, stdio: ["pipe", "ignore", "pipe"] });
  let stderr = "", latest: Buffer | undefined, id = 1, firstFrame!: () => void;
  const framed = new Promise<void>(resolve => { firstFrame = resolve; });
  encoder.stderr.on("data", chunk => { stderr = (stderr + String(chunk)).slice(-4000); });
  const exited = new Promise<void>((resolve, reject) => encoder.once("exit", code => code === 0 ? resolve() : reject(new Error(`录屏编码失败：${stderr.trim() || `ffmpeg 退出码 ${code}`}`))));
  const send = (method: string, params: object = {}) => socket.send(JSON.stringify({ id: id++, method, params }));
  socket.onmessage = event => {
    const message = JSON.parse(String(event.data)) as { method?: string; params?: { data: string; sessionId: number } };
    if (message.method !== "Page.screencastFrame") return;
    latest = Buffer.from(message.params!.data, "base64");
    firstFrame();
    send("Page.screencastFrameAck", { sessionId: message.params!.sessionId });
  };
  // A background tab does not paint; bring the session's tab to the front before capturing.
  await fetch(`http://127.0.0.1:${port}/json/activate/${targetId}`);
  send("Page.startScreencast", { format: "jpeg", quality: 90, maxWidth: size.width, maxHeight: size.height });
  // Chrome sends the current picture right away; the recording starts with it.
  await Promise.race([framed, delay(5000).then(() => { throw new Error("录屏标签页 5 秒内没有画面"); })]);
  // Frames follow the wall clock: a late timer tick writes every frame it missed, so video time stays equal to real time
  // (click times are measured on the wall clock).
  const startedAt = Date.now();
  let written = 0;
  const catchUp = () => { for (const due = Math.floor((Date.now() - startedAt) * fps / 1000) + 1; written < due; written++) encoder.stdin.write(latest!); };
  catchUp();
  const timer = setInterval(catchUp, 1000 / fps);
  const stop = async () => {
    clearInterval(timer);
    catchUp();
    send("Page.stopScreencast");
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
    try { return await task(); } finally { if (--this.readers === 0) this.drained?.(); }
  }
  async write<T>(task: () => Promise<T>): Promise<T> {
    while (this.writer) await this.writer;
    let release!: () => void;
    this.writer = new Promise(resolve => { release = resolve; });
    try {
      if (this.readers) await new Promise<void>(resolve => { this.drained = resolve; });
      this.drained = undefined;
      return await task();
    } finally { this.writer = undefined; release(); }
  }
}

const alive = (pid: number) => { if (!Number.isInteger(pid) || pid <= 0) return false; try { process.kill(pid, 0); return true; } catch { return false; } };

/** One namespace per data directory and account; uses the built-in browser when attached, else external Chrome. */
export function createAgentBrowserRunner(dataRoot: string, options: { embeddedBrowser?: EmbeddedBrowserCredentials } = {}) {
  const embedded = options.embeddedBrowser;
  const accountsDir = path.join(dataRoot, "browser-accounts");
  const indexFile = path.join(accountsDir, "index.json");
  const sanitizeAccount = (account: BrowserAccount): BrowserAccount => {
    if (!account.url) return account;
    const clean = normalizeCookieImportTargetUrl(account.url)?.url;
    return clean && clean !== account.url ? { ...account, url: clean } : account;
  };
  const list = (): BrowserAccount[] => existsSync(indexFile) ? (JSON.parse(readFileSync(indexFile, "utf8")) as BrowserAccount[]).map(sanitizeAccount) : [];
  const save = (accounts: BrowserAccount[]) => {
    mkdirSync(accountsDir, { recursive: true, mode: 0o700 });
    writeFileSync(indexFile, JSON.stringify(accounts), { mode: 0o600 });
  };
  const byId = (id: string) => {
    const account = list().find(account => account.id === id);
    if (!account) throw new Error(`浏览器账号不存在：${id}`);
    return account;
  };
  const select = (name?: string) => {
    const accounts = list();
    if (name !== undefined) {
      const account = accounts.find(account => account.name === name);
      if (!account) throw new Error(`浏览器账号不存在：${name}`);
      return account;
    }
    if (accounts.length > 1) throw new Error(`请用 --account 指定浏览器账号：${accounts.map(account => account.name).join("、")}`);
    return accounts[0];
  };
  const validName = (name: string, id?: string) => {
    if (!name.trim()) throw new Error("浏览器账号名称不能为空");
    if (list().some(account => account.name === name && account.id !== id)) throw new Error(`浏览器账号名称已存在：${name}`);
  };
  // Browsing without an account uses its own persistent profile, so a captcha passed there is also remembered.
  const accountDir = (id?: string) => path.join(accountsDir, id ?? "anonymous");
  const profileDir = (id?: string) => path.join(accountDir(id), "chrome-profile");
  const vaultFile = (id: string) => path.join(accountDir(id), "cookies.vault");
  const siteDomainOf = (url?: string) => url ? normalizeCookieImportTargetUrl(url)?.siteDomain : undefined;
  const writeVault = (id: string, siteDomain: string, cookies: AgentBrowserCookie[]) => {
    if (!embedded?.vault) return;
    mkdirSync(accountDir(id), { recursive: true, mode: 0o700 });
    writeFileSync(vaultFile(id), embedded.vault.encrypt(JSON.stringify({ siteDomain, cookies })), { mode: 0o600 });
  };
  const clearVault = (id: string) => {
    rmSync(vaultFile(id), { force: true });
  };
  const readVault = (id: string, expectedSite: CookieImportTargetSite): AgentBrowserCookie[] | null => {
    if (!embedded?.vault || !existsSync(vaultFile(id))) return null;
    const raw = JSON.parse(embedded.vault.decrypt(readFileSync(vaultFile(id)))) as unknown;
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const payload = raw as { siteDomain?: unknown; cookies?: unknown };
    if (payload.siteDomain !== expectedSite.siteDomain || !Array.isArray(payload.cookies)) return null;
    return (payload.cookies as AgentBrowserCookie[]).filter(c => c && typeof c.domain === "string" && cookieMatchesTargetSite(c.domain, expectedSite));
  };
  const setSiteActive = (accountsList: BrowserAccount[], activeId: string, siteDomain: string): BrowserAccount[] =>
    accountsList.map(entry => {
      if (entry.id === activeId) return { ...entry, active: true };
      if (siteDomainOf(entry.url) === siteDomain) return { ...entry, active: false };
      return entry;
    });
  const activeSiblingForSite = (siteDomain: string, excludeId?: string): BrowserAccount | undefined => {
    const siblings = list().filter(entry => entry.id !== excludeId && siteDomainOf(entry.url) === siteDomain);
    return siblings.find(entry => entry.active === true) ?? (siblings.length === 1 && siblings[0].active !== false ? siblings[0] : undefined);
  };
  const snapshotActiveSibling = async (targetSite: CookieImportTargetSite, excludeId?: string): Promise<AgentBrowserCookie[]> => {
    if (!embedded) return [];
    const live = await embedded.readCookies(targetSite);
    const sibling = activeSiblingForSite(targetSite.siteDomain, excludeId);
    if (sibling) writeVault(sibling.id, targetSite.siteDomain, live);
    return live;
  };
  const restoreLiveCookies = async (targetSite: CookieImportTargetSite, previousLive: AgentBrowserCookie[]) => {
    if (!embedded) return;
    await embedded.clearSiteCookies(targetSite, { reload: false });
    if (previousLive.length > 0) await embedded.importCookies(previousLive, targetSite).catch(() => {});
  };
  const uniqueAccountName = (desired: string, existingNames: Set<string>): string => {
    const base = desired.trim() || "Account";
    if (!existingNames.has(base)) return base;
    for (let i = 2; i < 100; i++) {
      const next = `${base} (${i})`;
      if (!existingNames.has(next)) return next;
    }
    return `${base} (${Date.now()})`;
  };
  const normalizeActiveFlags = (accountsList: BrowserAccount[]): BrowserAccount[] => {
    const bySite = new Map<string, BrowserAccount[]>();
    for (const item of accountsList) {
      const domain = siteDomainOf(item.url);
      if (domain) {
        const group = bySite.get(domain) ?? [];
        group.push(item);
        bySite.set(domain, group);
      }
    }
    const inferredActive = new Set<string>();
    for (const group of bySite.values()) {
      if (group.some(item => item.active === true)) continue;
      if (group.length === 1 && group[0].active !== false) inferredActive.add(group[0].id);
    }
    return accountsList.map(item => inferredActive.has(item.id) ? { ...item, active: true } : item);
  };
  const namespace = "ps" + createHash("sha1").update(dataRoot).digest("hex").slice(0, 8);
  const accountNamespace = (id?: string) => id ? `${namespace}-${id}` : namespace;
  // Unix socket paths are capped at 103 bytes, so the socket dir must stay short.
  const socketDir = process.platform === "win32"
    ? path.join(tmpdir(), "openkino-ab")
    : path.join("/tmp", `openkino-ab-${process.getuid?.() ?? 0}`);
  const env = { ...process.env, AGENT_BROWSER_NAMESPACE: namespace, AGENT_BROWSER_SOCKET_DIR: socketDir };
  // Always the user's installed Google Chrome (or Edge on Windows), launched plain (no automation defaults):
  // Chrome for Testing reports Chromium brands and an en-GB locale, which sites' risk control flags.
  const chromeExecutable = () => {
    const executable = resolveSystemChrome();
    if (!executable || !existsSync(executable)) throw new Error(`网页浏览需要 Google Chrome，未找到 ${executable ?? "chrome"}；请先安装 Google Chrome（https://www.google.com/chrome/）`);
    return executable;
  };
  // Headless Chrome announces itself as "HeadlessChrome" in its user agent, and Douyin answers that with its captcha even on
  // a logged-in profile; headless sessions send the reduced user agent a headed Chrome of the same major version sends.
  const headedUserAgent = () => {
    const executable = chromeExecutable();
    if (process.platform === "win32") {
      // On Windows, chrome.exe / msedge.exe is a GUI subsystem binary whose --version writes nothing to stdout;
      // its versioned directory (e.g. 131.0.6778.205) sits directly beside the executable.
      const versionDir = readdirSync(path.dirname(executable)).find(name => /^\d+\.\d+\.\d+\.\d+$/.test(name));
      const major = versionDir?.split(".")[0] ?? "131";
      return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
    }
    const major = /(\d+)\./.exec(execFileSync(executable, ["--version"], { encoding: "utf8", windowsHide: true }))![1];
    return `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
  };
  const recordings = new Map<string, { path: string; startedAt: number; clicks: BrowserClick[]; stop: () => Promise<void> }>();
  const recordingDir = path.join(dataRoot, "browser-recordings");
  const execute = async (args: string[], signal?: AbortSignal, accountId?: string) => {
    await mkdir(socketDir, { recursive: true, mode: 0o700 });
    const executable = resolveAgentBrowserExecutable();
    return new Promise<string>((resolve, reject) => {
      const child = spawn(executable, args, { env: { ...env, AGENT_BROWSER_NAMESPACE: accountNamespace(accountId) }, shell: false, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
      let stdout = "", stderr = "";
      child.stdout.on("data", chunk => { stdout += String(chunk); });
      child.stderr.on("data", chunk => { stderr = (stderr + String(chunk)).slice(-4000); });
      const abort = () => { child.kill("SIGTERM"); reject(new Error("浏览器操作已取消")); };
      signal?.addEventListener("abort", abort, { once: true });
      child.once("error", reject);
      child.once("exit", code => {
        signal?.removeEventListener("abort", abort);
        code === 0 ? resolve(stdout) : reject(new Error((stderr || stdout).trim() || `agent-browser 退出码 ${code}`));
      });
    });
  };
  // close returns before the daemon has exited; a command sent meanwhile reaches the dying daemon and gets no reply.
  const runDirectory = (id?: string) => path.join(socketDir, "namespaces", accountNamespace(id), "run");
  const closed = async (accountId?: string, session?: string) => {
    for (let i = 0; i < 50; i++) {
      const sockets = (await readdir(runDirectory(accountId)).catch(() => [] as string[])).filter(name => name.endsWith(".sock") && (!session || name === `${session}.sock`));
      if (!sockets.length) return;
      await delay(100);
    }
    throw new Error("浏览器会话关闭超时");
  };

  // ---- Chrome per account (the single owner of login state) ----
  const chromes = new Map<string, Chrome>();
  const starting = new Map<string, Promise<Chrome>>();
  // Each project session is its own agent-browser session attached to its own tab's page endpoint, so projects
  // sharing an account never steal each other's page or snapshot refs. Key: `${account}/${session}`.
  const pages = new Map<string, { targetId: string }>();
  // Pages to reopen after the account's Chrome was relaunched (switch to a visible window).
  const reopen = new Map<string, string>();
  const keyOf = (id?: string) => id ?? "anonymous";
  const gates = new Map<string, Gate>();
  const gateOf = (id?: string) => gates.get(keyOf(id)) ?? gates.set(keyOf(id), new Gate()).get(keyOf(id))!;
  // Commands of one project session run one at a time (a recorded click measures only its own command).
  const queues = new Map<string, Promise<unknown>>();
  const serialized = <T>(key: string, task: () => Promise<T>): Promise<T> => {
    const result = (queues.get(key) ?? Promise.resolve()).then(task, task);
    queues.set(key, result.catch(() => undefined));
    return result;
  };
  // Chrome writes its pid into the profile lock (a symlink "<host>-<pid>") on POSIX; Windows uses a lock file, not a symlink.
  const lockPid = (profile: string) => process.platform === "win32"
    ? NaN
    : Number(readlinkSync(path.join(profile, "SingletonLock")).split("-").pop());
  const versionOf = (port: number) => fetch(`http://127.0.0.1:${port}/json/version`).then(response => response.json() as Promise<{ "User-Agent": string }>);
  const launch = async (accountId: string | undefined, headless: boolean): Promise<Chrome> => {
    const executable = chromeExecutable();
    const profile = profileDir(accountId);
    await mkdir(profile, { recursive: true, mode: 0o700 });
    const portFile = path.join(profile, "DevToolsActivePort");
    // Daemons left by an earlier OpenKino run point at tabs this run does not know.
    await execute(["close", "--all"], undefined, accountId); await closed(accountId);
    // Crash recovery: a Chrome left running on this profile by an earlier OpenKino run is adopted, not duplicated.
    if (existsSync(portFile)) {
      const port = Number((await readFile(portFile, "utf8")).split("\n")[0]);
      const version = await versionOf(port).catch(() => undefined);
      // Headless Chrome reports a rewritten user agent, so the mode is read from its command line.
      if (version) {
        const pid = lockPid(profile);
        const detectedHeadless = process.platform === "darwin"
          ? execFileSync("ps", ["-o", "args=", "-p", String(pid)], { encoding: "utf8" }).includes("--headless")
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
    const child = spawn(executable, [`--user-data-dir=${profile}`, "--remote-debugging-port=0", "--no-first-run", "--no-default-browser-check", "--use-mock-keychain", "--restore-last-session",
      "--disable-blink-features=AutomationControlled", "--lang=en-US", "--accept-lang=en-US,en", "--window-size=1440,900", ...(headless ? ["--headless=new", `--user-agent=${headedUserAgent()}`] : []), "about:blank"],
      { shell: false, stdio: "ignore", detached: true, windowsHide: headless });
    child.unref();
    for (let i = 0; i < 150 && !existsSync(portFile); i++) await delay(100);
    if (!existsSync(portFile)) throw new Error(`Google Chrome 未能启动（配置目录 ${profile}）`);
    const port = Number((await readFile(portFile, "utf8")).split("\n")[0]);
    ownLoopback(`http://127.0.0.1:${port}`);
    return { pid: child.pid!, port, headless };
  };
  const ensureChrome = (accountId: string | undefined, headless = true): Promise<Chrome> => {
    const key = keyOf(accountId);
    const known = chromes.get(key);
    if (known) return Promise.resolve(known);
    if (!starting.has(key)) starting.set(key, launch(accountId, headless).then(chrome => { chromes.set(key, chrome); return chrome; }).finally(() => starting.delete(key)));
    return starting.get(key)!;
  };
  const projectsOf = (key: string) => [...pages.keys()].filter(page => page.startsWith(`${key}/`));
  // Quit through CDP Browser.close, the graceful path that flushes cookies and storage to the profile
  // (SIGTERM on macOS does not), then wait for the process to go. Callers hold the account's gate exclusively.
  const quitChrome = async (accountId: string | undefined) => {
    const key = keyOf(accountId);
    await starting.get(key)?.catch(() => undefined);
    const chrome = chromes.get(key);
    await execute(["close", "--all"], undefined, accountId); await closed(accountId);
    for (const page of projectsOf(key)) pages.delete(page);
    if (!chrome) return;
    chromes.delete(key);
    await browserCdp(chrome.port, "Browser.close");
    if (Number.isInteger(chrome.pid) && chrome.pid > 0) {
      for (let i = 0; i < 100 && alive(chrome.pid); i++) await delay(100);
      if (alive(chrome.pid)) throw new Error(`Google Chrome 进程 ${chrome.pid} 未退出`);
    } else {
      for (let i = 0; i < 50 && await versionOf(chrome.port).catch(() => undefined); i++) await delay(100);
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
      const target = await (await fetch(`http://127.0.0.1:${chrome.port}/json/new?about:blank`, { method: "PUT" })).json() as { id: string };
      // A relaunched visible Chrome restores the last session's window size (500x375 was seen), overriding --window-size.
      if (!chrome.headless) {
        const { windowId } = await browserCdp<{ windowId: number }>(chrome.port, "Browser.getWindowForTarget", { targetId: target.id });
        await browserCdp(chrome.port, "Browser.setWindowBounds", { windowId, bounds: { windowState: "normal", width: 1440, height: 900 } });
      }
      // agent-browser ignores the page in a page-level CDP URL and drives whichever tab it picks, so the session attaches to
      // the browser and pins its own tab by CDP target id (it then never follows tabs other projects open).
      await execute(["--session", session, "--cdp", String(chrome.port), "--pin-tab", "tab", target.id], signal, accountId);
      // Attaching opens a spare about:blank tab; the Chrome holds only project pages.
      const bound = new Set([target.id, ...[...pages.values()].map(entry => entry.targetId)]);
      const targets = await (await fetch(`http://127.0.0.1:${chrome.port}/json/list`)).json() as { id: string; type: string }[];
      for (const spare of targets.filter(entry => entry.type === "page" && !bound.has(entry.id))) await fetch(`http://127.0.0.1:${chrome.port}/json/close/${spare.id}`);
      const url = reopen.get(key);
      if (url) await execute(["--session", session, "open", url], signal, accountId);
      reopen.delete(key);
      // Published only once bound, so a failed attach is retried by the next command instead of reusing an unbound page.
      const page = { targetId: target.id };
      pages.set(key, page);
      return page;
    });
  };
  // Runs `body` as one entry of the session's queue: commands that belong together (navigate, then read its status)
  // cannot be split by a concurrent close of the same session.
  const withPage = <T>(accountId: string | undefined, session: string, body: (run: (args: string[]) => Promise<string>) => Promise<T>, signal?: AbortSignal, headless?: boolean) =>
    gateOf(accountId).read(() => serialized(`${keyOf(accountId)}/${session}`, async () => {
      await pageFor(accountId, session, headless, signal);
      return body(args => execute(["--session", session, ...args], signal, accountId));
    }));
  const inPage = (accountId: string | undefined, session: string, args: string[], signal?: AbortSignal, headless?: boolean) =>
    withPage(accountId, session, run => run(args), signal, headless);
  // Queued behind the session's running command, like every other command of the session.
  const closePage = (accountId: string | undefined, session: string, signal?: AbortSignal) =>
    gateOf(accountId).read(() => serialized(`${keyOf(accountId)}/${session}`, async () => {
      const key = `${keyOf(accountId)}/${session}`;
      const page = pages.get(key);
      pages.delete(key);
      reopen.delete(key);
      if (!page) return "";
      await execute(["--session", session, "close"], signal, accountId); await closed(accountId, session);
      await fetch(`http://127.0.0.1:${chromes.get(keyOf(accountId))!.port}/json/close/${page.targetId}`);
      return "已关闭本会话的页面";
    }));
  // Headed is a property of the account's Chrome: switching relaunches it on the same profile (login state stays).
  // Every project page of the account reopens at its current URL on its next command (history and form input do not).
  const relaunchHeaded = (accountId: string | undefined) => gateOf(accountId).write(async () => {
    const key = keyOf(accountId);
    if (chromes.get(key)?.headless === false) return;
    const recording = [...recordings.keys()].find(entry => entry.startsWith(`${key}:`));
    if (recording) throw new Error(`录屏进行中不能切换可见窗口（会话 ${recording.slice(key.length + 1)}），先 ["record","stop"]`);
    const chrome = chromes.get(key);
    if (chrome) {
      const targets = await (await fetch(`http://127.0.0.1:${chrome.port}/json/list`)).json() as { id: string; url: string }[];
      for (const page of projectsOf(key)) {
        const url = targets.find(target => target.id === pages.get(page)!.targetId)?.url;
        if (url && /^https?:\/\//i.test(url)) reopen.set(page, url);
      }
    }
    await quitChrome(accountId);
    await ensureChrome(accountId, false);
  });
  const cookiesOf = async (accountId: string | undefined) => (await browserCdp<{ cookies: Cookie[] }>((await ensureChrome(accountId)).port, "Storage.getCookies")).cookies;

  const openLogin = async (account: BrowserAccount, signal?: AbortSignal) => {
    if (!account.url) throw new Error(`浏览器账号 ${account.name} 是从浏览器导入的，没有登录网址；请重新导入`);
    if (embedded) {
      embedded.openLoginTab(account.url);
      return account;
    }
    if (chromes.get(account.id)?.headless) await relaunchHeaded(account.id);
    await inPage(account.id, "login", ["open", account.url], signal, false);
    return account;
  };
  const saveNew = (account: BrowserAccount) => { validName(account.name); save([...list(), account]); return account; };
  const createAccount = (name: string, url: string) => {
    const site = normalizeCookieImportTargetUrl(url);
    if (!site) throw new Error("Please enter a valid http/https website URL.");
    return saveNew({ id: randomUUID(), name, url: site.url, lastLoginAt: null });
  };
  const markLoggedIn = (account: BrowserAccount) => {
    const updated = { ...account, lastLoginAt: new Date().toISOString() };
    save(list().map(entry => entry.id === account.id ? updated : entry));
    return updated;
  };
  const accounts = {
    async list() { return normalizeActiveFlags(list()); },
    importSources: detectBrowserImportSources,
    async scanImportSources(input: BrowserImportScanInput): Promise<BrowserImportScanResult> {
      const targetPairs = SUPPORTED_BROWSER_SITES.map(site => ({
        site,
        target: normalizeCookieImportTargetUrl(site.url)!,
      }));
      const scanned = scanBrowserImportSites({
        browser: input.browser,
        profileDirectory: input.profileDirectory,
        targetSites: targetPairs.map(item => item.target),
      });
      const countByDomain = new Map(scanned.map(item => [item.siteDomain, item.cookieCount]));
      return {
        sites: targetPairs.map(({ site, target }) => ({
          siteId: site.id,
          siteDomain: target.siteDomain,
          cookieCount: countByDomain.get(target.siteDomain) ?? 0,
        })),
      };
    },
    // Only cookies matching the target site's domain are decrypted and imported into OpenKino's
    // built-in browser session (or isolated profile when headless-only), preventing unrelated personal cookies from being copied.
    async importCookies(input: BrowserImportInput): Promise<BrowserImportResult> {
      const existing = "accountId" in input ? byId(input.accountId) : undefined;
      let newName: string | undefined;
      if (!("accountId" in input)) { validName(input.name); newName = input.name; }
      const rawUrl = existing?.url ?? input.url ?? "";
      const targetSite = normalizeCookieImportTargetUrl(rawUrl);
      if (!targetSite) {
        throw new Error("Please enter a valid website URL (for example, https://example.com) so only that site's cookies are copied.");
      }
      const result = await readBrowserImportCookies({ browser: input.browser, profileDirectory: input.profileDirectory, targetSite });
      if (embedded) {
        const previousLive = await snapshotActiveSibling(targetSite, existing?.id);
        await embedded.clearSiteCookies(targetSite, { reload: false });
        const written = await embedded.importCookies(result.cookies, targetSite);
        if (written.imported === 0) {
          await restoreLiveCookies(targetSite, previousLive);
          throw new Error(written.firstError ? `Failed to import cookies into the built-in browser: ${written.firstError}` : `No cookies for ${targetSite.siteDomain} were accepted by the built-in browser.`);
        }
        const now = new Date().toISOString();
        const accountId = existing?.id ?? randomUUID();
        const savedAccount: BrowserAccount = existing
          ? { ...existing, url: existing.url ?? targetSite.url, lastLoginAt: now, active: true }
          : { id: accountId, name: newName!, url: targetSite.url, lastLoginAt: now, active: true };
        writeVault(accountId, targetSite.siteDomain, result.cookies);
        const updatedList = existing
          ? list().map(entry => entry.id === existing.id ? savedAccount : entry)
          : [...list(), savedAccount];
        save(setSiteActive(updatedList, accountId, targetSite.siteDomain));
        return { account: savedAccount, imported: written.imported, skipped: result.skipped + written.rejected, undecryptable: result.undecryptable };
      }
      const account = existing
        ? (existing.url ? existing : { ...existing, url: targetSite.url })
        : saveNew({ id: randomUUID(), name: newName!, url: targetSite.url, lastLoginAt: null });
      const cookies = result.cookies.map(({ expires, ...cookie }) => expires > 0 ? { ...cookie, expires } : cookie);
      await browserCdp((await ensureChrome(account.id)).port, "Storage.setCookies", { cookies });
      return { account: markLoggedIn(account), imported: result.cookies.length, skipped: result.skipped, undecryptable: result.undecryptable };
    },
    /** Batch-import multiple user-checked sites from one browser profile with a single Keychain read. */
    async importBatch(input: BrowserBatchImportInput): Promise<BrowserBatchImportResult> {
      if (!Array.isArray(input.sites) || input.sites.length === 0) {
        throw new Error("Please select at least one website to import.");
      }
      const seenDomains = new Set<string>();
      const targets: { targetSite: CookieImportTargetSite; name: string }[] = [];
      for (const item of input.sites.slice(0, 30)) {
        const targetSite = normalizeCookieImportTargetUrl(item.url);
        if (!targetSite || seenDomains.has(targetSite.siteDomain)) continue;
        seenDomains.add(targetSite.siteDomain);
        targets.push({ targetSite, name: item.name.trim() || targetSite.siteDomain });
      }
      if (!targets.length) throw new Error("Please select at least one valid http/https website URL.");
      const batches = await readBrowserImportCookiesBatch({
        browser: input.browser,
        profileDirectory: input.profileDirectory,
        targetSites: targets.map(t => t.targetSite),
      });
      const results: BrowserBatchImportSiteResult[] = [];
      for (let i = 0; i < targets.length; i++) {
        const { targetSite, name } = targets[i];
        const batch = batches[i];
        if (!batch.cookies.length) {
          results.push({
            url: targetSite.url,
            siteDomain: targetSite.siteDomain,
            imported: 0,
            skipped: batch.skipped,
            undecryptable: batch.undecryptable,
            error: `No active decryptable cookies found for ${targetSite.siteDomain}.`,
          });
          continue;
        }
        try {
          const current = list();
          const existingNames = new Set(current.map(entry => entry.name));
          const finalName = uniqueAccountName(name, existingNames);
          if (embedded) {
            const previousLive = await snapshotActiveSibling(targetSite);
            await embedded.clearSiteCookies(targetSite, { reload: false });
            const written = await embedded.importCookies(batch.cookies, targetSite);
            if (written.imported === 0) {
              await restoreLiveCookies(targetSite, previousLive);
              results.push({
                url: targetSite.url,
                siteDomain: targetSite.siteDomain,
                imported: 0,
                skipped: batch.skipped + written.rejected,
                undecryptable: batch.undecryptable,
                error: written.firstError ?? `No cookies for ${targetSite.siteDomain} were accepted.`,
              });
              continue;
            }
            const now = new Date().toISOString();
            const accountId = randomUUID();
            const savedAccount: BrowserAccount = { id: accountId, name: finalName, url: targetSite.url, lastLoginAt: now, active: true };
            writeVault(accountId, targetSite.siteDomain, batch.cookies);
            save(setSiteActive([...current, savedAccount], accountId, targetSite.siteDomain));
            results.push({
              url: targetSite.url,
              siteDomain: targetSite.siteDomain,
              account: savedAccount,
              imported: written.imported,
              skipped: batch.skipped + written.rejected,
              undecryptable: batch.undecryptable,
            });
          } else {
            const account = saveNew({ id: randomUUID(), name: finalName, url: targetSite.url, lastLoginAt: null });
            const cookies = batch.cookies.map(({ expires, ...cookie }) => expires > 0 ? { ...cookie, expires } : cookie);
            await browserCdp((await ensureChrome(account.id)).port, "Storage.setCookies", { cookies });
            results.push({
              url: targetSite.url,
              siteDomain: targetSite.siteDomain,
              account: markLoggedIn(account),
              imported: batch.cookies.length,
              skipped: batch.skipped,
              undecryptable: batch.undecryptable,
            });
          }
        } catch (error) {
          results.push({
            url: targetSite.url,
            siteDomain: targetSite.siteDomain,
            imported: 0,
            skipped: batch.skipped,
            undecryptable: batch.undecryptable,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
      return { results, accounts: normalizeActiveFlags(list()) };
    },
    async add(name: string, url: string) {
      if (embedded) {
        validName(name);
        const site = normalizeCookieImportTargetUrl(url);
        if (!site) throw new Error("Please enter a valid http/https website URL.");
        const sibling = activeSiblingForSite(site.siteDomain);
        const previousLive = await snapshotActiveSibling(site);
        if (sibling) await embedded.clearSiteCookies(site, { reload: false });
        try {
          embedded.openLoginTab(site.url);
        } catch (error) {
          if (sibling) await restoreLiveCookies(site, previousLive);
          throw error;
        }
        const created: BrowserAccount = { id: randomUUID(), name, url: site.url, lastLoginAt: null, active: true };
        save(setSiteActive([...list(), created], created.id, site.siteDomain));
        return created;
      }
      chromeExecutable();
      return openLogin(createAccount(name, url));
    },
    // The login already lives in the built-in browser session (or profile); finishing snapshots it and records the timestamp.
    async finishLogin(id: string) {
      const normalized = normalizeActiveFlags(list());
      const account = normalized.find(entry => entry.id === id) ?? byId(id);
      if (embedded && account.url) {
        const site = normalizeCookieImportTargetUrl(account.url);
        if (site) {
          if (account.active !== true) {
            throw new Error(`"${account.name}" is no longer the active sign-in tab for ${site.siteDomain}; click "Sign in again" before confirming.`);
          }
          const live = await embedded.readCookies(site);
          writeVault(account.id, site.siteDomain, live);
          const updated: BrowserAccount = { ...account, lastLoginAt: new Date().toISOString(), active: true };
          save(setSiteActive(list().map(entry => entry.id === account.id ? updated : entry), account.id, site.siteDomain));
          return updated;
        }
      }
      if (!embedded) await closePage(id, "login");
      return markLoggedIn(account);
    },
    async relogin(id: string) {
      const account = byId(id);
      if (embedded && account.url) {
        const site = normalizeCookieImportTargetUrl(account.url);
        if (site) {
          const sibling = activeSiblingForSite(site.siteDomain, account.id);
          const previousLive = sibling ? await snapshotActiveSibling(site, account.id) : [];
          if (sibling) await embedded.clearSiteCookies(site, { reload: false });
          try {
            embedded.openLoginTab(site.url);
          } catch (error) {
            if (sibling) await restoreLiveCookies(site, previousLive);
            throw error;
          }
          save(setSiteActive(list(), account.id, site.siteDomain));
          return account;
        }
      }
      return openLogin(account);
    },
    /** Switch the built-in browser session for this account's website to this saved account's encrypted cookie snapshot. */
    async activate(id: string): Promise<BrowserAccount[]> {
      const normalized = normalizeActiveFlags(list());
      const account = normalized.find(entry => entry.id === id) ?? byId(id);
      if (!embedded) return normalized;
      const site = account.url ? normalizeCookieImportTargetUrl(account.url) : null;
      if (!site) throw new Error(`Account "${account.name}" has no saved website URL.`);
      if (account.active === true) return normalized;
      const savedCookies = readVault(account.id, site);
      if (!savedCookies?.length) {
        throw new Error(`No saved sign-in snapshot for "${account.name}" yet; click "Sign in again" or re-import from Chrome.`);
      }
      const previousLive = await snapshotActiveSibling(site, account.id);
      await embedded.clearSiteCookies(site, { reload: false });
      const written = await embedded.importCookies(savedCookies, site);
      if (written.imported === 0) {
        await restoreLiveCookies(site, previousLive);
        throw new Error(written.firstError ?? `Could not restore sign-in cookies for "${account.name}".`);
      }
      save(setSiteActive(list(), account.id, site.siteDomain));
      return normalizeActiveFlags(list());
    },
    async openUrl(url: string) {
      const site = normalizeCookieImportTargetUrl(url);
      if (!site) throw new Error("Please provide a valid http/https website URL.");
      if (!embedded) throw new Error("Built-in browser is not available.");
      embedded.openLoginTab(site.url);
    },
    async rename(id: string, name: string) {
      const account = byId(id);
      validName(name, id);
      const updated = { ...account, name };
      save(list().map(account => account.id === id ? updated : account));
      return updated;
    },
    async remove(id: string) {
      const account = byId(id);
      const remaining = list().filter(entry => entry.id !== id);
      if (embedded && account.url) {
        const targetSite = normalizeCookieImportTargetUrl(account.url);
        const wasActive = account.active === true || (account.active !== false && !remaining.some(entry => siteDomainOf(entry.url) === targetSite?.siteDomain && entry.active === true));
        if (targetSite && wasActive) await embedded.clearSiteCookies(targetSite);
      }
      if (!embedded || chromes.has(keyOf(id)) || starting.has(keyOf(id))) {
        await gateOf(id).write(() => quitChrome(id));
      }
      await rm(accountDir(id), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
      save(remaining);
    },
  };
  const run: BrowserRunner = async ({ args: input, session }, signal) => {
      validateBrowserArgs(input);
      const { args, account: name } = accountArgs(input);
      if (args[0] === "accounts") return { output: JSON.stringify(await accounts.list()) };
      if (args[0] === "login") {
        if (!embedded) chromeExecutable();
        const site = normalizeCookieImportTargetUrl(args[1] ?? "");
        if (!site) throw new Error("Please enter a valid http/https website URL.");
        const existing = name === undefined ? select() : list().find(account => account.name === name);
        if (existing) {
          if (siteDomainOf(existing.url) !== site.siteDomain) clearVault(existing.id);
          const updated = { ...existing, url: site.url };
          save(list().map(account => account.id === existing.id ? updated : account));
          await accounts.relogin(existing.id);
        }
        else {
          if (name === undefined) throw new Error("login 需要 --account 名称");
          await accounts.add(name, site.url);
        }
        return { output: embedded
          ? `Opened ${site.url} in OpenKino's built-in browser; once the user signs in, call ["login_done","--account",${JSON.stringify(name ?? existing!.name)}] to record the sign-in.`
          : `已打开可见登录窗口；用户完成后调用 ["login_done","--account",${JSON.stringify(name ?? existing!.name)}] 记录登录。` };
      }
      const account = select(name);
      if (args[0] === "login_done") {
        if (!account) throw new Error("没有可保存的浏览器账号");
        await accounts.finishLogin(account.id);
        return { output: `浏览器账号 ${account.name} 登录状态已保存。` };
      }
      const id = account?.id;
      const exec = (args: string[], signal?: AbortSignal) => inPage(id, session, args, signal);
      const sessionKey = `${keyOf(id)}:${session}`;
      if (args[0] === "skills" || args[0] === "install") return { output: await execute(args, signal, id) };
      if (args[0] === "record") {
        if (args[1] === "start") {
          await mkdir(recordingDir, { recursive: true });
          const file = path.join(recordingDir, `${session}-${randomUUID()}.mp4`);
          const viewportIndex = args.findIndex(arg => arg === "--viewport");
          const viewport = args.find(arg => arg.startsWith("--viewport="))?.slice("--viewport=".length) ?? (viewportIndex >= 0 ? args[viewportIndex + 1] : undefined);
          const fpsIndex = args.findIndex(arg => arg === "--fps");
          const fps = Number(args.find(arg => arg.startsWith("--fps="))?.slice("--fps=".length) ?? (fpsIndex >= 0 ? args[fpsIndex + 1] : 30));
          const [width, height] = (viewport ?? "1920x1080").split("x").map(Number) as [number, number];
          const url = args.slice(2).find(arg => /^https?:\/\//i.test(arg));
          const output = await exec(["set", "viewport", String(width), String(height)], signal);
          if (url) await exec(["open", url], signal);
          const { startedAt, stop } = await startScreencast(chromes.get(keyOf(id))!.port, pages.get(`${keyOf(id)}/${session}`)!.targetId, file, { width, height }, fps);
          recordings.set(sessionKey, { path: file, startedAt, clicks: [], stop });
          return { output };
        }
        const recording = recordings.get(sessionKey)!;
        await recording.stop();
        recordings.delete(sessionKey);
        const output = `录屏已保存：${recording.path}`;
        const { ffprobe } = await mediaRuntimeInfo();
        const probe = JSON.parse(execFileSync(ffprobe, ["-v", "error", "-select_streams", "v:0", "-read_intervals", "%+#1", "-show_entries", "frame=best_effort_timestamp_time", "-of", "json", recording.path], { encoding: "utf8", windowsHide: true })) as { frames: { best_effort_timestamp_time: string }[] };
        const firstFrameOffset = Number(probe.frames[0].best_effort_timestamp_time);
        return { output, recordingPath: recording.path, clicks: recording.clicks.map(click => ({ ...click, timeSec: Math.max(0, click.timeSec - firstFrameOffset) })) };
      }
      const recording = recordings.get(sessionKey);
      if (recording && (args[0] === "click" || args[0] === "dblclick")) {
        const target = args[1];
        await exec(["scrollintoview", target], signal);
        const box = JSON.parse(await exec(["get", "box", target, "--json"], signal)) as { data: { x: number; y: number; width: number; height: number } };
        const viewport = JSON.parse(await exec(["eval", "JSON.stringify({width:innerWidth,height:innerHeight})", "--json"], signal)) as { data: { result: string } };
        const dimensions = JSON.parse(viewport.data.result) as { width: number; height: number };
        const point = box.data;
        const click = { kind: "click" as const, x: (point.x + point.width / 2) / dimensions.width, y: (point.y + point.height / 2) / dimensions.height };
        // Timed inside the session's queue, around the click command alone.
        const { output, timeSec } = await withPage(id, session, async run => {
          const timeBefore = Date.now();
          const output = await run(args);
          return { output, timeSec: ((timeBefore + Date.now()) / 2 - recording.startedAt) / 1000 };
        }, signal);
        recording.clicks.push({ ...click, timeSec });
        return { output };
      }
      // Move the session to a headed Chrome and run `command` there (default: reopen the page it was on).
      // Relaunching reopens every project page of the account at its URL, this one included.
      const toHeaded = async (command: string[] | undefined) => {
        if (recordings.has(sessionKey)) throw new Error("录屏进行中不能切换可见窗口，先 [\"record\",\"stop\"]");
        await relaunchHeaded(id);
        return inPage(id, session, command ?? ["get", "url"], signal, false);
      };
      if (args[0] === "visible") return { output: `${await toHeaded(args[1] ? ["open", args[1]] : undefined)}\n已切换到可见浏览器窗口；本会话后续命令都在这个窗口执行，用户可在窗口里登录或过验证，登录会保留在该账号的浏览器里。` };
      if (args[0] === "close") {
        if (!args.includes("--all")) return { output: await closePage(id, session, signal) };
        if (!embedded || chromes.has(keyOf(id)) || starting.has(keyOf(id))) {
        await gateOf(id).write(() => quitChrome(id));
      }
        return { output: "已关闭该账号的浏览器" };
      }
      if (args[0] === "open") {
        const { output, status } = await withPage(id, session, async run => {
          const output = await run(args);
          const state = JSON.parse(JSON.parse(await run(["eval", "JSON.stringify({status:performance.getEntriesByType('navigation')[0]?.responseStatus ?? 0})", "--json"])).data.result) as { status: number };
          return { output, status: state.status };
        }, signal);
        if ((status !== 401 && status !== 403) || !chromes.get(keyOf(id))?.headless) return { output };
        return { output: `${await toHeaded(args)}\n站点拒绝无界面浏览器（HTTP ${status}），已切换到可见浏览器窗口；本会话后续命令都在这个窗口执行。` };
      }
      if (args[0] !== "screenshot") return { output: await exec(args, signal) };
      const dir = await mkdtemp(path.join(tmpdir(), "openkino-shot-"));
      try {
        const file = path.join(dir, "shot.png");
        const output = await exec([...args, file], signal);
        return { output, screenshot: await readFile(file) };
      } finally { await rm(dir, { recursive: true, force: true }); }
    };
  return {
    run,
    accounts,
    /** Cookies for a download, read live from the built-in browser session (scoped to account or target URLs) or legacy Chrome profile. */
    async downloadState(name: string | undefined, _session: string, file: string, targetUrls?: string[]) {
      if (embedded) {
        const account = name ? select(name) : undefined;
        let cookies: AgentBrowserCookie[];
        if (account?.url) {
          const site = normalizeCookieImportTargetUrl(account.url);
          if (account.active === false) {
            cookies = site ? (readVault(account.id, site) ?? []) : [];
          } else {
            cookies = site ? await embedded.readCookies(site) : [];
          }
        } else if (targetUrls?.length) {
          const sites = targetUrls.map(u => normalizeCookieImportTargetUrl(u)).filter((s): s is CookieImportTargetSite => Boolean(s));
          if (!sites.length) return undefined;
          const all = await embedded.readCookies();
          cookies = all.filter(c => sites.some(site => cookieMatchesTargetSite(c.domain, site)));
        } else {
          return undefined;
        }
        if (!cookies.length) return undefined;
        await writeFile(file, JSON.stringify({ cookies: cookies.map(({ expires, ...c }) => expires > 0 ? { ...c, expires } : c) }), { mode: 0o600 });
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
      for (const key of [...chromes.keys()]) { const id = key === "anonymous" ? undefined : key; await gateOf(id).write(() => quitChrome(id)); }
    },
  };
}
