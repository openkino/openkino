import { FAL_SEEDANCE_25_GLOBAL_REFERENCE_MODEL } from "../models/fal-models";
import { orderedReferences } from "../domain/references";
import type { GenerationConfig, Project } from "../ipc/types";

export const usesVideoEditing = (config: GenerationConfig) =>
  config.provider === "fal" && config.model === FAL_SEEDANCE_25_GLOBAL_REFERENCE_MODEL && config.mode === "视频编辑";

/** fal decides input compatibility; the first video's duration is for local display/billing only. */
export function videoEditingConfig(project: Project, nodeId: string, config: GenerationConfig): GenerationConfig {
  if (!usesVideoEditing(config)) return config;
  const references = orderedReferences(project, nodeId).filter(reference => reference.text === undefined);
  const asset = references.map(reference => reference.assetId ? project.assets[reference.assetId] : undefined)
    .find(asset => asset?.kind === "video");
  return { ...config, ratio: "auto", duration: asset?.duration ?? config.duration };
}
