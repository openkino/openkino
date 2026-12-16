import { copyFile, readdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";

// Generated, unsigned package only. Development models and published artifacts stay intact.
export async function omitBundledAsrBase(resources) {
  const root = path.join(resources, "asr");
  const manifest = JSON.parse(await readFile(path.join(root, "manifest.json"), "utf8"));
  await rm(path.join(root, "ggml-base.bin"), { force: true });
  manifest.modelDelivery = "on-demand";
  await writeFile(path.join(root, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
}

export async function omitOptionalRuntimes(resources) {
  await copyFile(
    new URL("../../packages/shared/runtime-resources.json", import.meta.url),
    path.join(resources, "runtime-resources.json"),
  );
  for (const relative of [
    "app/dist-electron/native/image-upscale/realesrgan-ncnn-vulkan",
    "app/dist-electron/native/image-upscale/models",
  ])
    await rm(path.join(resources, relative), { recursive: true, force: true });
}

const KEPT_LOCALES = ["en", "zh_CN", "zh_TW"];

// Electron ships ~50 locales (each with gender variants); keep English and Chinese only.
export async function trimElectronLocales(appPath) {
  const resources = path.join(appPath, "Contents/Frameworks/Electron Framework.framework/Versions/A/Resources");
  const names = (await readdir(resources)).filter(name => name.endsWith(".lproj"));
  for (const locale of KEPT_LOCALES)
    if (!names.includes(`${locale}.lproj`)) throw new Error(`Electron locale missing: ${locale}.lproj`);
  const keep = new Set(
    KEPT_LOCALES.flatMap(locale => [
      `${locale}.lproj`,
      ...["FEMININE", "MASCULINE", "NEUTER"].map(g => `${locale}_${g}.lproj`),
    ]),
  );
  for (const name of names) if (!keep.has(name)) await rm(path.join(resources, name), { recursive: true });
}
