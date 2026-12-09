import type { AgentSource } from "../../../../packages/shared/ipc/agent-chat-contract";
import { AGENT_SOURCE_OPTIONS } from "../../../../packages/shared/ipc/agent-source-options";

export type HomeAgentModel = { source: AgentSource; model: string };
export type ReadyHomeModel = HomeAgentModel & { name: string; sourceLabel: string };

// One entry per Agent source with its default model; the real model list comes from the running Agent in the panel.
export const homeAgentModels: ReadyHomeModel[] = AGENT_SOURCE_OPTIONS.map(option => {
  const model = option.models[0]!.id;
  return { source: option.source, model, name: option.label, sourceLabel: option.label };
});

export const homeModelSources = (models: ReadyHomeModel[]) => [...new Set(models.map(model => model.sourceLabel))];

declare module "../../../../packages/shared/ipc/types" {
  interface NativeAPI {
    getMagpieIcon?(): Promise<string | null>;
  }
}
