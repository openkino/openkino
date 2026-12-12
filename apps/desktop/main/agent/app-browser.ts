/**
 * The built-in browser: web tabs, each a sandboxed WebContentsView, shown inside the project workspace of the window
 * that shows their project. Adapted from MIT-licensed upstream code (see NOTICE.md, built-in browser) and fitted to
 * OpenKino's windows: each window says where its browser page area is (`place`); a project's front tab moves there.
 *
 * A web page is never trusted (the rules are app-browser-policy.ts):
 *   · one session for the whole app (`BROWSER_PARTITION`), apart from the app's own pages: logins persist and are
 *     shared by every project's tabs, and the person can import their own browser's login into it;
 *   · no preload, no IPC, no Node; no way to the app's loopback servers, nor from a web page to this computer's network;
 *   · permissions refused unless the person allows them in a system dialog, site by site;
 *   · a bad certificate is refused; no client certificate is offered;
 *   · windows a page opens become tabs, a few at a time; other apps' links are opened only after asking;
 *   · media downloads become canvas nodes that keep their source address; other files go to Downloads, marked as
 *     from the web; a file that can run is flagged before it is kept;
 *   · every confirmation dialog fails closed (deny/cancel at index 0, defaultId=0, cancelId=0; allow requires explicit response === 1).
 *
 * Tabs belong to a project. A tab an Agent drives says so (`drivenBy`); the person can take it over (`takeOver`).
 */
import { BrowserWindow, Menu, WebContentsView, app, clipboard, dialog, session, shell, systemPreferences, type DownloadItem, type Session, type WebContents } from "electron";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { lookup as dnsLookup } from "node:dns/promises";
import { existsSync, mkdirSync, readFileSync, writeFile, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AppBrowserBounds, AppBrowserDownload, AppBrowserState } from "../../../../packages/shared/ipc/app-browser";
import type { DesktopLocale } from "../../../../packages/shared/ipc/desktop-language";
import type { HeldForm } from "./app-browser-drive";
import { downloadName, isLocalHost, navigation, permission, permissionKeys, plainUserAgent, popupGate, readAnswers, readSavedTabs, request, riskyDownload, safeFaviconMime, safeFaviconUrls, shownAddress, siteOf, sniffRasterFaviconMime, typedAddress, type SavedProjectTabs } from "./app-browser-policy";

export const BROWSER_PARTITION = "persist:openkino-browser";
const MOST_TABS = 12;
const FAVICON_MAX_BYTES = 65_536;
const FAVICON_MAX_REDIRECTS = 3;
const DOWNLOADS_KEPT = 8;
const DRIVEN_MS = 12_000;
const FIRST_BOUNDS = { x: 0, y: 0, width: 1280, height: 800 };
const MEDIA = /\.(png|jpe?g|webp|gif|avif|svg|heic|heif|mp4|mov|webm|mkv|m4v|mp3|wav|m4a|aac|ogg|flac)$/i;
const mac = process.platform === "darwin";

const COPY = {
  en: {
    ask: {
      camera: "Allow {host} to use your camera?",
      microphone: "Allow {host} to use your microphone?",
      "camera+microphone": "Allow {host} to use your camera and microphone?",
      notifications: "Allow {host} to show notifications?",
      "clipboard-read": "Allow {host} to read what you copied?",
    } as Record<string, string>,
    allow: "Allow", deny: "Don't allow", remember: "Remember my choice for this site",
    outside: "Open this link in another app?", open: "Open", cancel: "Cancel",
    risky: '"{name}" can run code on this computer', riskyDetail: "Only keep it if you trust {host}.", keep: "Keep", discard: "Don't download",
    send: "{agent} wants to submit a form on {host}", sendTo: "Destination: {address}", sendButton: "Button: {button}", sendFields: "Fields to submit:", sendYes: "Submit", sendNo: "Don't submit", agent: "Agent",
    menu: { back: "Back", forward: "Forward", reload: "Reload", openLink: "Open link in new tab", copyLink: "Copy link", copyImage: "Copy image address", saveImage: "Save image to canvas", cut: "Cut", copy: "Copy", paste: "Paste" },
  },
  "zh-CN": {
    ask: {
      camera: "允许 {host} 使用摄像头吗？",
      microphone: "允许 {host} 使用麦克风吗？",
      "camera+microphone": "允许 {host} 使用摄像头和麦克风吗？",
      notifications: "允许 {host} 显示通知吗？",
      "clipboard-read": "允许 {host} 读取你复制的内容吗？",
    } as Record<string, string>,
    allow: "允许", deny: "不允许", remember: "对这个网站记住我的选择",
    outside: "用其他应用打开这个链接吗？", open: "打开", cancel: "取消",
    risky: "「{name}」能在这台电脑上运行程序", riskyDetail: "只有信任 {host} 时才保留它。", keep: "保留", discard: "不下载",
    send: "{agent} 想在 {host} 上提交一个表单", sendTo: "提交到：{address}", sendButton: "按钮：{button}", sendFields: "要提交的内容：", sendYes: "提交", sendNo: "不提交", agent: "Agent",
    menu: { back: "后退", forward: "前进", reload: "重新加载", openLink: "在新标签页中打开链接", copyLink: "复制链接", copyImage: "复制图片地址", saveImage: "把图片存到画布", cut: "剪切", copy: "复制", paste: "粘贴" },
  },
};

/** Fail-closed confirmation dialog options: cancel/deny is always index 0, defaultId=0, cancelId=0; allow requires response === 1. */
export function failClosedDialogOptions(o: {
  type?: Electron.MessageBoxOptions["type"];
  title?: string;
  message: string;
  detail?: string;
  denyLabel: string;
  allowLabel: string;
  checkboxLabel?: string;
}): Electron.MessageBoxOptions {
  return {
    type: o.type ?? "question",
    title: o.title ?? "OpenKino",
    message: o.message,
    detail: o.detail,
    buttons: [o.denyLabel, o.allowLabel],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
    ...(o.checkboxLabel ? { checkboxLabel: o.checkboxLabel, checkboxChecked: false } : {}),
  };
}

type Tab = {
  id: string; view: WebContentsView; title: string; favicon: string | null; faviconSite: string | null; faviconSeq: number; loading: boolean; typed: string | null;
  failed: { code: number | "refused"; text: string; address: string } | null; crashed: boolean;
  /** The window the view is attached to now, and whether it is visible there. */
  host: BrowserWindow | null; shown: boolean;
  refusedHere: Set<string>; driver: { name: string; timer: ReturnType<typeof setTimeout> } | null; held: boolean;
  /** Who last acted on this tab (human vs Agent and whether that Agent has canvas edit access). */
  lastActor: { kind: "human" } | { kind: "agent"; canWriteCanvas: boolean };
  /** While an Agent acts (`heldUntil`), a form the page sends by POST waits for the person; `allowed` is the one they let through. */
  posts: { heldUntil: number; by: string; allowed: number; allowedUntil: number; allowedAction: string | null; canWriteCanvas: boolean };
};
type ProjectTabs = { tabs: Tab[]; active: string | null; may: (tabsNow: number) => boolean; downloads: AppBrowserDownload[] };

export type AppBrowserOptions = {
  dataDir: string;
  locale?: () => DesktopLocale;
  ownOrigins: () => string[];
  /** A project's state changed: send it to the windows showing that project. */
  tell: (projectId: string, state: AppBrowserState) => void;
  /** A media file finished downloading in a project's tab: import it onto that project's canvas. */
  importDownload: (projectId: string, file: { path: string; url: string; page: string }) => Promise<string[]>;
  focusAddress?: (projectId: string) => void;
  log?: (line: string) => void;
};

export function createAppBrowser(o: AppBrowserOptions) {
  const log = o.log ?? (() => {});
  const words = () => COPY[o.locale?.() === "zh-CN" ? "zh-CN" : "en"];
  const dir = join(o.dataDir, "browser");
  const answersFile = join(dir, "permissions.json");
  const tabsFile = join(dir, "tabs.json");
  let answers = readAnswers((() => { try { return JSON.parse(readFileSync(answersFile, "utf8")); } catch { return null; } })());
  const savedTabs: Record<string, SavedProjectTabs> = readSavedTabs((() => { try { return JSON.parse(readFileSync(tabsFile, "utf8")); } catch { return null; } })(), { most: MOST_TABS });
  const restored = new Set<string>();
  const keepAnswers = () => { mkdirSync(dir, { recursive: true }); writeFileSync(answersFile, `${JSON.stringify(answers, null, 1)}\n`); };
  let saveTabsTimer: ReturnType<typeof setTimeout> | null = null;
  const writeSavedTabsNow = () => {
    if (saveTabsTimer) { clearTimeout(saveTabsTimer); saveTabsTimer = null; }
    mkdirSync(dir, { recursive: true });
    writeFileSync(tabsFile, `${JSON.stringify(savedTabs, null, 1)}\n`);
  };
  const syncSavedTabs = (projectId: string, immediate = false) => {
    const p = projects.get(projectId);
    if (!p) {
      delete savedTabs[projectId];
    } else {
      const urls: string[] = [];
      let activeIndex = 0;
      for (const tab of p.tabs) {
        const safe = shownAddress(addressOf(tab)).text;
        if (!safe || navigation(safe) !== "load" || safe === "about:blank") continue;
        if (tab.id === p.active) activeIndex = urls.length;
        urls.push(safe);
      }
      if (urls.length) savedTabs[projectId] = { activeIndex, urls };
      else delete savedTabs[projectId];
    }
    if (immediate) { writeSavedTabsNow(); return; }
    if (saveTabsTimer) clearTimeout(saveTabsTimer);
    saveTabsTimer = setTimeout(writeSavedTabsNow, 300);
    saveTabsTimer.unref?.();
  };

  const projects = new Map<string, ProjectTabs>();
  const byContents = new Map<number, { projectId: string; tab: Tab }>();
  /** Where each window shows its project's panel page area; insertion order = most recently placed last. */
  const placements = new Map<BrowserWindow, { projectId: string; bounds: AppBrowserBounds | null }>();
  let lastBounds = FIRST_BOUNDS;
  const asking = new Map<string, Promise<{ allow: boolean; remember: boolean }>>();

  const projectOf = (projectId: string) => {
    let p = projects.get(projectId);
    if (!p) projects.set(projectId, p = { tabs: [], active: null, may: popupGate({ most: MOST_TABS }), downloads: [] });
    return p;
  };
  /** Lazily restores persisted tabs for `projectId` the first time the project is touched in this app run. */
  const restoreProject = (projectId: string, owner: BrowserWindow | null = null) => {
    if (restored.has(projectId)) return;
    restored.add(projectId);
    const saved = savedTabs[projectId];
    if (!saved?.urls.length) return;
    const p = projectOf(projectId);
    if (p.tabs.length) return;
    const host = owner ?? windowFor(projectId);
    for (const url of saved.urls.slice(0, MOST_TABS)) {
      const tab = makeTab(projectId, host);
      p.tabs.push(tab);
      load(projectId, tab, url);
    }
    p.active = p.tabs[saved.activeIndex]?.id ?? p.tabs[0]?.id ?? null;
  };
  const tabOf = (projectId: string, tabId?: string | null) => {
    const p = projects.get(projectId);
    return p?.tabs.find(t => t.id === (tabId ?? p.active)) ?? null;
  };
  const addressOf = (tab: Tab) => tab.typed ?? tab.failed?.address ?? (tab.view.webContents.isDestroyed() ? "" : tab.view.webContents.getURL());
  /** The window a project's dialogs belong to: the one that last placed it, else the focused one. */
  const windowFor = (projectId: string) => {
    let found: BrowserWindow | null = null;
    for (const [win, placed] of placements) if (placed.projectId === projectId && !win.isDestroyed()) found = win;
    return found ?? BrowserWindow.getFocusedWindow();
  };
  const messageBox = (projectId: string, options: Electron.MessageBoxOptions) => {
    const win = windowFor(projectId);
    return win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options);
  };

  const told = new Set<string>();
  function tell(projectId: string) {
    if (told.has(projectId)) return;
    told.add(projectId);
    setImmediate(() => { told.delete(projectId); o.tell(projectId, api.state(projectId)); });
  }

  let ses: Session | null = null;
  function theSession() {
    if (ses) return ses;
    const s = session.fromPartition(BROWSER_PARTITION);
    ses = s;
    s.setUserAgent(plainUserAgent(s.getUserAgent()));
    s.setPermissionRequestHandler((contents, name, callback, details) => {
      decide(contents, name, details as unknown as Record<string, unknown>).then(callback, error => { log(`browser: ${name} not decided (${error instanceof Error ? error.message : error})`); callback(false); });
    });
    s.setPermissionCheckHandler((contents, name, origin, details) => {
      const entry = contents ? byContents.get(contents.id) : null;
      if (!entry || !contents || contents.isDestroyed()) return false;
      const page = pageOf(contents, origin || details.requestingUrl || "", details.isMainFrame);
      const verdict = permission(name, page);
      if (verdict !== "ask") return verdict === "allow";
      return permissionKeys(name, details as { mediaType?: string }).every(key => answers[page.site ?? ""]?.[key] === "allow");
    });
    s.setDevicePermissionHandler(() => false);
    s.webRequest.onBeforeRequest((details, callback) => {
      const page = details.webContents && !details.webContents.isDestroyed() ? details.webContents.getURL() : "";
      if (request({ url: details.url, type: details.resourceType, top: page || details.referrer || null, own: o.ownOrigins() }) === "block") { callback({ cancel: true }); return; }
      // A form sent by POST while an Agent acts on the tab, some other way than the page's form (which the driver holds
      // in the page): it waits here for the person.
      const entry = typeof details.webContentsId === "number" ? byContents.get(details.webContentsId) : null;
      const posts = entry?.tab.posts;
      const now = Date.now();
      if (entry && posts && details.method === "POST" && (details.resourceType === "mainFrame" || details.resourceType === "subFrame") && posts.heldUntil > now) {
        if (posts.allowed > 0 && posts.allowedUntil > now && (!posts.allowedAction || posts.allowedAction === details.url)) { posts.allowed -= 1; posts.allowedAction = null; callback({ cancel: false }); return; }
        void api.askToSend({ projectId: entry.projectId, tabId: entry.tab.id, agent: posts.by, address: page, form: { action: details.url, button: null, fields: [] } })
          .then(yes => callback({ cancel: !yes }), () => callback({ cancel: true }));
        return;
      }
      callback({ cancel: false });
    });
    s.on("will-download", (event, item, contents) => download(event, item, contents));
    return s;
  }

  function pageOf(contents: WebContents, asker: string, isMainFrame: boolean | undefined) {
    const top = contents.getURL();
    const site = siteOf(asker) ?? siteOf(top);
    const state = shownAddress(top).state;
    return { site, mainFrame: isMainFrame !== false && site === siteOf(top), secure: state === "secure" || state === "local" };
  }

  async function decide(contents: WebContents | null, name: string, details: Record<string, unknown>) {
    const entry = contents ? byContents.get(contents.id) : null;
    if (!entry || !contents || contents.isDestroyed()) return false;
    if (name === "openExternal") { void openOutside(entry.projectId, String(details?.externalURL ?? ""), contents); return false; }
    const page = pageOf(contents, String(details?.requestingUrl ?? ""), details?.isMainFrame as boolean | undefined);
    const verdict = permission(name, page);
    if (verdict !== "ask" || !page.site) return verdict === "allow";
    const site = page.site;
    const keys = permissionKeys(name, details as { mediaTypes?: string[] });
    if (keys.some(key => answers[site]?.[key] === "deny" || entry.tab.refusedHere.has(key))) return false;
    const open = keys.filter(key => answers[site]?.[key] !== "allow");
    if (open.length) {
      const answer = await ask(entry.projectId, site, open);
      if (answer.remember) { for (const key of open) (answers[site] ??= {})[key] = answer.allow ? "allow" : "deny"; keepAnswers(); }
      else if (!answer.allow) for (const key of open) entry.tab.refusedHere.add(key);
      if (!answer.allow) return false;
    }
    return systemAccess(keys);
  }

  function ask(projectId: string, site: string, keys: string[]) {
    const what = keys.includes("camera") && keys.includes("microphone") ? "camera+microphone" : keys[0];
    const id = `${site} ${what}`;
    const open = asking.get(id);
    if (open) return open;
    const w = words();
    const answered = messageBox(projectId, failClosedDialogOptions({
      message: (w.ask[what] ?? w.ask.notifications).replaceAll("{host}", shownAddress(site).host),
      detail: site,
      denyLabel: w.deny,
      allowLabel: w.allow,
      checkboxLabel: w.remember,
    })).then(({ response, checkboxChecked }) => ({ allow: response === 1, remember: checkboxChecked })).finally(() => asking.delete(id));
    asking.set(id, answered);
    return answered;
  }

  async function systemAccess(keys: string[]) {
    if (!mac) return true;
    for (const key of keys) if ((key === "camera" || key === "microphone") && !await systemPreferences.askForMediaAccess(key)) return false;
    return true;
  }

  async function openOutside(projectId: string, address: string, contents: WebContents) {
    if (navigation(address) !== "outside" || contents.isDestroyed()) return;
    const id = `outside ${address}`;
    if (asking.has(id)) return;
    const w = words();
    const answered = messageBox(projectId, failClosedDialogOptions({
      message: w.outside,
      detail: address.length > 300 ? `${address.slice(0, 300)}…` : address,
      denyLabel: w.cancel,
      allowLabel: w.open,
    })).then(({ response }) => ({ allow: response === 1, remember: false })).finally(() => asking.delete(id));
    asking.set(id, answered);
    if ((await answered).allow) await shell.openExternal(address);
  }

  /** Media lands on the canvas (with its source); anything else goes to Downloads, marked as from the web. */
  function download(event: Electron.Event, item: DownloadItem, contents: WebContents | undefined) {
    const entry = contents ? byContents.get(contents.id) : null;
    if (!entry || !contents) { event.preventDefault(); return; }
    const name = downloadName(item.getFilename());
    const page = contents.getURL();
    // A download ends the navigation that led to it: the address shows the page again, not the file.
    entry.tab.typed = null;
    if (riskyDownload(name)) {
      const w = words();
      const win = windowFor(entry.projectId);
      const options: Electron.MessageBoxSyncOptions = failClosedDialogOptions({
        type: "warning",
        message: w.risky.replaceAll("{name}", name),
        detail: w.riskyDetail.replaceAll("{host}", shownAddress(item.getURL()).host || shownAddress(page).host),
        denyLabel: w.discard,
        allowLabel: w.keep,
      });
      if ((win ? dialog.showMessageBoxSync(win, options) : dialog.showMessageBoxSync(options)) !== 1) { event.preventDefault(); return; }
    }
    const media = MEDIA.test(name);
    const agentTriggered = entry.tab.lastActor.kind === "agent" || entry.tab.posts.heldUntil > Date.now();
    const agentCanWrite = entry.tab.lastActor.kind === "agent" ? entry.tab.lastActor.canWriteCanvas : entry.tab.posts.canWriteCanvas;
    const canImportToCanvas = media && (!agentTriggered || agentCanWrite);
    if (media && agentTriggered && !canImportToCanvas) {
      event.preventDefault();
      const p = projectOf(entry.projectId);
      const row: AppBrowserDownload = { id: randomUUID(), name, state: "failed", received: 0, total: item.getTotalBytes(), path: null, error: "Edit access is required for an Agent to download media onto the canvas." };
      p.downloads.push(row);
      if (p.downloads.length > DOWNLOADS_KEPT) p.downloads.shift();
      tell(entry.projectId);
      return;
    }
    const folder = canImportToCanvas ? join(dir, "downloads", randomUUID()) : app.getPath("downloads");
    mkdirSync(folder, { recursive: true });
    item.setSavePath(canImportToCanvas ? join(folder, name) : uniquePath(folder, name));
    const p = projectOf(entry.projectId);
    const row: AppBrowserDownload = { id: randomUUID(), name, state: "progressing", received: 0, total: item.getTotalBytes(), path: null };
    p.downloads.push(row);
    if (p.downloads.length > DOWNLOADS_KEPT) p.downloads.shift();
    const update = (state: AppBrowserDownload["state"]) => {
      Object.assign(row, { state, received: item.getReceivedBytes(), total: item.getTotalBytes(), path: item.getSavePath() || null });
      tell(entry.projectId);
    };
    item.on("updated", (_event, state) => update(state === "interrupted" ? "interrupted" : "progressing"));
    item.once("done", (_event, state) => {
      const path = item.getSavePath();
      if (state !== "completed") { update(state); return; }
      if (!canImportToCanvas) { markFromWeb(path, item.getURL(), () => update("completed")); return; }
      update("completed");
      o.importDownload(entry.projectId, { path, url: item.getURL(), page }).then(
        nodeIds => { row.nodeIds = nodeIds; row.path = null; update("imported"); },
        error => { row.error = error instanceof Error ? error.message : String(error); update("failed"); },
      );
    });
    tell(entry.projectId);
  }

  function uniquePath(folder: string, name: string) {
    const dot = name.lastIndexOf(".");
    const stem = dot > 0 ? name.slice(0, dot) : name, ext = dot > 0 ? name.slice(dot) : "";
    for (let n = 0; ; n++) {
      const candidate = join(folder, n ? `${stem} (${n})${ext}` : name);
      if (!existsSync(candidate)) return candidate;
    }
  }

  /** Mark a kept file as from the web, as browsers do: macOS Gatekeeper quarantine, Windows Internet zone. */
  function markFromWeb(path: string, address: string, then: () => void) {
    if (mac) execFile("/usr/bin/xattr", ["-w", "com.apple.quarantine", `0081;${Math.floor(Date.now() / 1000).toString(16)};OpenKino;`, path], error => { if (error) log(`browser: download not marked (${error.message})`); then(); });
    else if (process.platform === "win32") writeFile(`${path}:Zone.Identifier`, `[ZoneTransfer]\r\nZoneId=3\r\nHostUrl=${siteOf(address) ?? "about:internet"}\r\n`, error => { if (error) log(`browser: download not marked (${error.message})`); then(); });
    else then();
  }

  app.on("select-client-certificate", (event, contents, _url, _list, callback) => {
    if (!contents || !byContents.has(contents.id)) return;
    event.preventDefault();
    (callback as (certificate?: Electron.Certificate) => void)();
  });
  app.on("certificate-error", (event, contents, _url, _error, _certificate, callback) => {
    if (!byContents.has(contents.id)) return;
    event.preventDefault();
    callback(false);
  });

  function attach(tab: Tab, win: BrowserWindow | null) {
    if (tab.host === win) return;
    if (tab.host && !tab.host.isDestroyed()) tab.host.contentView.removeChildView(tab.view);
    tab.host = win;
    tab.shown = false;
    if (win) { tab.view.setVisible(false); win.contentView.addChildView(tab.view); }
  }

  const resetFavicon = (tab: Tab) => {
    tab.faviconSeq += 1;
    tab.favicon = null;
    tab.faviconSite = null;
  };
  async function fetchFaviconDataUrl(startUrl: string): Promise<string | null> {
    let current = startUrl;
    const own = o.ownOrigins();
    for (let hop = 0; hop <= FAVICON_MAX_REDIRECTS; hop++) {
      const checked = safeFaviconUrls([current], own)[0] ?? null;
      if (!checked) return null;
      if (checked.startsWith("data:")) return checked;
      const host = new URL(checked).hostname;
      let resolved: { address: string; family: number }[];
      try { resolved = await dnsLookup(host, { all: true }); } catch { return null; }
      if (!resolved.length || resolved.some(entry => isLocalHost(entry.family === 6 ? `[${entry.address}]` : entry.address))) return null;
      const res = await theSession().fetch(checked, { redirect: "manual", credentials: "omit", signal: AbortSignal.timeout(5000) });
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) return null;
        try { current = new URL(loc, checked).href; } catch { return null; }
        continue;
      }
      if (!res.ok) return null;
      const rawContentType = (res.headers.get("content-type") ?? "").split(";", 1)[0]?.trim().toLowerCase() ?? "";
      const headerMime = safeFaviconMime(rawContentType);
      // Reject explicitly non-raster image types (e.g. image/svg+xml) or text/html upfront before reading body.
      if (!headerMime && rawContentType && rawContentType !== "application/octet-stream" && rawContentType !== "binary/octet-stream") return null;
      const contentLength = Number(res.headers.get("content-length") ?? "0");
      if (contentLength > FAVICON_MAX_BYTES) return null;
      const reader = res.body?.getReader();
      if (!reader) return null;
      const chunks: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > FAVICON_MAX_BYTES) { await reader.cancel().catch(() => {}); return null; }
        chunks.push(value);
      }
      if (total === 0) return null;
      const buf = Buffer.concat(chunks, total);
      const sniffed = sniffRasterFaviconMime(buf);
      if (!sniffed) return null;
      return `data:${sniffed};base64,${buf.toString("base64")}`;
    }
    return null;
  }

  function makeTab(projectId: string, owner: BrowserWindow | null): Tab {
    const view = new WebContentsView({
      webPreferences: {
        session: theSession(), sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: false, nodeIntegrationInWorker: false,
        webSecurity: true, allowRunningInsecureContent: false, webviewTag: false, plugins: false, navigateOnDragDrop: false, safeDialogs: true,
        spellcheck: false, enableWebSQL: false, autoplayPolicy: "document-user-activation-required", devTools: !app.isPackaged,
      },
    });
    view.setVisible(false);
    view.setBackgroundColor("#ffffff");
    view.setBounds(lastBounds);
    const tab: Tab = { id: randomUUID(), view, title: "", favicon: null, faviconSite: null, faviconSeq: 0, loading: false, typed: null, failed: null, crashed: false, host: null, shown: false, refusedHere: new Set(), driver: null, held: false, lastActor: { kind: "human" }, posts: { heldUntil: 0, by: "", allowed: 0, allowedUntil: 0, allowedAction: null, canWriteCanvas: false } };
    // Attached from the start, out of sight, so an Agent can read and capture it before it is first shown.
    attach(tab, owner);
    const page = view.webContents;
    byContents.set(page.id, { projectId, tab });
    page.setWebRTCIPHandlingPolicy("default_public_interface_only");
    const changed = () => tell(projectId);

    const blocksPublicToLocal = (targetUrl: string) => {
      const fromHost = shownAddress(page.getURL()).host;
      const toHost = shownAddress(targetUrl).host;
      return Boolean(fromHost && !isLocalHost(fromHost) && toHost && isLocalHost(toHost));
    };
    page.setWindowOpenHandler(({ url, disposition }) => {
      if (blocksPublicToLocal(url)) return { action: "deny" };
      const verdict = navigation(url);
      const p = projectOf(projectId);
      if (verdict === "load" && p.may(p.tabs.length)) setImmediate(() => { api.open(projectId, tab.host, url, { front: disposition !== "background-tab" }); });
      else if (verdict === "outside") void openOutside(projectId, url, page);
      return { action: "deny" };
    });
    const guard = (event: { preventDefault: () => void }, url: string) => {
      if (blocksPublicToLocal(url)) {
        event.preventDefault();
        tab.typed = null;
        resetFavicon(tab);
        tab.failed = { code: "refused", text: "refused", address: url };
        show();
        changed();
        return;
      }
      const verdict = navigation(url);
      if (verdict === "load") return;
      event.preventDefault();
      if (verdict === "outside") void openOutside(projectId, url, page);
    };
    page.on("will-navigate", (event, url) => guard(event, url));
    page.on("will-redirect", (event, url, _inPage, isMainFrame) => { if (isMainFrame) guard(event, url); });
    page.on("will-attach-webview", event => event.preventDefault());
    page.on("will-prevent-unload", event => event.preventDefault());
    page.on("select-bluetooth-device", (event, _devices, callback) => { event.preventDefault(); callback(""); });
    page.on("did-start-loading", () => { tab.loading = true; changed(); });
    page.on("did-stop-loading", () => { tab.loading = false; tab.typed = null; changed(); });
    page.on("did-start-navigation", details => { if (!details.isMainFrame || details.isSameDocument) return; tab.failed = null; show(); changed(); });
    page.on("did-navigate", (_event, url) => {
      if (siteOf(url) !== tab.faviconSite) resetFavicon(tab);
      tab.typed = null; tab.failed = null; tab.crashed = false; tab.refusedHere.clear(); show(); syncSavedTabs(projectId); changed();
    });
    page.on("did-navigate-in-page", (_event, _url, isMainFrame) => { if (isMainFrame) { syncSavedTabs(projectId); changed(); } });
    page.on("page-title-updated", (_event, title) => { tab.title = String(title).slice(0, 300); changed(); });
    page.on("page-favicon-updated", (_event, favicons) => {
      if (tab.failed || tab.crashed || page.isDestroyed()) return;
      const candidates = safeFaviconUrls(favicons, o.ownOrigins()).slice(0, 4);
      if (!candidates.length) return;
      const pageSite = siteOf(page.getURL());
      const seq = ++tab.faviconSeq;
      void (async () => {
        for (const candidate of candidates) {
          if (tab.faviconSeq !== seq || tab.failed || tab.crashed || page.isDestroyed()) return;
          const dataUrl = candidate.startsWith("data:") ? candidate : await fetchFaviconDataUrl(candidate).catch(() => null);
          if (tab.faviconSeq !== seq || tab.failed || tab.crashed || page.isDestroyed()) return;
          if (dataUrl) {
            if (dataUrl !== tab.favicon) { tab.favicon = dataUrl; tab.faviconSite = pageSite; changed(); }
            return;
          }
        }
      })();
    });
    page.on("did-fail-load", (_event, code, text, address, isMainFrame) => {
      if (!isMainFrame || code === -3) return;
      tab.typed = null;
      resetFavicon(tab);
      tab.failed = { code, text: String(text), address: String(address) };
      show();
      changed();
    });
    page.on("render-process-gone", (_event, details) => {
      if (details.reason === "clean-exit") return;
      tab.crashed = true;
      resetFavicon(tab);
      log(`browser: a tab's page is gone (${details.reason})`);
      show();
      changed();
    });
    page.on("before-input-event", (event, input) => {
      if (input.type !== "keyDown" || !(mac ? input.meta : input.control) || input.alt || input.shift) return;
      const act = ({
        l: () => o.focusAddress?.(projectId),
        r: () => api.reload(projectId, tab.id),
        w: () => api.close(projectId, tab.id),
        t: () => { api.open(projectId, tab.host, null); o.focusAddress?.(projectId); },
        "[": () => api.back(projectId, tab.id),
        "]": () => api.forward(projectId, tab.id),
      } as Record<string, (() => void) | undefined>)[input.key.toLowerCase()];
      if (!act) return;
      event.preventDefault();
      act();
    });
    page.on("context-menu", (_event, params) => {
      // An Agent's right click is not the person's: no menu over their screen.
      if (tab.posts.heldUntil > Date.now()) return;
      const w = words().menu;
      const items: Electron.MenuItemConstructorOptions[] = [];
      const link = params.linkURL && navigation(params.linkURL) === "load" ? params.linkURL : null;
      if (link) items.push({ label: w.openLink, click: () => { api.open(projectId, tab.host, link, { front: false }); } }, { label: w.copyLink, click: () => clipboard.writeText(link) }, { type: "separator" });
      if (params.mediaType === "image" && params.srcURL && navigation(params.srcURL) === "load") items.push({ label: w.saveImage, click: () => page.downloadURL(params.srcURL) }, { label: w.copyImage, click: () => clipboard.writeText(params.srcURL) }, { type: "separator" });
      if (params.isEditable) items.push({ label: w.cut, role: "cut", enabled: params.editFlags.canCut }, { label: w.copy, role: "copy", enabled: params.editFlags.canCopy }, { label: w.paste, role: "paste", enabled: params.editFlags.canPaste }, { type: "separator" });
      else if (params.selectionText) items.push({ label: w.copy, role: "copy" }, { type: "separator" });
      items.push(
        { label: w.back, enabled: page.navigationHistory.canGoBack(), click: () => api.back(projectId, tab.id) },
        { label: w.forward, enabled: page.navigationHistory.canGoForward(), click: () => api.forward(projectId, tab.id) },
        { label: w.reload, click: () => api.reload(projectId, tab.id) },
      );
      Menu.buildFromTemplate(items).popup();
    });
    page.once("destroyed", () => { byContents.delete(page.id); if (tab.driver) clearTimeout(tab.driver.timer); });
    return tab;
  }

  /** Every project's front tab in the window that last placed that project; everything else out of sight. */
  function show({ raise = false }: { raise?: boolean } = {}) {
    const front = new Map<Tab, { win: BrowserWindow; bounds: AppBrowserBounds }>();
    for (const [win, placed] of placements) {
      if (win.isDestroyed() || !placed.bounds) continue;
      const p = projects.get(placed.projectId);
      const tab = p?.tabs.find(t => t.id === p.active);
      if (tab) front.set(tab, { win, bounds: placed.bounds });
    }
    for (const p of projects.values()) for (const tab of p.tabs) {
      const at = front.get(tab);
      const on = at && !tab.failed && !tab.crashed && !tab.view.webContents.isDestroyed() && tab.view.webContents.getURL() !== "";
      if (on) {
        const moved = tab.host !== at.win;
        attach(tab, at.win);
        tab.view.setBounds(at.bounds);
        lastBounds = at.bounds;
        if (!tab.shown || raise || moved) { at.win.contentView.addChildView(tab.view); tab.view.setVisible(true); tab.shown = true; }
      } else if (tab.shown) { tab.view.setVisible(false); tab.shown = false; }
    }
  }

  function destroy(tab: Tab) {
    attach(tab, null);
    if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close({ waitForBeforeUnload: false });
  }

  function load(projectId: string, tab: Tab, address: string) {
    const page = tab.view.webContents;
    const verdict = navigation(address);
    if (verdict === "outside") { void openOutside(projectId, address, page); return; }
    if (verdict === "refuse" || request({ url: address, type: "mainFrame", own: o.ownOrigins() }) === "block") {
      tab.typed = null;
      resetFavicon(tab);
      tab.failed = { code: "refused", text: "refused", address };
      show();
      tell(projectId);
      return;
    }
    tab.typed = address;
    tab.failed = null;
    tab.crashed = false;
    // A failed load is reported through did-fail-load, which the tab shows.
    page.loadURL(address).catch(() => undefined);
    tell(projectId);
  }

  const api = {
    session: theSession,
    state(projectId: string): AppBrowserState {
      restoreProject(projectId);
      const p = projects.get(projectId);
      return {
        projectId,
        active: p?.active ?? null,
        tabs: (p?.tabs ?? []).map(tab => {
          const page = tab.view.webContents;
          const gone = page.isDestroyed();
          return {
            id: tab.id, title: tab.title, favicon: tab.favicon, loading: tab.loading, crashed: tab.crashed,
            address: shownAddress(addressOf(tab)),
            failed: tab.failed ? { code: tab.failed.code, text: tab.failed.text, address: shownAddress(tab.failed.address).text || tab.failed.address.slice(0, 300) } : null,
            back: !gone && page.navigationHistory.canGoBack(), forward: !gone && page.navigationHistory.canGoForward(),
            driver: tab.driver?.name ?? null, held: tab.held,
          };
        }),
        downloads: (p?.downloads ?? []).map(d => ({ ...d })),
      };
    },
    /** A new tab at `text` (an address or a search; null: empty). → its id, or null at the tab limit. */
    open(projectId: string, owner: BrowserWindow | null, text: string | null = null, { front = true }: { front?: boolean } = {}) {
      restoreProject(projectId, owner);
      const p = projectOf(projectId);
      if (p.tabs.length >= MOST_TABS) return null;
      const tab = makeTab(projectId, owner ?? windowFor(projectId));
      p.tabs.splice(p.active ? p.tabs.findIndex(t => t.id === p.active) + 1 : p.tabs.length, 0, tab);
      if (front || !p.active) p.active = tab.id;
      const address = text ? typedAddress(text) : null;
      if (address) load(projectId, tab, address);
      else if (text) tab.failed = { code: "refused", text: "refused", address: String(text).slice(0, 300) };
      show();
      syncSavedTabs(projectId);
      tell(projectId);
      return tab.id;
    },
    close(projectId: string, tabId: string) {
      const p = projects.get(projectId);
      const at = p?.tabs.findIndex(t => t.id === tabId) ?? -1;
      if (!p || at < 0) return;
      const [gone] = p.tabs.splice(at, 1);
      if (p.active === tabId) p.active = p.tabs[Math.min(at, p.tabs.length - 1)]?.id ?? null;
      destroy(gone);
      show();
      syncSavedTabs(projectId);
      tell(projectId);
    },
    select(projectId: string, tabId: string) {
      const p = projects.get(projectId);
      if (!p?.tabs.some(t => t.id === tabId)) return;
      p.active = tabId;
      show();
      syncSavedTabs(projectId);
      tell(projectId);
    },
    go(projectId: string, owner: BrowserWindow | null, tabId: string | null, text: string, actor: Tab["lastActor"] = { kind: "human" }) {
      const tab = tabOf(projectId, tabId);
      const address = typedAddress(text);
      if (!tab) {
        // An explicit tabId that does not belong to this project (e.g. stale IPC after project switch) must not open a new tab here.
        if (tabId) return null;
        return address ? api.open(projectId, owner, text) : null;
      }
      tab.lastActor = actor;
      if (!address) { tab.typed = null; resetFavicon(tab); tab.failed = { code: "refused", text: "refused", address: String(text).slice(0, 300) }; show(); tell(projectId); return tab.id; }
      load(projectId, tab, address);
      return tab.id;
    },
    back(projectId: string, tabId: string | null) { const page = tabOf(projectId, tabId)?.view.webContents; if (page && !page.isDestroyed() && page.navigationHistory.canGoBack()) page.navigationHistory.goBack(); },
    forward(projectId: string, tabId: string | null) { const page = tabOf(projectId, tabId)?.view.webContents; if (page && !page.isDestroyed() && page.navigationHistory.canGoForward()) page.navigationHistory.goForward(); },
    reload(projectId: string, tabId: string | null) {
      const tab = tabOf(projectId, tabId);
      if (!tab || tab.view.webContents.isDestroyed()) return;
      if (tab.failed && tab.failed.code !== "refused") load(projectId, tab, tab.failed.address);
      else { tab.crashed = false; tab.view.webContents.reload(); }
    },
    /** Reload every open tab across projects whose URL matches `predicate` (e.g. after importing site cookies). */
    reloadMatching(predicate: (url: string) => boolean) {
      for (const p of projects.values()) {
        for (const tab of p.tabs) {
          if (tab.view.webContents.isDestroyed()) continue;
          const url = addressOf(tab);
          if (url && predicate(url)) tab.view.webContents.reload();
        }
      }
    },
    stop(projectId: string, tabId: string | null) {
      const tab = tabOf(projectId, tabId);
      if (!tab || tab.view.webContents.isDestroyed()) return;
      tab.typed = null;
      tab.view.webContents.stop();
      tell(projectId);
    },
    focus(projectId: string) { const tab = tabOf(projectId, null); if (tab?.shown) tab.view.webContents.focus(); },
    /** Where `win`'s panel shows `projectId`'s front tab (null bounds: hidden or covered). */
    place(win: BrowserWindow, projectId: string, bounds: AppBrowserBounds | null, { raise = false }: { raise?: boolean } = {}) {
      const size = win.getContentBounds();
      const zoom = win.webContents.isDestroyed() ? 1 : win.webContents.getZoomFactor();
      const ok = bounds && [bounds.x, bounds.y, bounds.width, bounds.height].every(n => Number.isFinite(n)) && bounds.width >= 40 && bounds.height >= 40;
      const x = ok ? Math.max(0, Math.round(bounds.x * zoom)) : 0, y = ok ? Math.max(0, Math.round(bounds.y * zoom)) : 0;
      placements.delete(win);
      placements.set(win, { projectId, bounds: ok ? { x, y, width: Math.max(0, Math.min(Math.round(bounds.width * zoom), size.width - x)), height: Math.max(0, Math.min(Math.round(bounds.height * zoom), size.height - y)) } : null });
      show({ raise });
    },
    /** A window closed: its placement goes; tabs attached to it wait, detached, until a window shows their project. */
    disposeWindow(win: BrowserWindow) {
      placements.delete(win);
      for (const p of projects.values()) for (const tab of p.tabs) if (tab.host === win) { tab.host = null; tab.shown = false; }
      show();
    },
    closeProject(projectId: string, { forget = true }: { forget?: boolean } = {}) {
      const p = projects.get(projectId);
      if (p) {
        projects.delete(projectId);
        for (const tab of p.tabs) destroy(tab);
        for (const [win, placed] of placements) if (placed.projectId === projectId) placements.delete(win);
      }
      if (forget) {
        restored.delete(projectId);
        delete savedTabs[projectId];
        writeSavedTabsNow();
      }
    },
    closeAll() {
      writeSavedTabsNow();
      for (const id of [...projects.keys()]) api.closeProject(id, { forget: false });
    },
    owns: (contents: WebContents) => byContents.has(contents.id),
    pageOf: (projectId: string, tabId: string | null = null) => tabOf(projectId, tabId)?.view.webContents ?? null,
    isShown: (projectId: string, tabId: string) => Boolean(tabOf(projectId, tabId)?.shown),
    download: (projectId: string, downloadId: string) => projects.get(projectId)?.downloads.find(d => d.id === downloadId) ?? null,
    drivenBy(projectId: string, tabId: string, name: string, canWriteCanvas = false) {
      const tab = tabOf(projectId, tabId);
      if (!tab) return;
      tab.lastActor = { kind: "agent", canWriteCanvas };
      const was = tab.driver?.name;
      if (tab.driver) clearTimeout(tab.driver.timer);
      tab.driver = { name: String(name).slice(0, 60), timer: setTimeout(() => { tab.driver = null; tell(projectId); }, DRIVEN_MS) };
      tab.driver.timer.unref?.();
      if (was !== tab.driver.name) tell(projectId);
    },
    takeOver(projectId: string, tabId: string, held = true) {
      const tab = tabOf(projectId, tabId);
      if (!tab) return;
      tab.held = held;
      if (held) {
        tab.lastActor = { kind: "human" };
        if (tab.driver) { clearTimeout(tab.driver.timer); tab.driver = null; }
      }
      tell(projectId);
    },
    /** An Agent is about to act on a tab: a form the page sends by POST in the next `ms` waits for the person. */
    holdPosts(projectId: string, tabId: string, ms: number, agent: string, canWriteCanvas = false) {
      const tab = tabOf(projectId, tabId);
      // Each action starts afresh: a yes given to an earlier one lets nothing of this one through.
      if (tab) {
        tab.lastActor = { kind: "agent", canWriteCanvas };
        tab.posts = { heldUntil: Date.now() + ms, by: String(agent).slice(0, 60), allowed: 0, allowedUntil: 0, allowedAction: null, canWriteCanvas };
      }
    },
    /** The person said yes to a form: that one destination is let through (within `ms`), and no other. */
    allowPosts(projectId: string, tabId: string, ms: number, action?: string) {
      const tab = tabOf(projectId, tabId);
      if (tab) tab.posts = { ...tab.posts, heldUntil: Math.max(tab.posts.heldUntil, Date.now() + ms), allowed: 1, allowedUntil: Date.now() + ms, allowedAction: action ?? null };
    },
    /** Ask the person whether a form an Agent's action sends goes (what it sends shown; a password never). Every submission asks independently; No is the default (index 0). */
    askToSend({ projectId, agent, address, form }: { projectId: string; tabId: string; agent: string; address: string; form: HeldForm }): Promise<boolean> {
      const w = words();
      const host = shownAddress(address).host || shownAddress(form.action).host || "";
      const to = shownAddress(form.action).text || String(form.action).slice(0, 300);
      const fields = form.fields.filter(f => f.value).slice(0, 12).map(f => `${f.name}: ${f.value}`);
      const detail = [w.sendTo.replace("{address}", to), ...(form.button ? [w.sendButton.replace("{button}", form.button)] : []), ...(fields.length ? ["", w.sendFields, ...fields] : [])].join("\n");
      return messageBox(projectId, failClosedDialogOptions({
        message: w.send.replaceAll("{agent}", agent || w.agent).replaceAll("{host}", host),
        detail,
        denyLabel: w.sendNo,
        allowLabel: w.sendYes,
      })).then(({ response }) => response === 1);
    },
    /** Forget everything the browser keeps: logins, storage, cache and the permission answers. */
    async clearData() {
      await theSession().clearStorageData();
      await theSession().clearCache();
      answers = {};
      keepAnswers();
    },
  };
  return api;
}

export type AppBrowser = ReturnType<typeof createAppBrowser>;
