import type { GenerationConfig } from "../ipc/types";

export function imageModelSelection(
  current: GenerationConfig,
  next: GenerationConfig,
  capabilities?: {
    counts: readonly number[];
    ratios: readonly string[];
    resolutions: readonly string[];
  },
): GenerationConfig {
  if (!capabilities && next.provider !== "mock") return next;
  return {
    ...next,
    count: (capabilities?.counts ?? [1, 2, 3, 4]).includes(current.count)
      ? current.count
      : next.count,
    ratio: (
      capabilities?.ratios ?? ["1:1", "4:3", "3:4", "16:9", "9:16"]
    ).includes(current.ratio)
      ? current.ratio
      : next.ratio,
    resolution: (capabilities?.resolutions ?? ["1K", "2K", "4K"]).includes(
      current.resolution,
    )
      ? current.resolution
      : next.resolution,
  };
}
