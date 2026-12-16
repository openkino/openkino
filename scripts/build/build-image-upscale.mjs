import { promises as fs } from "node:fs";
import path from "node:path";
import { validateUpscaleRuntime } from "../prepare/image-upscale-runtime.mjs";
export async function buildImageUpscale() {
  if (process.platform !== "darwin") return;
  const source = path.resolve("release/image-upscale"),
    target = path.resolve("dist-electron/native/image-upscale");
  if (
    !(await fs.stat(source).then(
      () => true,
      () => false,
    ))
  ) {
    await fs.rm(target, { recursive: true, force: true });
    console.warn("Offline image enhancement unavailable: run npm run prepare:image-upscale before packaging.");
    return;
  }
  await validateUpscaleRuntime(source);
  await fs.rm(target, { recursive: true, force: true });
  await fs.cp(source, target, { recursive: true });
  await validateUpscaleRuntime(target);
}
