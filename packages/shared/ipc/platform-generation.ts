import type { GenerationConfig } from "./types";
import type { HostedField } from "../models/capability";
import { openkinoModelSpec } from "../models/openkino-models";
import { openkinoCloud } from "./openkino-cloud";

export function hostedGenerationConfig(kind: "image" | "video" | "audio"): GenerationConfig {
  const model =
    kind === "image"
      ? openkinoCloud.defaultImageModels![0]
      : kind === "video"
        ? openkinoCloud.defaultVideoModels![0]
        : openkinoCloud.defaultAudioModels![0];
  const id = model.id;
  const spec = openkinoModelSpec(id)!;
  return {
    provider: "openkino",
    model: id,
    ratio: spec.defaultRatio!,
    resolution: spec.defaultResolution,
    duration: spec.defaultDuration,
    count: spec.counts[0],
    mode: spec.modes[0],
  };
}

export function modelParameterFields(id: string): readonly HostedField[] {
  return openkinoModelSpec(id)?.fields ?? [];
}
