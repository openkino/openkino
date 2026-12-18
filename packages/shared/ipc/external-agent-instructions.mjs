import path from 'node:path';
import { createHash } from 'node:crypto';

export const shellQuote = value => "'" + value.replaceAll("'", "'\\''") + "'";

export function formatExternalAgentInstructions(launcher, root, desktopNumber, publicRelease, options) {
  // Profiles have distinct names; a test or preview-channel installation cannot replace the normal registration.
  const suffix = desktopNumber === undefined ? '' : `${String(desktopNumber).padStart(2, '0')}-`;
  const setupArgs = desktopNumber === undefined ? '' : ` --desktop-number ${desktopNumber}`;
  const name = publicRelease
    ? desktopNumber === undefined
      ? 'openkino'
      : `openkino-${String(desktopNumber).padStart(2, '0')}`
    : `openkino-${suffix}${createHash('sha256').update(path.resolve(root)).digest('hex').slice(0, 4)}`;
  const locale = options?.locale === 'zh-CN' ? 'zh-CN' : 'en';

  if (locale === 'zh-CN') {
    return `连接本机正在运行的 OpenKino，先检查连接并列出项目（暂只读，不要运行付费生成）。

启动器：${launcher}
（仅限本机客户端；请保持 OpenKino 运行；路径含空格时按当前终端规则加引号，如 Windows PowerShell 用 \`& "..."\`）

连接步骤：
1. 如果当前会话已加载 OpenKino MCP 工具，直接调用：
   - 调 \`list_projects\` 查看项目：只有一个项目或用户已指定时，用 \`target_project\`（\`access: "read"\`、简短 \`clientName\`）绑定并调 \`canvas_get_context\` 查看；有多个项目且未指定时先问用户，不要按焦点猜测。
2. 如果还没加载 MCP 工具，用上面的启动器先注册一次，再直接通过 CLI 继续（新会话才会加载 MCP，不要让用户重启当前会话）：
   - 注册：\`setup${setupArgs} --client auto\`
   - 列出项目：\`windows --compact\`
   - 绑定查看：\`call target_project --compact\` 传入 \`{"windowId":<windowId>,"projectId":"<projectId>","access":"read","clientName":"Your Agent"}\`（Windows 终端可先写 JSON 文件再用 \`--input <file>\`，避免引号被破坏），再调 \`canvas_get_context\`（传入返回的 \`bindingId\`）。

使用规则：
- 默认不切窗。旧服务仅用匹配的 windowId 与 projectId，无匹配时暂停。确认 list_projects 支持 targetProjectNavigation 后，只有用户明确要求打开时才传 navigation="show"（不聚焦）或 "focus"。后台查询用原 bindingId，不要重新请求编辑。
- 复用同一个 \`clientId\` 和 \`bindingId\`；仅在用户要求修改时，再改用 \`access: "edit"\` 重连。
- 按需用 \`tools --summary\` / \`tools --name TOOL\` 查工具参数，或运行 \`doctor${setupArgs}\` 诊断并查看内置指南。
- 写入结果不确定或查生成进度时，用原 \`operationId\` / \`taskId\` 调 \`track_progress\`，切勿自动重发。

MCP 名称：${name} · 卸载：用启动器运行 \`remove${setupArgs} --client auto\`
`;
  }

  return `Connect to OpenKino on this computer to check the connection and list projects (read-only for now; do not run paid generation).

Launcher: ${launcher}
(Local clients only; keep OpenKino running. Quote the launcher path for your shell, e.g. \`& "..."\` in Windows PowerShell.)

How to connect:
1. If OpenKino MCP tools are already loaded, use them directly:
   - Call \`list_projects\` to see open projects. If only one project is open or the user named one, bind it with \`target_project\` (\`access: "read"\`, short \`clientName\`) and inspect via \`canvas_get_context\`; otherwise ask—never guess from focus.
2. If MCP tools are not loaded yet, run the launcher above to register once and continue right away via CLI (new sessions load MCP; do not ask the user to restart):
   - Register: \`setup${setupArgs} --client auto\`
   - List:     \`windows --compact\`
   - Bind:     \`call target_project --compact\` with \`{"windowId":<windowId>,"projectId":"<projectId>","access":"read","clientName":"Your Agent"}\` (on Windows shells, pass \`--input <json-file>\` if inline JSON quoting fails), then call \`canvas_get_context\` with the returned \`bindingId\`.

Rules:
- Navigation defaults to none. On older servers require a matching windowId and projectId or pause. Check list_projects for targetProjectNavigation before using navigation="show" (without focus) or "focus" at the user's explicit request. Use the original bindingId for background status.
- Reuse \`clientId\` and \`bindingId\`. Switch to \`access: "edit"\` only when the user asks to edit.
- Discover tools on demand with \`tools --summary\` / \`tools --name TOOL\`, or run \`doctor${setupArgs}\` for diagnostics and the bundled guide.
- Check uncertain writes or generation tasks with \`track_progress\` using the original \`operationId\` / \`taskId\`; never resubmit automatically.

MCP name: ${name} · Remove: run the launcher with \`remove${setupArgs} --client auto\`
`;
}
