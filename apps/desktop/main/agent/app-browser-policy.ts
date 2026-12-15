/**
 * What the app's built-in browser (app-browser.ts) lets a web page do. Pure rules: no Electron import, so tests run them
 * directly. Adapted from MIT-licensed upstream code; see NOTICE.md (built-in browser).
 *
 * A web page is never trusted. It gets no way into the app (no preload, no IPC), none to this computer's files, and
 * none to what this computer or its network serves unless the person went there themselves:
 *
 *   · an address      http and https load; mail, phone and other apps' links are opened outside after asking;
 *                     files, the app's own links and every other scheme are refused (`navigation`).
 *   · a request       the app's own loopback servers are never reached from the browser; another address on this
 *                     computer or its network only by going there, or from a page already there (`request`).
 *   · a permission    refused unless listed; camera, microphone, notifications and clipboard reads are asked of the
 *                     person site by site (`permission`). Location is refused.
 *   · a download      a file that can run is flagged first (`riskyDownload`).
 */

import type { ShownAddress } from "../../../../packages/shared/ipc/app-browser";

const LOADED = new Set(["http:", "https:"]);
const OUTSIDE = new Set([
  "mailto:",
  "tel:",
  "sms:",
  "facetime:",
  "facetime-audio:",
  "maps:",
  "itms-apps:",
  "macappstore:",
  "ms-windows-store:",
  "zoommtg:",
  "msteams:",
  "slack:",
  "tg:",
  "weixin:",
  "spotify:",
  "vscode:",
  "cursor:",
  "figma:",
  "notion:",
  "magnet:",
]);

function parse(text: string): URL | null {
  try {
    return new URL(text);
  } catch {
    return null;
  }
}

/** Whether a host is this computer or its network (loopback, private, link-local, CGNAT, single-label names). */
export function isLocalHost(hostname: string): boolean {
  const host = String(hostname ?? "")
    .toLowerCase()
    .replace(/\.$/, "");
  if (!host) return true;
  if (host === "localhost" || /\.(localhost|local|internal|lan|home|home\.arpa|localdomain|intranet|corp)$/.test(host))
    return true;
  if (!host.includes(".") && !host.includes(":") && !host.startsWith("[")) return true;
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (v4) return localV4(v4.slice(1).map(Number));
  if (host.startsWith("[") && host.endsWith("]")) return localV6(host.slice(1, -1));
  return false;
}

function localV4([a, b]: number[]): boolean {
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    a >= 224
  );
}

function localV6(address: string): boolean {
  if (address === "::" || address === "::1") return true;
  const dotted = /:(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(address);
  if (dotted) return localV4(dotted.slice(1).map(Number));
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(address);
  if (mapped) {
    const hi = parseInt(mapped[1], 16),
      lo = parseInt(mapped[2], 16);
    return localV4([hi >> 8, hi & 255, lo >> 8, lo & 255]);
  }
  const first = parseInt(address.split(":")[0] || "0", 16);
  return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80;
}

/** What is done with an address a tab is sent to: `load` it, open it `outside` the app after asking, or `refuse`. */
export function navigation(address: string): "load" | "outside" | "refuse" {
  const url = parse(address);
  if (!url) return "refuse";
  if (LOADED.has(url.protocol)) return url.hostname ? "load" : "refuse";
  if (address === "about:blank") return "load";
  return OUTSIDE.has(url.protocol) ? "outside" : "refuse";
}

/** The address typed text means: an address, a host (https, or http on the local network), else a search. */
export function typedAddress(
  text: string,
  { search = searchAddress }: { search?: (query: string) => string } = {},
): string | null {
  const typed = String(text ?? "").trim();
  if (!typed) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) || /^(about|mailto|tel):/i.test(typed)) {
    const url = parse(typed);
    return url && navigation(url.href) !== "refuse" ? url.href : null;
  }
  if (
    !/\s/.test(typed) &&
    /^(localhost|\[[0-9a-f:.]+\]|[^/?#:]+\.[^/?#:]+|[^/?#:]+:\d{1,5})(:\d{1,5})?([/?#].*)?$/i.test(typed)
  ) {
    const host = parse(`http://${typed}`);
    if (host?.hostname && !/[^\x21-\x7e]/.test(host.hostname))
      return parse(`${isLocalHost(host.hostname) ? "http" : "https"}://${typed}`)?.href ?? null;
  }
  return search(typed);
}

export function searchAddress(query: string): string {
  return `https://www.google.com/search?q=${encodeURIComponent(query)}`;
}

/** The site permissions are kept by: the origin, or null. */
export function siteOf(address: string): string | null {
  const url = parse(address);
  return url && LOADED.has(url.protocol) && url.hostname ? url.origin : null;
}

/** The address as shown: never any userinfo, host always in its encoded (punycode) form. */
export function shownAddress(address: string): ShownAddress {
  const url = parse(address);
  if (!url || !LOADED.has(url.protocol)) return { text: "", host: "", state: "none" };
  const state = url.protocol === "https:" ? "secure" : isLocalHost(url.hostname) ? "local" : "insecure";
  return { text: `${url.protocol}//${url.host}${url.pathname}${url.search}${url.hash}`, host: url.hostname, state };
}

/**
 * Whether a browser request goes out. `own`: origins of the app's own loopback servers, never reached from here.
 * `type`: Electron's resourceType (`mainFrame` = the tab navigating); `top`: the tab's current page.
 */
export function request({
  url: address,
  type = "other",
  top = null,
  own = [],
}: {
  url: string;
  type?: string;
  top?: string | null;
  own?: Iterable<string>;
}): "allow" | "block" {
  const url = parse(address);
  if (!url) return "block";
  const web = ({ "ws:": "http:", "wss:": "https:" } as Record<string, string>)[url.protocol] ?? url.protocol;
  if (!LOADED.has(web)) return ["data:", "blob:", "about:"].includes(url.protocol) ? "allow" : "block";
  if (!url.hostname) return "block";
  const port = (u: URL) => u.port || (u.protocol === "https:" || u.protocol === "wss:" ? "443" : "80");
  for (const origin of own) {
    const mine = parse(origin);
    if (mine && port(mine) === port(url) && isLocalHost(url.hostname)) return "block";
  }
  if (!isLocalHost(url.hostname)) return "allow";
  if (type === "mainFrame") return "allow";
  const page = top ? parse(top) : null;
  return page && LOADED.has(page.protocol) && isLocalHost(page.hostname) ? "allow" : "block";
}

const ALLOWED = new Set([
  "clipboard-sanitized-write",
  "pointerLock",
  "background-sync",
  "sensors",
  "screen-wake-lock",
  "mediaKeySystem",
  "speaker-selection",
]);
const ASKED = new Set(["media", "notifications", "clipboard-read"]);

/** What a page may do, by Electron's permission name: `allow`, `ask` the person (site by site), or `deny`. */
export function permission(
  name: string,
  { site, mainFrame = true, secure = false }: { site: string | null; mainFrame?: boolean; secure?: boolean },
): "allow" | "ask" | "deny" {
  if (!site) return "deny";
  if (ALLOWED.has(name)) return "allow";
  if (!ASKED.has(name)) return "deny";
  return mainFrame && secure ? "ask" : "deny";
}

export type PermissionKey = "camera" | "microphone" | "notifications" | "clipboard-read";

/** The kept answers one request needs (camera and microphone kept apart). */
export function permissionKeys(name: string, details: { mediaTypes?: string[]; mediaType?: string } = {}): string[] {
  if (name !== "media") return [name];
  const types = details.mediaTypes ?? (details.mediaType ? [details.mediaType] : []);
  const keys = [...(types.includes("video") ? ["camera"] : []), ...(types.includes("audio") ? ["microphone"] : [])];
  return keys.length ? keys : ["camera", "microphone"];
}

export type PermissionAnswers = Record<string, Record<string, "allow" | "deny">>;

/** The person's answers as kept on disk: only what is a well-formed answer is read back. */
export function readAnswers(raw: unknown): PermissionAnswers {
  const out: PermissionAnswers = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [site, answers] of Object.entries(raw).slice(0, 2000)) {
    if (siteOf(site) !== site || !answers || typeof answers !== "object") continue;
    for (const [key, answer] of Object.entries(answers as Record<string, unknown>)) {
      if (!["camera", "microphone", "notifications", "clipboard-read"].includes(key)) continue;
      if (answer === "allow" || answer === "deny") (out[site] ??= {})[key] = answer;
    }
  }
  return out;
}

const RUNS = new Set([
  "app",
  "apk",
  "appimage",
  "bat",
  "cmd",
  "com",
  "command",
  "cpl",
  "deb",
  "dll",
  "dmg",
  "exe",
  "hta",
  "jar",
  "js",
  "jse",
  "lnk",
  "mpkg",
  "msi",
  "msix",
  "msp",
  "pif",
  "pkg",
  "ps1",
  "reg",
  "rpm",
  "scr",
  "sh",
  "vb",
  "vbe",
  "vbs",
  "workflow",
  "wsf",
  "zsh",
  "terminal",
  "action",
  "scpt",
  "iso",
  "img",
]);

/** Whether a downloaded file of this name runs or installs when opened. */
export function riskyDownload(name: string): boolean {
  const ext = /\.([a-z0-9]{1,10})$/i.exec(String(name ?? "").trim())?.[1]?.toLowerCase();
  return Boolean(ext && RUNS.has(ext));
}

/** A download's name as a safe file name: no folders, no reserved characters, no leading dot, ≤200 chars, type kept. */
export function downloadName(name: string): string {
  let clean = String(name ?? "")
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*\u202a-\u202e\u2066-\u2069]/g, "_")
    .replace(/^[.\s]+/, "")
    .replace(/[.\s]+$/, "");
  if (!clean) clean = "download";
  if (clean.length > 200) {
    const ext = /\.[a-z0-9]{1,10}$/i.exec(clean)?.[0] ?? "";
    clean = `${clean.slice(0, 200 - ext.length)}${ext}`;
  }
  return clean;
}

/** Windows a page opens become tabs, at most `burst` within `withinMs` and none past `most` tabs. */
export function popupGate({
  burst = 3,
  withinMs = 10_000,
  most = 12,
  now = Date.now,
}: { burst?: number; withinMs?: number; most?: number; now?: () => number } = {}): (tabsNow: number) => boolean {
  let opened: number[] = [];
  return tabsNow => {
    const at = now();
    opened = opened.filter(t => at - t < withinMs);
    if (tabsNow >= most || opened.length >= burst) return false;
    opened.push(at);
    return true;
  };
}

/** The user agent without the app's and Electron's names: sites serve what they serve Chrome. */
export function plainUserAgent(userAgent: string): string {
  return String(userAgent)
    .replace(
      /\s(?!Chrome\/|Safari\/|Mozilla\/|AppleWebKit\/|Edg\/)[A-Za-z][\w.-]*\/[\w.+-]+(?=\s(?:Chrome|Safari)\/)/g,
      "",
    )
    .replace(/\sElectron\/[\w.+-]+/g, "");
}

/** Standard Accept-Language header matching the user's desktop locale. */
export function acceptLanguageForLocale(locale?: string): string {
  return locale === "zh-CN" ? "zh-CN,zh;q=0.9,en-US;q=0.8,en;q=0.7" : "en-US,en;q=0.9";
}

/** Detects human-verification / anti-bot challenge pages so the Agent pauses and asks the user to handle it manually. */
export function detectSecurityVerification(title: string, bodyText = ""): boolean {
  const t = String(title ?? "").trim();
  const b = String(bodyText ?? "").slice(0, 1200);
  if (/^(just a moment\.{0,3}|attention required!?|checking your browser|one more step|verify you are human)/i.test(t))
    return true;
  if (
    /performing security verification|checking your browser before accessing|verify you are human|please complete the security check|cf-turnstile|cloudflare ray id/i.test(
      b,
    )
  )
    return true;
  return false;
}

export type SavedProjectTabs = { activeIndex: number; urls: string[] };

/** Saved per-project tab URLs read back from disk: keeps only loadable http/https URLs up to `most` per project. */
export function readSavedTabs(raw: unknown, { most = 12 }: { most?: number } = {}): Record<string, SavedProjectTabs> {
  const out: Record<string, SavedProjectTabs> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [projectId, value] of Object.entries(raw).slice(0, 500)) {
    if (!projectId || !value || typeof value !== "object" || Array.isArray(value)) continue;
    const rawUrls = (value as { urls?: unknown }).urls;
    if (!Array.isArray(rawUrls)) continue;
    const urls = rawUrls
      .filter(
        (u): u is string =>
          typeof u === "string" && u.length <= 4096 && navigation(u) === "load" && u !== "about:blank",
      )
      .slice(0, most);
    if (!urls.length) continue;
    const rawIndex = Number((value as { activeIndex?: unknown }).activeIndex);
    const activeIndex = Number.isInteger(rawIndex) && rawIndex >= 0 && rawIndex < urls.length ? rawIndex : 0;
    out[projectId] = { activeIndex, urls };
  }
  return out;
}

const RASTER_DATA_FAVICON =
  /^data:image\/(png|x-icon|vnd\.microsoft\.icon|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/i;
const RASTER_FAVICON_MIME: Record<string, string> = {
  "image/png": "image/png",
  "image/x-icon": "image/x-icon",
  "image/vnd.microsoft.icon": "image/x-icon",
  "image/jpeg": "image/jpeg",
  "image/jpg": "image/jpeg",
  "image/webp": "image/webp",
  "image/gif": "image/gif",
};

/** Canonical raster image MIME allowed for favicons (excludes SVG and non-image responses). */
export function safeFaviconMime(contentType: string | null | undefined): string | null {
  if (typeof contentType !== "string") return null;
  const mime = contentType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return RASTER_FAVICON_MIME[mime] ?? null;
}

/** Sniff actual raster image magic bytes for favicons (strictly rejects SVG/HTML/XML even with spoofed MIME). */
export function sniffRasterFaviconMime(bytes: Uint8Array): string | null {
  if (bytes.byteLength < 4) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.byteLength >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  )
    return "image/png";
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  // GIF: GIF87a / GIF89a
  if (
    bytes.byteLength >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  )
    return "image/gif";
  // WebP: RIFF....WEBP
  if (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  )
    return "image/webp";
  // ICO: 00 00 01 00 (icon) with non-zero image count (bytes[4..5])
  if (
    bytes.byteLength >= 6 &&
    bytes[0] === 0x00 &&
    bytes[1] === 0x00 &&
    bytes[2] === 0x01 &&
    bytes[3] === 0x00 &&
    (bytes[4] !== 0x00 || bytes[5] !== 0x00)
  )
    return "image/x-icon";
  return null;
}

/** Decode and sniff an inline base64 raster favicon data URL, returning a canonicalized data URL or null if invalid/oversized. */
export function sanitizeInlineFaviconDataUrl(raw: string, maxBytes = 65_536): string | null {
  const match = RASTER_DATA_FAVICON.exec(raw.trim());
  if (!match) return null;
  const payload = match[2].replace(/\s+/g, "");
  const maxBase64Len = Math.ceil(maxBytes / 3) * 4 + 4;
  if (!payload || payload.length > maxBase64Len || payload.length % 4 === 1) return null;
  const buf = Buffer.from(payload, "base64");
  if (buf.byteLength === 0 || buf.byteLength > maxBytes) return null;
  const sniffed = sniffRasterFaviconMime(buf);
  if (!sniffed) return null;
  return `data:${sniffed};base64,${buf.toString("base64")}`;
}

/** Ordered list of safe favicon URLs allowed for main-process fetching (non-SVG candidates prioritized, never local/app-owned). */
export function safeFaviconUrls(urls: readonly string[], own: Iterable<string> = []): string[] {
  const ownOrigins = new Set<string>();
  for (const origin of own) {
    const parsedOwn = parse(origin);
    if (parsedOwn) ownOrigins.add(parsedOwn.origin);
  }
  const rasterFirst: string[] = [];
  const other: string[] = [];
  const seen = new Set<string>();
  for (const raw of urls) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    let clean: string | null = null;
    if (trimmed.startsWith("data:")) {
      if (trimmed.length <= 90_000) clean = sanitizeInlineFaviconDataUrl(trimmed);
    } else if (trimmed.length <= 2048) {
      const parsed = parse(trimmed);
      if (
        parsed &&
        parsed.protocol === "https:" &&
        parsed.hostname &&
        !isLocalHost(parsed.hostname) &&
        !ownOrigins.has(parsed.origin) &&
        request({ url: parsed.href, type: "image", top: parsed.origin, own }) === "allow"
      ) {
        clean = `${parsed.protocol}//${parsed.host}${parsed.pathname}${parsed.search}`;
      }
    }
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    if (/\.svg(?:$|\?)/i.test(clean)) other.push(clean);
    else rasterFirst.push(clean);
  }
  return [...rasterFirst, ...other];
}

/** First safe favicon URL allowed for main-process fetching inside the browser session (never local or app-owned origins). */
export function safeFaviconUrl(urls: readonly string[], own: Iterable<string> = []): string | null {
  return safeFaviconUrls(urls, own)[0] ?? null;
}
