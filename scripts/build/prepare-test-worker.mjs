import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import { buildCompositionKernels } from "./build-composition-kernels.mjs";
await buildCompositionKernels();

// Integration tests execute the real query and media-analysis workers. Prepare
// the same adjacent bundles as packaging, without native/model builds.
const root = fileURLToPath(new URL("../..", import.meta.url));
await build({
  absWorkingDir: root,
  entryPoints: ["apps/desktop/main/canvas/canvas-query-worker.ts", "apps/desktop/main/media/media-analysis-worker.ts"],
  outdir: "dist-electron",
  outExtension: { ".js": ".cjs" },
  bundle: true,
  platform: "node",
  format: "cjs",
  target: "node22",
  external: ["electron", "sharp"],
});
