import { FAL_SEEDANCE_25_GLOBAL_REFERENCE_MODEL } from "../models/fal-models";
import { orderedReferences } from "../domain/references";
import type { GenerationConfig, Project } from "../ipc/types";

const OPENKINO_VIDEO_EDITING_MODELS: ReadonlySet<string> = new Set([
  "openkino/happywan",
  "openkino/seedance-2.5",
  "openkino/seedance-2.5-flash",
  "openkino/kling-4.0",
  "openkino/kling-4.0-flash",
]);

const OPENKINO_ADAPTIVE_EDITING_MODELS: ReadonlySet<string> = new Set([
  "openkino/happywan",
  "openkino/seedance-2.5",
  "openkino/seedance-2.5-flash",
]);

const KLING_FLASH_EDITING_RATIOS: ReadonlySet<string> = new Set(["16:9", "9:16", "1:1", "21:9"]);

export const usesVideoEditing = (config: GenerationConfig) =>
  config.mode === "视频编辑" &&
  ((config.provider === "fal" && config.model === FAL_SEEDANCE_25_GLOBAL_REFERENCE_MODEL) ||
    (config.provider === "byok" && OPENKINO_VIDEO_EDITING_MODELS.has(config.model)));

/** Provider decides input compatibility; the first video's duration is for local display/billing only. */
export function videoEditingConfig(project: Project, nodeId: string, config: GenerationConfig): GenerationConfig {
  if (!usesVideoEditing(config)) return config;
  const references = orderedReferences(project, nodeId).filter(reference => reference.text === undefined);
  const asset = references.map(reference => reference.assetId ? project.assets[reference.assetId] : undefined)
    .find(asset => asset?.kind === "video");
  const ratio =
    config.provider === "byok" && OPENKINO_ADAPTIVE_EDITING_MODELS.has(config.model)
      ? "adaptive"
      : config.provider === "byok" && config.model === "openkino/kling-4.0-flash"
        ? (KLING_FLASH_EDITING_RATIOS.has(config.ratio) ? config.ratio : "16:9")
        : "auto";
  return { ...config, ratio, duration: asset?.duration ?? config.duration };
}
