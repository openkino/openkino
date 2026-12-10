import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import {
  byokService,
  isByokServiceId,
  normalizeCustomBaseUrl,
  type ByokServiceId,
} from "../../../../packages/shared/ipc/byok";
import { byokFetch, redactSecrets, type DnsLookup } from "./byok-door";

const MAX_PROXY_BODY_BYTES = 16 * 1024 * 1024;
const PROXY_TOKEN_HEADER = "x-openkino-byok-proxy-token";

export interface ByokProxyHandle {
  readonly url: string;
  readonly token: string;
  close(): Promise<void>;
}

export interface ByokProxyOptions {
  getApiKey: (service: ByokServiceId) => string | undefined;
  getCustomBaseUrl: () => string | undefined;
  getConfiguredServices: () => ByokServiceId[];
  getActiveSecrets: () => string[];
  fetchImpl?: typeof fetch;
  dnsLookup?: DnsLookup;
}

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  res.end(body);
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_PROXY_BODY_BYTES) {
      throw new Error("Request body exceeds BYOK proxy limit");
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

/**
 * Localhost-only authenticated BYOK proxy owned by the Electron main process.
 * Allows child processes (such as Film Studio) to call configured BYOK providers
 * without ever receiving raw API keys in process.env or on disk.
 */
export async function startByokLocalProxy(options: ByokProxyOptions): Promise<ByokProxyHandle> {
  const token = randomBytes(24).toString("hex");
  const server: Server = createServer(async (req, res) => {
    try {
      const supplied = String(req.headers[PROXY_TOKEN_HEADER] ?? "");
      if (!supplied || !constantTimeEquals(supplied, token)) {
        sendJson(res, 401, { error: "Unauthorized BYOK proxy request" });
        return;
      }

      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      if (req.method === "GET" && url.pathname === "/byok/status") {
        const configured = options.getConfiguredServices();
        sendJson(res, 200, {
          configured,
          services: configured.map(id => {
            const def = byokService(id);
            return {
              id,
              label: def.label,
              capabilities: def.capabilities,
              defaultImageModel: def.defaultImageModel,
              defaultVideoModel: def.defaultVideoModel,
            };
          }),
        });
        return;
      }

      const match = /^\/byok\/([a-z-]+)\/(.+)$/.exec(url.pathname);
      if (!match) {
        sendJson(res, 404, { error: "Unknown BYOK proxy route" });
        return;
      }
      const [, rawService, rawSubpath] = match;
      if (!isByokServiceId(rawService)) {
        sendJson(res, 400, { error: `Unknown BYOK service: ${rawService}` });
        return;
      }
      if (rawSubpath.includes("..") || rawSubpath.includes("\\") || rawSubpath.startsWith("/")) {
        sendJson(res, 400, { error: "Invalid upstream subpath" });
        return;
      }
      const method = (req.method ?? "GET").toUpperCase();
      if (!["GET", "POST"].includes(method)) {
        sendJson(res, 405, { error: "Method not allowed" });
        return;
      }

      const apiKey = options.getApiKey(rawService);
      if (!apiKey) {
        sendJson(res, 412, { error: `${byokService(rawService).label} API key is not configured` });
        return;
      }

      const customBaseUrl = rawService === "openai-compatible"
        ? normalizeCustomBaseUrl(options.getCustomBaseUrl() ?? "")
        : undefined;
      const baseUrl = rawService === "openai-compatible"
        ? customBaseUrl
        : byokService(rawService).defaultBaseUrl;
      if (!baseUrl) {
        sendJson(res, 412, { error: "Custom OpenAI-compatible base URL is not configured" });
        return;
      }

      const targetUrl = `${baseUrl}/${rawSubpath}${url.search}`;
      const body = method === "POST" ? await readBody(req) : undefined;
      const forwardHeaders: Record<string, string> = {};
      const contentType = req.headers["content-type"];
      if (typeof contentType === "string" && contentType.trim()) {
        forwardHeaders["content-type"] = contentType;
      }
      const accept = req.headers["accept"];
      if (typeof accept === "string" && accept.trim()) {
        forwardHeaders["accept"] = accept;
      }

      const activeSecrets = [apiKey, ...options.getActiveSecrets()];
      const upstream = await byokFetch({
        service: rawService,
        url: targetUrl,
        apiKey,
        customBaseUrl,
        method,
        headers: forwardHeaders,
        body: body && body.length > 0 ? new Uint8Array(body) : undefined,
        fetchImpl: options.fetchImpl,
        dnsLookup: options.dnsLookup,
        activeSecrets,
      });

      const upstreamContentType = upstream.headers.get("content-type") ?? "application/octet-stream";
      const responseBuf = Buffer.from(await upstream.arrayBuffer());
      // Scrub secrets from JSON/text responses in case an upstream echoes credentials back.
      const isTextLike = /json|text|xml|javascript/i.test(upstreamContentType);
      const safeBody = isTextLike
        ? Buffer.from(redactSecrets(responseBuf.toString("utf8"), activeSecrets), "utf8")
        : responseBuf;

      res.writeHead(upstream.status, {
        "content-type": upstreamContentType,
        "cache-control": "no-store",
      });
      res.end(safeBody);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const safe = redactSecrets(message, options.getActiveSecrets());
      sendJson(res, 502, { error: safe });
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") {
    server.close();
    throw new Error("Failed to bind BYOK local proxy");
  }
  return {
    url: `http://127.0.0.1:${addr.port}`,
    token,
    close: () => new Promise<void>((resolve, reject) => server.close(err => (err ? reject(err) : resolve()))),
  };
}
