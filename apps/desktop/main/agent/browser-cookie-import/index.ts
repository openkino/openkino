// Adapted from Orca. Copyright (c) 2026 Lovecast Inc. MIT; see third_party/orca/LICENSE.
import { DatabaseSync } from 'node:sqlite';
import {
  browsers,
  cookiesPath,
  detectBrowserImportSources,
  readBrowserProfileAvatarDataUrl,
  rootPath,
  safeDirectory,
} from './sources';
import { createSnapshot } from './snapshot';
import { decryptValue, readKey } from './decryption';
import {
  cookieMatchesTargetSite,
  isNonTransplantableCookieDomain,
  normalizeCookieImportDomain,
  normalizeCookieImportTargetUrl,
  targetSiteDomains,
  targetSiteScopeDomain,
  type CookieImportTargetSite,
} from './cookie-domain';

export {
  cookieMatchesTargetSite,
  detectBrowserImportSources,
  normalizeCookieImportTargetUrl,
  readBrowserProfileAvatarDataUrl,
  targetSiteDomains,
  targetSiteScopeDomain,
  type CookieImportTargetSite,
};

export type AgentBrowserCookie = {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires: number;
  httpOnly: boolean;
  secure: boolean;
  /** Absent when the source left it unspecified, so Chrome keeps its own default. */
  sameSite?: 'Strict' | 'Lax' | 'None';
};

type Row = Record<string, unknown>;
type Options = { home?: string; readKey?: typeof readKey };

function expiration(row: Row): number {
  const raw = row.expires_utc as bigint;
  return raw === 0n ? -1 : Number(raw - 11644473600000000n) / 1000000;
}

function eligible(row: Row, columns: Set<string>): boolean {
  const domain = row.host_key as string;
  if (!normalizeCookieImportDomain(domain) || isNonTransplantableCookieDomain(domain)) return false;
  if (columns.has('top_frame_site_key') && row.top_frame_site_key !== '') return false;
  const expires = expiration(row);
  return expires === -1 || expires > Date.now() / 1000;
}

export async function readBrowserImportCookies(
  input: { browser: string; profileDirectory: string; targetSite?: CookieImportTargetSite },
  options: Options = {},
): Promise<{ cookies: AgentBrowserCookie[]; skipped: number; undecryptable: number }> {
  const browser = browsers.find(entry => entry.browser === input.browser);
  if (!browser) throw new Error(`Unknown browser: ${input.browser}`);
  if (!safeDirectory(input.profileDirectory)) throw new Error('Invalid browser profile directory');
  const root = rootPath(browser.root, options.home);
  const source = cookiesPath(root, input.profileDirectory);
  if (!source) throw new Error('Chromium cookies database does not exist');
  const snapshot = createSnapshot(source);
  let rows: Row[];
  let columns: Set<string>;
  try {
    const db = new DatabaseSync(snapshot.databasePath, { readOnly: true });
    try {
      columns = new Set(
        db
          .prepare('PRAGMA table_info(cookies)')
          .all()
          .map(column => column.name as string),
      );
      const statement = db.prepare('SELECT * FROM cookies ORDER BY rowid');
      statement.setReadBigInts(true);
      rows = statement.all() as Row[];
    } finally {
      db.close();
    }
  } finally {
    snapshot.cleanup();
  }
  const scopedRows = input.targetSite
    ? rows.filter(row => typeof row.host_key === 'string' && cookieMatchesTargetSite(row.host_key, input.targetSite!))
    : rows;
  if (input.targetSite && !scopedRows.length) {
    throw new Error(`No cookies found for ${input.targetSite.siteDomain} in this browser profile.`);
  }
  const candidates = scopedRows.filter(row => eligible(row, columns));
  const needsKey = candidates.some(
    row =>
      row.encrypted_value instanceof Uint8Array && Buffer.from(row.encrypted_value).subarray(0, 3).toString() === 'v10',
  );
  const key = needsKey ? await (options.readKey ?? readKey)(browser.service, browser.account) : undefined;
  const cookies: AgentBrowserCookie[] = [];
  let skipped = scopedRows.length - candidates.length;
  let undecryptable = 0;
  for (const row of candidates) {
    const encrypted = Buffer.from(row.encrypted_value as Uint8Array);
    let value: Buffer;
    if (encrypted.length) {
      const decrypted = key && decryptValue(encrypted, key, row.host_key as string);
      if (!decrypted) {
        undecryptable++;
        skipped++;
        continue;
      }
      value = decrypted;
    } else {
      value = row.value instanceof Uint8Array ? Buffer.from(row.value) : Buffer.from(row.value as string, 'latin1');
    }
    const expires = expiration(row);
    const sameSite = Number(row.samesite);
    cookies.push({
      name: row.name as string,
      value: value.toString('latin1'),
      domain: row.host_key as string,
      path: row.path as string,
      expires,
      secure: row.is_secure === 1n,
      httpOnly: row.is_httponly === 1n,
      ...(sameSite === 0
        ? { sameSite: 'None' as const }
        : sameSite === 1
          ? { sameSite: 'Lax' as const }
          : sameSite === 2
            ? { sameSite: 'Strict' as const }
            : {}),
    });
  }
  if (!cookies.length) {
    throw new Error(
      input.targetSite
        ? `No active decryptable cookies found for ${input.targetSite.siteDomain} in this browser profile.`
        : 'No decryptable cookies in browser profile',
    );
  }
  return { cookies, skipped, undecryptable };
}

/**
 * Read-only scan of a browser profile's cookie domains against a curated list of sites.
 * Never touches Keychain and never decrypts any cookie values.
 */
export function scanBrowserImportSites(
  input: { browser: string; profileDirectory: string; targetSites: CookieImportTargetSite[] },
  options: Pick<Options, 'home'> = {},
): { siteDomain: string; cookieCount: number }[] {
  const browser = browsers.find(entry => entry.browser === input.browser);
  if (!browser) throw new Error(`Unknown browser: ${input.browser}`);
  if (!safeDirectory(input.profileDirectory)) throw new Error('Invalid browser profile directory');
  const root = rootPath(browser.root, options.home);
  const source = cookiesPath(root, input.profileDirectory);
  if (!source) return input.targetSites.map(site => ({ siteDomain: site.siteDomain, cookieCount: 0 }));
  const snapshot = createSnapshot(source);
  let rows: Row[];
  let columns: Set<string>;
  try {
    const db = new DatabaseSync(snapshot.databasePath, { readOnly: true });
    try {
      columns = new Set(
        db
          .prepare('PRAGMA table_info(cookies)')
          .all()
          .map(column => column.name as string),
      );
      const selectCols = columns.has('top_frame_site_key')
        ? 'host_key, expires_utc, top_frame_site_key'
        : 'host_key, expires_utc';
      const statement = db.prepare(`SELECT ${selectCols} FROM cookies`);
      statement.setReadBigInts(true);
      rows = statement.all() as Row[];
    } finally {
      db.close();
    }
  } finally {
    snapshot.cleanup();
  }
  const activeRows = rows.filter(row => typeof row.host_key === 'string' && eligible(row, columns));
  return input.targetSites.map(target => ({
    siteDomain: target.siteDomain,
    cookieCount: activeRows.filter(row => cookieMatchesTargetSite(row.host_key as string, target)).length,
  }));
}

/**
 * Reads and decrypts cookies for multiple user-selected sites in one database snapshot and at most
 * one Keychain read. Unselected domains are never decrypted.
 */
export async function readBrowserImportCookiesBatch(
  input: { browser: string; profileDirectory: string; targetSites: CookieImportTargetSite[] },
  options: Options = {},
): Promise<
  { targetSite: CookieImportTargetSite; cookies: AgentBrowserCookie[]; skipped: number; undecryptable: number }[]
> {
  if (!input.targetSites.length) return [];
  const browser = browsers.find(entry => entry.browser === input.browser);
  if (!browser) throw new Error(`Unknown browser: ${input.browser}`);
  if (!safeDirectory(input.profileDirectory)) throw new Error('Invalid browser profile directory');
  const root = rootPath(browser.root, options.home);
  const source = cookiesPath(root, input.profileDirectory);
  if (!source) throw new Error('Chromium cookies database does not exist');
  const snapshot = createSnapshot(source);
  let rows: Row[];
  let columns: Set<string>;
  try {
    const db = new DatabaseSync(snapshot.databasePath, { readOnly: true });
    try {
      columns = new Set(
        db
          .prepare('PRAGMA table_info(cookies)')
          .all()
          .map(column => column.name as string),
      );
      const statement = db.prepare('SELECT * FROM cookies ORDER BY rowid');
      statement.setReadBigInts(true);
      rows = statement.all() as Row[];
    } finally {
      db.close();
    }
  } finally {
    snapshot.cleanup();
  }
  const perSite = input.targetSites.map(targetSite => {
    const scopedRows = rows.filter(
      row => typeof row.host_key === 'string' && cookieMatchesTargetSite(row.host_key, targetSite),
    );
    const candidates = scopedRows.filter(row => eligible(row, columns));
    return { targetSite, scopedRows, candidates };
  });
  const needsKey = perSite.some(item =>
    item.candidates.some(
      row =>
        row.encrypted_value instanceof Uint8Array &&
        Buffer.from(row.encrypted_value).subarray(0, 3).toString() === 'v10',
    ),
  );
  const key = needsKey ? await (options.readKey ?? readKey)(browser.service, browser.account) : undefined;
  return perSite.map(({ targetSite, scopedRows, candidates }) => {
    const cookies: AgentBrowserCookie[] = [];
    let skipped = scopedRows.length - candidates.length;
    let undecryptable = 0;
    for (const row of candidates) {
      const encrypted = Buffer.from(row.encrypted_value as Uint8Array);
      let value: Buffer;
      if (encrypted.length) {
        const decrypted = key && decryptValue(encrypted, key, row.host_key as string);
        if (!decrypted) {
          undecryptable++;
          skipped++;
          continue;
        }
        value = decrypted;
      } else {
        value = row.value instanceof Uint8Array ? Buffer.from(row.value) : Buffer.from(row.value as string, 'latin1');
      }
      const expires = expiration(row);
      const sameSite = Number(row.samesite);
      cookies.push({
        name: row.name as string,
        value: value.toString('latin1'),
        domain: row.host_key as string,
        path: row.path as string,
        expires,
        secure: row.is_secure === 1n,
        httpOnly: row.is_httponly === 1n,
        ...(sameSite === 0
          ? { sameSite: 'None' as const }
          : sameSite === 1
            ? { sameSite: 'Lax' as const }
            : sameSite === 2
              ? { sameSite: 'Strict' as const }
              : {}),
      });
    }
    return { targetSite, cookies, skipped, undecryptable };
  });
}
