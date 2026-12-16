import type { Session } from "electron";
import type { AgentBrowserCookie, CookieImportTargetSite } from "./browser-cookie-import";
import {
  cookieMatchesTargetSite,
  isNonTransplantableCookieDomain,
  normalizeCookieImportDomain,
} from "./browser-cookie-import/cookie-domain";

/**
 * Login cookies into the built-in browser's session. Two sources produce the same cookie shape:
 * the macOS keychain import of a local Chromium profile (browser-cookie-import), and a file the person exports
 * from their own browser on any platform (JSON from cookie-export extensions, or Netscape cookies.txt).
 */

const SAME_SITE: Record<string, "Strict" | "Lax" | "None"> = {
  strict: "Strict",
  lax: "Lax",
  none: "None",
  no_restriction: "None",
};

/** Parse an exported cookie file: a JSON array (Cookie-Editor / EditThisCookie / Playwright) or Netscape cookies.txt. */
export function parseCookieFile(text: string): { cookies: AgentBrowserCookie[]; skipped: number } {
  const trimmed = text.replace(/^\ufeff/, "").trim();
  const rows: AgentBrowserCookie[] = [];
  let total = 0;
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    const parsed = JSON.parse(trimmed) as unknown;
    const list = Array.isArray(parsed) ? parsed : (parsed as { cookies?: unknown }).cookies;
    if (!Array.isArray(list))
      throw new Error("Invalid cookie file format: expected a JSON array or Netscape cookies.txt");
    for (const raw of list as Record<string, unknown>[]) {
      total++;
      const expires = Number(raw.expirationDate ?? raw.expires ?? -1);
      const hostOnly = raw.hostOnly === true;
      const domain = String(raw.domain ?? "");
      const sameSite = SAME_SITE[String(raw.sameSite ?? "").toLowerCase()];
      rows.push({
        name: String(raw.name ?? ""),
        value: String(raw.value ?? ""),
        domain: hostOnly ? domain.replace(/^\.+/, "") : domain,
        path: String(raw.path ?? "/") || "/",
        expires: raw.session === true || !Number.isFinite(expires) || expires <= 0 ? -1 : expires,
        httpOnly: raw.httpOnly === true,
        secure: raw.secure === true,
        ...(sameSite ? { sameSite } : {}),
      });
    }
  } else {
    for (const line of trimmed.split(/\r?\n/)) {
      const httpOnly = line.startsWith("#HttpOnly_");
      if (!line.trim() || (line.startsWith("#") && !httpOnly)) continue;
      total++;
      const parts = (httpOnly ? line.slice("#HttpOnly_".length) : line).split("\t");
      if (parts.length < 7) continue;
      const [domain, includeSubdomains, path, secure, expires, name, ...value] = parts;
      const seconds = Number(expires);
      rows.push({
        name,
        value: value.join("\t"),
        domain:
          includeSubdomains === "TRUE" && !domain.startsWith(".")
            ? `.${domain}`
            : includeSubdomains === "FALSE"
              ? domain.replace(/^\.+/, "")
              : domain,
        path: path || "/",
        expires: seconds > 0 ? seconds : -1,
        httpOnly,
        secure: secure === "TRUE",
      });
    }
  }
  const now = Date.now() / 1000;
  const cookies = rows.filter(
    cookie =>
      cookie.name &&
      normalizeCookieImportDomain(cookie.domain) &&
      !isNonTransplantableCookieDomain(cookie.domain) &&
      (cookie.expires === -1 || cookie.expires > now),
  );
  return { cookies, skipped: total - cookies.length };
}

/**
 * Electron's shape for one cookie. A domain with a leading dot is a domain cookie; without one it is host-only, which
 * Electron expresses by leaving `domain` out and putting the host in `url`.
 */
export function electronCookie(cookie: AgentBrowserCookie): Electron.CookiesSetDetails {
  const host = cookie.domain.replace(/^\.+/, "");
  return {
    url: `${cookie.secure ? "https" : "http"}://${host}${cookie.path.startsWith("/") ? cookie.path : `/${cookie.path}`}`,
    name: cookie.name,
    value: cookie.value,
    path: cookie.path,
    ...(cookie.domain.startsWith(".") && !cookie.name.startsWith("__Host-") ? { domain: cookie.domain } : {}),
    secure: cookie.secure,
    httpOnly: cookie.httpOnly,
    ...(cookie.expires > 0 ? { expirationDate: cookie.expires } : {}),
    sameSite:
      cookie.sameSite === "Strict"
        ? "strict"
        : cookie.sameSite === "Lax"
          ? "lax"
          : cookie.sameSite === "None"
            ? "no_restriction"
            : "unspecified",
  };
}

/** Write cookies into the session; a cookie Chromium itself rejects is counted, the rest still land. */
export async function setSessionCookies(
  ses: Session,
  cookies: AgentBrowserCookie[],
): Promise<{ imported: number; rejected: number; firstError?: string }> {
  let imported = 0,
    rejected = 0,
    firstError: string | undefined;
  for (const cookie of cookies) {
    try {
      await ses.cookies.set(electronCookie(cookie));
      imported++;
    } catch (error) {
      rejected++;
      firstError ??= `${cookie.name}@${cookie.domain}: ${error instanceof Error ? error.message : String(error)}`;
    }
  }
  await ses.cookies.flushStore();
  return { imported, rejected, ...(firstError ? { firstError } : {}) };
}

/** Remove all cookies belonging to `targetSite` from the built-in browser session, leaving other sites untouched. */
export async function clearSessionCookiesForSite(ses: Session, targetSite: CookieImportTargetSite): Promise<number> {
  const all = await ses.cookies.get({});
  let removed = 0;
  for (const cookie of all) {
    if (!cookie.domain || !cookieMatchesTargetSite(cookie.domain, targetSite)) continue;
    const host = cookie.domain.replace(/^\.+/, "");
    const url = `${cookie.secure ? "https" : "http"}://${host}${cookie.path?.startsWith("/") ? cookie.path : `/${cookie.path ?? ""}`}`;
    await ses.cookies.remove(url, cookie.name);
    removed++;
  }
  if (removed) await ses.cookies.flushStore();
  return removed;
}

/** Read live cookies from the built-in browser session in the shared Agent/yt-dlp cookie shape. */
export async function readSessionCookies(
  ses: Session,
  targetSite?: CookieImportTargetSite,
): Promise<AgentBrowserCookie[]> {
  const all = await ses.cookies.get({});
  const out: AgentBrowserCookie[] = [];
  for (const cookie of all) {
    if (!cookie.domain || !cookie.name) continue;
    if (targetSite && !cookieMatchesTargetSite(cookie.domain, targetSite)) continue;
    const sameSite =
      cookie.sameSite === "strict"
        ? "Strict"
        : cookie.sameSite === "lax"
          ? "Lax"
          : cookie.sameSite === "no_restriction"
            ? "None"
            : undefined;
    out.push({
      name: cookie.name,
      value: cookie.value,
      domain: cookie.domain,
      path: cookie.path || "/",
      expires: typeof cookie.expirationDate === "number" && cookie.expirationDate > 0 ? cookie.expirationDate : -1,
      httpOnly: Boolean(cookie.httpOnly),
      secure: Boolean(cookie.secure),
      ...(sameSite ? { sameSite } : {}),
    });
  }
  return out;
}
