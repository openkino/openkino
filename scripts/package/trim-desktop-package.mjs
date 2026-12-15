import { readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";

// These libraries are fully bundled by Vite/esbuild (three + postprocessing are pre-bundled into electron/three-runtime.ts by build-three-runtime.mjs). Keep all external native
// runtimes and their dependencies, including the legacy Claude SDK.
export async function trimDesktopPackage(appRoot) {
  const bundled = ["lucide-react", "react", "react-dom", "elkjs", "three", "postprocessing"];
  const compiled = path.join(appRoot, "dist-electron");
  for (const file of await readdir(compiled)) {
    if (!file.endsWith(".cjs")) continue;
    const code = await readFile(path.join(compiled, file), "utf8");
    for (const name of bundled) {
      if (new RegExp(`(?:require|import)\\s*\\(\\s*['"]${name}(?:/[^'"]*)?['"]`).test(code))
        throw new Error(`Cannot trim external runtime dependency: ${name}`);
    }
  }
  for (const name of bundled) await rm(path.join(appRoot, "node_modules", name), { recursive: true, force: true });
  return bundled;
}
