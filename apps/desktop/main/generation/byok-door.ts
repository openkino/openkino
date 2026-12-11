import { lookup as dnsLookupAll } from "node:dns/promises";
import {
  byokService,
  isPrivateOrReservedIp,
  validateSafeBaseUrl,
  type ByokServiceId,
} from "../../../../packages/shared/ipc/byok";

export type DnsLookup = (hostname: string) => Promise<string[]>;

const defaultDnsLookup: DnsLookup = async (hostname: string): Promise<string[]> => {
  const unbracketed = hostname.replace(/^\[|\]$/g, "");
  const records = await dnsLookupAll(unbracketed, { all: true, verbatim: true });
  return records.map(record => record.address);
};

export function redactSecrets(text: string, secrets?: Iterable<string>): string {
  let result = text;
  if (secrets) {
    const candidates = new Set<string>();
    for (const secret of secrets) {
      if (typeof secret !== "string") continue;
      if (secret.length >= 6) candidates.add(secret);
      const trimmed = secret.trim();
      if (trimmed.length >= 6) candidates.add(trimmed);
    }
    const sorted = [...candidates].sort((a, b) => b.length - a.length);
    for (const secret of sorted) {
      result = result.split(secret).join("[REDACTED]");
    }
  }
  return result
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=:-]{6,}/gi, "$1[REDACTED]")
    .replace(/(\bKey\s+)[A-Za-z0-9_-]{4,}:[A-Za-z0-9_-]{4,}/gi, "$1[REDACTED]")
    .replace(/\bok_live_[a-f0-9]{16,}\b/gi, "[REDACTED]")
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, "[REDACTED]");
}

export async function assertByokUrlAllowed(opts: {
  service: ByokServiceId;
  targetUrl: string;
  customBaseUrl?: string;
  dnsLookup?: DnsLookup;
}): Promise<URL> {
  const target = validateSafeBaseUrl(opts.targetUrl);
  if (!target.ok) {
    throw new Error(`BYOK request blocked: ${target.reason}`);
  }

  const url = target.url;
  if (opts.service !== "openai-compatible") {
    if (url.protocol !== "https:") {
      throw new Error(`BYOK request blocked: ${opts.service} requires https://.`);
    }
    const def = byokService(opts.service);
    const host = url.hostname.toLowerCase();
    if (!def.allowedHosts.includes(host)) {
      throw new Error(`BYOK request blocked: host ${host} is not allowed for ${opts.service}.`);
    }
    return url;
  }

  if (!opts.customBaseUrl) {
    throw new Error("BYOK request blocked: custom base URL is required for openai-compatible.");
  }
  const custom = validateSafeBaseUrl(opts.customBaseUrl);
  if (!custom.ok) {
    throw new Error(`BYOK request blocked: invalid custom base URL: ${custom.reason}`);
  }
  if (url.origin !== custom.url.origin) {
    throw new Error(
      `BYOK request blocked: target origin ${url.origin} does not match configured base URL ${custom.url.origin}.`,
    );
  }

  if (!custom.isLoopback) {
    const lookup = opts.dnsLookup ?? defaultDnsLookup;
    const resolvedIps = await lookup(url.hostname);
    if (!resolvedIps.length) {
      throw new Error(`BYOK request blocked: DNS lookup returned no addresses for ${url.hostname}.`);
    }
    for (const ip of resolvedIps) {
      if (isPrivateOrReservedIp(ip)) {
        throw new Error(`BYOK request blocked: host ${url.hostname} resolves to private or reserved IP.`);
      }
    }
  }

  return url;
}

export async function byokFetch(opts: {
  service: ByokServiceId;
  url: string;
  apiKey: string;
  customBaseUrl?: string;
  method?: string;
  headers?: Record<string, string>;
  body?: BodyInit | null;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  dnsLookup?: DnsLookup;
  activeSecrets?: Iterable<string>;
}): Promise<Response> {
  const trimmedKey = opts.apiKey.trim();
  const secrets: string[] = [opts.apiKey];
  if (opts.activeSecrets) {
    for (const secret of opts.activeSecrets) {
      secrets.push(secret);
    }
  }

  if (!trimmedKey) {
    throw new Error(`BYOK request blocked: missing API key for ${opts.service}.`);
  }

  const allowedUrl = await assertByokUrlAllowed({
    service: opts.service,
    targetUrl: opts.url,
    customBaseUrl: opts.customBaseUrl,
    dnsLookup: opts.dnsLookup,
  });

  const def = byokService(opts.service);
  const headers = new Headers(opts.headers);
  const authValue = def.authScheme === "key" ? `Key ${trimmedKey}` : `Bearer ${trimmedKey}`;
  headers.set("Authorization", authValue);

  const fetchFn = opts.fetchImpl ?? globalThis.fetch;
  let response: Response;
  try {
    response = await fetchFn(allowedUrl.toString(), {
      method: opts.method,
      headers,
      body: opts.body,
      signal: opts.signal,
      redirect: "manual",
    });
  } catch (error) {
    const rawMessage = error instanceof Error ? error.message : String(error);
    const safeError = new Error(redactSecrets(rawMessage, secrets));
    if (error instanceof Error && error.name === "AbortError") {
      safeError.name = "AbortError";
    }
    throw safeError;
  }

  if ((response.status >= 300 && response.status <= 399) || response.type === "opaqueredirect") {
    await response.body?.cancel().catch(() => undefined);
    throw new Error("BYOK request blocked: unexpected HTTP redirect");
  }

  return response;
}
