import type { AgentSource } from "./agent-chat-contract";
import { openkinoCloud } from "./openkino-cloud";

export interface AgentSourceOption {
  source: AgentSource;
  label: string;
  badge: string;
  models: { id: string; label: string }[];
}

export const AGENT_SOURCE_OPTIONS: readonly AgentSourceOption[] = [
  {
    source: "cloud",
    label: "OpenKino Cloud",
    badge: "Cloud",
    // Read the active gateway catalog whenever the picker is rendered.
    get models() { return openkinoCloud.defaultChatModels.map(({ id, name }) => ({ id, label: name })); },
  },
  {
    source: "claude-local",
    label: "Claude Code (Local)",
    badge: "Local CLI",
    models: [
      { id: "default", label: "Claude Code default model" },
      { id: "opus", label: "Opus" },
      { id: "sonnet", label: "Sonnet" },
      { id: "haiku", label: "Haiku" },
    ],
  },
  {
    source: "codex-local",
    label: "Codex CLI (Local)",
    badge: "Local CLI",
    models: [
      { id: "acp-auto", label: "Codex default model" },
      { id: "gpt-5.4", label: "GPT-5.4" },
      { id: "gpt-5.3-codex", label: "GPT-5.3 Codex" },
      { id: "o4-mini", label: "o4-mini" },
    ],
  },
  {
    source: "antigravity-local",
    label: "Antigravity CLI (Local)",
    badge: "Local CLI",
    // agy lists its models only after sign-in; the session's own model option fills the menu.
    models: [{ id: "acp-auto", label: "Antigravity default model" }],
  },
] as const;
