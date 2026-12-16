import { z } from "zod";
import { CODE_DRAFT_MAX_PIXELS, CODE_DRAFT_MAX_SECONDS, CODE_DRAFT_MAX_SIDE } from "../media/code-draft-limits";

const alias = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/);

const animationSchema = z
  .object({
    width: z.number().int().min(2).max(CODE_DRAFT_MAX_SIDE).multipleOf(2),
    height: z.number().int().min(2).max(CODE_DRAFT_MAX_SIDE).multipleOf(2),
    fps: z.number().int().min(1).max(60),
    durationSeconds: z.number().positive().max(CODE_DRAFT_MAX_SECONDS),
  })
  .strict()
  .refine(value => value.width * value.height <= CODE_DRAFT_MAX_PIXELS, "Animation viewport exceeds 4K pixel count")
  .refine(
    value => Math.round(value.durationSeconds * value.fps) >= 1,
    "Animation duration must cover at least one frame",
  );

/** Authored source and its complete set of explicitly bound, project-local resources. */
export const canvasHtmlSchema = z
  .object({
    source: z
      .string()
      .refine(text => !text.includes("\0"), "HTML source must not contain NUL")
      .describe(
        "For information pages, show all essential text and images in one continuous scroll by default. Put the main point first. Use static HTML/CSS and visible sections instead of tabs, pagination, or collapsible content. Add controls only for a requested interaction or a media/Three.js demo that needs them. Make the page responsive: it is read in a ~600px canvas card and a wide preview, so use fluid widths (no fixed px page width), grids that collapse (repeat(auto-fit, minmax(160px, 1fr))), max-width:100% media, and wide tables inside an overflow-x:auto wrapper or stacked into rows below ~640px.",
      ),
    assets: z
      .record(alias, z.string().min(1))
      .optional()
      .describe("Media aliases bound to saved project asset IDs. Reference them as /assets/<alias> in the page."),
    three: z
      .literal("0.182.0")
      .optional()
      .describe("Enables the pinned offline Three.js script at /three.js, exposing THREE."),
    animation: animationSchema
      .optional()
      .describe(
        "Opt in to rendering a video. Define window.renderFrame(seconds) in the page to redraw the specified time in a fixed viewport. It may return a Promise that settles when the frame is ready.",
      ),
  })
  .strict();

export type CanvasHtml = z.infer<typeof canvasHtmlSchema>;

export function canvasHtmlContent(html: CanvasHtml) {
  const assets = html.assets ?? {};
  const animation = html.animation;
  return JSON.stringify([
    html.source,
    Object.keys(assets)
      .sort()
      .map(alias => [alias, assets[alias]]),
    html.three,
    ...(animation ? [[animation.width, animation.height, animation.fps, animation.durationSeconds]] : []),
  ]);
}

/** The height a webpage card grows to, evaluated in the page: its content's natural height, as laid out at the card's width. */
export const CANVAS_HTML_CONTENT_HEIGHT = `(() => {
  const root = document.documentElement;
  const body = document.body;
  const naturalHeight = Math.max(root.offsetHeight, body ? body.offsetTop + body.scrollHeight : 0);
  return root.scrollHeight > innerHeight ? Math.max(naturalHeight, root.scrollHeight) : naturalHeight;
})()`;

/** Message a shared page posts to its card with {@link CANVAS_HTML_CONTENT_HEIGHT}. */
export const CANVAS_HTML_HEIGHT_MESSAGE = "openkinoWebpageHeight";

/** Live cards and offscreen layout wait for the same fonts and layout frames. */
export const MEASURE_CANVAS_HTML = `document.fonts.ready.then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(${CANVAS_HTML_CONTENT_HEIGHT})))))`;

/** Waits for fonts, images, and embedded <video> first frames (bounded) before capturing a still or social cover. */
export const WAIT_FOR_CANVAS_HTML_MEDIA = `(() => {
  const wait = (promise, ms) => Promise.race([promise, new Promise(resolve => setTimeout(resolve, ms))]);
  const videos = Array.from(document.querySelectorAll("video")).filter(video =>
    video.currentSrc || video.getAttribute("src") || video.querySelector("source")
  );
  const media = [
    ...Array.from(document.querySelectorAll("img"), img => img.complete ? Promise.resolve() : new Promise(resolve => {
      img.addEventListener("load", resolve, { once: true });
      img.addEventListener("error", resolve, { once: true });
    })),
    ...videos.map(video => {
      if (video.readyState >= 3) return Promise.resolve();
      if (video.preload !== "auto") { video.preload = "auto"; if (video.readyState < 2) video.load(); }
      return new Promise(resolve => {
        const done = () => setTimeout(resolve, 250);
        video.addEventListener("canplay", done, { once: true });
        video.addEventListener("loadeddata", done, { once: true });
        video.addEventListener("error", resolve, { once: true });
      });
    }),
  ];
  return Promise.all([document.fonts ? document.fonts.ready : Promise.resolve(), wait(Promise.all(media), 3000)])
    .then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
})()`;

export function webpageCardHeight(contentHeight: number) {
  if (!Number.isFinite(contentHeight)) throw new Error("Invalid webpage content height");
  return Math.min(100_000, Math.ceil(contentHeight) + 2);
}

export function animationCardHeight(width: number, stage: NonNullable<CanvasHtml["animation"]>) {
  return Math.min(100_000, Math.round((width * stage.height) / stage.width));
}

// Like the desktop card (src/CanvasHtmlCard.tsx): measured once loaded and again when the width changes, never on
// a height change, which the measurement itself causes.
const REPORT_HEIGHT = `<script>(() => {
  let width = -1;
  const report = () => requestAnimationFrame(() => requestAnimationFrame(() =>
    parent.postMessage({ ${CANVAS_HTML_HEIGHT_MESSAGE}: ${CANVAS_HTML_CONTENT_HEIGHT} }, "*")));
  addEventListener("load", () => { width = innerWidth; report(); });
  addEventListener("resize", () => { if (width >= 0 && innerWidth !== width) { width = innerWidth; report(); } });
})();</script>`;

/** Defaults every webpage card renders with, on the desktop and on a shared canvas. */
export const CANVAS_HTML_BASE_CSS =
  ":where(html) { color-scheme: dark; } :where(body) { margin: 14px; font: 14px/1.55 system-ui; }";

// A page names its resources /assets/<alias> and /three.js: the root of its own origin on the desktop.
const ROOT_RESOURCE = /(["'`(=]\s*)\/(?=assets\/|three\.js\b)/g;

/**
 * The page a shared canvas serves under /api/s/<share>/h/<bundle>/. Root resource references become
 * relative so they resolve under that path, the base CSS goes after any doctype so the page keeps its
 * rendering mode, and the page reports its content height so its card grows like on the desktop.
 */
export function canvasHtmlSharedDocument(source: string) {
  const doctype = /^\s*<!doctype[^>]*>/i.exec(source)?.[0] ?? "";
  return `${doctype}<style>${CANVAS_HTML_BASE_CSS}</style>${REPORT_HEIGHT}${source.slice(doctype.length).replace(ROOT_RESOURCE, "$1")}`;
}
