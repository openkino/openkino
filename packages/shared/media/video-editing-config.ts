import { FAL_SEEDANCE_25_GLOBAL_REFERENCE_MODEL } from "../models/fal-models";
import { orderedReferences } from "../domain/references";
import type { GenerationConfig, Project } from "../ipc/types";

import { openkinoModelSpec } from '../models/openkino-models';
export const usesVideoEditing = (config: GenerationConfig) =>
  config.mode === '视频编辑' &&
  ((config.provider === 'fal' && config.model === FAL_SEEDANCE_25_GLOBAL_REFERENCE_MODEL) ||
    (config.provider === 'byok' && openkinoModelSpec(config.model)?.modes.includes('视频编辑')));
export const videoEditingUsesSourceDuration = (config: GenerationConfig) =>
  usesVideoEditing(config) && (config.provider === 'fal' || openkinoModelSpec(config.model)!.durations.includes(-1));

/** Provider decides input compatibility; the first video's duration is for local display/billing only. */
export function videoEditingConfig(project: Project, nodeId: string, config: GenerationConfig): GenerationConfig {
  if (!videoEditingUsesSourceDuration(config)) return config;
  if (config.provider === 'byok') return {...config,ratio:'adaptive',duration:-1};
  const references = orderedReferences(project, nodeId).filter(reference => reference.text === undefined);
  const asset = references.map(reference => reference.assetId ? project.assets[reference.assetId] : undefined)
    .find(asset => asset?.kind === "video");
  return { ...config, ratio:'auto', duration: asset?.duration ?? config.duration };
}
