// @ts-check
/**
 * Which provider serves each verb of `openfilm get`, and the API of Studio's Settings → Services.
 *
 * Inside OpenKino, embedded Film Studio only exposes Local services (on-device transcription and cutout);
 * cloud media generation is owned by the OpenKino desktop host.
 */
import { HttpError, json, readJson } from '../http.mjs';
import { changeSettings, kindOf, modelFor, providerKey, readSettings } from '../keys.mjs';
import local from './local.mjs';

/**
 * @typedef {import('./contract.mjs').Provider} Provider @typedef {import('./contract.mjs').Verb} Verb
 * @typedef {import('../keys.mjs').ProviderSettings} ProviderSettings
 * @typedef {import('../http.mjs').Req} Req @typedef {import('../http.mjs').Res} Res
 */

const BUILT_IN = [local];
const OWN = [...BUILT_IN];

const USE_VERBS = /** @type {Verb[]} */ (['asr', 'cutout']);
export const isAudioGeneration = (/** @type {string} */ verb) => verb === 'music' || verb === 'sfx';

export const listProviders = () => OWN;

export async function freshProviders(/** @type {{ force?: boolean }} */ options = {}) {
  await Promise.all(OWN.map((p) => p.refresh?.(options)));
  return OWN;
}

/**
 * The provider `id` when it can serve `verb` now.
 * @param {string} id @param {Verb} verb @param {ProviderSettings} settings @param {boolean} strict
 */
async function named(id, verb, settings, strict) {
  const provider = OWN.find((p) => p.id === id);
  const fail = (/** @type {string} */ why) => { if (strict) throw new Error(why); return null; };
  if (!provider) return fail(`There is no provider "${id}": use ${OWN.map((p) => p.id).join(', ')}.`);
  if (provider.ready && !provider.verbs.includes(verb)) {
    return fail(`No local model for ${verb} is installed and on: install one in Settings → Services → Local services.`);
  }
  if (!provider.verbs.includes(verb)) return fail(`${provider.name} does not do ${verb}.`);
  if (!providerKey(provider, settings)) {
    return fail(`${provider.name} is turned off in Settings → Services.`);
  }
  return provider;
}

/**
 * Each kind of media with no choice goes to the first connected local provider that makes it.
 * @param {ProviderSettings} s
 */
function fill(s) {
  const connected = OWN.filter((p) => providerKey(p, s)).sort((a, b) => a.name.localeCompare(b.name));
  for (const verb of USE_VERBS) {
    if (Object.hasOwn(s.use, verb)) continue;
    const next = connected.find((p) => /** @type {readonly string[]} */ (p.verbs).includes(verb));
    if (next) s.use[verb] = next.id;
  }
}

export const providerSettings = () => readSettings();

export async function localModelsChanged() {
  await local.refresh?.();
  const settings = await readSettings();
  const before = JSON.stringify(settings.use);
  const next = structuredClone(settings);
  if (!providerKey(local, next)) for (const [verb, id] of Object.entries(next.use)) if (id === local.id) delete next.use[verb];
  for (const [verb, id] of Object.entries(next.use)) if (id === local.id && !local.verbs.includes(/** @type {Verb} */ (verb))) delete next.use[verb];
  fill(next);
  if (JSON.stringify(next.use) !== before) await changeSettings((s) => { s.use = next.use; });
}

/**
 * @param {Verb} verb @param {{ via?: string | null, settings?: ProviderSettings, recoverOnly?: boolean }} [options]
 * @returns {Promise<Provider | null>}
 */
export async function chooseProvider(verb, { via, settings, recoverOnly = false } = {}) {
  const saved = settings ?? await providerSettings();
  const kind = /** @type {Verb} */ (kindOf(verb));
  if (isAudioGeneration(kind) && saved.use[kind] === '' && !recoverOnly) return null;
  await OWN.find((p) => p.id === (via || saved.use[kind]))?.refresh?.();
  if (via) return named(via, kind, saved, true);
  const chosen = saved.use[kind];
  if (!chosen) return null;
  return named(chosen, kind, saved, false);
}

/** @param {ProviderSettings} settings */
export function shownChoices(settings) {
  const live = (/** @type {string} */ verb) => {
    const provider = OWN.find((p) => p.id === settings.use[verb]);
    return provider && providerKey(provider, settings) ? provider : null;
  };
  return {
    use: Object.fromEntries(USE_VERBS.map((v) => [v, live(v)?.id ?? null])),
    model: Object.fromEntries(USE_VERBS.map((v) => {
      const provider = live(v);
      return [v, (provider && modelFor(settings, provider, v)) ?? null];
    })),
  };
}

async function state() {
  const settings = await readSettings(undefined, { strict: true });
  await freshProviders();
  return {
    providers: OWN.map((p) => {
      const key = providerKey(p, settings);
      return {
        id: p.id, name: p.name, verbs: p.verbs, models: p.models ?? {}, keysUrl: p.keysUrl, pricingUrl: p.pricingUrl, env: p.env, envKey: false,
        ...(p.ready ? { noKey: true } : {}), source: key?.source ?? null, last4: null,
        signIn: false, account: null,
      };
    }),
    signingIn: { provider: null, error: null, errorFor: null },
    ...shownChoices(settings),
    custom: [],
    librarySearch: null,
  };
}

/**
 * Studio's `/api/providers/*` (local models only).
 * @param {Req} req @param {Res} res @param {string[]} parts
 * @param {{ openBrowser: (url: string) => void }} _options
 */
export async function providersRoute(req, res, parts, _options) {
  if (!parts.length && req.method === 'GET') return json(res, 200, await state());
  if (parts.length === 2 && parts[1] === 'key') {
    const provider = OWN.find((p) => p.id === parts[0]);
    if (!provider || !provider.ready) throw new HttpError(404, 'no such provider');
    if (req.method === 'PUT') {
      await provider.refresh?.();
      await changeSettings((s) => { s.off = s.off.filter((id) => id !== provider.id); fill(s); });
      return json(res, 200, await state());
    }
    if (req.method === 'DELETE') {
      await changeSettings((s) => {
        if (!s.off.includes(provider.id)) s.off.push(provider.id);
        for (const [verb, id] of Object.entries(s.use)) {
          if (id === provider.id) delete s.use[verb];
        }
        fill(s);
      });
      return json(res, 200, await state());
    }
  }
  if (parts.length === 1 && parts[0] === 'use' && req.method === 'PUT') {
    await freshProviders();
    const { verb, provider, model } = /** @type {{ verb?: unknown, provider?: unknown, model?: unknown }} */ (await readJson(req));
    const kind = USE_VERBS.find((v) => v === verb);
    if (!kind) throw new HttpError(400, `verb: one of ${USE_VERBS.join(', ')}`);
    const id = provider == null || provider === '' ? null : String(provider);
    if (id !== null && !OWN.some((p) => p.id === id && p.verbs.includes(kind))) throw new HttpError(400, `${id} cannot do ${kind}`);
    const models = OWN.find((p) => p.id === id)?.models?.[kind] ?? [];
    const namedModel = model == null || model === '' ? null : models.find((m) => m.id === model);
    if (model != null && model !== '' && !namedModel) throw new HttpError(400, `${id ?? 'no provider'} has no model ${String(model)} for ${kind}`);
    await changeSettings((s) => {
      if (id !== null) s.use[kind] = id; else delete s.use[kind];
      if (namedModel && namedModel !== models[0]) s.model[kind] = namedModel.id; else delete s.model[kind];
    });
    return json(res, 200, await state());
  }
  throw new HttpError(404, 'no such API');
}
