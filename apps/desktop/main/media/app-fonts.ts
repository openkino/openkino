import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { FontManager, type BundledFontRegistration } from "./font-manager";
import { fontCommandSchema, type FontCommand } from "../../../../packages/shared/ipc/font-command";

let manager: FontManager | undefined;
/** Explicit startup configuration keeps Electron and paths out of renderer code. */
export function configureAppFonts(dataDir: string, resourceRoot: string, fetcher?: typeof fetch) {
  const root = path.resolve(resourceRoot, "assets/fonts");
  // macOS Pango's CoreText backend ignores fontfile and silently uses a host
  // font. Select Fontconfig before the first text raster; it honors local files.
  process.env.PANGOCAIRO_BACKEND = "fc";
  const cacheRoot = path.resolve(dataDir, "fonts");
  mkdirSync(cacheRoot, { recursive: true });
  const xml = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");
  const config = path.join(cacheRoot, "fonts.conf");
  const systemDirs =
    process.platform === "darwin"
      ? ["/System/Library/Fonts", "/Library/Fonts"]
      : process.platform === "win32"
        ? [path.join(process.env.WINDIR ?? "C:\\Windows", "Fonts")]
        : ["/usr/share/fonts", "/usr/local/share/fonts"];
  writeFileSync(
    config,
    `<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig>${[root, path.join(cacheRoot, "google-v1"), ...systemDirs].map(dir => `<dir>${xml(dir)}</dir>`).join("")}<cachedir>${xml(path.join(cacheRoot, "fontconfig-cache"))}</cachedir></fontconfig>`,
  );
  process.env.FONTCONFIG_FILE = config;
  const manifest = JSON.parse(readFileSync(path.join(root, "manifest.json"), "utf8")) as {
    fonts: {
      family: string;
      aliases: string[];
      faces: { file: string; weight?: number; style?: "normal" | "italic" }[];
      license: { kind: string; sourceUrl: string; file: string };
    }[];
  };
  const local = (file: string) => {
    const resolved = path.resolve(root, file);
    if (!resolved.startsWith(root + path.sep)) throw Error("内置字体路径无效");
    return resolved;
  };
  const bundledFonts: BundledFontRegistration[] = manifest.fonts.map(font => ({
    family: font.family,
    aliases: font.aliases,
    faces: font.faces.map(({ file, ...face }) => ({ ...face, filePath: local(file) })),
    license: { ...font.license, filePath: local(font.license.file) },
  }));
  manager = new FontManager({ dataDir, bundledFonts, fetch: fetcher });
  return manager;
}
export function appFonts() {
  if (!manager) throw Error("字体服务尚未初始化");
  return manager;
}
/** No project mutation: preparation caches bytes and returns a bounded receipt.
 * Import paths through canvas_import_files to bind fonts to portable projects. */
export async function runFontCommand(input: FontCommand | unknown) {
  const request = fontCommandSchema.parse(input);
  if (request.action !== "ensure") return appFonts().list(request);
  const receipt = await appFonts().ensure(request);
  return {
    ...receipt,
    faces: receipt.faces.map(({ url: _url, ...face }) => face),
    license: { ...receipt.license, text: undefined },
    nextAction: {
      tool: "canvas_import_files",
      arguments: {
        paths: receipt.faces.map(face => face.filePath),
        operationId: "CHOOSE_A_STABLE_OPERATION_ID",
        workFile: true,
      },
    },
    usage:
      "导入后将返回的 assetId 绑定到 browser.fonts；字幕可直接使用返回的 family。许可原文保存在 license.filePath。",
  };
}
