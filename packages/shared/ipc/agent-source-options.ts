import type { AgentSource } from "./agent-chat-contract";
import { byokService, type AgentModelRoute, type ByokServiceId } from "./byok";

export interface AgentSourceOption {
  source: AgentSource;
  label: string;
  badge: string;
  models: { id: string; label: string }[];
}

/** Chat models exposed for the built-in cloud/BYOK Agent picker under the active BYOK route. */
export function cloudAgentModelsForRoute(route?: AgentModelRoute): { id: string; label: string }[] {
  const serviceId: ByokServiceId = !route || route === "platform" ? "openkino" : route;
  return byokService(serviceId).defaultChatModels.map(model => ({ id: model.id, label: model.name }));
}

export function agentSourceOptionsForRoute(route?: AgentModelRoute): AgentSourceOption[] {
  return AGENT_SOURCE_OPTIONS.map(option =>
    option.source === "cloud"
      ? { ...option, models: cloudAgentModelsForRoute(route) }
      : option,
  );
}

export const AGENT_SOURCE_OPTIONS: readonly AgentSourceOption[] = [
  {
    source: "cloud",
    label: "OpenKino Cloud",
    badge: "Cloud",
    // Derived from the single OpenKino API catalog (20 flagship LLMs) so picker and pi-agent stay aligned.
    models: cloudAgentModelsForRoute("openkino"),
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
