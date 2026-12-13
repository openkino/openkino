import { build } from "esbuild";
import { nativeBuildDefine } from "./build-info.mjs";
import { readFile, writeFile } from "node:fs/promises";
import { createWriteStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import yazl from "yazl";
import { buildCreativeSkills, buildCreativePlugin } from "./build-creative-skills.mjs";
import { buildToolCatalog } from "./build-tool-catalog.mjs";
import { buildShareCanvas } from "./build-share-canvas.mjs";
import { buildNativeVision } from "./build-native-vision.mjs";
import { buildNativeCutout } from "./build-native-cutout.mjs";
import { buildNativeLocalVideo } from "./build-native-local-video.mjs";
import { buildNativeLocalPersonVideo } from "./build-native-local-person-video.mjs";
import {buildNativeVTVideo} from "./build-native-vt-video.mjs";
import {buildImageUpscale} from "./build-image-upscale.mjs";
import {buildCompositionKernels} from './build-composition-kernels.mjs';
import { buildNativePower } from './build-native-power.mjs';

export async function buildBlenderExtension() {
  const zip = new yazl.ZipFile();
  for (const name of ["blender_manifest.toml", "__init__.py"]) {
    zip.addBuffer(await readFile(`blender/openkino_live/${name}`), name, { mtime: new Date(2000, 0, 1), forceDosTimestamp: true });
  }
  zip.end();
  await pipeline(zip.outputStream, createWriteStream("dist-electron/openkino_live.zip"));
}

/** `platform` is the target desktop platform; a Windows package is cross-built on macOS. */
export async function buildElectron({ development = false, platform = process.platform } = {}) {
  if (process.env.OPENKINO_FAST_BUILD !== "1") {
    await buildNativePower();
    await buildCompositionKernels();
    await buildNativeVision();
    await buildNativeCutout();
    await buildNativeLocalVideo();
    await buildNativeLocalPersonVideo();
    await buildNativeVTVideo();
    await buildImageUpscale();
  }
  await build({
    entryPoints: {
      main: "apps/desktop/main/index.ts",
      preload: "apps/desktop/main/preload.ts",
      "film-editor-preload": "apps/desktop/main/editor/film-editor-preload.ts",
      "canvas-query-worker": "apps/desktop/main/canvas/canvas-query-worker.ts",
      "media-analysis-worker": "apps/desktop/main/media/media-analysis-worker.ts",
      "canvas-control": "scripts/control/canvas-control.mjs",
    },
    outdir: "dist-electron",
    outExtension: { ".js": ".cjs" },
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node22",
    external: ["electron", "sharp", "draco3dgltf", "@anthropic-ai/claude-agent-sdk", "pdfjs-dist", "@napi-rs/canvas"],
    define: {
      ...nativeBuildDefine(),
      __OPENKINO_DISTRIBUTION__: JSON.stringify(process.env.CANVAS_STUDIO_DISTRIBUTION==='openkino'),
      ...(development && { "import.meta.env.DEV": "__openkinoDevServer" }),
    },
    // A dev bundle also requires the existing dev server at runtime.
    ...(development && { banner: { js: '"use strict"; const __openkinoDevServer = process.defaultApp === true && !!process.env.VITE_DEV_SERVER_URL;' } }),
    minifySyntax: !development,
    sourcemap: true,
    sourcesContent: development,
  });
  // The cloud Agent's pi process runs on the bundled Node as ESM; pi and the ACP SDK load from node_modules.
  await build({ entryPoints: { "pi-agent": "apps/desktop/main/agent/pi-agent.ts" }, outdir: "dist-electron", outExtension: { ".js": ".mjs" }, bundle: true, platform: "node", format: "esm", target: "node22", packages: "external", minifySyntax: !development, sourcemap: true, sourcesContent: development });
  // The film Studio's process loads packages/film at run time (its files are found by import.meta.url), so it is not bundled.
  await build({ entryPoints: { "film-studio-process": "apps/desktop/main/editor/film-studio-process.mjs" }, outdir: "dist-electron", outExtension: { ".js": ".mjs" }, bundle: false, platform: "node", format: "esm", target: "node22" });
  await writeFile('dist-electron/distribution.json',JSON.stringify({distribution:process.env.CANVAS_STUDIO_DISTRIBUTION??null}));
  await buildBlenderExtension();
  await buildToolCatalog("dist-electron/tools.json", platform);
  await buildCreativeSkills("dist-electron/skills");
  await buildShareCanvas("dist-electron/local-view", { localView: true });
  for (const host of ["claude", "codex"]) await buildCreativePlugin(`dist-electron/plugins/${host}`, { host });
}

if (import.meta.main) await buildElectron();
