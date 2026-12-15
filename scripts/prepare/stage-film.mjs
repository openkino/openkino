// Stages packages/film into release/film for the packaged app (Resources/film, see apps/desktop/main/editor/film-host-electron.ts).
// The file set is upstream's own: what `npm pack` publishes (package.json "files", which also builds Studio's UI in
// prepare). Production dependencies come from a throwaway `pnpm install --prod --node-linker=hoisted` tree in a temp
// directory, because the repository installs packages/film with pnpm's isolated linker while the packaged runtime
// needs a flat, symlink-free node_modules. Files are hard-linked, not copied.
import { execFileSync } from "node:child_process";
import { copyFileSync, linkSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const source = join(root, "packages", "film");
const target = join(root, "release", "film");
const runtime = join(root, ".local-data", "film-package-runtime");

/* npm pack runs "prepare" (Studio's UI build) even on a dry run; its JSON follows the build's own output */
const packed = execFileSync("npm", ["pack", "--dry-run", "--json"], { cwd: source, encoding: "utf8" });
const [pack] = JSON.parse(packed.slice(packed.indexOf("\n[") + 1));

/* Throwaway flat production tree, installed from the film package's own lockfile. */
rmSync(runtime, { recursive: true, force: true });
mkdirSync(runtime, { recursive: true });
copyFileSync(join(source, "package.json"), join(runtime, "package.json"));
copyFileSync(join(source, "pnpm-lock.yaml"), join(runtime, "pnpm-lock.yaml"));
execFileSync(
  "pnpm",
  [
    "--dir",
    runtime,
    "--ignore-workspace",
    "install",
    "--prod",
    "--ignore-scripts",
    "--frozen-lockfile",
    "--node-linker=hoisted",
  ],
  { cwd: root, stdio: "inherit" },
);
const runtimeModules = join(runtime, "node_modules");
for (const bookkeeping of [".pnpm", ".modules.yaml", ".pnpm-workspace-state-v1.json"])
  rmSync(join(runtimeModules, bookkeeping), { recursive: true, force: true });

rmSync(target, { recursive: true, force: true });
const link = (base, file) => {
  const to = join(target, relative(base, file));
  mkdirSync(dirname(to), { recursive: true });
  linkSync(file, to);
};
for (const { path } of pack.files) link(source, join(source, path));
/* Source maps, type declarations and TypeScript sources never run in the app and are left out. */
const notRun = /\.(?:map|d\.[cm]?ts|[cm]?ts)$/;
let runtimeFiles = 0;
const walk = (base, dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = join(dir, entry.name);
    if (entry.isDirectory()) walk(base, file);
    else if (entry.isFile() && !notRun.test(entry.name)) {
      link(base, file);
      runtimeFiles += 1;
    }
  }
};
walk(runtime, runtimeModules);
const dependencies = readdirSync(runtimeModules).length;
rmSync(runtime, { recursive: true, force: true });

const files = pack.files.length + runtimeFiles;
const megabytes = Number(execFileSync("du", ["-sk", target], { encoding: "utf8" }).split("\t")[0]) / 1024;
console.log(
  JSON.stringify({
    staged: relative(root, target),
    packageFiles: files,
    dependencies,
    megabytes: Math.round(megabytes),
  }),
);
statSync(join(target, "studio", "ui", "dist", "index.html")); // the UI must be in the published set
