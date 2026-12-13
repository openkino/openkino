const TRANSIENT_CODES = new Set([
  "ECONNRESET",
  "EPIPE",
  "ETIMEDOUT",
  "ECONNABORTED",
  "UND_ERR_SOCKET",
  "UND_ERR_CONNECT_TIMEOUT",
]);

const TRANSIENT_MESSAGE = /before secure tls connection was established|socket hang up|other side closed/i;

/** Returns true only for transient socket/TLS disconnects before any HTTP response arrives. */
export function isTransientPreResponseError(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current instanceof Error; depth++) {
    if (current.name === "AbortError") return false;
    const code = (current as Error & { code?: unknown }).code;
    if (typeof code === "string" && TRANSIENT_CODES.has(code)) return true;
    if (TRANSIENT_MESSAGE.test(current.message)) return true;
    current = (current as Error & { cause?: unknown }).cause;
  }
  return false;
}

function abortableDelay(ms: number, signal?: AbortSignal | null): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason ?? Object.assign(new Error("Request aborted"), { name: "AbortError" }));
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason ?? Object.assign(new Error("Request aborted"), { name: "AbortError" }));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function createPiProviderFetch(options: {
  providerOrigin: string;
  token: string;
  rawFetch: typeof fetch;
  maxRetries?: number;
  baseDelayMs?: number;
}): typeof fetch {
  const maxRetries = options.maxRetries ?? 2;
  const baseDelayMs = options.baseDelayMs ?? 300;
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const targetUrl = typeof input === "string"
      ? input
      : input instanceof URL
        ? input.href
        : input.url;
    let targetOrigin = "";
    try {
      targetOrigin = new URL(targetUrl).origin;
    } catch {
      targetOrigin = "";
    }
    const headers = new Headers(
      init?.headers ?? (typeof input !== "string" && !(input instanceof URL) ? input.headers : undefined),
    );
    if (targetOrigin === options.providerOrigin) {
      const signal = init?.signal ?? (typeof input !== "string" && !(input instanceof URL) ? input.signal : undefined);
      let attempt = 0;
      for (;;) {
        try {
          const response = await options.rawFetch(input, { ...init, headers, redirect: "manual" });
          if ((response.status >= 300 && response.status <= 399) || response.type === "opaqueredirect") {
            await response.body?.cancel().catch(() => undefined);
            throw new Error("Blocked unexpected HTTP redirect from model provider.");
          }
          return response;
        } catch (error) {
          if (attempt >= maxRetries || signal?.aborted || !isTransientPreResponseError(error)) {
            throw error;
          }
          attempt++;
          await abortableDelay(baseDelayMs * attempt, signal);
        }
      }
    }
    // Defense in depth: never allow the provider token to leak to any non-provider origin.
    const auth = headers.get("Authorization");
    if (auth && options.token.trim() && auth.includes(options.token.trim())) {
      throw new Error(`Blocked provider token transmission to unexpected origin ${targetOrigin}.`);
    }
    return options.rawFetch(input, init);
  };
}
