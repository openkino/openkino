import { lookup as dnsLookupAll } from 'node:dns/promises';

export const CLI_BYOK_SERVICES = [
  {
    id: 'openkino',
    label: 'OpenKino API',
    envVar: 'OPENKINO_API_KEY',
    authScheme: 'bearer',
    defaultBaseUrl: 'https://desktop.openkino.app/v1',
    allowedHosts: ['desktop.openkino.app'],
    probePath: '/models',
  },
  {
    id: 'fal',
    label: 'fal.ai',
    envVar: 'FAL_KEY',
    authScheme: 'key',
    defaultBaseUrl: 'https://fal.run/openrouter/router/openai/v1',
    allowedHosts: ['fal.run', 'queue.fal.run', 'api.fal.ai', 'rest.alpha.fal.ai'],
    probePath: '/models',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    envVar: 'OPENROUTER_API_KEY',
    authScheme: 'bearer',
    defaultBaseUrl: 'https://openrouter.ai/api/v1',
    allowedHosts: ['openrouter.ai'],
    probePath: '/auth/key',
  },
  {
    id: 'openai-compatible',
    label: 'Custom OpenAI-compatible',
    envVar: 'OPENKINO_CUSTOM_API_KEY',
    baseUrlEnvVar: 'OPENKINO_CUSTOM_BASE_URL',
    authScheme: 'bearer',
    defaultBaseUrl: '',
    allowedHosts: [],
    probePath: '/models',
  },
];

const SERVICE_MAP = new Map(CLI_BYOK_SERVICES.map(item => [item.id, item]));

export function maskHint(key) {
  const trimmed = String(key ?? '').trim();
  return trimmed.length >= 8 ? `••••${trimmed.slice(-4)}` : '••••';
}

export function redactCliSecrets(text, secrets = []) {
  let out = String(text ?? '');
  const sorted = [...new Set(secrets.filter(s => typeof s === 'string' && s.trim().length >= 6).map(s => s.trim()))]
    .sort((a, b) => b.length - a.length);
  for (const s of sorted) out = out.split(s).join('[REDACTED]');
  return out
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=:-]{6,}/gi, '$1[REDACTED]')
    .replace(/(\bKey\s+)[A-Za-z0-9_-]{4,}:[A-Za-z0-9_-]{4,}/gi, '$1[REDACTED]')
    .replace(/\bok_live_[a-f0-9]{16,}\b/gi, '[REDACTED]')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, '[REDACTED]');
}

function isLoopback(host) {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h === '127.0.0.1' || h === '::1';
}

function isPrivateIp(ip) {
  const clean = ip.trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  const v4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(clean);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127)
      || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || a >= 224;
  }
  if (clean === '::' || clean === '::1') return true;
  if (clean.startsWith('::ffff:')) return isPrivateIp(clean.slice(7));
  if (/^(fc|fd|fe[89ab]|ff)/i.test(clean)) return true;
  return false;
}

export function validateCliBaseUrl(raw) {
  const trimmed = String(raw ?? '').trim().replace(/\/+$/, '');
  if (!trimmed) return { ok: false, reason: 'Base URL is required.' };
  let url;
  try {
    url = new URL(trimmed);
  } catch {
    return { ok: false, reason: 'Invalid base URL.' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, reason: 'Base URL must use https:// (or http:// for localhost).' };
  }
  if (url.username || url.password) {
    return { ok: false, reason: 'Base URL must not include embedded credentials.' };
  }
  const host = url.hostname.toLowerCase();
  if (host === 'openfilm.dev' || host.endsWith('.openfilm.dev')) {
    return { ok: false, reason: 'Host openfilm.dev is not allowed.' };
  }
  const loopback = isLoopback(host);
  if (!loopback && url.protocol !== 'https:') {
    return { ok: false, reason: 'Non-loopback base URL must use https://.' };
  }
  if (!loopback && isPrivateIp(host)) {
    return { ok: false, reason: 'Private or reserved IP addresses are not allowed.' };
  }
  return { ok: true, url, loopback, normalized: trimmed };
}

/**
 * Reads BYOK environment variables without ever reading or writing plaintext key files on disk.
 * Returns only safe summary metadata (configured booleans and last-4 hints).
 */
export function readByokEnv(env = process.env) {
  const services = {};
  const configured = [];
  for (const def of CLI_BYOK_SERVICES) {
    const rawKey = typeof env[def.envVar] === 'string' ? env[def.envVar].trim() : '';
    const hasKey = Boolean(rawKey && !/[\r\n]/.test(rawKey));
    let baseUrl = def.defaultBaseUrl;
    let baseUrlError;
    if (def.id === 'openai-compatible') {
      const rawUrl = typeof env[def.baseUrlEnvVar] === 'string' ? env[def.baseUrlEnvVar].trim() : '';
      if (rawUrl) {
        const checked = validateCliBaseUrl(rawUrl);
        if (checked.ok) baseUrl = checked.normalized;
        else baseUrlError = checked.reason;
      }
    }
    const ready = def.id === 'openai-compatible' ? hasKey && Boolean(baseUrl) && !baseUrlError : hasKey;
    if (ready) configured.push(def.id);
    services[def.id] = {
      id: def.id,
      label: def.label,
      envVar: def.envVar,
      configured: ready,
      ...(hasKey ? { keyHint: maskHint(rawKey) } : {}),
      ...(baseUrl ? { baseUrl } : {}),
      ...(baseUrlError ? { baseUrlError } : {}),
    };
  }
  return {
    source: 'environment-only',
    configured,
    services,
  };
}

/**
 * Zero-cost connectivity probe using environment variables only.
 * Enforces redirect: "manual", 1-to-1 host binding, DNS private-IP blocking, and secret redaction.
 */
export async function checkByokEnvConnection(serviceId, env = process.env, opts = {}) {
  const def = SERVICE_MAP.get(serviceId);
  if (!def) return { ok: false, service: serviceId, error: `Unknown BYOK service: ${serviceId}` };
  const apiKey = typeof env[def.envVar] === 'string' ? env[def.envVar].trim() : '';
  if (!apiKey || /[\r\n]/.test(apiKey)) {
    return { ok: false, service: serviceId, error: `Missing or invalid ${def.envVar} environment variable.` };
  }
  const secrets = [apiKey];
  try {
    let baseUrl = def.defaultBaseUrl;
    if (def.id === 'openai-compatible') {
      const checked = validateCliBaseUrl(env[def.baseUrlEnvVar] ?? '');
      if (!checked.ok) return { ok: false, service: serviceId, error: checked.reason };
      baseUrl = checked.normalized;
      if (!checked.loopback) {
        const lookup = opts.dnsLookup ?? (async (hostname) => (await dnsLookupAll(hostname, { all: true, verbatim: true })).map(r => r.address));
        const ips = await lookup(checked.url.hostname);
        if (!ips.length || ips.some(isPrivateIp)) {
          return { ok: false, service: serviceId, error: 'Custom base URL resolves to private or reserved IP.' };
        }
      }
    }
    const targetUrl = new URL(`${baseUrl}${def.probePath}`);
    if (def.id !== 'openai-compatible' && !def.allowedHosts.includes(targetUrl.hostname.toLowerCase())) {
      return { ok: false, service: serviceId, error: `Host ${targetUrl.hostname} is not allowed for ${def.id}.` };
    }
    const authValue = def.authScheme === 'key' ? `Key ${apiKey}` : `Bearer ${apiKey}`;
    const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
    const response = await fetchImpl(targetUrl.toString(), {
      method: 'GET',
      headers: { Authorization: authValue },
      redirect: 'manual',
      signal: opts.signal ?? AbortSignal.timeout(15_000),
    });
    if ((response.status >= 300 && response.status <= 399) || response.type === 'opaqueredirect') {
      await response.body?.cancel().catch(() => undefined);
      return { ok: false, service: serviceId, error: 'Blocked unexpected HTTP redirect.' };
    }
    const raw = await response.text();
    if (!response.ok) {
      return { ok: false, service: serviceId, error: redactCliSecrets(`HTTP ${response.status}: ${raw.slice(0, 160)}`, secrets) };
    }
    return { ok: true, service: serviceId, status: response.status };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, service: serviceId, error: redactCliSecrets(message, secrets) };
  }
}
