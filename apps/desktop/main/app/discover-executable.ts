import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { homedir } from "node:os";
import { execFile } from "node:child_process";
import path, { delimiter, dirname, isAbsolute, join } from "node:path";

type LocalCli = "codex" | "claude" | "grok" | "agy";
/** npm's global `.cmd` shims cannot be spawned without a shell; these are the native binaries the packages install. */
const WINDOWS_NPM_BINARIES: Partial<Record<LocalCli, string>> = {
  codex: "@openai/codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe",
};

/** Exact executable candidates for a CLI, in search order. */
export function executableCandidates(name: LocalCli, envPath: string, platform: string = process.platform, env: NodeJS.ProcessEnv = process.env, home = homedir()): string[] {
  if (platform === "win32") {
    const pathApi = path.win32;
    const npmBinary = WINDOWS_NPM_BINARIES[name];
    const dirs = [...envPath.split(";"), pathApi.join(home, ".local", "bin")];
    return [
      ...[...new Set(dirs)].filter(dir => pathApi.isAbsolute(dir)).map(dir => pathApi.join(dir, `${name}.exe`)),
      ...(npmBinary ? [...new Set([...envPath.split(";"), ...(env.APPDATA ? [pathApi.join(env.APPDATA, "npm")] : [])])]
        .filter(dir => pathApi.isAbsolute(dir)).flatMap(dir => [
          pathApi.join(dir, "node_modules", ...npmBinary.split("/")),
          pathApi.join(dir, "node_modules", "@openai", "codex-win32-x64", "vendor", "x86_64-pc-windows-msvc", "bin", "codex.exe"),
        ]) : []),
    ];
  }
  // Native GUI launches do not necessarily inherit the interactive shell PATH.
  const dirs = [
    ...envPath.split(delimiter),
    join(home, ".volta/bin"),
    join(home, ".local/bin"),
    join(home, ".npm-global/bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
  ];
  // Never search cwd / relative PATH entries.
  return [...new Set(dirs)].filter(dir => isAbsolute(dir)).map(dir => join(dir, name));
}

export async function discoverExecutable(
  name: LocalCli,
  envPath = process.env.PATH ?? "",
): Promise<string | undefined> {
  for (const candidate of executableCandidates(name, envPath)) {
    try {
      await access(candidate, constants.X_OK);
      return candidate;
    } catch {
      /* Try the next exact executable. */
    }
  }
  return undefined;
}

let shellConfig: Promise<{ path: string; claudeConfigDir?: string }> | undefined;

/** CLI location and profile only. Never import credentials or the full shell environment. */
function loginShellConfig(): Promise<{ path: string; claudeConfigDir?: string }> {
  // Windows GUI apps inherit the user's environment; there is no login shell to ask.
  if (process.platform === "win32") return Promise.resolve({ path: process.env.PATH ?? "" });
  shellConfig ??= new Promise(resolve => {
    const marker = "__OPENKINO_PATH__";
    execFile(process.env.SHELL || "/bin/zsh", ["-l", "-i", "-c", `printf '%s%s\\000%s\\000' ${marker} "$PATH" "$CLAUDE_CONFIG_DIR"`],
      { timeout: 5000, maxBuffer: 1024 * 1024, env: { ...process.env, PS1: "", PROMPT: "" } },
      (_error, stdout) => {
        const index = String(stdout ?? "").lastIndexOf(marker);
        if (index < 0) return resolve({ path: "" });
        const [path, claudeConfigDir] = String(stdout).slice(index + marker.length).split("\0");
        resolve({ path, claudeConfigDir });
      });
  });
  return shellConfig;
}

/** The interactive login shell's PATH, so npm/volta/nvm launchers can find node. */
export async function loginShellPath(): Promise<string> { return (await loginShellConfig()).path; }

export async function loginShellClaudeConfigDir(): Promise<string | undefined> {
  return (await loginShellConfig()).claudeConfigDir;
}

export async function localCliPath(executable: string): Promise<string> {
  const entries = [
    ...(process.env.PATH ?? "").split(delimiter),
    ...(await loginShellPath()).split(delimiter),
    dirname(executable),
    join(homedir(), ".volta/bin"),
    join(homedir(), ".local/bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
  ].filter(entry => entry && isAbsolute(entry));
  return [...new Set(entries)].join(delimiter);
}

let networkEnvProvider: (() => Promise<NodeJS.ProcessEnv>) | undefined;

/** Main wires Electron's system proxy resolver once after app.whenReady so Finder/Dock launches bridge VPN proxies to CLI children. */
export function configureCliNetworkEnvironment(provider: (() => Promise<NodeJS.ProcessEnv>) | undefined) {
  networkEnvProvider = provider;
}

export async function cliNetworkEnvironment(): Promise<NodeJS.ProcessEnv> {
  return networkEnvProvider ? await networkEnvProvider() : {};
}

/** Environment for spawning a local CLI found by discoverExecutable from a GUI launch. */
export async function localCliEnvironment(executable: string): Promise<NodeJS.ProcessEnv> {
  return { ...process.env, ...await cliNetworkEnvironment(), PATH: await localCliPath(executable) };
}
