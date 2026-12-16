import { openkinoCatalog, openkinoCatalogDescription } from '../models/openkino-catalog';

interface OpenkinoCloud {
  readonly id: 'openkino';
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
    officialNoteEn?: string;
    officialNoteZh?: string;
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
    unit: 'second' | '1k_chars' | 'track';
    listUsdPerTrack?: number;
    officialUsdPerTrack?: number | null;
    officialNoteEn?: string;
    officialNoteZh?: string;
    officialDiscountRatio?: number;
  }[];
}

export const openkinoCloud: OpenkinoCloud = {
  id: 'openkino',
  label: 'OpenKino Cloud',
  defaultBaseUrl: 'https://desktop.openkino.app/v1',
  get defaultChatModels() {
    return openkinoCatalog()
      .data.filter(m => m.kind === 'chat')
      .map(m => ({
        id: m.id,
        name: m.name,
        ...(m.vendor ? { vendor: m.vendor } : {}),
        contextWindow: m.context_window!,
        maxOutputTokens: m.max_output_tokens!,
        ...(m.input_usd_per_million !== undefined ? { inputUsdPerMillion: m.input_usd_per_million } : {}),
        ...(m.output_usd_per_million !== undefined ? { outputUsdPerMillion: m.output_usd_per_million } : {}),
        ...(m.cache_read_usd_per_million !== undefined ? { cacheReadUsdPerMillion: m.cache_read_usd_per_million } : {}),
        ...(m.official_input_usd_per_million !== undefined
          ? { officialInputUsdPerMillion: m.official_input_usd_per_million }
          : {}),
        ...(m.official_output_usd_per_million !== undefined
          ? { officialOutputUsdPerMillion: m.official_output_usd_per_million }
          : {}),
        ...(m.official_cache_read_usd_per_million !== undefined
          ? { officialCacheReadUsdPerMillion: m.official_cache_read_usd_per_million }
          : {}),
        ...(m.official_note_en ? { officialNoteEn: m.official_note_en } : {}),
        ...(m.official_note_zh ? { officialNoteZh: m.official_note_zh } : {}),
      }));
  },
  get defaultImageModels() {
    return openkinoCatalog()
      .data.filter(m => m.kind === 'image')
      .map(m => ({
        id: `openkino/${m.id}`,
        name: m.name,
        ...(m.vendor ? { vendor: m.vendor } : {}),
        specEn: openkinoCatalogDescription(m, 'en'),
        specZh: openkinoCatalogDescription(m, 'zh'),
        creditsPerImage: m.credits_per_image!,
        ...(m.list_usd_per_image !== undefined ? { listUsdPerImage: m.list_usd_per_image } : {}),
        ...(m.official_usd_per_image !== undefined ? { officialUsdPerImage: m.official_usd_per_image } : {}),
        ...(m.official_note_en ? { officialNoteEn: m.official_note_en } : {}),
        ...(m.official_note_zh ? { officialNoteZh: m.official_note_zh } : {}),
        ...(m.official_discount_ratio !== undefined ? { officialDiscountRatio: m.official_discount_ratio } : {}),
      }));
  },
  get defaultVideoModels() {
    return openkinoCatalog()
      .data.filter(m => m.kind === 'video')
      .map(m => ({
        id: `openkino/${m.id}`,
        name: m.name,
        ...(m.vendor ? { vendor: m.vendor } : {}),
        specEn: openkinoCatalogDescription(m, 'en'),
        specZh: openkinoCatalogDescription(m, 'zh'),
        defaultDuration: m.capabilities!.default_duration_sec!,
        maxDuration: m.capabilities!.max_duration_sec ?? m.max_duration_sec,
        creditsPerSecond: m.credits_per_second!,
        ...(m.list_usd_per_second !== undefined ? { listUsdPerSecond: m.list_usd_per_second } : {}),
        ...(m.official_usd_per_second !== undefined ? { officialUsdPerSecond: m.official_usd_per_second } : {}),
        ...(m.official_note_en ? { officialNoteEn: m.official_note_en } : {}),
        ...(m.official_note_zh ? { officialNoteZh: m.official_note_zh } : {}),
        ...(m.official_discount_ratio !== undefined ? { officialDiscountRatio: m.official_discount_ratio } : {}),
      }));
  },
  get defaultAudioModels() {
    return openkinoCatalog()
      .data.filter(m => m.kind === 'audio')
      .map(m => {
        const unit =
          m.billing_unit === 'second' || m.credits_per_second !== undefined
            ? ('second' as const)
            : m.billing_unit === '1k_chars' || m.credits_per_1k_chars !== undefined
              ? ('1k_chars' as const)
              : ('track' as const);
        const listUsdPerTrack = m.list_usd_per_generation ?? m.list_usd_per_1k_chars ?? m.list_usd_per_second;
        const officialUsdPerTrack =
          m.official_usd_per_generation !== undefined
            ? m.official_usd_per_generation
            : m.official_usd_per_1k_chars !== undefined
              ? m.official_usd_per_1k_chars
              : m.official_usd_per_second;
        return {
          id: `openkino/${m.id}`,
          name: m.name,
          ...(m.vendor ? { vendor: m.vendor } : {}),
          specEn: openkinoCatalogDescription(m, 'en'),
          specZh: openkinoCatalogDescription(m, 'zh'),
          creditsPerTrack: (m.credits_per_generation ?? m.credits_per_1k_chars ?? m.credits_per_second)!,
          unit,
          ...(listUsdPerTrack !== undefined ? { listUsdPerTrack } : {}),
          ...(officialUsdPerTrack !== undefined ? { officialUsdPerTrack } : {}),
          ...(m.official_note_en ? { officialNoteEn: m.official_note_en } : {}),
          ...(m.official_note_zh ? { officialNoteZh: m.official_note_zh } : {}),
          ...(m.official_discount_ratio !== undefined ? { officialDiscountRatio: m.official_discount_ratio } : {}),
        };
      });
  },
};

export function parseOpenkinoModelId(model: string): { upstreamModel: string } | null {
  const trimmed = model.trim();
  if (!trimmed.startsWith('openkino/')) return null;
  const upstreamModel = trimmed.slice('openkino/'.length).trim();
  return upstreamModel ? { upstreamModel } : null;
}
