// Stages packages/film into release/film for the packaged app (Resources/film, see electron/film-host-electron.ts).
// The file set is upstream's own: what `npm pack` publishes (package.json "files", which also builds Studio's UI in
// prepare), plus the production dependency tree `npm ls --omit=dev` names. Files are hard-linked, not copied.
import { execFileSync } from "node:child_process";
import { linkSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const source = join(root, "packages", "film");
const target = join(root, "release", "film");

/* npm pack runs "prepare" (Studio's UI build) even on a dry run; its JSON follows the build's own output */
const packed = execFileSync("npm", ["pack", "--dry-run", "--json"], { cwd: source, encoding: "utf8" });
const [pack] = JSON.parse(packed.slice(packed.indexOf("\n[") + 1));
const dependencies = execFileSync("npm", ["ls", "--omit=dev", "--parseable", "--all"], { cwd: source, encoding: "utf8" })
  .trim().split("\n").slice(1);

rmSync(target, { recursive: true, force: true });
const link = (file) => {
  const to = join(target, relative(source, file));
  mkdirSync(dirname(to), { recursive: true });
  linkSync(file, to);
};
for (const { path } of pack.files) link(join(source, path));
/* each dependency directory without its own node_modules: the nested ones are listed separately. Source maps, type
   declarations and TypeScript sources never run in the app and are left out. */
const notRun = /\.(?:map|d\.[cm]?ts|[cm]?ts)$/;
const walk = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules") continue;
    const file = join(dir, entry.name);
    if (entry.isDirectory()) walk(file);
    else if (entry.isFile() && !notRun.test(entry.name)) link(file);
  }
};
for (const dir of dependencies) walk(dir);

const files = pack.files.length;
const megabytes = Number(execFileSync("du", ["-sk", target], { encoding: "utf8" }).split("\t")[0]) / 1024;
console.log(JSON.stringify({ staged: relative(root, target), packageFiles: files, dependencies: dependencies.length, megabytes: Math.round(megabytes) }));
statSync(join(target, "studio", "ui", "dist", "index.html")); // the UI must be in the published set
