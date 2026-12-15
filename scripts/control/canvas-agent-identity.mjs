import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

// Display names only: the desktop shows which Agent is connected, never trusts it.
const known = [
  [/^(?:agy|antigravity(?:[-_ ]cli)?)(?:[-_ ]mcp(?:[-_ ]client)?)?$/i, "Antigravity CLI"],
  [/^grok(?:[-_ ]cli)?(?:[-_ ]mcp(?:[-_ ]client)?)?$/i, "Grok"],
  [/claude|anthropic/i, "Claude Code"],
  [/codex|openai|chatgpt/i, "Codex"],
];

/** Map a reported MCP clientInfo.name or process name to a known Agent. */
export function knownAgentName(name) {
  if (typeof name !== "string" || !name.trim()) return undefined;
  return known.find(([pattern]) => pattern.test(name.trim()))?.[1];
}

const parentOf = pid => {
  try {
    const [ppid, ...command] = execFileSync("ps", ["-o", "ppid=,command=", "-p", String(pid)], {
      encoding: "utf8",
      timeout: 1000,
    })
      .trim()
      .split(/\s+/);
    return { ppid: Number(ppid), command: command.join(" ") };
  } catch {
    return undefined;
  }
};

/** The CLI runs inside an Agent's shell. The nearest Agent in the parent process
 * chain wins; environment markers are only a fallback, because they are inherited
 * (a Codex started from a Claude Code terminal still carries CLAUDECODE=1). */
export function detectHostAgent(env = process.env, pid = process.ppid, parent = parentOf) {
  return hostAgentProcess(env, pid, parent)?.name;
}

/** The host Agent and, when found in the process chain, its pid: a stable identity
 * for the whole Agent session, so repeated CLI connects reuse one binding. */
export function hostAgentProcess(env = process.env, pid = process.ppid, parent = parentOf) {
  return (
    nearestAgentProcess(pid, parent) ??
    (env.CLAUDECODE === "1" || env.CLAUDE_CODE_ENTRYPOINT
      ? { name: "Claude Code" }
      : Object.keys(env).some(key => key.startsWith("CODEX_"))
        ? { name: "Codex" }
        : env.ANTIGRAVITY_CLI === "1" || env.AGY_CLI === "1"
          ? { name: "Antigravity CLI" }
          : env.GROK_CLI === "1"
            ? { name: "Grok" }
            : undefined)
  );
}

function nearestAgentProcess(pid, parent) {
  for (let depth = 0; depth < 12 && pid > 1; depth++) {
    const info = parent(pid);
    if (!info) break;
    // Judge only the executable (and a node script's path), never its arguments:
    // an Agent's prompt may mention OpenKino, and the OpenKino launcher is not an Agent.
    // Node-launched CLIs (`node …/bin/codex`) name themselves in the second word.
    const command = info.command.trim().split(/\s+/);
    const executable = command[0]?.split("/").pop();
    const words = [command[0]];
    if (/^node(?:js)?(?:\.exe)?$/i.test(executable ?? "") && command[1] && !command[1].startsWith("-"))
      words.push(command[1]);
    const name = words.some(word => /OpenKino|canvas-control/i.test(word))
      ? undefined
      : words
          .map(word =>
            knownAgentName(
              word
                .split("/")
                .pop()
                ?.replace(/\.(?:[cm]?js|exe)$/i, ""),
            ),
          )
          .find(Boolean);
    if (name) return { name, pid };
    pid = info.ppid;
  }
  return undefined;
}

const startedAt = pid => {
  try {
    return execFileSync("ps", ["-o", "lstart=", "-p", String(pid)], { encoding: "utf8", timeout: 1000 }).trim();
  } catch {
    return "";
  }
};

/** A stable clientId for one Agent session (name + pid + process start time), so
 * every CLI call from that Agent reuses one binding instead of adding another. */
export function agentClientId(host, started = host?.pid && startedAt(host.pid)) {
  if (!host?.pid || !started) return undefined;
  const h = createHash("sha256").update(`openkino-agent:${host.name}:${host.pid}:${started}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-${(8 | (parseInt(h[16], 16) & 3)).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
