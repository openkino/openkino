import { describe, expect, it } from "vitest";
import { desktopCopy } from "../packages/shared/i18n/desktop-copy";
import {
  agentErrorRecovery,
  canRetryAgentError,
  suggestedUpgradeModel,
} from "../apps/desktop/renderer/agent-chat/AgentMessageList";
import { openkinoAntigravityPrompt } from "../apps/desktop/main/agent/system-prompt";

const antigravityCatalog = {
  options: [
    {
      id: "model",
      name: "Model",
      category: "model",
      currentValue: "gemini-4-neon",
      values: [
        { value: "gemini-4-neon", name: "Gemini 4 Neon" },
        { value: "gemini-4-carbon", name: "Gemini 4 Carbon" },
        { value: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
        { value: "gemini-pro-orchestrator-neon", name: "Orchestrator (Neon)" },
        { value: "claude-opus-5-5", name: "Claude Opus 5.5" },
        { value: "claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
      ],
    },
  ],
};

describe("agent model-error recovery and Antigravity write guidance", () => {
  it("classifies upstream 400/500/503/tool-call errors as modelError with upgrade copy", () => {
    const samples = [
      "Error invoking remote method 'agent:invoke': Error: ⚠ INVALID_ARGUMENT (code 400): Request contains an invalid argument.",
      "MALFORMED_FUNCTION_CALL: tool arguments could not be parsed",
      "INTERNAL (code 500): Internal error encountered.",
      "UNAVAILABLE (code 503): Service unavailable",
      "invalid_request_error: prompt is too long",
    ];
    for (const raw of samples) {
      const zh = agentErrorRecovery(raw, desktopCopy("zh-CN"));
      const en = agentErrorRecovery(raw, desktopCopy("en"));
      expect(zh.kind).toBe("modelError");
      expect(zh.action).toContain("更高级的模型");
      expect(en.kind).toBe("modelError");
      expect(en.action).toContain("stronger model");
      expect(canRetryAgentError(raw)).toBe(true);
    }
  });

  it("recommends a higher-tier model from the live runtime catalog, and falls back truthfully when already on top tier", () => {
    expect(suggestedUpgradeModel(antigravityCatalog)).toEqual({
      optionId: "model",
      value: "claude-opus-5-5",
      name: "Claude Opus 5.5",
      upgrade: true,
    });

    const onOpus = {
      options: [
        {
          ...antigravityCatalog.options[0]!,
          currentValue: "claude-opus-5-5",
        },
      ],
    };
    expect(suggestedUpgradeModel(onOpus)).toEqual({
      optionId: "model",
      value: "claude-sonnet-5-5",
      name: "Claude Sonnet 5.5",
      upgrade: false,
    });
  });

  it("instructs Antigravity to serialize large canvas writes instead of bundling them", () => {
    expect(openkinoAntigravityPrompt).toContain("canvas_production_plan");
    expect(openkinoAntigravityPrompt).toContain("one write tool call per step");
  });
});
