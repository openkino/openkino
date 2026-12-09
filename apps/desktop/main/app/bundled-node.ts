import path from "node:path";

/** Standalone Node; packaged Electron must not be used as a CLI runtime. */
export function bundledNodeExecutable(): string {
  if (!process.versions.electron) return process.execPath;
  const node = process.platform === "win32" ? "node.exe" : "node";
  return process.resourcesPath && !process.defaultApp
    ? path.join(process.resourcesPath, "node-runtime", node)
    : path.resolve("release/node-runtime", node);
}
