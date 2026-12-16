import type { GenerationConfig, Project } from '../ipc/types';

import { openkinoModelSpec } from '../models/openkino-models';
export const usesVideoEditing = (config: GenerationConfig) =>
  config.mode === '视频编辑' &&
  config.provider === 'openkino' &&
  openkinoModelSpec(config.model)?.modes.includes('视频编辑');
export const videoEditingUsesSourceDuration = (config: GenerationConfig) =>
  config.model === 'openkino/seed-dubbing' ||
  (usesVideoEditing(config) && openkinoModelSpec(config.model)!.durations.includes(-1));

/** Provider decides input compatibility; the first video's duration is for local display/billing only. */
export function videoEditingConfig(project: Project, nodeId: string, config: GenerationConfig): GenerationConfig {
  if (!videoEditingUsesSourceDuration(config)) return config;
  return { ...config, duration: -1 };
}
