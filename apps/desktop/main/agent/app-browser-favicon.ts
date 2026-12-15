import { lookup as defaultDnsLookup } from "node:dns/promises";
import https, { type RequestOptions } from "node:https";
import type { ClientRequest, IncomingMessage } from "node:http";
import {
  isLocalHost,
  safeFaviconMime,
  safeFaviconUrls,
  sanitizeInlineFaviconDataUrl,
  sniffRasterFaviconMime,
} from "./app-browser-policy";

export const FAVICON_MAX_BYTES = 65_536;
export const FAVICON_MAX_REDIRECTS = 3;
const FAVICON_TIMEOUT_MS = 5_000;

export type ResolvedAddress = { address: string; family: number };
export type FaviconLookup = (hostname: string) => Promise<ResolvedAddress[]>;
export type FaviconHttpsRequest = (options: RequestOptions, callback: (res: IncomingMessage) => void) => ClientRequest;

export type FetchFaviconOptions = {
  ownOrigins?: Iterable<string>;
  lookup?: FaviconLookup;
  httpsRequest?: FaviconHttpsRequest;
  maxBytes?: number;
  maxRedirects?: number;
  timeoutMs?: number;
};

type HopOutcome = { kind: "redirect"; location: string } | { kind: "data"; dataUrl: string } | { kind: "reject" };

function fetchPinnedHttpsHop(
  target: URL,
  pinned: ResolvedAddress,
  httpsRequest: FaviconHttpsRequest,
  maxBytes: number,
  timeoutMs: number,
): Promise<HopOutcome> {
  return new Promise(resolve => {
    let settled = false;
    const finish = (outcome: HopOutcome) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(outcome);
    };

    const options: RequestOptions = {
      protocol: "https:",
      hostname: target.hostname,
      port: target.port ? Number(target.port) : 443,
      path: `${target.pathname}${target.search}`,
      method: "GET",
      agent: false,
      rejectUnauthorized: true,
      servername: target.hostname,
      headers: {
        Host: target.host,
        Accept: "image/png,image/webp,image/x-icon,image/jpeg,image/gif,*/*;q=0.1",
        "Accept-Encoding": "identity",
        Connection: "close",
      },
      // Pin the TCP connection strictly to the already-validated non-local resolved IP
      // while preserving `servername` + `Host` for HTTPS certificate & SNI validation.
      lookup: ((_hostname: string, opts: unknown, cb?: unknown) => {
        const callback = (typeof opts === "function" ? opts : cb) as (
          err: NodeJS.ErrnoException | null,
          address: string | { address: string; family: number }[],
          family?: number,
        ) => void;
        if (opts && typeof opts === "object" && (opts as { all?: boolean }).all) {
          callback(null, [{ address: pinned.address, family: pinned.family }]);
          return;
        }
        callback(null, pinned.address, pinned.family);
      }) as RequestOptions["lookup"],
    };

    let req: ClientRequest;
    const timer = setTimeout(() => {
      req?.destroy();
      finish({ kind: "reject" });
    }, timeoutMs);
    timer.unref?.();

    try {
      req = httpsRequest(options, res => {
        const status = res.statusCode ?? 0;
        if (status >= 300 && status < 400) {
          const locHeader = res.headers.location;
          const loc = Array.isArray(locHeader) ? locHeader[0] : locHeader;
          res.resume();
          res.destroy();
          if (!loc) {
            finish({ kind: "reject" });
            return;
          }
          finish({ kind: "redirect", location: loc });
          return;
        }
        if (status < 200 || status >= 300) {
          res.resume();
          res.destroy();
          finish({ kind: "reject" });
          return;
        }
        const ctHeader = res.headers["content-type"];
        const rawCt =
          (Array.isArray(ctHeader) ? ctHeader[0] : (ctHeader ?? "")).split(";", 1)[0]?.trim().toLowerCase() ?? "";
        const headerMime = safeFaviconMime(rawCt);
        if (!headerMime && rawCt && rawCt !== "application/octet-stream" && rawCt !== "binary/octet-stream") {
          res.resume();
          res.destroy();
          finish({ kind: "reject" });
          return;
        }
        const clHeader = res.headers["content-length"];
        const cl = Number(Array.isArray(clHeader) ? clHeader[0] : (clHeader ?? "0"));
        if (Number.isFinite(cl) && cl > maxBytes) {
          res.resume();
          res.destroy();
          finish({ kind: "reject" });
          return;
        }

        const chunks: Buffer[] = [];
        let total = 0;
        res.on("data", (chunk: Buffer | string) => {
          if (settled) return;
          const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
          total += buf.byteLength;
          if (total > maxBytes) {
            res.destroy();
            req.destroy();
            finish({ kind: "reject" });
            return;
          }
          chunks.push(buf);
        });
        res.on("end", () => {
          if (settled) return;
          if (total === 0) {
            finish({ kind: "reject" });
            return;
          }
          const buf = Buffer.concat(chunks, total);
          const sniffed = sniffRasterFaviconMime(buf);
          if (!sniffed) {
            finish({ kind: "reject" });
            return;
          }
          finish({ kind: "data", dataUrl: `data:${sniffed};base64,${buf.toString("base64")}` });
        });
        res.on("error", () => finish({ kind: "reject" }));
        res.on("aborted", () => finish({ kind: "reject" }));
      });
    } catch {
      finish({ kind: "reject" });
      return;
    }

    req.on("error", () => finish({ kind: "reject" }));
    req.end();
  });
}

/**
 * Fetches a remote HTTPS favicon (or validates an inline base64 raster data URL) in the main process:
 * - Resolves DNS first, rejects any local/private/loopback/link-local address, and pins the TCP socket
 *   directly to the validated IP via Node's `https.request` custom `lookup` while preserving SNI + Host.
 * - Handles up to `maxRedirects` (default 3) explicit 3xx redirects, re-validating URL and DNS per hop.
 * - Sends no cookies/credentials, enforces a 64 KiB body cap, and sniffs raster magic bytes.
 */
export async function fetchSafeFaviconDataUrl(
  startUrl: string,
  options: FetchFaviconOptions = {},
): Promise<string | null> {
  const own = options.ownOrigins ?? [];
  const lookup: FaviconLookup = options.lookup ?? (host => defaultDnsLookup(host, { all: true }));
  const httpsRequest: FaviconHttpsRequest = options.httpsRequest ?? ((opts, cb) => https.request(opts, cb));
  const maxBytes = options.maxBytes ?? FAVICON_MAX_BYTES;
  const maxRedirects = options.maxRedirects ?? FAVICON_MAX_REDIRECTS;
  const timeoutMs = options.timeoutMs ?? FAVICON_TIMEOUT_MS;

  let current = startUrl;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const checked = safeFaviconUrls([current], own)[0] ?? null;
    if (!checked) return null;
    if (checked.startsWith("data:")) return hop === 0 ? sanitizeInlineFaviconDataUrl(checked, maxBytes) : null;

    let target: URL;
    try {
      target = new URL(checked);
    } catch {
      return null;
    }
    if (target.protocol !== "https:") return null;

    let resolved: ResolvedAddress[];
    try {
      resolved = await lookup(target.hostname);
    } catch {
      return null;
    }
    if (
      !resolved.length ||
      resolved.some(entry => isLocalHost(entry.family === 6 ? `[${entry.address}]` : entry.address))
    ) {
      return null;
    }

    const outcome = await fetchPinnedHttpsHop(target, resolved[0], httpsRequest, maxBytes, timeoutMs);
    if (outcome.kind === "data") return outcome.dataUrl;
    if (outcome.kind === "reject") return null;
    if (hop === maxRedirects) return null;
    try {
      current = new URL(outcome.location, checked).href;
    } catch {
      return null;
    }
  }
  return null;
}
