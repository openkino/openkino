import { execFileSync } from "node:child_process";
import { readFileSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("../..", import.meta.url));

/** Capture once per native compilation. No Git/path/secret data is read at runtime. */
export function nativeBuildDefine() {
  const { version } = JSON.parse(
    readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
  );
  let revision = null;
  let dirty = null;
  try {
    const gitRoot = execFileSync("git", ["rev-parse", "--show-toplevel"], {
      cwd: projectRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5000,
    }).trim();
    // Archives staged below another checkout must never inherit its identity.
    if (realpathSync(gitRoot) !== realpathSync(projectRoot))
      throw new Error("Git does not own this source root");
    const gitRevision = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: projectRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5000,
    }).trim();
    if (/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(gitRevision))
      revision = gitRevision;
    const gitStatus = execFileSync(
      "git",
      ["status", "--porcelain", "--untracked-files=normal"],
      {
        cwd: projectRoot,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 5000,
      },
    );
    dirty = gitStatus.trim().length > 0;
  } catch {
    // Source archives and machines without Git still build. Unknown is not clean.
  }
  return {
    "import.meta.env.DEV": "false",
    __STUDIO_NATIVE_BUILD__: JSON.stringify({
      version,
      revision,
      dirty,
      builtAt: new Date().toISOString(),
    }),
  };
}
