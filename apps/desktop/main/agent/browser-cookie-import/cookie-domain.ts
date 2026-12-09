// Adapted from Orca. Copyright (c) 2026 Lovecast Inc. MIT; see third_party/orca/LICENSE.
import { parse as parseDomain } from "tldts";

export function normalizeCookieDomain(domain: string): string | null {
  const candidate = domain.trim().replace(/^\.+/, "");
  const isBracketedIpv6 = candidate.startsWith("[") && candidate.endsWith("]");
  if (!candidate || /[/\\@?#%]/.test(candidate) || (!isBracketedIpv6 && candidate.includes(":"))) return null;
  try {
    const parsed = new URL(`https://${candidate}/`);
    const normalized = parsed.hostname.toLowerCase();
    if (parsed.username || parsed.password || parsed.port || parsed.pathname !== "/" || parsed.search || parsed.hash || normalized.endsWith(".") || normalized.includes("..")) return null;
    return normalized;
  } catch {
    return null;
  }
}

export function normalizeCookieImportDomain(domain: string): string | null {
  const normalized = normalizeCookieDomain(domain);
  if (!normalized) return null;
  const parsed = parseDomain(normalized, { allowPrivateDomains: true });
  if (parsed.hostname === null) return normalized.startsWith("[") && normalized.endsWith("]") ? normalized : null;
  if (parsed.domain === null && (parsed.isIcann === true || parsed.isPrivate === true)) return null;
  return normalized;
}

export function isNonTransplantableCookieDomain(domain: string): boolean {
  const normalized = normalizeCookieDomain(domain);
  return normalized === "google.com" || normalized?.endsWith(".google.com") === true;
}
