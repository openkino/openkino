import { app, BrowserWindow, screen, session, type Event, type ColorSpace } from 'electron';
import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { createBrowserCaptureEncoder } from './browser-capture-encoder';
import {
  browserDraftSchema,
  browserDraftCaptureDocument,
  browserDraftSceneInspectScript,
  type BrowserDraft,
} from '../../../../packages/shared/media/browser-draft';
import {
  qualityCaptureScript,
  restoreQualityCaptureScript,
  type GraphicQualityMode,
  type GraphicRoleInventory,
} from '../../../../packages/shared/media/quality-graphic-capture';
import { CODE_DRAFT_MAX_PIXELS } from '../../../../packages/shared/media/code-draft-limits';
import { timedAsync, timed, type CompositionTiming } from '../generation/composition-profile';
import { compositionKernels } from '../generation/composition-kernels';
import { browserEmptyFrameScript } from '../../../../packages/shared/media/browser-empty-frame';

/** Authored code executes only in a sandbox without app preload, files or providers. */
/** Pinned offline runtimes, loaded lazily because each is a large source string. */
export async function browserDraftLibrarySources(names: BrowserDraft['libraries']) {
  const libraries = new Map<string, string>();
  if (names?.includes('brush-2.2.3')) {
    const { brushRuntimeSource } = await import('./brush-runtime');
    libraries.set('brush-2.2.3', brushRuntimeSource);
  }
  if (names?.includes('three-0.182.0')) {
    const { threeRuntimeSource } = await import('../generation/three-runtime');
    libraries.set('three-0.182.0', threeRuntimeSource);
  }
  return libraries;
}

const documentScheme = 'openkino-draft-document',
  documentUrl = `${documentScheme}://draft/`;

export interface BrowserDraftSceneInspection {
  items: {
    id: string;
    name: string;
    path: string[];
    type: string;
    depth: number;
    bounds: { min: number[]; max: number[]; size: number[] } | null;
    model?: string;
    modelRoot?: boolean;
  }[];
  shots: { name: string; start: number; end: number }[];
  duration: number;
  time: number;
}
export interface BrowserDraftLayoutInspection {
  supported: boolean;
  duration: number;
  stepMs: number;
  issues: {
    type: 'bounds' | 'subtitleBand' | 'overlap' | 'errors' | 'blankStart';
    time: number;
    text?: string;
    box?: { left: number; top: number; right: number; bottom: number };
    message?: string;
  }[];
  totalIssues: number;
  summary: Record<string, number>;
  note?: string;
}

export async function openBrowserDraft(
  input: BrowserDraft,
  signal?: AbortSignal,
  images?: ReadonlyMap<string, string>,
  profile?: CompositionTiming,
) {
  const draft = browserDraftSchema.parse(input);
  const encodeCapture = createBrowserCaptureEncoder(draft.width, draft.height);
  const partition = session.fromPartition(`code-draft-${randomUUID()}`);
  partition.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  partition.setPermissionCheckHandler(() => false);
  // The document is served once from this partition's own non-standard scheme
  // (an opaque origin, like data:) because embedded models and runtimes exceed
  // Chromium's 2 MB URL limit. Everything else stays data:/about: only.
  let document: string | undefined;
  partition.protocol.handle(documentScheme, () => {
    const html = document;
    document = undefined;
    return html === undefined
      ? new Response('', { status: 404 })
      : new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
  });
  partition.webRequest.onBeforeRequest((details, callback) =>
    callback({ cancel: !/^(?:data:|about:)/.test(details.url) && details.url !== documentUrl }),
  );
  const window = new BrowserWindow({
    width: draft.width,
    height: draft.height,
    useContentSize: true,
    show: false,
    frame: false,
    enableLargerThanScreen: true,
    backgroundColor: '#000000',
    webPreferences: {
      devTools: !app.isPackaged,
      session: partition,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      backgroundThrottling: false,
      disableDialogs: true,
      // On Windows, hidden non-offscreen BrowserWindows receive no DWM VSync BeginFrame, stalling capturePage().
      ...(process.platform === 'win32' ? { offscreen: true } : {}),
    },
  });
  const contents = window.webContents;
  const layoutErrors: string[] = [];
  const onConsole = (details: Electron.Event<Electron.WebContentsConsoleMessageEventParams>) => {
    if (details.level === 'error') layoutErrors.push(details.message);
  };
  contents.on('console-message', onConsole);
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', event => event.preventDefault());
  window.webContents.on('will-frame-navigate', event => event.preventDefault());
  window.webContents.on('will-attach-webview', event => event.preventDefault());
  window.webContents.on('content-bounds-updated', event => event.preventDefault());
  const denyDownload = (event: Event) => event.preventDefault();
  partition.on('will-download', denyDownload);
  const close = () => {
    if (!window.isDestroyed()) window.destroy();
    signal?.removeEventListener('abort', close);
    partition.removeListener('will-download', denyDownload);
    contents.removeListener('console-message', onConsole);
    if (partition.protocol.isProtocolHandled(documentScheme)) partition.protocol.unhandle(documentScheme);
  };
  signal?.addEventListener('abort', close, { once: true });
  // WebGL scenes compile shaders, shadow maps and post passes on load and first
  // frame; a dense three.js scene measured >5 s there while steady frames stay <1 s.
  const stepTimeout = draft.libraries?.includes('three-0.182.0') ? 30_000 : 5000;
  const bounded = async <T>(task: Promise<T>, timeout = stepTimeout): Promise<T> => {
    let timer: ReturnType<typeof setTimeout>;
    let onClosed: () => void = () => {};
    try {
      return await Promise.race([
        task,
        new Promise<never>((_resolve, reject) => {
          onClosed = () => reject(signal?.aborted ? signal.reason : new Error('草稿渲染器已关闭'));
          window.once('closed', onClosed);
        }),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => {
            reject(new Error('代码草稿渲染超时，已关闭隔离渲染器'));
            close();
          }, timeout);
        }),
      ]);
    } finally {
      clearTimeout(timer!);
      window.removeListener('closed', onClosed);
    }
  };
  try {
    signal?.throwIfAborted();
    contents.debugger.attach('1.3');
    const libraries = await browserDraftLibrarySources(draft.libraries);
    signal?.throwIfAborted();
    await bounded(((document = browserDraftCaptureDocument(draft, images, libraries)), window.loadURL(documentUrl)));
    await bounded(
      window.webContents.executeJavaScript(
        `new Promise(resolve=>{const check=()=>window.__canvasDraft?.ready?resolve(true):setTimeout(check,10);check();})`,
      ),
    );
    await bounded(
      contents.executeJavaScript(
        `window.__openkinoLayoutErrors=[];window.addEventListener('error',e=>window.__openkinoLayoutErrors.push(e.message||'page error'));window.addEventListener('unhandledrejection',e=>window.__openkinoLayoutErrors.push(String(e.reason||'unhandled rejection')));true`,
      ),
    );
    let rendering = false;
    let backgroundKey: string | undefined;
    let currentBackground: string | undefined, bitmapSpace: ColorSpace | undefined, surfaceKey: string | undefined;
    const surfaceVerified = new Set<string>(),
      surfaceBlocked = new Set<string>();
    let renderedTime: number | undefined;
    let previousSignature: string | undefined;
    const render = async (
      time: number,
      background?: '#000000' | '#ffffff',
      raw = false,
      surface = false,
    ): Promise<Buffer> => {
      if (!Number.isFinite(time)) throw new Error('无效的草稿时间');
      signal?.throwIfAborted();
      if (window.isDestroyed()) throw new Error('草稿渲染器已关闭');
      if (rendering) throw new Error('草稿正在渲染另一帧，请按顺序请求');
      rendering = true;
      try {
        const capture = async () => {
          if (!raw || renderedTime !== time) {
            await timedAsync(profile, 'capture.seek', () =>
              bounded(
                contents.executeJavaScript(
                  `window.__canvasDraft.seek(${JSON.stringify(Math.max(0, Math.min(draft.duration, time)))})`,
                ),
              ),
            );
            renderedTime = time;
          }
          if (currentBackground !== background) {
            if (backgroundKey) {
              await bounded(contents.removeInsertedCSS(backgroundKey));
              backgroundKey = undefined;
            }
            // User-origin !important overrides even authored inline !important,
            // without changing the saved source or painting over its content.
            if (background)
              backgroundKey = await bounded(
                contents.insertCSS(`html,body{background:${background} !important}`, { cssOrigin: 'user' }),
              );
            currentBackground = background;
          }
          signal?.throwIfAborted();
          // Unlike capturePage or offscreen invalidate, Chromium's surface
          // screenshot requests a redraw and waits for its compositor snapshot.
          // PNG previews retain native capture. Matte captures can use this
          // lossless surface only after a coloured frame matches native pixels
          // exactly on each background/display; otherwise keep the native path.
          const display = screen.getDisplayMatching(window.getBounds()),
            key = `${display.id}:${display.colorSpace}:${display.scaleFactor}`;
          if (surfaceKey !== key) {
            surfaceKey = key;
            surfaceVerified.clear();
            surfaceBlocked.clear();
            bitmapSpace = undefined;
          }
          const backgroundId = background ?? 'native';
          const useSurface = surface && !surfaceBlocked.has(backgroundId);
          const shot = await timedAsync(profile, 'capture.surface', () =>
            bounded(
              contents.debugger.sendCommand('Page.captureScreenshot', {
                format: raw && !useSurface ? 'jpeg' : 'png',
                ...(raw && !useSurface ? { quality: 1 } : {}),
                ...(useSurface ? { optimizeForSpeed: true } : {}),
                fromSurface: true,
                captureBeyondViewport: false,
              }),
            ),
          );
          const surfacePixels = useSurface
            ? await timedAsync(profile, 'capture.surfaceDecode', () =>
                sharp(Buffer.from(shot.data, 'base64'), { ignoreIcc: true })
                  .removeAlpha()
                  .resize(draft.width, draft.height)
                  .raw()
                  .toBuffer(),
              )
            : undefined;
          if (surfacePixels && surfaceVerified.has(backgroundId)) return surfacePixels;
          const image = await timedAsync(profile, 'capture.native', () =>
            bounded(contents.capturePage(undefined, { stayHidden: true })),
          );
          if (raw) {
            const size = image.getSize();
            const bitmap = (space: ColorSpace) => {
              const bytes = timed(profile, 'capture.bitmap', () => image.toBitmap({ colorSpace: space }));
              if (bytes.length !== size.width * size.height * 4) return;
              const native = compositionKernels(size.width * size.height * 3);
              if (native) return native.run(6, [bytes], []);
              const rgb = Buffer.allocUnsafe(size.width * size.height * 3);
              for (let p = 0, r = 0; p < bytes.length; p += 4, r += 3) {
                if (bytes[p + 3] !== 255) return;
                rgb[r] = bytes[p + 2];
                rgb[r + 1] = bytes[p + 1];
                rgb[r + 2] = bytes[p];
              }
              return rgb;
            };
            let pixels = bitmapSpace ? bitmap(bitmapSpace) : undefined;
            if (!pixels) {
              const native = await sharp(
                timed(profile, 'capture.nativePng', () => image.toPNG()),
                { ignoreIcc: true },
              )
                .removeAlpha()
                .raw()
                .toBuffer();
              const spaces: ColorSpace[] = [
                {
                  primaries: 'p3',
                  transfer: 'srgb',
                  matrix: 'rgb',
                  range: 'full',
                },
                {
                  primaries: 'bt709',
                  transfer: 'srgb',
                  matrix: 'rgb',
                  range: 'full',
                },
              ];
              const matches = spaces.filter(space => bitmap(space)?.equals(native));
              if (matches.length === 1) bitmapSpace = matches[0];
              pixels = native;
            }
            const native = await sharp(pixels, {
              raw: { width: size.width, height: size.height, channels: 3 },
            })
              .resize(draft.width, draft.height)
              .raw()
              .toBuffer();
            if (surfacePixels) {
              if (!surfacePixels.equals(native)) surfaceBlocked.add(backgroundId);
              else
                for (let p = 0; p < native.length; p += 3)
                  if (
                    Math.max(native[p], native[p + 1], native[p + 2]) -
                      Math.min(native[p], native[p + 1], native[p + 2]) >
                    8
                  ) {
                    surfaceVerified.add(backgroundId);
                    break;
                  }
            }
            return native;
          }
          // Matte passes keep the native blend values (no colour calibration) so black/white stay linear.
          const png = background
            ? await sharp(image.toPNG(), { ignoreIcc: true }).resize(draft.width, draft.height).png().toBuffer()
            : await encodeCapture(image, `${display.id}:${display.colorSpace}:${display.scaleFactor}`);
          signal?.throwIfAborted();
          return png;
        };
        // Each step keeps its own five-second bound, as for ordinary frames.
        return await capture();
      } finally {
        rendering = false;
      }
    };
    return {
      async inspectLayout(
        options: { stepMs?: number; subtitleBandTop?: number } = {},
      ): Promise<BrowserDraftLayoutInspection> {
        if (draft.libraries?.includes('three-0.182.0'))
          return {
            supported: false,
            duration: draft.duration,
            stepMs: options.stepMs ?? 200,
            issues: [],
            totalIssues: 0,
            summary: {},
            note: '3D (Three.js) 草稿不支持版面自检',
          };
        const stepMs = Math.max(20, Math.min(5000, Math.round(options.stepMs ?? 200)));
        const top = options.subtitleBandTop;
        const issues: BrowserDraftLayoutInspection['issues'] = [];
        const summary: Record<string, number> = {};
        const add = (issue: BrowserDraftLayoutInspection['issues'][number]) => {
          summary[issue.type] = (summary[issue.type] ?? 0) + 1;
          if (issues.length < 40) issues.push(issue);
        };
        const end = draft.duration;
        const times: number[] = [];
        for (let t = 0; t <= end + 1e-6; t += stepMs / 1000) times.push(Math.min(end, t));
        for (const time of times) {
          signal?.throwIfAborted();
          await bounded(contents.executeJavaScript(`window.__canvasDraft.seek(${JSON.stringify(time)})`));
          // Leaf text runs only (as the commercial check did): a parent and its own child text are not an overlap.
          const data = (await bounded(
            contents.executeJavaScript(
              `(()=>{const shown=el=>{for(let e=el;e&&e.nodeType===1;e=e.parentElement){const s=getComputedStyle(e);if(s.visibility==='hidden'||s.display==='none'||Number(s.opacity||1)<=.05)return false;}return true;};const out=[];const w=document.createTreeWalker(document.body,NodeFilter.SHOW_TEXT);while(w.nextNode()){const n=w.currentNode,el=n.parentElement,txt=(n.textContent||'').trim();if(!txt||!el||['SCRIPT','STYLE'].includes(el.tagName)||!shown(el))continue;const rg=document.createRange();rg.selectNodeContents(n);const r=rg.getBoundingClientRect();if(r.width<=0||r.height<=0)continue;out.push({text:txt.slice(0,28),left:r.left,top:r.top,right:r.right,bottom:r.bottom});}const visual=[...document.querySelectorAll('canvas,img,svg,video')].some(el=>{const r=el.getBoundingClientRect();return r.width>0&&r.height>0&&shown(el);});return {items:out,visual,errors:window.__openkinoLayoutErrors||[],shots:Array.isArray(window.shots)?window.shots:[]};})()`,
            ),
          )) as { items: any[]; visual: boolean; errors: any[]; shots: any[] };
          for (const e of [...layoutErrors, ...(data.errors ?? [])]) add({ type: 'errors', time, message: String(e) });
          layoutErrors.length = 0;
          const items = data.items ?? [];
          const safeX = (draft.width * 60) / 1920,
            safeTop = (draft.height * 40) / 1080;
          for (const a of items) {
            if (a.left < safeX || a.right > draft.width - safeX || a.top < safeTop || a.bottom > draft.height)
              add({ type: 'bounds', time, text: a.text, box: a, message: '文字超出安全区' });
            if (top !== undefined && a.bottom > top)
              add({ type: 'subtitleBand', time, text: a.text, box: a, message: '文字进入字幕带' });
          }
          for (let i = 0; i < items.length; i++)
            for (let j = i + 1; j < items.length; j++) {
              const a = items[i],
                b = items[j],
                x = Math.min(a.right, b.right) - Math.max(a.left, b.left),
                y = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
              if (x > 4 && y > Math.min(a.bottom - a.top, b.bottom - b.top) * 0.35)
                add({
                  type: 'overlap',
                  time,
                  text: `${a.text} / ${b.text}`,
                  box: {
                    left: Math.max(a.left, b.left),
                    top: Math.max(a.top, b.top),
                    right: Math.min(a.right, b.right),
                    bottom: Math.min(a.bottom, b.bottom),
                  },
                  message: '可见文字重叠',
                });
            }
          const shot =
            (data.shots ?? []).find((s: any) => time >= s.start && time < s.end) ??
            (data.shots?.length ? undefined : { start: 0, end: end });
          if (shot && time < shot.start + 0.4 && items.length === 0 && !data.visual)
            add({ type: 'blankStart', time, message: '段首 0.4 秒无可见文字/元素' });
        }
        return {
          supported: true,
          duration: end,
          stepMs,
          issues,
          totalIssues: Object.values(summary).reduce((a, b) => a + b, 0),
          summary,
        };
      },
      /** Deterministic scene observation only; no screenshot or viewer helpers. */
      async inspectScene(time = 0): Promise<BrowserDraftSceneInspection> {
        if (!Number.isFinite(time) || time < 0 || time > draft.duration) throw Error('场景检查时间超出草稿时长');
        if (!draft.libraries?.includes('three-0.182.0')) throw Error('只有 Three.js 草稿支持场景检查');
        signal?.throwIfAborted();
        if (window.isDestroyed()) throw Error('草稿渲染器已关闭');
        if (rendering) throw Error('草稿正在渲染另一帧，请按顺序请求');
        rendering = true;
        try {
          const result = (await bounded(
            contents.executeJavaScript(browserDraftSceneInspectScript({ time })),
          )) as BrowserDraftSceneInspection;
          // Inspection seeks the source, so invalidate the raw-frame reuse clock.
          renderedTime = undefined;
          signal?.throwIfAborted();
          return result;
        } finally {
          rendering = false;
        }
      },
      async unchanged(time: number) {
        if (!Number.isFinite(time)) throw Error('无效的草稿时间');
        if (process.env.OPENKINO_CAPTURE_STATIC_REUSE === '0') return false;
        signal?.throwIfAborted();
        // Reuse only an established empty matte. Hidden DOM may change every
        // frame; it cannot paint. Nonempty frames always retain both captures.
        await bounded(
          contents.executeJavaScript(
            `window.__canvasDraft.seek(${JSON.stringify(Math.max(0, Math.min(draft.duration, time)))})`,
          ),
        );
        renderedTime = time;
        const empty = (await bounded(contents.executeJavaScript(browserEmptyFrameScript))) as boolean;
        const display = screen.getDisplayMatching(window.getBounds());
        const signature = empty ? `${display.id}:${display.colorSpace}:${display.scaleFactor}` : undefined;
        const same = signature !== undefined && signature === previousSignature;
        previousSignature = signature;
        return same;
      },
      /** Source-plate frame for the next seek, decoded before renderFrame reads window.plateFrame. */
      async setPlateFrame(url: string | null) {
        if (url !== null && !/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(url))
          throw Error('底片帧必须是 JPEG data URL');
        signal?.throwIfAborted();
        await bounded(
          contents.executeJavaScript(
            url === null
              ? 'window.plateFrame=null'
              : `(async()=>{const image=new Image();image.src=${JSON.stringify(url)};await image.decode();window.plateFrame=image;})()`,
          ),
        );
        renderedTime = undefined;
      },
      async setCompositionData(data: unknown) {
        signal?.throwIfAborted();
        await bounded(
          contents.executeJavaScript(`window.__openkinoComposition=${JSON.stringify(data).replace(/</g, '\\u003c')}`),
        );
        renderedTime = undefined;
      },
      async qualityPng(time: number, background: '#000000' | '#ffffff', mode: GraphicQualityMode, padding: number) {
        if (!Number.isFinite(time) || !Number.isSafeInteger(padding) || padding < 0)
          throw Error('Invalid quality capture time/padding');
        const width = draft.width + 2 * padding,
          height = draft.height + 2 * padding;
        // Three ordinary surfaces cover the 15% overscan at 4K. Bound the
        // diagnostic allocation too; never let padding allocate unbounded RAM.
        if (!Number.isSafeInteger(width * height) || width * height > CODE_DRAFT_MAX_PIXELS * 3)
          throw Error('Quality overscan exceeds surface memory budget');
        if (rendering) throw Error('草稿正在渲染另一帧，请按顺序请求');
        signal?.throwIfAborted();
        rendering = true;
        let key: string | undefined;
        try {
          await bounded(
            contents.executeJavaScript(
              `window.__canvasDraft.seek(${JSON.stringify(Math.max(0, Math.min(draft.duration, time)))})`,
            ),
          );
          // The page moved; the raw capture fast path must seek again next time.
          renderedTime = undefined;
          const inventory = (await bounded(
            contents.executeJavaScript(qualityCaptureScript(mode, padding)),
          )) as GraphicRoleInventory;
          key = await bounded(
            contents.insertCSS(`html,body{background:${background}!important}`, { cssOrigin: 'user' }),
          );
          const shot = await bounded(
            contents.debugger.sendCommand('Page.captureScreenshot', {
              format: 'png',
              fromSurface: true,
              captureBeyondViewport: true,
              clip: { x: 0, y: 0, width, height, scale: 1 },
            }),
          );
          const png = await sharp(Buffer.from(shot.data, 'base64'), { ignoreIcc: true })
            .resize(width, height)
            .png()
            .toBuffer();
          signal?.throwIfAborted();
          return { png, inventory };
        } finally {
          try {
            if (!window.isDestroyed()) {
              if (key) await bounded(contents.removeInsertedCSS(key));
              await bounded(contents.executeJavaScript(restoreQualityCaptureScript));
            }
          } finally {
            rendering = false;
          }
        }
      },
      png: (time: number, background?: '#000000' | '#ffffff') => render(time, background),
      rgb: (time: number, background: '#000000' | '#ffffff') => render(time, background, true, true),
      close,
    };
  } catch (error) {
    close();
    throw error;
  }
}
