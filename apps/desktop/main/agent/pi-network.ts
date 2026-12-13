export function createPiProviderFetch(options: {
  providerOrigin: string;
  token: string;
  rawFetch: typeof fetch;
}): typeof fetch {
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
      // A socket can close after the provider accepted a billable POST. Never replay it.
      const response = await options.rawFetch(input, { ...init, headers, redirect: "manual" });
      if ((response.status >= 300 && response.status <= 399) || response.type === "opaqueredirect") {
        await response.body?.cancel();
        throw new Error("Blocked unexpected HTTP redirect from model provider.");
      }
      return response;
    }
    // Defense in depth: never allow the provider token to leak to any non-provider origin.
    const auth = headers.get("Authorization");
    if (auth && options.token.trim() && auth.includes(options.token.trim())) {
      throw new Error(`Blocked provider token transmission to unexpected origin ${targetOrigin}.`);
    }
    return options.rawFetch(input, init);
  };
}
