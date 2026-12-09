import path from "node:path";
import { createHash } from "node:crypto";

export const shellQuote = (value) => "'" + value.replaceAll("'", "'\\''") + "'";

export function formatExternalAgentInstructions(launcher, root, desktopNumber, publicRelease) {
  // Profiles have distinct names; a test or preview-channel installation cannot replace the normal registration.
  const suffix = desktopNumber === undefined ? "" : `${String(desktopNumber).padStart(2, "0")}-`;
  const setupArgs = desktopNumber === undefined ? "" : ` --desktop-number ${desktopNumber}`;
  const name = publicRelease
    ? desktopNumber === undefined ? "openkino" : `openkino-${String(desktopNumber).padStart(2, "0")}`
    : `openkino-${suffix}${createHash("sha256").update(path.resolve(root)).digest("hex").slice(0, 4)}`;
  return `Connect to the OpenKino app on this computer. Only check the connection and read projects; do not run paid generation.

1. Run ${shellQuote(launcher)} setup${setupArgs} --client auto. It detects the local Claude Code / Codex / Antigravity CLI / Grok, registers or reuses the MCP server for each and reads the configuration back, without overwriting existing configuration; one client failing does not affect the others. For Claude Code it also appends this connection's PostToolUse asyncRewake generation-event hook to settings.json, keeping existing settings and other hooks. The user never needs to run claude mcp get/add or copy an access token. Without --client it defaults to Claude.
2. If this session has not loaded the MCP tools yet, call them right away through the same launcher's CLI call and continue the task; do not ask the user to restart the session before starting. Sessions that are already open load the tools only in a new session. ${shellQuote(launcher)} doctor${setupArgs} gives per-client structured diagnostics, mcpConfig, cliFallback and skillPath; when skillAvailable=true, read that short guide as needed. Discover tools with tools --summary first, then tools --name TOOL for the parameters you need, instead of the whole list.
3. Run ${shellQuote(launcher)} windows to list projects. When the user named a project, match it exactly; with a single project you may bind it read-only; with several projects and no clear target, ask. Never guess the target from focus.
4. Run ${shellQuote(launcher)} call target_project --input connect.json, where the file holds an explicit windowId, projectId and access:"read", and report a recognizable client and task name through clientName (for example Claude Code · Storyboard helper), optionally clientVersion. The CLI generates the clientId; keep the returned clientId and bindingId. Then call canvas_get_context --input context.json (with bindingId) and check the project and nodes. With MCP loaded you can call the tools of the same name directly.
5. When the user asks for an edit, request access:"edit" with the original clientId; OpenKino asks the user to approve. Reuse the bindingId afterwards instead of reconnecting for each step. Each Agent uses its own clientId; reconnect with the same ID. call TOOL --input arguments.json supports every MCP tool, with bindingId in the arguments; tools shows the schema. For batch work use the existing batch and serial tools instead of many single calls.
6. Bind again after switching projects or after the app restarts; reconnecting the same client to the same project within a valid grant reuses the edit grant; desktop_release or the user revoking ends it. On a parameter or version conflict, only re-read and correct. Writes use a stable operationId; when a result is uncertain, check canvas_get_operation / taskId first and never resubmit automatically. A successful setup is neither project edit access nor proof that this session has loaded MCP. Non-video AI (images, music, voice, sound effects, cloud transcription, voice isolation) asks for confirmation each time and may cost credits, unless auto-approve is turned on in settings; video, lip sync, digital humans and video translation also ask each time.
7. After a Claude Code generation tool returns taskId/taskIds, the PostToolUse hook waits with the fixed launcher wait --from-hook --rewake and wakes the original session; doctor's eventHook reports whether it is installed. Codex and clients without asyncRewake block on track_progress until the final state (compatible clients can use canvas_wait_events), reusing bindingId, taskIds and the returned cursor; after a timeout keep waiting on the same task, never resubmit the generation. A completion event only proves the host saved the result; still check the actual media quality.

Fixed launcher: ${launcher}
Keep OpenKino running; the CLI needs no separate Node install, source reading or shell configuration changes. script commands use the external Node already in the Agent's environment; without Node, use the connected long-running MCP, never Electron in its place. Always use the exact path above and never switch to another configuration automatically. Older installations may keep an old data directory name; that does not affect connecting to OpenKino.
Remove this connection: claude mcp remove --scope user ${name}
Safe removal (checks the launcher first): ${shellQuote(launcher)} remove${setupArgs} --client auto
Not supported: claude.ai/code on the web, Codex cloud and SSH remote sessions cannot reach the local MCP. Use a local client on the same computer that runs OpenKino.
`;
}
