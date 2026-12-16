import type { AgentSource } from "./agent-chat-contract";
import { openkinoCloud } from "./openkino-cloud";

export const AGENT_SOURCES: readonly AgentSource[] = [
  "cloud",
  "claude-local",
  "codex-local",
  "antigravity-local",
] as const;

export function isAgentSource(value: unknown): value is AgentSource {
  return typeof value === "string" && (AGENT_SOURCES as readonly string[]).includes(value);
}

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
    get models() {
      return openkinoCloud.defaultChatModels.map(({ id, name }) => ({ id, label: name }));
    },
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

export function resolveDefaultAgentSelection(settings?: { agentSource?: AgentSource; agentModel?: string }): {
  source: AgentSource;
  model: string;
} {
  const source: AgentSource = isAgentSource(settings?.agentSource) ? settings.agentSource : AGENT_SOURCES[0]!;
  const option = AGENT_SOURCE_OPTIONS.find(item => item.source === source) ?? AGENT_SOURCE_OPTIONS[0]!;
  const explicitModel = typeof settings?.agentModel === "string" ? settings.agentModel.trim() : "";
  const fallbackModel = option.models[0]?.id ?? (source === "cloud" ? "claude-sonnet-5-5" : "acp-auto");
  return { source, model: explicitModel || fallbackModel };
}
