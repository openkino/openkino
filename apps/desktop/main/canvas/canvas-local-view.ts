import { createReadStream, createWriteStream, readFileSync, mkdirSync, writeFileSync, renameSync } from "node:fs";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { randomBytes, timingSafeEqual } from "node:crypto";
import type { AddressInfo } from "node:net";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { buildShareManifest, type ShareMedia } from "../../../../packages/shared/domain/share-manifest";
import type { MediaAsset, Project } from "../../../../packages/shared/ipc/types";
import { MIME, needsSharePreview } from "./canvas-share";
import { WebSocketServer, type WebSocket } from "ws";
import { ownLoopback } from "../app/own-loopback";

/**
 * A read-only, live view of one project's canvas on 127.0.0.1, for browsers an
 * external Agent drives (Codex's in-app browser). Separate from the MCP bridge:
 * a browser navigation cannot send its Authorization header, and the bridge
 * refuses any request that carries an Origin.
 *
 * The read-only view and desktop-equivalent editor use separate URL tokens.
 * The Host header must name this listener exactly. WebSocket and uploads also
 * require the editor's same origin.
 */
export interface LocalViewStore {
  snapshot(projectId: string): Readonly<Project>;
  subscribeCommitted(listener: (project: Project) => void): () => void;
}

const STATIC_FILES: Record<string, string> = {
  "share-canvas.js": "text/javascript; charset=utf-8",
  "share-canvas.css": "text/css; charset=utf-8",
  "local-view.js": "text/javascript; charset=utf-8",
  "web-shim.js": "text/javascript; charset=utf-8",
};
const DIST_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".ico": "image/x-icon",
};
const CSP =
  "default-src 'self'; img-src 'self' blob: data:; media-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self'";
const PROJECT_ID = /^[A-Za-z0-9_-]{1,160}$/;
const MAX_UPLOAD_BYTES = 4 * 1024 ** 3; // Same as importAsset's media size limit.
const escapeHtml = (text: string) => text.replace(/[&<>"']/g, char => `&#${char.charCodeAt(0)};`);

export function createCanvasLocalView(options: {
  store: LocalViewStore;
  dataRoot: string;
  /** Directory holding share-canvas.{js,css} and local-view.js. */
  staticDirectory: string;
  previewDirectory: string;
  makePreview(assetPath: string, kind: MediaAsset["kind"]): Promise<Buffer | undefined>;
  /** The editable canvas in a browser: the app's own renderer build, driven over a WebSocket. */
  web?: {
    distDirectory: string;
    uploadDirectory: string;
    /** Files a canvas tab saved through a "save as" (main.ts showSaveDialog), downloaded with the edit grant. */
    downloadDirectory: string;
    /** studio-media:// requests, answered exactly as the protocol handler answers the desktop window. */
    media(request: Request): Promise<Response>;
    connect(
      projectId: string,
      socket: WebSocket,
      valid: () => boolean,
      ownsUpload: (path: string) => boolean,
    ): Promise<void>;
    /** The desktop a browser tab of this project belongs to; the page reads it before the app starts. */
    desktopIdFor(projectId: string): Promise<string>;
  };
}) {
  const tokenFile = path.join(options.dataRoot, "local-view", "tokens.json");
  let saved: { port: number; tokens: Record<string, string> };
  try {
    saved = JSON.parse(readFileSync(tokenFile, "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    saved = { port: 0, tokens: {} };
  }
  const tokens = new Map(Object.entries(saved.tokens));
  const persist = () => {
    mkdirSync(path.dirname(tokenFile), { recursive: true });
    writeFileSync(`${tokenFile}.tmp`, JSON.stringify({ port: saved.port, tokens: Object.fromEntries(tokens) }), {
      mode: 0o600,
    });
    renameSync(`${tokenFile}.tmp`, tokenFile);
  };
  const editGrants = new Map<
    string,
    { projectId: string; token: string; valid: () => boolean; clients: Set<WebSocket>; uploads: Set<string> }
  >();
  const streams = new Map<string, Set<http.ServerResponse>>();
  const previewsInFlight = new Map<string, Promise<string | undefined>>();
  let listening: Promise<number> | undefined;

  const unsubscribe = options.store.subscribeCommitted(project => {
    for (const response of streams.get(project.id) ?? [])
      response.write(`data: ${JSON.stringify({ revision: project.revision })}\n\n`);
  });

  const authorized = (expected: string | undefined, token: string | null) => {
    if (!expected || !token || Buffer.byteLength(token) !== expected.length) return false;
    return timingSafeEqual(Buffer.from(token), Buffer.from(expected));
  };
  const editGrant = (token: string | null, projectId?: string) =>
    [...editGrants.values()].find(
      grant =>
        (projectId === undefined || grant.projectId === projectId) && authorized(grant.token, token) && grant.valid(),
    );

  const manifest = async (project: Readonly<Project>) => {
    const media = new Map<string, ShareMedia>();
    for (const [id, asset] of Object.entries(project.assets)) {
      if (asset.kind !== "image" && asset.kind !== "video" && asset.kind !== "audio") continue;
      const stat = await fs.stat(asset.path).catch(() => undefined);
      if (!stat?.isFile()) continue;
      const item: ShareMedia = {
        hash: id,
        mime: MIME[path.extname(asset.path).toLowerCase()] ?? "application/octet-stream",
      };
      if (asset.width) item.width = asset.width;
      if (asset.height) item.height = asset.height;
      if (asset.duration) item.duration = asset.duration;
      if (needsSharePreview(asset)) {
        item.thumb = `${id}.p`;
        if (asset.kind === "video") item.poster = item.thumb;
      }
      media.set(id, item);
    }
    return buildShareManifest(project as Project, media, project.updatedAt);
  };

  const preview = (asset: MediaAsset, mtimeMs: number) => {
    const file = path.join(options.previewDirectory, `${asset.id}-960-${Math.round(mtimeMs)}.jpg`);
    let pending = previewsInFlight.get(file);
    if (!pending) {
      pending = (async () => {
        if (
          await fs.stat(file).then(
            () => true,
            () => false,
          )
        )
          return file;
        const data = await options.makePreview(asset.path, asset.kind);
        if (!data?.length) return undefined;
        await fs.mkdir(options.previewDirectory, { recursive: true });
        const temporary = `${file}.${process.pid}.tmp`;
        await fs.writeFile(temporary, data);
        await fs.rename(temporary, file);
        return file;
      })().finally(() => previewsInFlight.delete(file));
      previewsInFlight.set(file, pending);
    }
    return pending;
  };

  const sendFile = async (request: http.IncomingMessage, response: http.ServerResponse, file: string, mime: string) => {
    const { size } = await fs.stat(file);
    response.setHeader("Content-Type", mime);
    response.setHeader("Accept-Ranges", "bytes");
    response.setHeader("Cache-Control", "private, max-age=3600");
    const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range ?? "");
    let start = 0,
      end = size - 1;
    if (range && (range[1] || range[2])) {
      start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
      end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      if (start > end || start >= size) {
        response.writeHead(416, { "Content-Range": `bytes */${size}` }).end();
        return;
      }
      response.writeHead(206, { "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": end - start + 1 });
    } else response.writeHead(200, { "Content-Length": size });
    if (request.method === "HEAD" || size === 0) {
      response.end();
      return;
    }
    await pipeline(createReadStream(file, { start, end }), response);
  };

  const handle = async (request: http.IncomingMessage, response: http.ServerResponse, port: number) => {
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("X-Content-Type-Options", "nosniff");
    if (request.headers.host !== `127.0.0.1:${port}`) {
      response.writeHead(403).end();
      return;
    }
    const url = new URL(request.url ?? "/", `http://127.0.0.1:${port}`);
    const parts = url.pathname.split("/").filter(Boolean);
    const projectId = parts[1] ?? "";
    const token = url.searchParams.get("t");
    if (
      options.web &&
      request.method === "POST" &&
      parts[0] === "u" &&
      parts.length === 2 &&
      PROJECT_ID.test(projectId)
    ) {
      const grant = editGrant(token, projectId);
      if (!grant || request.headers.origin !== `http://127.0.0.1:${port}`) {
        response.writeHead(403).end();
        return;
      }
      const name = url.searchParams.get("name");
      if (
        !name ||
        name === "." ||
        name === ".." ||
        /[<>:"/\\|?*\x00-\x1f\x7f]/.test(name) ||
        /[. ]$/.test(name) ||
        /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(name)
      ) {
        response.writeHead(400).end("无效文件名");
        return;
      }
      const tooLarge = "文件超过 4GB 导入限制";
      if (Number(request.headers["content-length"]) > MAX_UPLOAD_BYTES) {
        response.writeHead(413, { Connection: "close" }).end(tooLarge);
        return;
      }
      await fs.mkdir(options.web.uploadDirectory, { recursive: true, mode: 0o700 });
      const directory = await fs.mkdtemp(path.join(options.web.uploadDirectory, "file-"));
      const file = path.join(directory, name);
      let bytes = 0;
      const limit = new Error(tooLarge);
      try {
        await pipeline(
          async function* () {
            for await (const chunk of request.iterator({ destroyOnReturn: false })) {
              bytes += chunk.length;
              if (bytes > MAX_UPLOAD_BYTES) throw limit;
              yield chunk;
            }
          },
          createWriteStream(file, { flags: "wx", mode: 0o600 }),
        );
      } catch (error) {
        await fs.rm(directory, { recursive: true });
        if (error !== limit) throw error;
        response.writeHead(413, { Connection: "close" }).end(tooLarge);
        return;
      }
      grant.uploads.add(file);
      response
        .writeHead(201, { "Content-Type": "application/json", "Cache-Control": "no-store" })
        .end(JSON.stringify({ path: file }));
      return;
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, { Allow: "GET, HEAD" }).end();
      return;
    }
    if (options.web && parts[0] === "m" && parts.length >= 2) {
      if (!editGrant(token)) {
        response.writeHead(401).end();
        return;
      }
      url.searchParams.delete("t");
      const target = `studio-media://${parts[1]}/${parts.slice(2).join("/")}${url.search}`;
      const answer = await options.web.media(
        new Request(target, {
          method: request.method,
          headers: request.headers.range ? { range: request.headers.range } : {},
        }),
      );
      answer.headers.delete("Access-Control-Allow-Origin");
      response.writeHead(answer.status, {
        ...Object.fromEntries(answer.headers),
        "Content-Security-Policy": "sandbox; default-src 'none'",
        "Cross-Origin-Resource-Policy": "same-origin",
      });
      if (!answer.body) {
        response.end();
        return;
      }
      if (request.method === "HEAD") {
        await answer.body.cancel();
        response.end();
        return;
      }
      await pipeline(Readable.fromWeb(answer.body as import("node:stream/web").ReadableStream<Uint8Array>), response);
      return;
    }
    if (
      options.web &&
      parts[0] === "w" &&
      PROJECT_ID.test(parts[1] ?? "") &&
      parts[2] === "download" &&
      parts.length === 3
    ) {
      if (!editGrant(token, projectId)) {
        response.writeHead(401).end();
        return;
      }
      const saved = path.resolve(url.searchParams.get("path") ?? "");
      if (
        !saved.startsWith(path.resolve(options.web.downloadDirectory) + path.sep) ||
        !(await fs.stat(saved).catch(() => undefined))?.isFile()
      ) {
        response.writeHead(404).end();
        return;
      }
      response.setHeader(
        "Content-Disposition",
        `attachment; filename*=UTF-8''${encodeURIComponent(path.basename(saved))}`,
      );
      await sendFile(request, response, saved, MIME[path.extname(saved).toLowerCase()] ?? "application/octet-stream");
      return;
    }
    if (options.web && parts[0] === "w" && PROJECT_ID.test(parts[1] ?? "")) {
      const file = parts.length === 2 ? "index.html" : parts.slice(2).join("/");
      if (file === "index.html") {
        if (!editGrant(token, projectId)) {
          response.writeHead(401).end();
          return;
        }
        const html = (await fs.readFile(path.join(options.web.distDirectory, "index.html"), "utf8")).replace(
          "<head>",
          `<head><meta name="openkino-desktop-id" content="${escapeHtml(await options.web.desktopIdFor(parts[1]!))}"><meta name="openkino-platform" content="${process.platform}"><script src="/static/web-shim.js"></script>`,
        );
        response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
        response.end(html);
        return;
      }
      const resolved = path.resolve(options.web.distDirectory, file);
      if (
        !resolved.startsWith(path.resolve(options.web.distDirectory) + path.sep) ||
        !(await fs.stat(resolved).catch(() => undefined))?.isFile()
      ) {
        response.writeHead(404).end();
        return;
      }
      await sendFile(request, response, resolved, DIST_TYPES[path.extname(resolved)] ?? "application/octet-stream");
      return;
    }
    if (parts[0] === "static" && parts.length === 2 && STATIC_FILES[parts[1]!]) {
      await sendFile(request, response, path.join(options.staticDirectory, parts[1]!), STATIC_FILES[parts[1]!]!);
      return;
    }
    if (parts[0] !== "v" || !PROJECT_ID.test(projectId)) {
      response.writeHead(404).end();
      return;
    }
    if (!authorized(tokens.get(projectId), token)) {
      response.writeHead(401).end();
      return;
    }
    const project = options.store.snapshot(projectId);
    if (parts.length === 2) {
      response.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": CSP,
        "Cache-Control": "no-store",
      });
      response.end(
        `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(project.name)}</title><link rel="stylesheet" href="/static/share-canvas.css"></head><body style="margin:0"><div id="root" style="position:fixed;inset:0"></div><script src="/static/share-canvas.js"></script><script src="/static/local-view.js"></script></body></html>`,
      );
      return;
    }
    if (parts.length === 3 && parts[2] === "manifest") {
      response.writeHead(200, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
      response.end(JSON.stringify(await manifest(project)));
      return;
    }
    if (parts.length === 3 && parts[2] === "events") {
      response.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-store",
        Connection: "keep-alive",
      });
      response.write(": connected\n\n");
      const set = streams.get(projectId) ?? new Set();
      set.add(response);
      streams.set(projectId, set);
      request.on("close", () => {
        set.delete(response);
        if (!set.size) streams.delete(projectId);
      });
      return;
    }
    if (parts.length === 4 && parts[2] === "a") {
      const isPreview = parts[3]!.endsWith(".p");
      const asset = project.assets[isPreview ? parts[3]!.slice(0, -2) : parts[3]!];
      const stat = asset && (await fs.stat(asset.path).catch(() => undefined));
      if (!asset || !stat?.isFile()) {
        response.writeHead(404).end();
        return;
      }
      if (!isPreview) {
        await sendFile(
          request,
          response,
          asset.path,
          MIME[path.extname(asset.path).toLowerCase()] ?? "application/octet-stream",
        );
        return;
      }
      const file = needsSharePreview(asset) ? await preview(asset, stat.mtimeMs) : undefined;
      if (!file) {
        response.writeHead(404).end();
        return;
      }
      await sendFile(request, response, file, "image/jpeg");
      return;
    }
    response.writeHead(404).end();
  };

  const server = http.createServer();
  const sockets = new WebSocketServer({ noServer: true });
  server.on("upgrade", (request, socket, head) => {
    const port = (server.address() as AddressInfo).port;
    const url = new URL(request.url ?? "/", `http://127.0.0.1:${port}`);
    const parts = url.pathname.split("/").filter(Boolean);
    const projectId = parts[1] ?? "";
    // A page on any other origin must not drive the canvas, even with a leaked token.
    const grant = editGrant(url.searchParams.get("t"), projectId);
    if (
      !options.web ||
      request.headers.host !== `127.0.0.1:${port}` ||
      request.headers.origin !== `http://127.0.0.1:${port}` ||
      parts[0] !== "w" ||
      parts[2] !== "ws" ||
      parts.length !== 3 ||
      !grant
    ) {
      socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
      return;
    }
    sockets.handleUpgrade(request, socket, head, client => {
      grant.clients.add(client);
      client.once("close", () => grant.clients.delete(client));
      // The browser can invoke loadProject as soon as the handshake completes.
      client.pause();
      options
        .web!.connect(
          projectId,
          client,
          grant.valid,
          file => editGrant(grant.token, projectId) === grant && grant.uploads.has(file),
        )
        .then(
          () => client.resume(),
          error => {
            client.resume();
            client.close(1011, String(error instanceof Error ? error.message : error).slice(0, 120));
          },
        );
    });
  });
  const start = () =>
    (listening ??= new Promise<number>((resolve, reject) => {
      const listen = (port: number) => {
        const failed = (error: NodeJS.ErrnoException) => {
          if (port !== 0 && error.code === "EADDRINUSE") listen(0);
          else reject(error);
        };
        server.once("error", failed);
        server.listen(port, "127.0.0.1", () => {
          server.removeListener("error", failed);
          resolve((server.address() as AddressInfo).port);
        });
      };
      listen(saved.port);
    }).then(port => {
      saved.port = port;
      ownLoopback(`http://127.0.0.1:${port}`);
      persist();
      server.on("request", (request, response) => {
        handle(request, response, port).catch(error => {
          if (response.destroyed) return;
          if (!response.headersSent) response.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
          response.end(error instanceof Error ? error.message : String(error));
        });
      });
      return port;
    }));

  return {
    /** The project must exist; tokens and the preferred port survive app restarts. */
    async url(projectId: string) {
      options.store.snapshot(projectId);
      const port = await start();
      let token = tokens.get(projectId);
      if (!token) {
        token = randomBytes(32).toString("hex");
        tokens.set(projectId, token);
        persist();
      }
      return `http://127.0.0.1:${port}/v/${projectId}?t=${token}`;
    },
    /** The editable canvas for a browser, with desktop window permissions; an edit binding is the authorization. */
    async webUrl(projectId: string, bindingId: string, valid: () => boolean) {
      options.store.snapshot(projectId);
      const port = await start();
      let grant = editGrants.get(bindingId);
      if (!grant) {
        grant = { projectId, token: randomBytes(32).toString("hex"), valid, clients: new Set(), uploads: new Set() };
        editGrants.set(bindingId, grant);
      }
      if (!grant.valid()) throw new Error("编辑链接已失效，请重新连接");
      return `http://127.0.0.1:${port}/w/${projectId}/?t=${grant.token}`;
    },
    revokeWeb(bindingId: string) {
      const grant = editGrants.get(bindingId);
      if (!grant) return;
      editGrants.delete(bindingId);
      for (const client of grant.clients) client.close(1008, "OpenKino editing permission ended");
    },
    async close() {
      unsubscribe();
      for (const set of streams.values()) for (const response of set) response.end();
      for (const client of sockets.clients) client.close(1001, "OpenKino is quitting");
      streams.clear();
      if (listening) await new Promise<void>(resolve => server.close(() => resolve()));
    },
  };
}
