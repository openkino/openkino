import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { discoverExecutable, localCliEnvironment, loginShellPath } from "../app/discover-executable";
import type { RuntimeResources } from "../app/runtime-resources";
import { RUNTIME_RESOURCES } from "../../../../packages/shared/ipc/runtime-resources";
import { platformFeatures } from "../../../../packages/shared/ipc/platform-features";

export async function codexVersion(executable: string) {
  const { stdout } = await promisify(execFile)(executable, ["--version"], {
    env: await localCliEnvironment(executable),
    windowsHide: true,
    timeout: 10000,
  });
  return stdout.trim();
}

/** One host-owned choice for chat and login; discovery never downloads. */
export async function resolveCodexExecutable(resources: RuntimeResources) {
  // Match the user's terminal, not Electron's minimal PATH or npm's injected project bins.
  const local = await discoverExecutable("codex", await loginShellPath());
  if (local) return local;
  // The downloadable component is the macOS build; elsewhere Codex must be installed by the user.
  if (!platformFeatures(process.platform).localRuntimes)
    throw new Error("未找到本机 Codex CLI，请先安装 Codex（npm install -g @openai/codex）后重试");
  const directory = await resources.installed("codex");
  if (!directory)
    throw new Error(
      `需要先下载 Codex 组件（${(RUNTIME_RESOURCES.codex.source.bytes / 1e6).toFixed(0)} MB）才能使用 Codex`,
    );
  return path.join(directory, "vendor", "aarch64-apple-darwin", "bin", "codex");
}
