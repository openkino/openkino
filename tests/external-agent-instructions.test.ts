import { describe, expect, it } from "vitest";
import { formatExternalAgentInstructions } from "../packages/shared/ipc/external-agent-instructions.mjs";

describe("bilingual cross-platform external agent prompt", () => {
  it("formats concise English and Chinese OpenKino prompts without retired tools or hardcoded project IDs", () => {
    const en = formatExternalAgentInstructions("/profile/desktop-control/openkino-mcp", "/profile", 1, true, {
      locale: "en",
    });
    for (const text of [
      "Connect to OpenKino on this computer",
      "Launcher: /profile/desktop-control/openkino-mcp",
      "Windows PowerShell",
      "--input <json-file>",
      "list_projects",
      "setup --desktop-number 1 --client auto",
      "doctor --desktop-number 1",
      "remove --desktop-number 1 --client auto",
      "track_progress",
      "MCP name: openkino-01 ·",
    ]) {
      expect(en).toContain(text);
    }
    for (const forbidden of [
      "PopShot",
      "popshot",
      "canvas_get_operation",
      "canvas_wait_events",
      "connect.json",
      "desktopId",
    ]) {
      expect(en).not.toContain(forbidden);
    }

    const winLauncher = "C:\\Users\\Alice Smith\\AppData\\Roaming\\OpenKino\\desktop-control\\openkino-mcp.cmd";
    const zh = formatExternalAgentInstructions(
      winLauncher,
      "C:\\Users\\Alice Smith\\AppData\\Roaming\\OpenKino",
      1,
      true,
      { locale: "zh-CN" },
    );
    for (const text of [
      "连接本机正在运行的 OpenKino",
      `启动器：${winLauncher}`,
      "Windows PowerShell",
      "--input <file>",
      "不要运行付费生成",
      "list_projects",
      "setup --desktop-number 1 --client auto",
      "doctor --desktop-number 1",
      "track_progress",
      "MCP 名称：openkino-01 · 卸载：用启动器运行 `remove --desktop-number 1 --client auto`",
    ]) {
      expect(zh).toContain(text);
    }
    expect(zh).not.toContain(`'${winLauncher}'`);
    for (const forbidden of [
      "PopShot",
      "popshot",
      "canvas_get_operation",
      "canvas_wait_events",
      "connect.json",
      "desktopId",
    ]) {
      expect(zh).not.toContain(forbidden);
    }
  });
});
