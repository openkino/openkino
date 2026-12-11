import { hostedEntry } from "./hosted-catalog";
import { byokService, parseByokModelId } from "../ipc/byok";
import { falV7, falV7ForEndpoint } from "./fal-models-v7";
import { localCliOf } from "../media/local-cli-media";
import { localTextOwner } from "./text-models";
// Menu organisation for the node composer's model picker: use-case groups,
// vendor (maker, not channel) and the channel tag shown at the end of a row.
export type GenerationMenuKind = "image" | "video" | "audio" | "text";
/** Hosted vendors come from the platform catalog, so any key is possible. */
export type GenerationVendorKey = string;
export interface GenerationVendor { key: GenerationVendorKey; name: string }
interface MenuModel { id: string; label: string; kind: string; provider: string }

export const MODEL_USE_GROUPS: Record<GenerationMenuKind, readonly string[]> = {
  video: ["视频生成", "视频编辑", "画质增强", "数字人与口型", "配乐"],
  image: ["图片生成", "图片编辑", "画质增强"],
  audio: ["配音", "音乐", "音效", "音频处理"],
  text: ["文本模型"],
};

export function modelUseGroup(kind: string, id: string): string {
  if (id.startsWith("openkino-cloud/")) return hostedEntry(id)?.group ?? MODEL_USE_GROUPS[kind as GenerationMenuKind]?.[0] ?? "文本模型";
  const v = id.toLowerCase();
  if (kind === "video") {
    if (/topaz|seedvr/.test(v)) return "画质增强";
    if (/omnihuman|avatar4|heygen.*(translate|lipsync)/.test(v)) return "数字人与口型";
    if (/sonilo/.test(v)) return "配乐";
    if (/omni.*edit|extend|reframe|sam-?3|background-removal/.test(v)) return "视频编辑";
    return "视频生成";
  }
  if (kind === "image") {
    if (/topaz/.test(v)) return "画质增强";
    if (/layerize|background|expand/.test(v)) return "图片编辑";
    return "图片生成";
  }
  if (kind === "audio") {
    if (/clean-audio|audio-isolation/.test(v)) return "音频处理";
    if (/sound-effects|sfx/.test(v)) return "音效";
    if (/stable-audio|music|mureka|suno/.test(v)) return "音乐";
    return "配音";
  }
  return "文本模型";
}

const VENDORS: [RegExp, GenerationVendor][] = [
  [/seedvr|omnihuman|seedance|seedream|bytedance|byteplus/, { key: "bytedance", name: "字节跳动" }],
  [/google|veo|gemini|nano-banana|^local\/antigravity\//, { key: "google", name: "Google" }],
  [/kling/, { key: "kling", name: "可灵" }],
  [/minimax/, { key: "minimax", name: "MiniMax" }],
  [/^local\/claude\//, { key: "anthropic", name: "Anthropic" }],
  [/xai|grok/, { key: "xai", name: "xAI" }],
  [/openai|gpt-image|codex/, { key: "openai", name: "OpenAI" }],
  [/heygen/, { key: "heygen", name: "HeyGen" }],
  [/elevenlabs/, { key: "elevenlabs", name: "ElevenLabs" }],
  [/topaz/, { key: "topaz", name: "Topaz Labs" }],
  [/bria/, { key: "bria", name: "Bria" }],
  [/sam-?3|muse-/, { key: "meta", name: "Meta" }],
  [/flux/, { key: "bfl", name: "Black Forest Labs" }],
  [/stable-audio/, { key: "stability", name: "Stability AI" }],
  [/mureka/, { key: "mureka", name: "Mureka" }],
  [/suno/, { key: "suno", name: "Suno" }],
  [/veed/, { key: "veed", name: "VEED" }],
  [/sonilo/, { key: "sonilo", name: "Sonilo" }],
  [/wan-?\d|happywan|alibaba\//, { key: "alibaba", name: "阿里巴巴" }],
  [/magi-/, { key: "sandai", name: "Sand AI" }],
  [/vidu/, { key: "vidu", name: "Vidu" }],
];

export function modelVendor(id: string, label = ""): GenerationVendor | undefined {
  if (id.startsWith("openkino-cloud/")) return hostedEntry(id)?.vendor;
  const v = id.toLowerCase();
  return VENDORS.find(([pattern]) => pattern.test(v))?.[1] ?? VENDORS.find(([pattern]) => pattern.test(label.toLowerCase()))?.[1];
}

/** Channel the request goes through; hosted (openkino/) rows need no tag. */
export function modelRoute(provider: string, id: string): string | undefined {
  if (id.startsWith("openkino-cloud/")) return undefined;
  if (provider === "local_cli") return localCliOf(id)?.label ?? localTextOwner(id);
  if (provider === "byok") {
    const parsed = parseByokModelId(id);
    if (parsed?.service === "openkino") return "OpenKino";
    return parsed ? byokService(parsed.service).label : "BYOK";
  }
  return provider === "vertex" ? "Vertex" : provider === "byteplus" ? "BytePlus" : provider === "xai" ? "xAI" : provider === "fal" ? "fal" : undefined;
}

/** Drops channel/vendor affixes from catalog labels; keeps the capability note. */
export function modelDisplayName(label: string): string {
  return label
    .replace(/^(Google|xAI|Gemini) · /, "")
    .replace(/ · (Vertex|xAI|Google)$/, "")
    .replace(/BytePlus /, "")
    .trim() || label;
}

const VENDOR_ORDER: GenerationVendorKey[] = ["bytedance", "google", "kling", "minimax", "xai", "openai", "anthropic"];

export function groupGenerationModels<T extends MenuModel>(items: readonly T[]): { group: string; items: T[] }[] {
  const kind = (items[0]?.kind ?? "text") as GenerationMenuKind;
  const order = MODEL_USE_GROUPS[kind] ?? [];
  const firstSeen = new Map<string, number>();
  items.forEach((item, index) => {
    const key = modelVendor(item.id, item.label)?.key ?? item.id;
    if (!firstSeen.has(key)) firstSeen.set(key, index);
  });
  const vendorRank = (item: T) => {
    const key = modelVendor(item.id, item.label)?.key ?? item.id;
    const fixed = VENDOR_ORDER.indexOf(key as GenerationVendorKey);
    return fixed >= 0 ? fixed : VENDOR_ORDER.length + firstSeen.get(key)!;
  };
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const group = modelUseGroup(item.kind, item.id);
    groups.set(group, [...(groups.get(group) ?? []), item]);
  }
  const rank = (group: string) => { const index = order.indexOf(group); return index < 0 ? order.length : index; };
  return [...groups.entries()]
    .sort(([a], [b]) => rank(a) - rank(b))
    .map(([group, list]) => ({
      group,
      // Array#sort is stable, so catalog order is kept inside each vendor.
      items: [...list].sort((a, b) => vendorRank(a) - vendorRank(b)),
    }));
}


export interface ModelCapabilityChips { resolution?: string; duration?: string; audio?: boolean }

export function modelReferenceRequirement(id: string): { references: "images" | "multimodal" | "none"; minReferences: number } | undefined {
  if (id.startsWith("openkino-cloud/")) { const entry = hostedEntry(id); return entry && { references: entry.references, minReferences: entry.capabilities.minReferences }; }
  const falId = falV7ForEndpoint(id);
  if (!falId) return undefined;
  const capability = falV7[falId].capability;
  const references = capability.maxReferences === 0 ? "none" : /(?:reference|edit|omnihuman)/.test(falId) ? "multimodal" : "images";
  return { references, minReferences: capability.minReferences };
}

/** Presentation-only capability summary from catalog metadata; unknown values are omitted. */
export function modelCapabilityChips(item: { id?: string; kind?: string; resolutions?: readonly unknown[]; durations?: readonly unknown[]; capability?: { resolutions?: readonly unknown[]; durations?: readonly unknown[]; fields?: readonly { key?: string; label?: string }[] }; input?: Record<string, unknown> }): ModelCapabilityChips {
  const fallback = item.id?.startsWith("openkino-cloud/") ? hostedEntry(item.id)?.capabilities : item.id ? (() => { const id = falV7ForEndpoint(item.id); return id ? falV7[id].capability : undefined; })() : undefined;
  const source: { resolutions?: readonly unknown[]; durations?: readonly unknown[]; fields?: readonly { key?: string; label?: string }[] } = (item as any).capability ?? fallback ?? item;
  const resolutions = (source.resolutions ?? []).filter((value): value is string => typeof value === "string")
    .map(value => value.trim()).filter(value => /^(?:\d+(?:\.\d+)?)(?:k|p)$/i.test(value));
  const resolution = resolutions.length ? resolutions.sort((a, b) => {
    const n = (v: string) => { const m = v.match(/^(\d+(?:\.\d+)?)([kp])$/i)!; return Number(m[1]) * (m[2].toLowerCase() === "k" ? 10000 : 1); };
    return n(b) - n(a);
  })[0].toUpperCase() : undefined;
  // Images carry a placeholder duration and some endpoints allow fractional minimums; neither is worth a chip.
  const durations = item.kind === "image" ? [] : (source.durations ?? []).filter((value): value is number => typeof value === "number" && Number.isInteger(value) && value > 0).sort((a, b) => a - b);
  const duration = durations.length ? (durations[0] === durations[durations.length - 1] ? `${durations[0]}s` : `${durations[0]}–${durations[durations.length - 1]}s`) : undefined;
  const fields = source.fields ?? [];
  const audio = fields.some(field => field.key === "generate_audio" || field.label?.includes("生成音频")) || item.input?.generate_audio === true;
  return { ...(resolution ? { resolution } : {}), ...(duration ? { duration } : {}), ...(audio ? { audio: true } : {}) };
}

/** Returns a conservative reason only when catalog metadata explicitly requires a media input. */
export function modelInputBlocker(
  item: { id?: string; kind?: string; references?: string; minReferences?: number; capability?: { minReferences?: number; maxReferences?: number } },
  references: readonly { assetId?: string }[] = [],
  assets: Record<string, { kind?: string }> = {},
): string | undefined {
  const inferred = item.id ? modelReferenceRequirement(item.id) : undefined;
  const localInferred = inferred && item.id && !item.id.startsWith("openkino-cloud/") && (item.references === undefined || item.references === "multimodal") ? inferred : undefined;
  const referenceType = localInferred?.references ?? item.references ?? inferred?.references;
  const required = localInferred?.minReferences ?? item.minReferences ?? item.capability?.minReferences ?? inferred?.minReferences ?? 0;
  if (required <= 0 || referenceType === "none" || referenceType === "multimodal") return undefined;
  const kinds = references.map(reference => reference.assetId ? assets[reference.assetId]?.kind : undefined).filter(Boolean);
  const expected = referenceType === "audio" ? "audio" : referenceType === "video" ? "video" : referenceType === "images" || referenceType === "first-frame" ? "image" : undefined;
  if (!expected || kinds.includes(expected)) return undefined;
  return expected === "image" ? "需要图片输入" : expected === "video" ? "需要视频输入" : "需要音频输入";
}
