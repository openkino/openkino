import cursorIcon from "../../../../assets/brand/agents/cursor.svg";
import claudeDesktopIcon from "../../../../assets/brand/agents/claude-desktop.svg";
import vscodeCopilotIcon from "../../../../assets/brand/agents/vscode-copilot.svg";
import copilotCliIcon from "../../../../assets/brand/agents/copilot-cli.svg";
import openclawIcon from "../../../../assets/brand/agents/openclaw.svg";
import doubaoWorkspaceIcon from "../../../../assets/brand/agents/doubao-workspace.svg";
import traeIcon from "../../../../assets/brand/agents/trae.svg";
import opencodeIcon from "../../../../assets/brand/agents/opencode.png";
import workbuddyIcon from "../../../../assets/brand/agents/workbuddy.svg";
import clineIcon from "../../../../assets/brand/agents/cline.png";
import kimiCliIcon from "../../../../assets/brand/agents/kimi-cli.png";
import deepseekReasonixIcon from "../../../../assets/brand/agents/deepseek-reasonix.svg";
import deepseekHarnessIcon from "../../../../assets/brand/agents/deepseek-harness.svg";
import kiroIcon from "../../../../assets/brand/agents/kiro.svg";
import mistralVibeIcon from "../../../../assets/brand/agents/mistral-vibe.svg";
import piAgentIcon from "../../../../assets/brand/agents/pi-agent.svg";
import ravenIcon from "../../../../assets/brand/agents/raven.png";
import hermesIcon from "../../../../assets/brand/agents/hermes.svg";

export interface ExternalAgentCatalogItem {
  readonly id: string;
  readonly nameZh: string;
  readonly nameEn: string;
  readonly icon: string;
}

/**
 * Unified popularity-ordered list of external CLI / MCP Agents (no regional split).
 * Every mark is the official brand icon bundled locally.
 */
export const EXTERNAL_PROMPT_AGENTS: readonly ExternalAgentCatalogItem[] = [
  { id: "cursor", nameZh: "Cursor", nameEn: "Cursor", icon: cursorIcon },
  { id: "claude-desktop", nameZh: "Claude Desktop", nameEn: "Claude Desktop", icon: claudeDesktopIcon },
  { id: "vscode-copilot", nameZh: "VS Code + Copilot", nameEn: "VS Code + Copilot", icon: vscodeCopilotIcon },
  { id: "copilot-cli", nameZh: "GitHub Copilot CLI", nameEn: "GitHub Copilot CLI", icon: copilotCliIcon },
  { id: "openclaw", nameZh: "OpenClaw", nameEn: "OpenClaw", icon: openclawIcon },
  { id: "doubao-workspace", nameZh: "豆包工作台", nameEn: "Doubao Workspace", icon: doubaoWorkspaceIcon },
  { id: "trae", nameZh: "Trae", nameEn: "Trae", icon: traeIcon },
  { id: "opencode", nameZh: "OpenCode", nameEn: "OpenCode", icon: opencodeIcon },
  { id: "workbuddy", nameZh: "WorkBuddy", nameEn: "WorkBuddy", icon: workbuddyIcon },
  { id: "cline", nameZh: "Cline", nameEn: "Cline", icon: clineIcon },
  { id: "kimi-cli", nameZh: "Kimi CLI", nameEn: "Kimi CLI", icon: kimiCliIcon },
  { id: "deepseek-reasonix", nameZh: "DeepSeek Reasonix", nameEn: "DeepSeek Reasonix", icon: deepseekReasonixIcon },
  { id: "deepseek-harness", nameZh: "DeepSeek Harness", nameEn: "DeepSeek Harness", icon: deepseekHarnessIcon },
  { id: "kiro", nameZh: "Kiro", nameEn: "Kiro", icon: kiroIcon },
  { id: "mistral-vibe", nameZh: "Mistral Vibe CLI", nameEn: "Mistral Vibe CLI", icon: mistralVibeIcon },
  { id: "pi-agent", nameZh: "Pi Agent", nameEn: "Pi Agent", icon: piAgentIcon },
  { id: "raven", nameZh: "Raven", nameEn: "Raven", icon: ravenIcon },
  { id: "hermes", nameZh: "Hermes Agent", nameEn: "Hermes Agent", icon: hermesIcon },
] as const;

export function ExternalAgentLogo({ icon, size = 16 }: { icon: string; size?: number }) {
  return (
    <img
      src={icon}
      alt=""
      aria-hidden="true"
      width={size}
      height={size}
      className="external-agent-logo-img"
      draggable={false}
    />
  );
}
