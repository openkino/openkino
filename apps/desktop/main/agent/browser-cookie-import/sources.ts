// Adapted from Orca. Copyright (c) 2026 Lovecast Inc. MIT; see third_party/orca/LICENSE.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { BrowserImportSource } from '../../../../../packages/shared/ipc/types';

export const browsers = [
  {
    browser: 'chrome',
    label: 'Google Chrome',
    root: 'Google/Chrome',
    service: 'Chrome Safe Storage',
    account: 'Chrome',
  },
  {
    browser: 'edge',
    label: 'Microsoft Edge',
    root: 'Microsoft Edge',
    service: 'Microsoft Edge Safe Storage',
    account: 'Microsoft Edge',
  },
  { browser: 'arc', label: 'Arc', root: 'Arc/User Data', service: 'Arc Safe Storage', account: 'Arc' },
  {
    browser: 'chromium',
    label: 'Brave',
    root: 'BraveSoftware/Brave-Browser',
    service: 'Brave Safe Storage',
    account: 'Brave',
  },
  { browser: 'comet', label: 'Comet', root: 'Comet', service: 'Comet Safe Storage', account: 'Comet' },
  { browser: 'helium', label: 'Helium', root: 'net.imput.helium', service: 'Helium Storage Key', account: 'Helium' },
  { browser: 'vivaldi', label: 'Vivaldi', root: 'Vivaldi', service: 'Vivaldi Safe Storage', account: 'Vivaldi' },
];

export function safeDirectory(directory: string): boolean {
  return (
    directory.length > 0 &&
    directory !== '.' &&
    !directory.includes('\0') &&
    !directory.includes('/') &&
    !directory.includes('\\') &&
    !directory.includes('..')
  );
}

export function rootPath(root: string, home = homedir()): string {
  return join(home, 'Library', 'Application Support', root);
}

export function cookiesPath(root: string, directory: string): string | undefined {
  const profile = join(root, directory);
  return [join(profile, 'Network', 'Cookies'), join(profile, 'Cookies')].find(existsSync);
}

const PROFILE_AVATAR_MAX_BYTES = 256 * 1024;

function sniffProfileAvatarMime(bytes: Buffer): string | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  )
    return 'image/png';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38 &&
    (bytes[4] === 0x37 || bytes[4] === 0x39) &&
    bytes[5] === 0x61
  )
    return 'image/gif';
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  )
    return 'image/webp';
  return null;
}

function readLocalProfileAvatar(root: string, directory: string, fileName?: unknown): string | undefined {
  if (!safeDirectory(directory)) return undefined;
  const candidates = [
    ...(typeof fileName === 'string' && safeDirectory(fileName) ? [fileName] : []),
    'Google Profile Picture.png',
  ];
  for (const candidate of candidates) {
    const picPath = join(root, directory, candidate);
    if (!existsSync(picPath)) continue;
    try {
      const bytes = readFileSync(picPath);
      if (!bytes.length || bytes.length > PROFILE_AVATAR_MAX_BYTES) continue;
      const mime = sniffProfileAvatarMime(bytes);
      if (!mime) continue;
      return `data:${mime};base64,${bytes.toString('base64')}`;
    } catch {
      continue;
    }
  }
  return undefined;
}

export function readBrowserProfileAvatarDataUrl(
  browserName: string,
  profileDirectory: string,
  home = homedir(),
): string | undefined {
  const entry = browsers.find(item => item.browser === browserName);
  if (!entry || !safeDirectory(profileDirectory)) return undefined;
  const root = rootPath(entry.root, home);
  if (!existsSync(root)) return undefined;
  let fileName: unknown;
  try {
    const statePath = join(root, 'Local State');
    if (existsSync(statePath)) {
      const state = JSON.parse(readFileSync(statePath, 'utf8')) as {
        profile?: { info_cache?: Record<string, { gaia_picture_file_name?: unknown }> };
      };
      fileName = state?.profile?.info_cache?.[profileDirectory]?.gaia_picture_file_name;
    }
  } catch {
    /* fallback to default picture filename */
  }
  return readLocalProfileAvatar(root, profileDirectory, fileName);
}

export async function detectBrowserImportSources(home = homedir()): Promise<BrowserImportSource[]> {
  const sources: BrowserImportSource[] = [];
  for (const browser of browsers) {
    const root = rootPath(browser.root, home);
    if (!existsSync(root)) continue;
    const statePath = join(root, 'Local State');
    let state:
      { profile?: { info_cache?: Record<string, { name?: string; gaia_picture_file_name?: unknown }> } } | undefined;
    try {
      state = existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : undefined;
    } catch {
      state = undefined;
    }
    const cache = state?.profile?.info_cache;
    const entries: [string, unknown][] =
      cache && Object.keys(cache).length ? Object.entries(cache) : [['Default', { name: 'Default' }]];
    const profiles = entries.flatMap(([directory, info]) => {
      if (!safeDirectory(directory) || !cookiesPath(root, directory)) return [];
      const rec = info as { name?: string; gaia_picture_file_name?: unknown };
      const name = rec.name ?? directory;
      const avatarDataUrl = readLocalProfileAvatar(root, directory, rec.gaia_picture_file_name);
      return [{ directory, name, ...(avatarDataUrl ? { avatarDataUrl } : {}) }];
    });
    if (profiles.length) sources.push({ browser: browser.browser, label: browser.label, profiles });
  }
  return sources;
}
