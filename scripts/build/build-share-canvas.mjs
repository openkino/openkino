import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { build } from "vite";
import { extractShareCanvasCss } from "./share-canvas-css.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));
/** Desktop stylesheets the shared card styles are extracted from (see share-canvas-css.mjs). */
// design-tokens.css first: styles.css reaches it through an @import, which the extractor does not follow.
const SHARE_CANVAS_CSS_SOURCES = [
  "apps/desktop/renderer/shared-ui/design-tokens.css",
  "apps/desktop/renderer/shared-ui/styles.css",
  "apps/desktop/renderer/canvas/text-document.css",
  "apps/desktop/renderer/canvas/sticky-notes.css",
  "apps/desktop/renderer/canvas/canvas-html.css",
  "apps/desktop/renderer/shared-ui/preview-close.css",
  "apps/desktop/renderer/media/AudioNodePlayer.css",
  "apps/desktop/renderer/editor/video-poster.css",
];

/** Build the share page assets and, with localView, both loopback canvas entries. */
export async function buildShareCanvas(outDir = "dist-share", { localView = false } = {}) {
  const out = new URL(`./${outDir}/`, `file://${root}/`);
  const read = file => readFile(new URL(`./${file}`, `file://${root}/`), "utf8");
  const css = (await Promise.all(SHARE_CANVAS_CSS_SOURCES.map(read))).join("\n");
  const shareOnly = await read("apps/desktop/renderer/canvas/readonly-canvas/readonly-canvas.css");
  await mkdir(out, { recursive: true });
  await writeFile(new URL("./share-canvas.css", out), extractShareCanvasCss(css) + "\n" + shareOnly);
  const lib = (entry, name, fileName) =>
    build({
      configFile: false,
      root,
      publicDir: false,
      logLevel: "warn",
      define: { "process.env.NODE_ENV": JSON.stringify("production") },
      build: {
        outDir,
        emptyOutDir: false,
        lib: { entry, name, formats: ["iife"], fileName: () => fileName },
        rollupOptions: { output: { inlineDynamicImports: true } },
      },
    });
  const result = await lib(
    "apps/desktop/renderer/canvas/canvas-card/share-entry.tsx",
    "OpenKinoCanvasBundle",
    "share-canvas.js",
  );
  // Every repo file the share assets are built from; the site refuses to deploy a copy older than any of them.
  const modules = [result]
    .flat()
    .flatMap(output => output.output)
    .flatMap(chunk => (chunk.type === "chunk" ? Object.keys(chunk.modules) : []));
  const inputs = new Set([
    ...SHARE_CANVAS_CSS_SOURCES,
    "apps/desktop/renderer/canvas/readonly-canvas/readonly-canvas.css",
    "scripts/build/build-share-canvas.mjs",
    "scripts/build/share-canvas-css.mjs",
    ...modules
      .filter(id => id.startsWith(root) && !id.includes("/node_modules/"))
      .map(id => id.slice(root.length).replace(/^\//, "").replace(/\?.*$/, "")),
  ]);
  await writeFile(new URL("./share-canvas.inputs.json", out), JSON.stringify([...inputs].sort(), null, 2) + "\n");
  if (localView) {
    await lib("apps/desktop/renderer/web-runtime/local-view/main.ts", "OpenKinoLocalView", "local-view.js");
    await lib("apps/desktop/renderer/web-runtime/web-shim/main.ts", "OpenKinoWebShim", "web-shim.js");
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await buildShareCanvas();
