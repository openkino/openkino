// Adapted from Orca. Copyright (c) 2026 Lovecast Inc. MIT; see third_party/orca/LICENSE.
import { parse as parseDomain } from 'tldts';
import { canonicalSiteScopeDomain, siteScopeDomainsFor } from '../../../../../packages/shared/domain/browser-sites';

export function normalizeCookieDomain(domain: string): string | null {
  const candidate = domain.trim().replace(/^\.+/, '');
  const isBracketedIpv6 = candidate.startsWith('[') && candidate.endsWith(']');
  if (!candidate || /[/\\@?#%]/.test(candidate) || (!isBracketedIpv6 && candidate.includes(':'))) return null;
  try {
    const parsed = new URL(`https://${candidate}/`);
    const normalized = parsed.hostname.toLowerCase();
    if (
      parsed.username ||
      parsed.password ||
      parsed.port ||
      parsed.pathname !== '/' ||
      parsed.search ||
      parsed.hash ||
      normalized.endsWith('.') ||
      normalized.includes('..')
    )
      return null;
    return normalized;
  } catch {
    return null;
  }
}

export function normalizeCookieImportDomain(domain: string): string | null {
  const normalized = normalizeCookieDomain(domain);
  if (!normalized) return null;
  const parsed = parseDomain(normalized, { allowPrivateDomains: true });
  if (parsed.hostname === null) return normalized.startsWith('[') && normalized.endsWith(']') ? normalized : null;
  if (parsed.domain === null && (parsed.isIcann === true || parsed.isPrivate === true)) return null;
  return normalized;
}

export type CookieImportTargetSite = {
  /** Normalized http(s) URL stored on the browser account. */
  url: string;
  /** Lowercase hostname of the target URL. */
  host: string;
  /** Registrable site domain (eTLD+1 via PSL), or host for localhost/IPs. */
  siteDomain: string;
};

export function normalizeCookieImportTargetUrl(input: string): CookieImportTargetSite | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const withScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(withScheme);
  } catch {
    return null;
  }
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') return null;
  // Never store or echo URL-embedded credentials, query tokens, or fragments in accounts or logs.
  parsedUrl.username = '';
  parsedUrl.password = '';
  parsedUrl.search = '';
  parsedUrl.hash = '';
  const host = normalizeCookieDomain(parsedUrl.hostname);
  if (!host) return null;
  if (host !== 'localhost' && !normalizeCookieImportDomain(host)) return null;
  const parsedDomain = parseDomain(host, { allowPrivateDomains: true });
  if (host !== 'localhost' && parsedDomain.isIp !== true && !parsedDomain.domain) return null;
  const siteDomain = parsedDomain.domain ?? host;
  return { url: parsedUrl.href, host, siteDomain };
}

export function targetSiteScopeDomain(target: Pick<CookieImportTargetSite, 'siteDomain'>): string {
  return canonicalSiteScopeDomain(target.siteDomain);
}

export function targetSiteDomains(target: Pick<CookieImportTargetSite, 'siteDomain'>): readonly string[] {
  return siteScopeDomainsFor(target.siteDomain);
}

export function cookieMatchesTargetSite(cookieDomain: string, target: CookieImportTargetSite): boolean {
  const clean = normalizeCookieDomain(cookieDomain);
  if (!clean) return false;
  const parsed = parseDomain(clean, { allowPrivateDomains: true });
  const cookieSiteDomain = parsed.domain ?? clean;
  const allowed = targetSiteDomains(target);
  return allowed.some(domain => (clean === domain || clean.endsWith(`.${domain}`)) && cookieSiteDomain === domain);
}

export function isNonTransplantableCookieDomain(domain: string): boolean {
  const normalized = normalizeCookieDomain(domain);
  return normalized === 'google.com' || normalized?.endsWith('.google.com') === true;
}
