import { BrowserWindow, session, webContents, type Session, type WebContents } from "electron";
import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { importCanvasFiles, importFilesSchema } from "./canvas-import-files";
import type { ProjectStore } from "./storage";
import { randomUUID } from "node:crypto";
import type { CanvasNode, Project } from "../../../../packages/shared/ipc/types";
import { canvasHtmlRevision, canvasNodeVersion } from "./canvas-node-version";
import { h264EncoderArgs, mediaResponse, runMedia } from "../media/media";
import {
  CANVAS_HTML_BASE_CSS,
  MEASURE_CANVAS_HTML,
  webpageCardHeight,
} from "../../../../packages/shared/domain/canvas-html";

export const canvasHtmlScheme = "openkino-webpage";
const origin = `${canvasHtmlScheme}://page`;
const pageUrl = `${origin}/`;

async function canvasHtmlPage(project: Project, node: CanvasNode, assetDirectory: string, pageOrigin: string) {
  const html = node.html;
  if (!html) throw new Error("请选择网页节点");
  const three = html.three ? (await import("../generation/three-runtime")).threeRuntimeSource : undefined;
  const assets = new Map(
    Object.entries(html.assets ?? {}).map(([alias, id]) => [`${pageOrigin}/assets/${alias}`, project.assets[id]]),
  );
  const url = `${pageOrigin}/`;
  const scriptUrl = `${pageOrigin}/three.js`;
  const csp = [
    "default-src 'none'",
    `script-src 'unsafe-inline' ${scriptUrl}`,
    "style-src 'unsafe-inline'",
    `img-src ${pageOrigin} data: blob:`,
    `media-src ${pageOrigin} data: blob:`,
    "font-src data:",
    "base-uri 'none'",
    "form-action 'none'",
    "sandbox allow-scripts",
  ].join("; ");
  return {
    url,
    sourceRevision: canvasHtmlRevision(html),
    allows: (requestUrl: string) =>
      requestUrl === url || (requestUrl === scriptUrl && three !== undefined) || assets.has(requestUrl),
    async respond(request: Request) {
      if (request.url === url)
        return new Response(html.source, {
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Content-Security-Policy": csp,
            "Cache-Control": "no-store",
          },
        });
      if (request.url === scriptUrl && three !== undefined)
        return new Response(three, { headers: { "Content-Type": "text/javascript; charset=utf-8" } });
      return mediaResponse(assets.get(request.url), request, assetDirectory, "no-store");
    },
  };
}

type CanvasHtmlPage = Awaited<ReturnType<typeof canvasHtmlPage>>;

function protectCanvasHtmlSession(
  partition: Session,
  pageForUrl: (url: string) => CanvasHtmlPage | undefined,
  onBlocked?: (details: Electron.OnBeforeRequestListenerDetails) => void,
) {
  partition.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  partition.setPermissionCheckHandler(() => false);
  partition.on("will-download", event => event.preventDefault());
  partition.protocol.handle(
    canvasHtmlScheme,
    request => pageForUrl(request.url)?.respond(request) ?? new Response(null, { status: 404 }),
  );
  partition.webRequest.onBeforeRequest((details, callback) => {
    const allowed = pageForUrl(details.url)?.allows(details.url) || /^(data|blob|about):/.test(details.url);
    if (!allowed) onBlocked?.(details);
    callback({ cancel: !allowed });
  });
}

function protectCanvasHtmlContents(contents: WebContents) {
  contents.setWebRTCIPHandlingPolicy("disable_non_proxied_udp");
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-navigate", event => event.preventDefault());
  contents.on("will-frame-navigate", event => event.preventDefault());
  contents.on("will-attach-webview", event => event.preventDefault());
  contents.on("content-bounds-updated", event => event.preventDefault());
}

export const canvasHtmlCardPartition = "canvas-webpage-cards";

type PreviewMenu = (guest: WebContents, target: { projectId: string; nodeId: string }) => void;

const INFO_WEBPAGE_RESPONSIVE_CSS = [
  ":where(html, body) { max-width: 100%; overflow-wrap: anywhere; }",
  ":where(img, video) { max-width: 100%; height: auto; }",
  ":where(pre) { max-width: 100%; overflow-x: auto; }",
  "@media (max-width: 720px) { :where(table) { display: block; max-width: 100%; overflow-x: auto; } }",
].join(" ");

export function createCanvasHtmlCards(dataRoot: string) {
  const partition = session.fromPartition(canvasHtmlCardPartition);
  const snapshotDirectory = join(dataRoot, "cache", "webpage-snapshots");
  const cards = new Map<
    string,
    {
      owner: WebContents;
      page: CanvasHtmlPage;
      attached: boolean;
      projectId: string;
      nodeId: string;
      preview: boolean;
      hasAnimation: boolean;
    }
  >();
  protectCanvasHtmlSession(partition, url => cards.get(new URL(url).hostname)?.page);
  const loadedCard = (owner: WebContents, guest: WebContents) => {
    const url = guest.getURL();
    const id = new URL(url || "about:blank").hostname;
    const card = cards.get(id);
    if (card?.owner === owner && card.attached && card.page.url === url) return { id, card };
  };
  return {
    attachOwner(owner: WebContents, onPreviewMenu: PreviewMenu) {
      owner.on("will-attach-webview", (event, preferences, params) => {
        const url = new URL(params.src || "about:blank");
        const card = cards.get(url.hostname);
        if (
          !card ||
          card.owner !== owner ||
          card.attached ||
          card.page.url !== params.src ||
          params.partition !== canvasHtmlCardPartition
        ) {
          event.preventDefault();
          return;
        }
        card.attached = true;
        for (const key of Object.keys(preferences) as Array<keyof Electron.WebPreferences>) delete preferences[key];
        Object.assign(preferences, {
          session: partition,
          partition: canvasHtmlCardPartition,
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
          nodeIntegrationInSubFrames: false,
          webSecurity: true,
          devTools: false,
          disableDialogs: true,
          autoplayPolicy: "document-user-activation-required",
        });
      });
      owner.on("did-attach-webview", (_event, guest) => {
        protectCanvasHtmlContents(guest);
        guest.setAudioMuted(true);
        guest.on("dom-ready", () => {
          const loaded = loadedCard(owner, guest)?.card;
          if (loaded?.preview) guest.setAudioMuted(false);
          void guest.insertCSS(CANVAS_HTML_BASE_CSS);
          if (loaded && !loaded.hasAnimation) void guest.insertCSS(INFO_WEBPAGE_RESPONSIVE_CSS);
        });
        guest.on("before-input-event", (event, key) => {
          if (key.type !== "keyDown" || key.key !== "Escape" || key.isComposing) return;
          const loaded = loadedCard(owner, guest);
          if (!loaded?.card.preview) return;
          event.preventDefault();
          owner.send("studio:canvas-html-preview-escape", loaded.id);
        });
        guest.on("context-menu", () => {
          const loaded = loadedCard(owner, guest);
          if (loaded?.card.preview) onPreviewMenu(guest, loaded.card);
        });
      });
      const clear = () => {
        for (const [id, card] of cards) if (card.owner === owner) cards.delete(id);
      };
      owner.on("destroyed", clear);
      owner.on("render-process-gone", clear);
      owner.on("did-navigate", clear);
    },
    async prepare(
      owner: WebContents,
      project: Project,
      node: CanvasNode,
      assetDirectory: string,
      preview: boolean,
      validate: () => void,
    ) {
      const id = randomUUID();
      const page = await canvasHtmlPage(project, node, assetDirectory, `${canvasHtmlScheme}://${id}`);
      validate();
      cards.set(id, {
        owner,
        page,
        attached: false,
        projectId: project.id,
        nodeId: node.id,
        preview,
        hasAnimation: Boolean(node.html?.animation),
      });
      const snapshotFile = join(snapshotDirectory, `${page.sourceRevision}.webp`);
      const snapshotUrl = await access(snapshotFile).then(
        () => `studio-media://snapshot/${page.sourceRevision}.webp`,
        () => undefined,
      );
      return {
        id,
        url: page.url,
        partition: canvasHtmlCardPartition,
        sourceRevision: page.sourceRevision,
        snapshotUrl,
      };
    },
    async snapshot(owner: WebContents, project: Project, node: CanvasNode, guestId: number) {
      const guest = webContents.fromId(guestId);
      if (!guest || guest.hostWebContents !== owner || guest.session !== partition) throw new Error("网页正文尚未载入");
      const card = loadedCard(owner, guest)?.card;
      if (
        !card ||
        card.projectId !== project.id ||
        card.nodeId !== node.id ||
        !node.html ||
        canvasHtmlRevision(node.html) !== card.page.sourceRevision
      )
        throw new Error("网页已变化，请等待正文刷新后再生成快照");
      if (guest.isLoadingMainFrame()) throw new Error("网页正文尚未载入");
      await mkdir(snapshotDirectory, { recursive: true });
      const snapshotFile = join(snapshotDirectory, `${card.page.sourceRevision}.webp`);
      const exists = await access(snapshotFile).then(
        () => true,
        () => false,
      );
      if (!exists) {
        const frame = await captureWebpageFrame(guest, card.page.sourceRevision, [], "viewport");
        await sharp(frame.png).webp().toFile(snapshotFile);
      }
      return {
        url: `studio-media://snapshot/${card.page.sourceRevision}.webp`,
        sourceRevision: card.page.sourceRevision,
      };
    },
    async capture(owner: WebContents, project: Project, node: CanvasNode, guestId: number) {
      const guest = webContents.fromId(guestId);
      if (!guest || guest.hostWebContents !== owner || guest.session !== partition) throw new Error("网页正文尚未载入");
      const card = loadedCard(owner, guest)?.card;
      if (
        !card ||
        card.projectId !== project.id ||
        card.nodeId !== node.id ||
        !node.html ||
        canvasHtmlRevision(node.html) !== card.page.sourceRevision
      )
        throw new Error("网页已变化，请等待正文刷新后再转成图片");
      if (guest.isLoadingMainFrame()) throw new Error("网页正文尚未载入");
      return captureWebpageFrame(guest, card.page.sourceRevision, [], "viewport");
    },
    release(owner: WebContents, id: string) {
      if (cards.get(id)?.owner === owner) cards.delete(id);
    },
  };
}

async function openOffscreenCanvasHtml(
  input: {
    project: Project;
    node: CanvasNode;
    assetDirectory: string;
    width: number;
    height: number;
    signal?: AbortSignal;
  },
  configure?: (contents: WebContents) => void,
) {
  const { project, node, assetDirectory, width, height, signal } = input;
  const page = await canvasHtmlPage(project, node, assetDirectory, origin);
  signal?.throwIfAborted();
  const partition = session.fromPartition(`webpage-${randomUUID()}`);
  const diagnostics = new Set<string>();
  protectCanvasHtmlSession(
    partition,
    () => page,
    details => {
      if (diagnostics.size < 30) diagnostics.add(`Blocked ${details.resourceType}: ${details.url.slice(0, 512)}`);
    },
  );
  // On Windows, a hidden non-offscreen BrowserWindow receives no DWM VSync BeginFrame,
  // which stalls requestAnimationFrame inside captureCanvasHtml / encodeCanvasHtmlVideo.
  const offscreen = process.platform === "win32";
  const window = new BrowserWindow({
    width,
    height,
    useContentSize: true,
    enableLargerThanScreen: true,
    show: false,
    frame: false,
    title: node.title,
    backgroundColor: "#ffffff",
    webPreferences: {
      session: partition,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      devTools: false,
      disableDialogs: true,
      backgroundThrottling: false,
      autoplayPolicy: "document-user-activation-required",
      ...(offscreen ? { offscreen: true } : {}),
    },
  });
  const contents = window.webContents;
  if (offscreen) {
    contents.setFrameRate(60);
    contents.on("paint", () => {});
  }
  protectCanvasHtmlContents(contents);
  const close = () => {
    if (!window.isDestroyed()) window.destroy();
  };
  window.once("closed", () => {
    signal?.removeEventListener("abort", close);
    partition.webRequest.onBeforeRequest(null);
    partition.protocol.unhandle(canvasHtmlScheme);
  });
  signal?.addEventListener("abort", close, { once: true });
  window.on("page-title-updated", event => event.preventDefault());
  contents.on("console-message", details => {
    if (details.level === "error" && diagnostics.size < 30) diagnostics.add(details.message.slice(0, 2048));
  });
  const timer = setTimeout(close, 20_000);
  try {
    configure?.(contents);
    await window.loadURL(pageUrl);
  } catch (error) {
    close();
    throw error;
  } finally {
    clearTimeout(timer);
  }
  return { window, close, diagnostics, sourceRevision: page.sourceRevision };
}

export async function measureCanvasHtmlCard(
  project: Project,
  node: CanvasNode,
  assetDirectory: string,
  signal?: AbortSignal,
) {
  const preview = await openOffscreenCanvasHtml({
    project,
    node,
    assetDirectory,
    signal,
    width: Math.round(node.width),
    height: Math.round(node.height),
  });
  const timer = setTimeout(preview.close, 20_000);
  try {
    await preview.window.webContents.insertCSS(CANVAS_HTML_BASE_CSS + INFO_WEBPAGE_RESPONSIVE_CSS);
    return webpageCardHeight(await preview.window.webContents.executeJavaScript(MEASURE_CANVAS_HTML));
  } finally {
    clearTimeout(timer);
    preview.close();
  }
}

export async function captureCanvasHtml(input: Parameters<typeof openOffscreenCanvasHtml>[0]) {
  // A window that was never shown has no compositor frame for capturePage (UnknownVizError);
  // DevTools renders the surface on demand, as the video encoder below does.
  const preview = await openOffscreenCanvasHtml(input, contents => contents.debugger.attach("1.3"));
  try {
    const contents = preview.window.webContents;
    await contents.executeJavaScript(
      `document.fonts.ready.then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))`,
    );
    const shot = await contents.debugger.sendCommand("Page.captureScreenshot", {
      format: "png",
      fromSurface: true,
      captureBeyondViewport: false,
    });
    const png = Buffer.from(shot.data, "base64");
    const { width, height } = await sharp(png).metadata();
    return {
      png,
      width: width!,
      height: height!,
      diagnostics: [...preview.diagnostics],
      sourceRevision: preview.sourceRevision,
      scope: "initial-viewport" as const,
    };
  } finally {
    preview.close();
  }
}

export async function encodeCanvasHtmlVideo(
  input: Omit<Parameters<typeof openOffscreenCanvasHtml>[0], "width" | "height"> & {
    animation: NonNullable<NonNullable<CanvasNode["html"]>["animation"]>;
    output: string;
    validate: () => void;
  },
) {
  const { width, height, fps, durationSeconds } = input.animation;
  const frames = Math.round(durationSeconds * fps);
  const encoding = await h264EncoderArgs({ crf: 18, pixFmt: "yuv420p" });
  input.validate();
  const preview = await openOffscreenCanvasHtml({ ...input, width, height }, contents =>
    contents.debugger.attach("1.3"),
  );
  try {
    const contents = preview.window.webContents;
    if (!(await contents.executeJavaScript(`typeof window.renderFrame === "function"`)))
      throw new Error("网页动画须定义 window.renderFrame(seconds)");
    await runMedia(
      "ffmpeg",
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "rawvideo",
        "-pixel_format",
        "rgb24",
        "-video_size",
        `${width}x${height}`,
        "-framerate",
        String(fps),
        "-i",
        "pipe:0",
        ...encoding,
        "-movflags",
        "+faststart",
        input.output,
      ],
      {
        signal: input.signal,
        timeoutMs: 60_000 + frames * 2_000,
        input: async (write, signal) => {
          signal.addEventListener("abort", preview.close, { once: true });
          try {
            for (let frame = 0; frame < frames; frame++) {
              signal.throwIfAborted();
              input.validate();
              const shot = await (async () => {
                const deadline = setTimeout(preview.close, 30_000);
                try {
                  await contents.executeJavaScript(`(async () => {
                  await window.renderFrame(${frame / fps});
                  await document.fonts.ready;
                  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
                })()`);
                  return await contents.debugger.sendCommand("Page.captureScreenshot", {
                    format: "png",
                    fromSurface: true,
                    captureBeyondViewport: false,
                    optimizeForSpeed: true,
                  });
                } finally {
                  clearTimeout(deadline);
                }
              })();
              const rgb = await sharp(Buffer.from(shot.data, "base64"), { ignoreIcc: true })
                .removeAlpha()
                .resize(width, height, { fit: "fill" })
                .raw()
                .toBuffer();
              await write(rgb);
            }
          } finally {
            signal.removeEventListener("abort", preview.close);
          }
        },
      },
    );
    return { width, height, fps, frames, durationSeconds: frames / fps, diagnostics: [...preview.diagnostics] };
  } finally {
    preview.close();
  }
}

async function captureWebpageFrame(
  contents: WebContents,
  sourceRevision: string,
  diagnostics: Iterable<string>,
  scope: "viewport" | "initial-viewport",
) {
  const image = await contents.capturePage(undefined, { stayHidden: true });
  if (image.isEmpty()) throw new Error("网页没有生成可捕获的画面");
  return { png: image.toPNG(), ...image.getSize(), diagnostics: [...diagnostics], sourceRevision, scope };
}

export async function saveCanvasWebpageImage(
  store: ProjectStore,
  project: Project,
  node: CanvasNode,
  frame: Awaited<ReturnType<typeof captureWebpageFrame>>,
  operationId: string,
  stableId: string,
  validate: (project: Project) => void,
) {
  const directory = await mkdtemp(join(tmpdir(), "openkino-webpage-image-"));
  try {
    const file = join(directory, "webpage.png");
    await writeFile(file, frame.png);
    const target = { nodeId: node.id, expectedVersion: canvasNodeVersion(project, node) };
    const result = await importCanvasFiles(
      store,
      project.id,
      importFilesSchema.parse({
        operationId,
        paths: [file],
        derivedFrom: [target],
        output: { destination: { kind: "beside", ...target } },
      }),
      stableId,
      validate,
      { name: `${node.title} · 网页截图.png`, source: "edit" },
      undefined,
      node.parentId,
    );
    const [assetId] = result.assetIds;
    const { width, height } = store.get(project.id).assets[assetId];
    return {
      ...result,
      nodeId: result.nodeIds[0],
      assetId,
      width,
      height,
      sourceNodeId: node.id,
      sourceRevision: frame.sourceRevision,
      scope: frame.scope,
      diagnostics: frame.diagnostics,
    };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
