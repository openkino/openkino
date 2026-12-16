import { constants } from "node:fs";
import { access } from "node:fs/promises";
import { homedir } from "node:os";
import { execFile } from "node:child_process";
import path, { delimiter, dirname, isAbsolute, join } from "node:path";

type LocalCli = "codex" | "claude" | "grok" | "agy";
/** npm's global `.cmd` shims cannot be spawned without a shell; these are the native binaries the packages install. */
const WINDOWS_NPM_BINARIES: Partial<Record<LocalCli, string[]>> = {
  codex: [
    "@openai/codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe",
    "@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe",
    "@openai/codex/node_modules/@openai/codex-win32-arm64/vendor/aarch64-pc-windows-msvc/bin/codex.exe",
    "@openai/codex-win32-arm64/vendor/aarch64-pc-windows-msvc/bin/codex.exe",
  ],
};

/** Returns a copy of `env` with a single canonical `PATH` key (removing Windows mixed-case `Path` duplicates that would shadow it). */
export function withCanonicalPath(env: NodeJS.ProcessEnv, pathValue: string): NodeJS.ProcessEnv {
  const next: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(env)) {
    if (key.toUpperCase() === "PATH") continue;
    next[key] = value;
  }
  next.PATH = pathValue;
  return next;
}

/** Reads PATH case-insensitively, preferring an explicit `PATH` over an earlier Windows `Path` key in merged objects. */
export function readEnvPath(env: NodeJS.ProcessEnv = process.env): string {
  if (typeof env.PATH === "string" && env.PATH) return env.PATH;
  for (const [key, value] of Object.entries(env)) {
    if (key.toUpperCase() === "PATH" && value) return value;
  }
  return "";
}

/** Exact executable candidates for a CLI, in search order. */
export function executableCandidates(
  name: LocalCli,
  envPath: string,
  platform: string = process.platform,
  env: NodeJS.ProcessEnv = process.env,
  home = homedir(),
): string[] {
  if (platform === "win32") {
    const pathApi = path.win32;
    const npmBinaries = WINDOWS_NPM_BINARIES[name] ?? [];
    const npmGlobal = env.APPDATA ? [pathApi.join(env.APPDATA, "npm")] : [];
    const dirs = [...envPath.split(";"), ...npmGlobal, pathApi.join(home, ".local", "bin")];
    const uniqueDirs = [...new Set(dirs)].filter(dir => pathApi.isAbsolute(dir));
    return [
      ...uniqueDirs.map(dir => pathApi.join(dir, `${name}.exe`)),
      ...npmBinaries.flatMap(rel =>
        [...new Set([...envPath.split(";"), ...npmGlobal])]
          .filter(dir => pathApi.isAbsolute(dir))
          .map(dir => pathApi.join(dir, "node_modules", ...rel.split("/"))),
      ),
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

export async function discoverExecutable(name: LocalCli, envPath = readEnvPath()): Promise<string | undefined> {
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
  if (process.platform === "win32") return Promise.resolve({ path: readEnvPath() });
  shellConfig ??= new Promise(resolve => {
    const marker = "__OPENKINO_PATH__";
    execFile(
      process.env.SHELL || "/bin/zsh",
      ["-l", "-i", "-c", `printf '%s%s\\000%s\\000' ${marker} "$PATH" "$CLAUDE_CONFIG_DIR"`],
      { timeout: 5000, maxBuffer: 1024 * 1024, env: { ...process.env, PS1: "", PROMPT: "" } },
      (_error, stdout) => {
        const index = String(stdout ?? "").lastIndexOf(marker);
        if (index < 0) return resolve({ path: "" });
        const [path, claudeConfigDir] = String(stdout)
          .slice(index + marker.length)
          .split("\0");
        resolve({ path, claudeConfigDir });
      },
    );
  });
  return shellConfig;
}

/** The interactive login shell's PATH, so npm/volta/nvm launchers can find node. */
export async function loginShellPath(): Promise<string> {
  return (await loginShellConfig()).path;
}

export async function loginShellClaudeConfigDir(): Promise<string | undefined> {
  return (await loginShellConfig()).claudeConfigDir;
}

export async function localCliPath(executable: string): Promise<string> {
  const winExtra = process.platform === "win32" && process.env.APPDATA ? [join(process.env.APPDATA, "npm")] : [];
  const posixExtra =
    process.platform === "win32"
      ? []
      : [join(homedir(), ".volta/bin"), "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin"];
  const entries = [
    ...readEnvPath().split(delimiter),
    ...(await loginShellPath()).split(delimiter),
    dirname(executable),
    ...winExtra,
    join(homedir(), ".local", "bin"),
    ...posixExtra,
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
  return withCanonicalPath({ ...process.env, ...(await cliNetworkEnvironment()) }, await localCliPath(executable));
}
