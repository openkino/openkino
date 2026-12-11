import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { bundledNodeExecutable } from "../app/bundled-node";
import { claudeLaunchEnvironment } from "./claude-launch";
import { batchLiteral, batchQuote, launcherInvocation, windowsScriptHeader } from "../app/script-launcher";

const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;

// Each adapter ships its own login: Claude Code's subscription login, and Codex's ChatGPT login.
// Codex logs in to the user's own home, which the private OpenKino home links its auth.json to.
// The packaged app disables RunAsNode, so the adapter runs on the bundled standalone Node, as in AcpRuntime.
export function signInCommand(kind: "claude" | "codex", appRoot: string) {
  const adapter = kind === "claude" ? "@agentclientprotocol/claude-agent-acp/dist/index.js" : "@agentclientprotocol/codex-acp/dist/index.js";
  return [bundledNodeExecutable(), path.join(appRoot, "node_modules", adapter).replace(/([\\/])app\.asar([\\/])/, "$1app.asar.unpacked$2"), ...(kind === "claude" ? ["--cli", "auth", "login", "--claudeai"] : ["login"])];
}

export function signInScript(command: string[], statusPath: string, env: Record<string, string>) {
  return `#!/bin/sh
openkino_finish() {
  openkino_status=$?
  trap - EXIT HUP INT TERM
  printf '%s\\n' "$openkino_status" > ${quote(statusPath)}
  if [ "$openkino_status" -eq 0 ]; then printf '\\n登录完成，可以回到 OpenKino。\\n'; else printf '\\n登录没有完成（退出码 %s），回到 OpenKino 可重试。\\n' "$openkino_status"; fi
  exit "$openkino_status"
}
trap openkino_finish EXIT
trap 'exit 130' HUP INT TERM
${Object.entries(env).map(([name, value]) => `export ${name}=${quote(value)}`).join("\n")}
${command.map(quote).join(" ")}
`;
}

/** cmd.exe counterpart of signInScript: the same status file contract, in a console window. */
export function signInScriptWindows(command: string[], statusPath: string, env: Record<string, string>) {
  return [windowsScriptHeader.trimEnd(),
    ...Object.entries(env).map(([name, value]) => `set "${name}=${batchLiteral(value)}"`),
    command.map(batchQuote).join(" "),
    "set openkino_status=%ERRORLEVEL%",
    "if %openkino_status%==0 (echo. & echo 登录完成，可以回到 OpenKino。) else (echo. & echo 登录没有完成（退出码 %openkino_status%），回到 OpenKino 可重试。)",
    // Write status file right before exiting so cleanup does not race a still-open cmd.exe reading sign-in.cmd.
    `>${batchQuote(statusPath)} echo %openkino_status%`,
    "exit /b %openkino_status%", ""].join("\r\n");
}

/** Runs the agent's login in a visible Terminal window and resolves once it exits successfully. */
export async function signInInTerminal(kind: "claude" | "codex", appRoot: string, extraEnv: Record<string, string> = {}, timeoutMs = 10 * 60_000) {
  const directory = await mkdtemp(path.join(tmpdir(), "openkino-agent-sign-in-"));
  const windows = process.platform === "win32";
  const statusPath = path.join(directory, "status"), scriptPath = path.join(directory, windows ? "sign-in.cmd" : "sign-in.command");
  // The same environment the adapter runs with, so the login lands where the adapter reads it.
  const env: Record<string, string> = { ...extraEnv };
  for (const name of ["CLAUDE_CONFIG_DIR", "CODEX_HOME", "HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY", "NO_PROXY", "https_proxy", "http_proxy", "all_proxy", "no_proxy"]) if (process.env[name]) env[name] = process.env[name]!;
  try {
    if (kind === "claude") Object.assign(env, await claudeLaunchEnvironment(extraEnv.CLAUDE_CODE_EXECUTABLE!));
    await writeFile(scriptPath, (windows ? signInScriptWindows : signInScript)(signInCommand(kind, appRoot), statusPath, env), { mode: 0o700 });
    // `start ""` opens the script in its own console window and returns at once, like `open -a Terminal`.
    if (windows) {
      const invocation = launcherInvocation(scriptPath, [], "win32", true);
      await promisify(execFile)(invocation.file, invocation.args, { ...invocation.options, env: { ...process.env, ...invocation.options.env } });
    }
    else await promisify(execFile)("open", ["-a", "Terminal", scriptPath]);
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const status = await readFile(statusPath, "utf8").catch(error => { if (error.code === "ENOENT") return undefined; throw error; });
      if (status !== undefined) {
        const code = Number(status.trim());
        if (code !== 0) throw new Error(code === 130 ? "已在终端取消登录" : `终端登录没有完成（退出码 ${code}）`);
        return;
      }
      if (Date.now() > deadline) throw new Error("等待终端登录超时");
      await new Promise(resolve => setTimeout(resolve, 500));
    }
  } finally {
    await rm(directory, { recursive: true, force: true, maxRetries: windows ? 5 : 0, retryDelay: 200 }).catch(() => {});
  }
}
