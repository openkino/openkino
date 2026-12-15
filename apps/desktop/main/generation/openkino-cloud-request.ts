import { openkinoCloud } from "../../../../packages/shared/ipc/openkino-cloud";

export type DnsLookup = (hostname: string) => Promise<string[]>;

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

export async function openkinoFetch(opts: {
  url: string;
  sessionToken: string;
  method?: string;
  headers?: Record<string, string>;
  body?: BodyInit | null;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
  activeSecrets?: Iterable<string>;
}): Promise<Response> {
  const allowedUrl = new URL(opts.url);
  if (allowedUrl.origin !== new URL(openkinoCloud.defaultBaseUrl).origin)
    throw new Error("OpenKino request blocked: unexpected origin");
  const token = opts.sessionToken.trim();
  if (!token) throw new Error("Sign in to OpenKino to continue.");
  const secrets = [token, ...(opts.activeSecrets ?? [])];
  const headers = new Headers(opts.headers);
  headers.set("Authorization", `Bearer ${token}`);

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
    const safeError = new TypeError(redactSecrets(rawMessage, secrets));
    if (error instanceof Error && error.name === "AbortError") {
      safeError.name = "AbortError";
    }
    throw safeError;
  }

  if ((response.status >= 300 && response.status <= 399) || response.type === "opaqueredirect") {
    await response.body?.cancel().catch(() => undefined);
    throw new Error("OpenKino request blocked: unexpected HTTP redirect");
  }

  return response;
}
