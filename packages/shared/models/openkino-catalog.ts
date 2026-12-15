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
  modes: readonly string[];
}
export interface OpenkinoCatalogModel {
  id: string;
  name: string;
  kind: "chat" | "image" | "video" | "audio";
  context_window?: number;
  max_output_tokens?: number;
  capabilities?: ModelCapabilities;
  credits_per_image?: number;
  credits_per_second?: number;
  credits_per_generation?: number;
  credits_per_1k_chars?: number;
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
export function openkinoCatalogDescription(model: OpenkinoCatalogModel): string {
  const c = model.capabilities!;
  return [
    c.resolutions?.join(" / "),
    c.min_duration_sec === undefined ? "" : `${c.min_duration_sec}–${c.max_duration_sec}s`,
    c.aspect_ratios?.join(" / "),
    c.modes.join(" / "),
  ]
    .filter(Boolean)
    .join(" · ");
}
