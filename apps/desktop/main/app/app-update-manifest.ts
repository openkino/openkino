export const OPENKINO_SITE_ORIGIN = "https://openkino.app";

const SEMVER_PATTERN = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

type ParsedSemver = {
  major: number;
  minor: number;
  patch: number;
  prerelease: string[];
};

function parseSemver(raw: string): ParsedSemver | null {
  const match = SEMVER_PATTERN.exec(raw.trim());
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = Number(match[3]);
  if (!Number.isSafeInteger(major) || !Number.isSafeInteger(minor) || !Number.isSafeInteger(patch)) return null;
  const prerelease = match[4] ? match[4].split(".") : [];
  return { major, minor, patch, prerelease };
}

/**
 * Compares two SemVer strings (`X.Y.Z` with optional `-prerelease`).
 * Returns >0 if `a > b`, 0 if equal, <0 if `a < b`.
 */
export function compareSemver(a: string, b: string): number {
  const left = parseSemver(a);
  const right = parseSemver(b);
  if (!left || !right) {
    throw new Error(`Invalid semver comparison: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
  }
  if (left.major !== right.major) return left.major - right.major;
  if (left.minor !== right.minor) return left.minor - right.minor;
  if (left.patch !== right.patch) return left.patch - right.patch;
  if (left.prerelease.length === 0 && right.prerelease.length === 0) return 0;
  if (left.prerelease.length === 0) return 1;
  if (right.prerelease.length === 0) return -1;
  const length = Math.min(left.prerelease.length, right.prerelease.length);
  for (let i = 0; i < length; i += 1) {
    const l = left.prerelease[i];
    const r = right.prerelease[i];
    if (l === r) continue;
    const lNumeric = /^\d+$/.test(l);
    const rNumeric = /^\d+$/.test(r);
    if (lNumeric && rNumeric) return Number(l) - Number(r);
    if (lNumeric !== rNumeric) return lNumeric ? -1 : 1;
    return l < r ? -1 : 1;
  }
  return left.prerelease.length - right.prerelease.length;
}

export function isAllowedDownloadUrl(rawUrl: string, siteOrigin = OPENKINO_SITE_ORIGIN): boolean {
  try {
    const allowedOrigin = new URL(siteOrigin).origin;
    const parsed = new URL(rawUrl);
    return parsed.protocol === "https:" && parsed.origin === allowedOrigin;
  } catch {
    return false;
  }
}

function resolveDownloadUrl(rawUrl: unknown, siteOrigin: string): string {
  const base = new URL(siteOrigin);
  const fallback = `${base.origin}/download/`;
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return fallback;
  try {
    const resolved = new URL(rawUrl.trim(), base.origin);
    if (resolved.origin !== base.origin || resolved.protocol !== base.protocol) {
      return fallback;
    }
    return resolved.toString();
  } catch {
    return fallback;
  }
}

/**
 * Resolves a manual update notice from `/api/releases/current` JSON.
 * Returns `null` when no newer valid release is available.
 */
export function resolveManualUpdate(
  manifest: unknown,
  currentVersion: string,
  platform: NodeJS.Platform,
  arch: string,
  siteOrigin = OPENKINO_SITE_ORIGIN,
): { version: string; downloadUrl: string } | null {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) return null;
  const record = manifest as Record<string, unknown>;
  if (record.available !== true) return null;
  const version = typeof record.version === "string" ? record.version.trim() : "";
  if (!parseSemver(version) || !parseSemver(currentVersion)) return null;
  if (compareSemver(version, currentVersion) <= 0) return null;

  const entryKey =
    platform === "win32" ? "winX64"
    : platform === "darwin" ? (arch === "x64" ? "macIntel" : "macArm64")
    : undefined;
  const entry = entryKey ? record[entryKey] : undefined;
  const rawUrl =
    entry && typeof entry === "object" && !Array.isArray(entry)
      ? (entry as Record<string, unknown>).url
      : undefined;

  return {
    version,
    downloadUrl: resolveDownloadUrl(rawUrl, siteOrigin),
  };
}
