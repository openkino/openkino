// Stages the headless shell Studio's pages draw in (Playwright's chromium-headless-shell, the revision
// packages/film's playwright-core pins) into release/film-browsers, shipped as Resources/film-browsers so an
// export never downloads anything (see electron/film-host-electron.ts).
// Usage: node scripts/stage-film-browser.mjs [--platform darwin|win32] [--arch arm64|x64]   (default: this machine)
// Each platform is downloaded once into .local-data/film-browsers/<platform>-<arch>; release/ gets hard links.
import { execFileSync } from "node:child_process";
import { existsSync, linkSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const argv = process.argv.slice(2);
const option = (name, fallback) => {
  const i = argv.indexOf(name);
  return i < 0 ? fallback : argv[i + 1];
};
const platform = option("--platform", process.platform);
const arch = option("--arch", process.arch);
// Playwright's own names for the three targets OpenKino ships.
const playwrightPlatform = { "darwin-arm64": "mac15-arm64", "darwin-x64": "mac15", "win32-x64": "win64" }[
  `${platform}-${arch}`
];
if (!playwrightPlatform) throw new Error(`No headless shell target for ${platform}-${arch}`);

const cache = join(root, ".local-data", "film-browsers", `${platform}-${arch}`);
const installed = () =>
  existsSync(cache) && readdirSync(cache).some(name => name.startsWith("chromium_headless_shell-"));
if (!installed()) {
  const cli = join(root, "packages", "film", "node_modules", "playwright-core", "cli.js");
  execFileSync(process.execPath, [cli, "install", "chromium-headless-shell"], {
    stdio: "inherit",
    env: { ...process.env, PLAYWRIGHT_BROWSERS_PATH: cache, PLAYWRIGHT_HOST_PLATFORM_OVERRIDE: playwrightPlatform },
  });
}

const target = join(root, "release", "film-browsers");
rmSync(target, { recursive: true, force: true });
// .links is the installer's own record of which playwright-core installed it: a path on this machine.
const link = dir => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".links") continue;
    const file = join(dir, entry.name);
    const to = join(target, relative(cache, file));
    if (entry.isDirectory()) {
      mkdirSync(to, { recursive: true });
      link(file);
    } else if (entry.isSymbolicLink()) execFileSync("cp", ["-P", file, to]);
    else linkSync(file, to);
  }
};
mkdirSync(target, { recursive: true });
link(cache);
const megabytes = Number(execFileSync("du", ["-sk", target], { encoding: "utf8" }).split("\t")[0]) / 1024;
console.log(
  JSON.stringify({
    staged: relative(root, target),
    from: relative(root, cache),
    platform: playwrightPlatform,
    megabytes: Math.round(megabytes),
  }),
);
