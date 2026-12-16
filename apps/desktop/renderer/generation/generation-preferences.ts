import { configuredGeneration as defaults, generationModel } from "../../../../packages/shared/models/generation-ui";
import type { GenerationConfig, NodeKind, ProviderSettings } from "../../../../packages/shared/ipc/types";

const key = (kind: NodeKind) => `canvas-studio:generation-preferences:${kind}`;

export function rememberGeneration(kind: NodeKind, config: GenerationConfig) {
  if (kind !== "image" && kind !== "video" && kind !== "audio") return;
  const { ratio, resolution, duration, count } = config;
  localStorage.setItem(key(kind), JSON.stringify({ ratio, resolution, duration, count }));
}

export function configuredGeneration(kind: NodeKind, settings: ProviderSettings): GenerationConfig {
  const config = defaults(kind, settings);
  if (kind !== "image" && kind !== "video" && kind !== "audio") return config;
  try {
    const saved = JSON.parse(localStorage.getItem(key(kind)) ?? "null");
    if (!saved || typeof saved !== "object") return config;
    const found = generationModel(kind, config.model, config.mode);
    const preset = found?.provider === config.provider ? found : undefined;
    const capabilities =
      kind === "audio"
        ? preset
        : config.provider === "mock"
          ? {
              ratios: ["auto", "1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "21:9"],
              resolutions: kind === "video" ? ["480p", "720p", "1080p"] : ["1K", "2K", "4K"],
              durations: [5, 10, 15],
              counts: [1, 2, 3, 4],
            }
          : preset;
    if (!capabilities) return config;
    if (capabilities.ratios.some(value => value === saved.ratio)) config.ratio = saved.ratio;
    if (capabilities.resolutions.some(value => value === saved.resolution)) config.resolution = saved.resolution;
    if (kind === "video" && capabilities.durations.some(value => value === saved.duration))
      config.duration = saved.duration;
    if (capabilities.counts.some(value => value === saved.count)) config.count = saved.count;
  } catch {
    /* Missing/unavailable storage must not prevent creating nodes. */
  }
  return config;
}
