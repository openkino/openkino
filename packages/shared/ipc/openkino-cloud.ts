import { openkinoCatalog, openkinoCatalogDescription } from "../models/openkino-catalog";

interface OpenkinoCloud {
  readonly id: "openkino";
  readonly label: string;
  readonly defaultBaseUrl: string;
  readonly defaultChatModels: readonly {
    id: string;
    name: string;
    vendor?: string;
    contextWindow: number;
    maxOutputTokens: number;
    inputUsdPerMillion?: number;
    outputUsdPerMillion?: number;
    cacheReadUsdPerMillion?: number;
    /** Verified official model vendor direct API USD price per 1M tokens. */
    officialInputUsdPerMillion?: number | null;
    officialOutputUsdPerMillion?: number | null;
    officialCacheReadUsdPerMillion?: number | null;
    /** Legacy ratio field kept for test compatibility. */
    officialDiscountRatio?: number;
  }[];
  readonly defaultImageModels: readonly {
    id: string;
    name: string;
    vendor?: string;
    specEn?: string;
    specZh?: string;
    creditsPerImage: number;
    listUsdPerImage?: number;
    officialUsdPerImage?: number | null;
    officialNoteEn?: string;
    officialNoteZh?: string;
    officialDiscountRatio?: number;
  }[];
  readonly defaultVideoModels: readonly {
    id: string;
    name: string;
    vendor?: string;
    specEn?: string;
    specZh?: string;
    defaultDuration: number;
    maxDuration?: number;
    creditsPerSecond: number;
    listUsdPerSecond?: number;
    officialUsdPerSecond?: number | null;
    officialNoteEn?: string;
    officialNoteZh?: string;
    officialDiscountRatio?: number;
  }[];
  readonly defaultAudioModels: readonly {
    id: string;
    name: string;
    vendor?: string;
    specEn?: string;
    specZh?: string;
    creditsPerTrack: number;
    unit: "second" | "1k_chars" | "track";
    listUsdPerTrack?: number;
    officialUsdPerTrack?: number | null;
    officialNoteEn?: string;
    officialNoteZh?: string;
    officialDiscountRatio?: number;
  }[];
}

export const openkinoCloud: OpenkinoCloud = {
  id: "openkino",
  label: "OpenKino Cloud",
  defaultBaseUrl: "https://desktop.openkino.app/v1",
  get defaultChatModels() {
    return openkinoCatalog()
      .data.filter(m => m.kind === "chat")
      .map(m => ({ id: m.id, name: m.name, contextWindow: m.context_window!, maxOutputTokens: m.max_output_tokens! }));
  },
  get defaultImageModels() {
    return openkinoCatalog()
      .data.filter(m => m.kind === "image")
      .map(m => ({
        id: `openkino/${m.id}`,
        name: m.name,
        specEn: openkinoCatalogDescription(m),
        specZh: openkinoCatalogDescription(m),
        creditsPerImage: m.credits_per_image!,
      }));
  },
  get defaultVideoModels() {
    return openkinoCatalog()
      .data.filter(m => m.kind === "video")
      .map(m => ({
        id: `openkino/${m.id}`,
        name: m.name,
        specEn: openkinoCatalogDescription(m),
        specZh: openkinoCatalogDescription(m),
        defaultDuration: m.capabilities!.default_duration_sec!,
        maxDuration: m.capabilities!.max_duration_sec,
        creditsPerSecond: m.credits_per_second!,
      }));
  },
  get defaultAudioModels() {
    return openkinoCatalog()
      .data.filter(m => m.kind === "audio")
      .map(m => ({
        id: `openkino/${m.id}`,
        name: m.name,
        specEn: openkinoCatalogDescription(m),
        specZh: openkinoCatalogDescription(m),
        creditsPerTrack: (m.credits_per_generation ?? m.credits_per_1k_chars ?? m.credits_per_second)!,
        unit:
          m.credits_per_second !== undefined
            ? ("second" as const)
            : m.credits_per_1k_chars !== undefined
              ? ("1k_chars" as const)
              : ("track" as const),
      }));
  },
};

export function parseOpenkinoModelId(model: string): { upstreamModel: string } | null {
  const trimmed = model.trim();
  if (!trimmed.startsWith("openkino/")) return null;
  const upstreamModel = trimmed.slice("openkino/".length).trim();
  return upstreamModel ? { upstreamModel } : null;
}
