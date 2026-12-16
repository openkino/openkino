import snapshot from "./openkino-catalog.snapshot.json";

/** Wire contract of the gateway's GET /v1/models. */
export interface ModelCapabilities {
  min_duration_sec?: number;
  default_duration_sec?: number | null;
  max_duration_sec?: number;
  supports_auto_duration?: boolean;
  max_total_refs?: number;
  max_keyframes?: number;
  resolutions?: readonly string[];
  default_resolution?: string | null;
  upscale_default_resolution?: string;
  default_aspect_ratio?: string | null;
  default_n?: number;
  default_audio?: boolean;
  aspect_ratios?: readonly string[];
  max_n?: number;
  max_image_refs: number;
  free_image_refs?: number;
  max_video_refs: number;
  max_audio_refs: number;
  max_document_refs?: number;
  supports_first_frame: boolean;
  supports_last_frame: boolean;
  supports_keyframes?: boolean;
  supports_return_last_frame?: boolean;
  supports_draft?: boolean;
  supports_audio_toggle?: boolean;
  supports_mask?: boolean;
  supports_markup?: boolean;
  supports_exact_pixels?: boolean;
  output_formats?: readonly string[];
  versions?: readonly string[];
  default_version?: string;
  voices?: readonly string[];
  default_voice?: string;
  emotions?: readonly string[];
  languages?: readonly string[];
  max_prompt_chars?: number;
  sound_types?: readonly string[];
  musical_keys?: readonly string[];
  target_languages?: readonly string[];
  dialogue_enhancements?: readonly string[];
  credits_per_second_hd?: number;
  modes: readonly string[];
}
export interface OpenkinoCatalogModel {
  id: string;
  object?: "model";
  owned_by?: string;
  name: string;
  vendor?: string;
  kind: "chat" | "image" | "video" | "audio";
  context_window?: number;
  max_output_tokens?: number;
  input_usd_per_million?: number;
  output_usd_per_million?: number;
  cache_read_usd_per_million?: number;
  official_input_usd_per_million?: number | null;
  official_output_usd_per_million?: number | null;
  official_cache_read_usd_per_million?: number | null;
  capabilities?: ModelCapabilities;
  credits_by_tier?: Record<string, number>;
  official_discount_ratio?: number;
  official_note_en?: string;
  official_note_zh?: string;
  credits_per_image?: number;
  list_usd_per_image?: number;
  official_usd_per_image?: number | null;
  credits_per_second?: number;
  credits_per_second_hd?: number;
  list_usd_per_second?: number;
  official_usd_per_second?: number | null;
  max_duration_sec?: number;
  billing_unit?: "second" | "1k_chars" | "generation";
  credits_per_generation?: number;
  list_usd_per_generation?: number;
  official_usd_per_generation?: number | null;
  credits_per_1k_chars?: number;
  list_usd_per_1k_chars?: number;
  official_usd_per_1k_chars?: number | null;
}
export interface OpenkinoCatalog {
  object: "list";
  data: OpenkinoCatalogModel[];
}
let catalog = snapshot as OpenkinoCatalog;
const listeners = new Set<() => void>();
export const openkinoCatalog = (): OpenkinoCatalog => catalog;
export function setOpenkinoCatalog(value: OpenkinoCatalog): void {
  catalog = value;
  for (const listener of listeners) listener();
}
export function onOpenkinoCatalogChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const MODE_LABELS: Record<string, readonly [zh: string, en: string]> = {
  text_to_video: ["文生视频", "T2V"],
  image_to_video: ["图生视频", "I2V"],
  reference: ["多模态参考", "R2V"],
  edit: ["编辑", "Edit"],
  extend: ["续写", "Extend"],
  draft: ["草稿", "Draft"],
  dubbing: ["视频配音", "Dubbing"],
  text_to_image: ["文生图", "T2I"],
  image_edit: ["改图", "Edit"],
  inpaint_mask: ["局部重绘", "Inpaint"],
  markup_edit: ["标注编辑", "Markup"],
  upscale: ["超分", "Upscale"],
  layer_decomposition: ["图层拆解", "Layers"],
  svg: ["SVG", "SVG"],
  svg_layering: ["SVG 分层", "SVG layers"],
  gif: ["GIF", "GIF"],
  series: ["组图", "Series"],
  inspiration: ["描述成曲", "Prompt"],
  custom: ["歌词成曲", "Lyrics"],
  instrumental: ["纯音乐", "Instrumental"],
  max_mode: ["Max", "Max"],
  sound_effect: ["音效生成", "SFX"],
  text_to_speech: ["语音合成", "TTS"],
  lyrics: ["歌词成曲", "Lyrics"],
  generate: ["人声与音效", "Voice"],
  separate: ["音轨分离", "Stem separation"],
};

export function openkinoCatalogDescription(model: OpenkinoCatalogModel, locale: "zh" | "en" = "en"): string {
  const c = model.capabilities!;
  const zh = locale === "zh";
  const resolutions = (c.resolutions ?? []).filter(r => r.toLowerCase() !== "auto").map(r => r.toUpperCase());
  const duration =
    c.min_duration_sec !== undefined && c.max_duration_sec !== undefined
      ? `${c.min_duration_sec}–${c.max_duration_sec}s`
      : "";
  const modes = c.modes.map(mode => {
    const pair = MODE_LABELS[mode];
    return pair ? (zh ? pair[0] : pair[1]) : mode;
  });
  const extras: string[] = [];
  if (model.kind === "video" && c.default_audio) {
    extras.push(zh ? "原生音频" : "Native audio");
  }
  if (c.free_image_refs) {
    extras.push(zh ? `前 ${c.free_image_refs} 图免费` : `${c.free_image_refs} free refs`);
  }
  if (model.kind === "audio" && c.voices?.length) {
    extras.push(zh ? `${c.voices.length} 音色` : `${c.voices.length} voices`);
  }
  if (model.kind === "audio" && c.output_formats?.length) {
    extras.push(c.output_formats.map(f => f.toUpperCase()).join(" / "));
  }
  return [resolutions.join(" / "), duration, modes.join(" / "), ...extras].filter(Boolean).join(" · ");
}
