import { execFileSync } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));

/**
 * Builds the flat, symlink-free production `node_modules` used by the packaged desktop app.
 *
 * The repository itself installs with pnpm's strict isolated linker. `@electron/packager`'s
 * dependency pruner assumes npm's nested layout and fails on that tree, and the Windows
 * package explicitly rejects symlinks, so packaging deploys a throwaway production tree with
 * the hoisted linker (`pnpm deploy --node-linker=hoisted`). This tree only feeds the packager;
 * it never replaces the repository's isolated install and is removed after packaging.
 */
export async function stageProductionNodeModules({ platform, arch }) {
  const dir = await mkdtemp(path.join(tmpdir(), "openkino-package-stage-"));
  execFileSync(
    "pnpm",
    [
      "deploy",
      dir,
      "--prod",
      "--ignore-scripts",
      "--frozen-lockfile",
      "--node-linker=hoisted",
      `--os=${platform}`,
      `--cpu=${arch}`,
    ],
    { cwd: root, stdio: "inherit" },
  );
  const nodeModules = path.join(dir, "node_modules");
  for (const bookkeeping of [".pnpm", ".modules.yaml", ".pnpm-workspace-state-v1.json"])
    await rm(path.join(nodeModules, bookkeeping), { recursive: true, force: true });
  return { nodeModules, cleanup: () => rm(dir, { recursive: true, force: true }) };
}

/** Deletes staged entries whose app-relative path ("/node_modules/…") matches one of the patterns. */
export async function pruneStagedNodeModules(nodeModules, patterns) {
  const base = path.dirname(nodeModules);
  const walk = async (dir) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const relativePath = `/${path.relative(base, full).split(path.sep).join("/")}`;
      if (patterns.some((pattern) => pattern.test(relativePath))) {
        await rm(full, { recursive: true, force: true });
        continue;
      }
      if (entry.isDirectory()) await walk(full);
    }
  };
  await walk(nodeModules);
}
