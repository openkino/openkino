// @ts-check
/**
 * Local service preferences for embedded Film Studio (which local model serves transcription or cutout, and on/off state).
 *
 * Stored in `<studioHome>/providers.json`. Embedded OpenKino Film Studio never reads, decrypts, or writes third-party
 * provider API keys or custom services, and leaves any unrelated fields on disk untouched only when absent.
 */
import { randomBytes } from 'node:crypto';
import { chmod, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { studioHome } from './projects.mjs';
import { replaceFile } from './atomic.mjs';

/** @typedef {import('./providers/contract.mjs').Provider} Provider */
/**
 * @typedef {{ use: Record<string, string>, model: Record<string, string>, off: string[], libraryOff: boolean }} ProviderSettings
 */

export const providersFile = () => join(studioHome(), 'providers.json');

const plain = (/** @type {unknown} */ v) => v && typeof v === 'object' && !Array.isArray(v) ? /** @type {Record<string, unknown>} */ (v) : {};
const strings = (/** @type {unknown} */ v) => /** @type {Record<string, string>} */ (Object.fromEntries(Object.entries(plain(v)).filter(([, s]) => typeof s === 'string')));

/**
 * Read local service selections. Only ENOENT returns empty defaults; corrupted or unreadable files fail loudly.
 */
export async function readSettings(file = providersFile(), _options = {}) {
  try {
    const info = await stat(file);
    if (process.platform !== 'win32' && info.mode & 0o077) await chmod(file, 0o600).catch(() => {});
    const raw = plain(JSON.parse(await readFile(file, 'utf8')));
    const use = Object.fromEntries(Object.entries(strings(raw.use)).filter(([, id]) => id === 'local'));
    const off = Array.isArray(raw.off) ? raw.off.filter((id) => id === 'local') : [];
    const model = strings(raw.model);
    return /** @type {ProviderSettings} */ ({ use, model, off, libraryOff: raw.libraryOff === true });
  } catch (e) {
    const code = /** @type {NodeJS.ErrnoException} */ (e).code;
    if (code === 'ENOENT') {
      return /** @type {ProviderSettings} */ ({ use: {}, model: {}, off: [], libraryOff: false });
    }
    throw e;
  }
}

/** @param {string} verb */
export const kindOf = (verb) => (verb === 'voice' ? 'tts' : verb === 'web-fetch' ? 'web-search' : verb);

/**
 * @param {ProviderSettings} settings @param {Provider} provider @param {string} verb
 */
export function modelFor(settings, provider, verb) {
  const kind = kindOf(verb);
  const models = provider.models?.[/** @type {import('./providers/contract.mjs').Verb} */ (kind)] ?? [];
  return (models.find((m) => m.id === settings.model[kind]) ?? models[0])?.id;
}

/** @type {Promise<unknown>} */
let changing = Promise.resolve();

/** Persist only local service choices; never write back legacy keys or custom services. */
export function changeSettings(/** @type {(s: ProviderSettings) => void} */ edit, file = providersFile()) {
  const next = changing.catch(() => {}).then(async () => {
    const settings = await readSettings(file);
    edit(settings);
    await mkdir(dirname(file), { recursive: true, mode: 0o700 });
    const tmp = `${file}.${randomBytes(6).toString('hex')}.tmp`;
    await writeFile(tmp, `${JSON.stringify({
      use: settings.use,
      model: settings.model,
      off: settings.off,
      libraryOff: settings.libraryOff,
    }, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    await replaceFile(tmp, file);
    return settings;
  });
  changing = next;
  return next;
}

/**
 * Only on-device local providers (`provider.ready`) are active; third-party key or environment credentials are never read.
 * @param {Provider} provider @param {ProviderSettings} settings
 * @returns {{ key: string, source: 'file', env: string } | null}
 */
export function providerKey(provider, settings) {
  if (provider.ready) return !settings.off?.includes(provider.id) && provider.ready() ? { key: '', source: 'file', env: '' } : null;
  return null;
}
