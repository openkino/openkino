import {falV7,falV7ForEndpoint,falV7Input,falV7Endpoint} from './fal-models-v7';
import { falV6, falV6ForEndpoint, falV6Input } from './fal-models-v6';
import { falV6Capability } from './capability';
import type { GenerationConfig } from "../ipc/types";
import { isFalAudioEndpoint, falMusicInput } from './fal-music';
import { hostedInput } from '../ipc/platform-generation-input';
import { hostedModel } from './hosted-catalog';
import { explicitImageSize } from "../media/image-size";
import { falGptImageFamily, FAL_GPT_IMAGE_25_FLARE_MODEL, FAL_GPT_IMAGE_25_FLARE_EDIT_MODEL, FAL_GPT_IMAGE_25_SUNBURST_MODEL, FAL_GPT_IMAGE_25_SUNBURST_EDIT_MODEL } from "./gpt-image-models";
export * from "./gpt-image-models";
import { FAL_VIDEO_UPSCALE_MODEL, videoUpscalePlan } from "../media/video-upscale";

// Explicit adapters, not an assertion that arbitrary fal models share a schema.
// Sources: https://fal.ai/models/fal-ai/flux/schnell/api
// https://fal.ai/models/fal-ai/kling-video/v2.1/standard/image-to-video/api
export const FAL_IMAGE_MODEL = "fal-ai/flux/schnell";
// Provider display names stay separate literals: Pop packaging keeps exact
// external values, so sentences interpolate them instead of embedding them.
export const FLUX_2_PRO_LABEL = "FLUX.2 Pro";
export const FLUX_1_SCHNELL_LABEL = "FLUX.1 schnell";
export const FAL_FLUX_2_PRO_MODEL = "fal-ai/flux-2-pro";
export const FAL_FLUX_2_PRO_EDIT_MODEL = "fal-ai/flux-2-pro/edit";
export const FAL_VIDEO_MODEL =
  "fal-ai/kling-video/v2.1/standard/image-to-video";
// Kling O3 Standard: character/element references plus optional style images.
// https://fal.ai/models/fal-ai/kling-video/o3/standard/reference-to-video/api
export const FAL_KLING_O3_REFERENCE_MODEL =
  "fal-ai/kling-video/o3/standard/reference-to-video";
// Current model schemas, checked 2026-09-16:
// https://fal.ai/models/openai/gpt-image-2/api
// https://fal.ai/models/openai/gpt-image-2/edit/api
// https://fal.ai/models/bytedance/seedance-2.0/text-to-video/api
// https://fal.ai/models/bytedance/seedance-2.0/image-to-video/api
// https://fal.ai/models/bytedance/seedance-2.0/reference-to-video/api
export const FAL_DEFAULT_IMAGE_MODEL = "openai/gpt-image-2";
export const FAL_GPT_IMAGE_EDIT_MODEL = "openai/gpt-image-2/edit";
export const FAL_DEFAULT_VIDEO_MODEL = "bytedance/seedance-2.0/text-to-video";
export const FAL_SEEDANCE_IMAGE_MODEL = "bytedance/seedance-2.0/image-to-video";
// https://fal.ai/models/bytedance/seedance-2.5/image-to-video/api
export const FAL_SEEDANCE_25_IMAGE_MODEL =
  "bytedance/seedance-2.5/image-to-video";
export const FAL_SEEDANCE_25_REFERENCE_MODEL =
  "bytedance/seedance-2.5/us/reference-to-video";
// Separate published fal endpoint; likeness acceptance still requires a real test.
export const FAL_SEEDANCE_25_GLOBAL_REFERENCE_MODEL =
  "bytedance/seedance-2.5/reference-to-video";

export function supportsFalDraft(config: GenerationConfig): boolean {
  return config.provider === "fal" && [FAL_SEEDANCE_25_IMAGE_MODEL, FAL_SEEDANCE_25_GLOBAL_REFERENCE_MODEL,'openkino-cloud/seedance-25','openkino-cloud/seedance-25-image'].includes(config.model);
}
export function usesFalDraft(config: GenerationConfig): boolean {
  if (config.model === FAL_SEEDANCE_25_GLOBAL_REFERENCE_MODEL && config.mode === "视频编辑") return false;
  // Hosted presets default to draft:false (hostedGenerationConfig); an omitted flag must not turn an Agent's node into a 480p draft.
  return supportsFalDraft(config) && (config.model.startsWith("openkino-cloud/") ? config.draft === true : config.draft !== false);
}
export const FAL_SEEDANCE_REFERENCE_MODEL =
  "bytedance/seedance-2.0/reference-to-video";
export const isMultimodalReferenceModel = (model: string) =>
  !!falV7ForEndpoint(model) ||
  model === 'fal-ai/heygen/avatar4/image-to-video' || model === 'kling/v4/reference-to-video' ||
  model === FAL_SEEDANCE_REFERENCE_MODEL ||
  model === FAL_SEEDANCE_25_REFERENCE_MODEL ||
  model === FAL_SEEDANCE_25_GLOBAL_REFERENCE_MODEL;
/** Historical UI recommendation, not a universal supplier upload limit. */
export const FAL_REFERENCE_MAX_BYTES = 20 * 1024 * 1024;
/** Seedance 2.5 documents 30 MB per image (decimal bytes). */
export function falImageReferenceMaxBytes(model: string): number {
  if(falV7ForEndpoint(model))return 30_000_000;
  if(model.startsWith("kling/v4/"))return 31457280;
  return [FAL_SEEDANCE_25_REFERENCE_MODEL, FAL_SEEDANCE_25_GLOBAL_REFERENCE_MODEL, FAL_SEEDANCE_25_IMAGE_MODEL].includes(model)
    ? 30_000_000 : Infinity;
}
export const FAL_MUREKA_SONG_MODEL = "mureka/api/generate/song";
export const FAL_MUREKA_INSTRUMENTAL_MODEL = "mureka/api/generate/instrumental";
export const FAL_HEYGEN_VOICE_MODEL = "heygen/heygen-voice";
export const FAL_HEYGEN_VIDEO_MODEL = "heygen/heygen-video/text-to-video";
export const FAL_HEYGEN_IMAGE_MODEL = "heygen/heygen-video/image-to-video";
export const FAL_RAW_AUDIO_MODE = "标准";
export const HEYGEN_VOICES = ["Jonah", "Nadine", "Tabitha", "Soren", "Elowen", "Vincent", "Jocelyn", "Marielle", "Corinne", "Lucian", "Kieran", "Hugh", "Noelle", "Bram", "Ewan", "Iona", "Cecily", "Simon", "Weston", "Felicity", "Gareth", "Rory", "Meredith", "Sabrina"] as const;
// Verified 2026-10-28: https://fal.ai/models/fal-ai/veo3.1/api
export const FAL_VEO_31_MODEL = "fal-ai/veo3.1";
export const FAL_VEO_31_FAST_MODEL = "fal-ai/veo3.1/fast";
export const FAL_VEO_31_REFERENCE_MODEL = "fal-ai/veo3.1/reference-to-video";
export const FAL_VEO_31_FAST_REFERENCE_MODEL = "fal-ai/veo3.1/fast/reference-to-video";
// https://fal.ai/models/xai/grok-imagine-video/v1.5/text-to-video/api
export const FAL_GROK_15_MODEL = "xai/grok-imagine-video/v1.5/text-to-video";
export const FAL_GROK_15_IMAGE_MODEL = "xai/grok-imagine-video/v1.5/image-to-video";
export const FAL_GROK_15_REFERENCE_MODEL = "xai/grok-imagine-video/v1.5/reference-to-video";
export const FAL_GROK_15_LITE_MODEL = "xai/grok-imagine-video/v1.5/lite/text-to-video";
export const FAL_GROK_15_LITE_IMAGE_MODEL = "xai/grok-imagine-video/v1.5/lite/image-to-video";
const veoFrames = (id: string) => [id, `${id}/image-to-video`, `${id}/first-last-frame-to-video`];
export const FAL_VEO_31_MODELS = [...veoFrames(FAL_VEO_31_MODEL), ...veoFrames(FAL_VEO_31_FAST_MODEL), FAL_VEO_31_REFERENCE_MODEL, FAL_VEO_31_FAST_REFERENCE_MODEL];
export const FAL_GROK_15_MODELS = [FAL_GROK_15_MODEL, FAL_GROK_15_IMAGE_MODEL, FAL_GROK_15_REFERENCE_MODEL, FAL_GROK_15_LITE_MODEL, FAL_GROK_15_LITE_IMAGE_MODEL];
export const isFalVeoGrokVideo = (id: string) => [...FAL_VEO_31_MODELS, ...FAL_GROK_15_MODELS].includes(id);
export const isFalVeoGrokReference = (id: string) => [FAL_VEO_31_REFERENCE_MODEL, FAL_VEO_31_FAST_REFERENCE_MODEL, FAL_GROK_15_REFERENCE_MODEL].includes(id);
export const falVideoModelGroup = (id: string) => FAL_VEO_31_MODELS.includes(id) ? "Google" : FAL_GROK_15_MODELS.includes(id) ? "xAI" : undefined;
export const FAL_VEO_GROK_VIDEO_DESCRIPTION = "BYOK fal: Google Veo 3.1 / Fast (fal-ai/veo3.1 and fal-ai/veo3.1/fast) support 文生视频, 首帧 and 首尾帧, 4/6/8 seconds; their /reference-to-video endpoints use 全能参考, 1–3 images, 8 seconds. xAI Grok Imagine Video 1.5 / Lite (xai/grok-imagine-video/v1.5/[lite/]text-to-video, image-to-video) support 1–15 integer seconds; 首帧 uses ratio=原图. Only standard v1.5/reference-to-video supports 全能参考, 1–7 images, max 720p, <IMAGE_0> notation. No reference audio or Lite reference endpoint. Discover models/aliases with canvas_get_context detail=full and inputSchema with canvas_preview_generation. Paid video requires approval on every call; never auto-resubmit.";
export function falVeoGrokMode(model: string, mode?: string): string | undefined {
  if (!isFalVeoGrokVideo(model)) return undefined;
  return mode ?? (isFalVeoGrokReference(model) ? "全能参考" : model.endsWith("first-last-frame-to-video") ? "首尾帧" : model.endsWith("image-to-video") ? "首帧" : "文生视频");
}
export function falVeoGrokRatios(model: string, mode?: string): string[] | undefined {
  if (!isFalVeoGrokVideo(model)) return undefined;
  const frames = ["首帧", "首尾帧"].includes(falVeoGrokMode(model, mode)!);
  return FAL_VEO_31_MODELS.includes(model) ? (frames ? ["原图", "16:9", "9:16"] : ["16:9", "9:16"])
    : frames ? ["原图"] : ["16:9", "4:3", "3:2", "1:1", "2:3", "3:4", "9:16"];
}

export const FAL_MODELS = [
  ...Object.entries(falV7).map(([id,m])=>{
    const c=m.capability;
    const aliases=id==='seedream-v5-pro'?['bytedance/seedream/v5/pro/edit']:id==='nano-banana-21'?['google/nano-banana-2.1/edit']:id==='heygen-video-translate'?['fal-ai/heygen/v2/translate/precision']:id==='heygen-video-lipsync'?['fal-ai/heygen/v3/lipsync/precision']:[];
    return {id:m.endpoint,label:m.name,kind:m.kind,aliases,ratios:[...c.ratios],resolutions:[...c.resolutions],durations:[...c.durations],counts:[1],defaultDuration:c.durations.includes(5)?5:c.durations[0],modes:[...c.modes],references:c.maxReferences===0?'none' as const:'multimodal' as const};
  }),
  ...Object.entries(falV6).map(([id,m])=>{
    const c=falV6Capability(id as keyof typeof falV6);
    return {id:m.endpoint,label:m.name,kind:m.kind,aliases:[] as string[],ratios:c.ratios,resolutions:c.resolutions,durations:c.durations,counts:[1],defaultDuration:id==='minimax-music-3'?60:id==='elevenlabs-sfx'?0:id.startsWith('kling')?5:0,modes:c.modes,references:c.maxReferences===0?'none' as const:id==='heygen-avatar4'||id==='kling-v4-reference'?'multimodal' as const:'images' as const};
  }),
  ...[FAL_VEO_31_MODEL, FAL_VEO_31_FAST_MODEL].map(id => ({
    id, aliases: veoFrames(id).slice(1), label: `Google · Veo 3.1${id === FAL_VEO_31_FAST_MODEL ? " Fast" : ""}`, kind: "video" as const,
    ratios: ["16:9", "9:16"], resolutions: ["720p", "1080p", "4k"], durations: [4, 6, 8], defaultDuration: 8,
    counts: [1], modes: ["文生视频", "首帧", "首尾帧"], references: "images" as const, maxReferences: 2,
  })),
  ...[FAL_VEO_31_REFERENCE_MODEL, FAL_VEO_31_FAST_REFERENCE_MODEL].map(id => ({
    id, aliases: [] as string[], label: `Google · Veo 3.1${id === FAL_VEO_31_FAST_REFERENCE_MODEL ? " Fast" : ""} · 参考生视频`, kind: "video" as const,
    ratios: ["16:9", "9:16"], resolutions: ["720p", "1080p", "4k"], durations: [8], counts: [1], modes: ["全能参考"], references: "images" as const, maxReferences: 3,
  })),
  ...[FAL_GROK_15_MODEL, FAL_GROK_15_LITE_MODEL].map(id => ({
    id, aliases: [id.replace("text-to-video", "image-to-video")], label: `xAI · Grok Imagine Video 1.5${id === FAL_GROK_15_LITE_MODEL ? " Lite" : ""}`, kind: "video" as const,
    ratios: ["16:9", "4:3", "3:2", "1:1", "2:3", "3:4", "9:16"], resolutions: ["720p", "480p", "1080p"],
    durations: Array.from({ length: 15 }, (_, i) => i + 1), defaultDuration: 6, counts: [1], modes: ["文生视频", "首帧"], references: "images" as const, maxReferences: 1,
  })),
  { id: FAL_GROK_15_REFERENCE_MODEL, aliases: [], label: "xAI · Grok Imagine Video 1.5 · 参考生视频", kind: "video",
    ratios: ["16:9", "4:3", "3:2", "1:1", "2:3", "3:4", "9:16"], resolutions: ["480p", "720p"],
    durations: Array.from({ length: 15 }, (_, i) => i + 1), defaultDuration: 8, counts: [1], modes: ["全能参考"], references: "images", maxReferences: 7 },
  // Mode-driven presets first; "标准" keeps raw config.parameters passthrough
  // (and the 音频/模型默认 labels) for audio nodes saved by earlier builds.
  ...[
    { id: FAL_MUREKA_SONG_MODEL, label: "Mureka · 歌曲", modes: ["歌词成曲", "描述成曲", FAL_RAW_AUDIO_MODE] },
    { id: FAL_MUREKA_INSTRUMENTAL_MODEL, label: "Mureka · 纯音乐", modes: ["纯音乐", FAL_RAW_AUDIO_MODE] },
    { id: FAL_HEYGEN_VOICE_MODEL, label: "HeyGen · 配音", modes: HEYGEN_VOICES },
  ].map(model => ({ ...model, kind: "audio" as const, aliases: [] as string[], ratios: ["原声", "音频"], resolutions: ["标准", "模型默认"], durations: [0], counts: [1], references: "none" as const })),
  {
    id: FAL_HEYGEN_VIDEO_MODEL, aliases: [FAL_HEYGEN_IMAGE_MODEL], label: "HeyGen · 视频", kind: "video",
    ratios: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"], resolutions: ["768p", "480p", "1080p", "2k"],
    durations: Array.from({ length: 11 }, (_, i) => i + 5), defaultDuration: 5, counts: [1], modes: ["首帧"], references: "images",
  },
  ...[
    { id: FAL_GPT_IMAGE_25_FLARE_MODEL, aliases: [FAL_GPT_IMAGE_25_FLARE_EDIT_MODEL], label: "GPT Image 2.5 Flare" },
    { id: FAL_GPT_IMAGE_25_SUNBURST_MODEL, aliases: [FAL_GPT_IMAGE_25_SUNBURST_EDIT_MODEL], label: "GPT Image 2.5 Sunburst" },
  ].map(model => ({
    ...model, kind: "image" as const,
    ratios: ["1:1", "4:3", "3:4", "16:9", "9:16"],
    resolutions: ["1K", "2K", "4K"], durations: [5],
    counts: [1, 2, 3, 4], modes: ["标准"], references: "images" as const,
  })),
  {
    id: FAL_FLUX_2_PRO_MODEL,
    aliases: [FAL_FLUX_2_PRO_EDIT_MODEL],
    label: FLUX_2_PRO_LABEL,
    kind: "image",
    ratios: ["1:1", "4:3", "3:4", "16:9", "9:16"],
    resolutions: ["1K", "2K"],
    durations: [5],
    counts: [1, 2, 3, 4],
    modes: ["标准"],
    references: "images",
  },
  {
    id: FAL_SEEDANCE_25_GLOBAL_REFERENCE_MODEL,
    aliases: [],
    label: "Seedance 2.5 · 全能参考（非 US）",
    kind: "video",
    ratios: ["auto", "16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
    resolutions: ["480p", "720p", "1080p"],
    durations: [4, ...Array.from({ length: 26 }, (_, i) => i + 5)],
    counts: [1, 2, 3, 4],
    modes: ["全能参考", "视频编辑"],
    references: "multimodal",
  },
  {
    id: FAL_SEEDANCE_REFERENCE_MODEL,
    aliases: [],
    label: "Seedance 2.0 · 全能参考",
    kind: "video",
    ratios: ["auto", "16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
    resolutions: ["480p", "720p", "1080p", "4k"],
    durations: [
      5,
      ...Array.from({ length: 12 }, (_, i) => i + 4).filter((n) => n !== 5),
    ],
    counts: [1, 2, 3, 4],
    modes: ["全能参考"],
    references: "multimodal",
  },
  {
    id: FAL_SEEDANCE_25_REFERENCE_MODEL,
    aliases: [],
    label: "Seedance 2.5 US · 全能参考",
    kind: "video",
    ratios: ["auto", "16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
    resolutions: ["480p", "720p", "1080p"],
    durations: [
      5,
      ...Array.from({ length: 27 }, (_, i) => i + 4).filter((n) => n !== 5),
    ],
    counts: [1, 2, 3, 4],
    modes: ["全能参考"],
    references: "multimodal",
  },
  {
    id: FAL_DEFAULT_IMAGE_MODEL,
    aliases: [FAL_GPT_IMAGE_EDIT_MODEL],
    label: "GPT Image 2",
    kind: "image",
    ratios: ["1:1", "4:3", "3:4", "16:9", "9:16"],
    resolutions: ["1K", "2K", "4K"],
    durations: [5],
    counts: [1, 2, 3, 4],
    modes: ["标准"],
    references: "images",
  },
  {
    id: FAL_DEFAULT_VIDEO_MODEL,
    aliases: [FAL_SEEDANCE_IMAGE_MODEL],
    label: "Seedance 2.0",
    kind: "video",
    ratios: ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9"],
    resolutions: ["720p", "480p", "1080p"],
    durations: [5, 10, 15, 4, 6, 7, 8, 9, 11, 12, 13, 14],
    counts: [1, 2, 3, 4],
    modes: ["全能参考", "首帧", "首尾帧"],
    references: "images",
  },
  {
    id: FAL_SEEDANCE_25_IMAGE_MODEL,
    aliases: [],
    label: "Seedance 2.5 · 图生视频",
    kind: "video",
    defaultDuration: 5,
    ratios: ["原图"],
    resolutions: ["480p", "720p", "1080p"],
    durations: [
      5,
      ...Array.from({ length: 27 }, (_, i) => i + 4).filter((n) => n !== 5),
    ],
    counts: [1, 2, 3, 4],
    modes: ["首帧", "首尾帧"],
    references: "images",
  },
  {
    id: FAL_IMAGE_MODEL,
    aliases: [],
    label: FLUX_1_SCHNELL_LABEL,
    kind: "image",
    ratios: ["1:1", "4:3", "3:4", "16:9", "9:16"],
    resolutions: ["1K"],
    durations: [5],
    counts: [1, 2, 3, 4],
    modes: ["标准"],
    references: "none",
  },
  {
    id: FAL_VIDEO_MODEL,
    aliases: [],
    label: "Kling 2.1 Standard · 图生视频",
    kind: "video",
    ratios: ["原图"],
    resolutions: ["模型默认"],
    durations: [5, 10],
    counts: [1, 2, 3, 4],
    modes: ["首帧"],
    references: "first-frame",
  },
  {
    id: FAL_KLING_O3_REFERENCE_MODEL,
    aliases: [],
    label: "Kling O3 Standard · 多图角色参考",
    kind: "video",
    ratios: ["16:9", "9:16", "1:1"],
    resolutions: ["模型默认"],
    durations: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
    defaultDuration: 5,
    counts: [1],
    modes: ["全能参考"],
    references: "images",
  },
] as const;

/** Native-process-only upload source. It is never a fal queue payload. */
export interface FalLocalFileReference {
  type: "fal-local-file";
  path: string;
  mimeType: `video/${string}` | `audio/${string}`;
  size: number;
  dev: number | bigint;
  ino: number | bigint;
  mtimeMs: number;
  /** The legacy Vertex image staging calls split(); fail closed if timed media reaches it. */
  split(separator: string): string[];
}

export interface FalReference {
  width?: number;
  height?: number;
  duration?: number;
  fps?:number;
  frameCount?:number;
  sizeBytes?:number;
  mimeType?:string;
  dataUri: string | FalLocalFileReference;
  kind?: "image" | "video" | "audio";
  role?: "reference" | "first-frame" | "last-frame" | "derived";
}

interface FalReferenceSlot {
  role?: FalReference["role"];
  text?: string;
}

function frameReferences<T extends FalReferenceSlot>(
  references: T[],
  mode: string,
  label = "Seedance 2.0",
): { first: T; last?: T } {
  if (references.some((reference) => reference.role === "derived"))
    throw new Error(`${label} 不支持派生连线作为生成输入`);
  const hasFrameRole = references.some(
    (reference) =>
      reference.role === "first-frame" || reference.role === "last-frame",
  );
  let first: T | undefined;
  let last: T | undefined;
  if (hasFrameRole) {
    const firstFrames = references.filter(
      (reference) => reference.role === "first-frame",
    );
    const lastFrames = references.filter(
      (reference) => reference.role === "last-frame",
    );
    if (
      firstFrames.length !== 1 ||
      lastFrames.length > 1 ||
      firstFrames.length + lastFrames.length !== references.length
    )
      throw new Error(
        `${label} 需要唯一首帧和可选的一张尾帧，不能混入普通参考图片`,
      );
    [first] = firstFrames;
    [last] = lastFrames;
  } else if (references.length === 1) {
    [first] = references;
  }
  if (!first)
    throw new Error(
      `${label} 图生视频需要一张首帧；两张图片须明确标记首帧和尾帧`,
    );
  if (mode === "首帧" && last)
    throw new Error("首帧模式不能包含尾帧，请切换为首尾帧模式");
  if (mode === "首尾帧" && !last)
    throw new Error("首尾帧模式需要明确标记的一张首帧和一张尾帧");
  return { first, last };
}

/** Resolve the submitted endpoint before persisting a task's request identity.
 * Text slots contribute to the prompt separately; they are never image inputs. */
export function resolveFalModel(
  kind: "image" | "video" | "audio",
  config: GenerationConfig,
  references: FalReferenceSlot[] = [],
): string {
  if(hostedModel(config.model))return config.model;
  const v7=config.model===FAL_VIDEO_UPSCALE_MODEL&&config.mode==='超分'?undefined:falV7ForEndpoint(config.model);
  if(v7){if(config.model.endsWith('/edit')&&!references.length)throw Error('编辑端点需要源图片');if(falV7[v7].kind!==kind)throw Error('模型与节点类型不匹配');return falV7Endpoint(v7,{...config.parameters,mode:config.mode},references);}
  const v6=falV6ForEndpoint(config.model);
  if(v6){if(falV6[v6].kind!==kind)throw Error('模型与节点类型不匹配');return config.model;}
  if (kind === 'audio' && config.provider === 'fal' && isFalAudioEndpoint(config.model)) {
    if (FAL_MODELS.some(model=>model.kind!=='audio'&&(model.id===config.model||(model.aliases as readonly string[]).includes(config.model))))
      throw Error('此端点是已知的图片或视频模型，请选择 fal 音频 endpoint');
    if (references.length && (falAudioPresetMode(config) || references.some(reference => typeof reference.text === "string")))
      throw new Error("此音频模式不支持参考素材；只有通用 fal 音频端点（分轨、变声等）可连入音频。");
    return config.model;
  }
  if (config.provider !== "fal") throw new Error("任务不是 fal 供应商");
  const images = references.filter(
    (reference) => typeof reference.text !== "string",
  );
  if (kind === "video" && isFalVeoGrokVideo(config.model)) {
    const veo = FAL_VEO_31_MODELS.includes(config.model);
    const reference = isFalVeoGrokReference(config.model);
    if (reference) {
      const limit = veo ? 3 : 7;
      if (config.mode !== "全能参考" || !images.length || images.length > limit || images.some(ref => ref.role && ref.role !== "reference"))
        throw new Error(`参考生视频需要 1–${limit} 张普通参考图片和全能参考模式，不支持首尾帧。`);
      return config.model;
    }
    const base = veo ? (config.model.startsWith(FAL_VEO_31_FAST_MODEL) ? FAL_VEO_31_FAST_MODEL : FAL_VEO_31_MODEL)
      : (config.model.includes("/lite/") ? FAL_GROK_15_LITE_MODEL : FAL_GROK_15_MODEL);
    if (config.mode === "文生视频") {
      if (images.length || config.model !== base) throw new Error("文生视频不能包含图片，请选择对应首帧或参考模式。");
      return base;
    }
    if (!images.length || !["首帧", ...(veo ? ["首尾帧"] : [])].includes(config.mode))
      throw new Error("请选择有效视频模式并补齐首帧或首尾帧图片。");
    const frames = frameReferences(images, config.mode, veo ? "Veo 3.1" : "Grok 1.5");
    const endpoint = veo ? `${base}/${frames.last ? "first-last-frame-to-video" : "image-to-video"}` : base.replace("text-to-video", "image-to-video");
    if (config.model !== base && config.model !== endpoint) throw new Error("所选视频端点与首尾帧模式不匹配，请选择对应模型。");
    return endpoint;
  }
  if (kind === "audio" && [FAL_MUREKA_SONG_MODEL, FAL_MUREKA_INSTRUMENTAL_MODEL, FAL_HEYGEN_VOICE_MODEL].includes(config.model)) {
    if (references.length) throw new Error("音频模型不支持参考素材，请移除引用。");
    return config.model;
  }
  if (kind === "video" && [FAL_HEYGEN_VIDEO_MODEL, FAL_HEYGEN_IMAGE_MODEL].includes(config.model)) {
    if (images.length > 1 || images.some(ref => ref.role !== "first-frame"))
      throw new Error("HeyGen 视频仅支持一张明确标记的首帧图片，不支持其他参考。");
    if (config.model === FAL_HEYGEN_IMAGE_MODEL && !images.length)
      throw new Error("HeyGen 图生视频需要一张首帧图片。");
    return images.length ? FAL_HEYGEN_IMAGE_MODEL : FAL_HEYGEN_VIDEO_MODEL;
  }
  if (kind === "video" && config.model === FAL_VIDEO_UPSCALE_MODEL) {
    if (references.length !== 1 || images.length !== 1 || images[0].role !== "reference")
      throw new Error("视频超分需要且仅接受一个原视频参考。");
    return FAL_VIDEO_UPSCALE_MODEL;
  }
  if (
    kind === "image" &&
    [FAL_FLUX_2_PRO_MODEL, FAL_FLUX_2_PRO_EDIT_MODEL].includes(config.model)
  ) {
    if (
      images.some(
        (reference) => reference.role && reference.role !== "reference",
      )
    )
      throw new Error(`${FLUX_2_PRO_LABEL} 仅支持普通图片参考，不支持首尾帧或派生连线`);
    if (config.model === FAL_FLUX_2_PRO_EDIT_MODEL && !images.length)
      throw new Error(`${FLUX_2_PRO_LABEL} 编辑端点需要至少一张参考图片`);
    return images.length ? FAL_FLUX_2_PRO_EDIT_MODEL : FAL_FLUX_2_PRO_MODEL;
  }
  if (kind === "video" && isMultimodalReferenceModel(config.model)) {
    const editing = config.model === FAL_SEEDANCE_25_GLOBAL_REFERENCE_MODEL && config.mode === "视频编辑";
    if (config.mode !== "全能参考" && !(config.model===FAL_SEEDANCE_25_GLOBAL_REFERENCE_MODEL&&config.mode==="视频编辑"))
      throw new Error("Seedance 2.5 全能参考端点仅支持全能参考模式");
    if (!editing && images.some((ref) => ref.role && ref.role !== "reference"))
      throw new Error("全能参考需要普通素材引用，请切换模式以转换首尾帧连线");
    if (!editing && !images.length) throw new Error("全能参考至少需要一张图片或一段视频");
    return config.model;
  }
  if (kind === "video" && config.model === FAL_SEEDANCE_25_IMAGE_MODEL) {
    if (!["首帧", "首尾帧"].includes(config.mode))
      throw new Error("Seedance 2.5 图生视频仅支持首帧或首尾帧模式");
    frameReferences(images, config.mode, "Seedance 2.5");
    return FAL_SEEDANCE_25_IMAGE_MODEL;
  }
  if (kind === "video" && config.model === FAL_KLING_O3_REFERENCE_MODEL) {
    if (config.mode !== "全能参考")
      throw new Error("Kling O3 角色参考端点仅支持全能参考模式");
    if (images.some((ref) => ref.role && ref.role !== "reference"))
      throw new Error(
        "Kling O3 角色参考只接受普通图片引用，不接受首尾帧或派生连线",
      );
    return FAL_KLING_O3_REFERENCE_MODEL;
  }
  if (
    kind === "image" &&
    falGptImageFamily(config.model)
  ) {
    const family = falGptImageFamily(config.model)!;
    if (images.length > 16)
      throw new Error(`${family.label} 最多支持 16 张参考图片`);
    if (
      images.some(
        (reference) => reference.role && reference.role !== "reference",
      )
    )
      throw new Error(`${family.label} 仅支持普通图片参考，不支持首尾帧或派生连线`);
    if (config.model === family.edit && !images.length)
      throw new Error(`${family.label} 编辑端点需要至少一张参考图片`);
    return images.length ? family.edit : family.text;
  }
  if (
    kind === "video" &&
    [
      FAL_DEFAULT_VIDEO_MODEL,
      FAL_SEEDANCE_IMAGE_MODEL,
      FAL_SEEDANCE_REFERENCE_MODEL,
    ].includes(config.model)
  ) {
    if (!["全能参考", "首帧", "首尾帧"].includes(config.mode))
      throw new Error("Seedance 2.0 仅支持全能参考、首帧或首尾帧模式");
    if (images.length > 9)
      throw new Error("Seedance 2.0 最多支持 9 张参考图片");
    if (images.some((reference) => reference.role === "derived"))
      throw new Error("Seedance 2.0 不支持派生连线作为生成输入");
    const needsFrames =
      config.mode !== "全能参考" ||
      images.some(
        (reference) =>
          reference.role === "first-frame" || reference.role === "last-frame",
      );
    if (config.model === FAL_SEEDANCE_REFERENCE_MODEL) {
      if (needsFrames)
        throw new Error(
          "Seedance 2.0 参考视频端点不支持首尾帧，请使用图生视频端点",
        );
      if (!images.length)
        throw new Error("Seedance 2.0 参考视频端点需要至少一张参考图片");
      return FAL_SEEDANCE_REFERENCE_MODEL;
    }
    if (config.model === FAL_SEEDANCE_IMAGE_MODEL || needsFrames) {
      frameReferences(images, config.mode);
      return FAL_SEEDANCE_IMAGE_MODEL;
    }
    return images.length
      ? FAL_SEEDANCE_REFERENCE_MODEL
      : FAL_DEFAULT_VIDEO_MODEL;
  }
  if (
    (kind === "image" && config.model === FAL_IMAGE_MODEL) ||
    (kind === "video" && config.model === FAL_VIDEO_MODEL)
  )
    return config.model;
  throw new Error("此模型尚未接入经过验证的输入协议；不会提交或扣费");
}

function assertReferenceDataUri(
  dataUri: FalReference["dataUri"],
  allowWebp = false,
  maxBytes = Infinity,
): void {
  const prefix = /^data:image\/(?!svg\+xml)[a-zA-Z0-9.+-]+;base64,/;
  const payload =
    typeof dataUri === "string" ? dataUri.slice(dataUri.indexOf(",") + 1) : "";
  if (
    typeof dataUri !== "string" ||
    dataUri.length > Math.ceil(maxBytes / 3) * 4 + 32 ||
    !prefix.test(dataUri) ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(payload) ||
    payload.length % 4 !== 0 ||
    (payload.length / 4) * 3 -
      (payload.endsWith("==") ? 2 : payload.endsWith("=") ? 1 : 0) >
      maxBytes
  )
    throw new Error(
      `参考图片必须是有效的非可执行图片编码${Number.isFinite(maxBytes) ? "，且不超过 30 MB（供应商要求）" : ""}`,
    );
}

/** Generic fal audio endpoints (stem separation, voice changer) take connected audio as audio_url. */
export function falAudioInputEndpoint(kind: string, config: GenerationConfig): boolean {
  return kind === "audio" && config.provider === "fal" && isFalAudioEndpoint(config.model) && !falAudioPresetMode(config);
}

/** True when the node uses a main-line preset mode rather than raw parameters. */
export function falAudioPresetMode(config: GenerationConfig): boolean {
  // Explicit endpoint inputs from older nodes take precedence over UI modes.
  if(falV7ForEndpoint(config.model)||falV6ForEndpoint(config.model))return true;
  if (config.parameters && Object.keys(config.parameters).length) return false;
  if (config.model === FAL_HEYGEN_VOICE_MODEL) return config.mode !== FAL_RAW_AUDIO_MODE;
  if (config.model === FAL_MUREKA_SONG_MODEL || config.model === FAL_MUREKA_INSTRUMENTAL_MODEL) return config.mode !== FAL_RAW_AUDIO_MODE;
  return false;
}

export function buildFalInput(
  kind: "image" | "video" | "audio",
  prompt: string,
  config: GenerationConfig,
  references: FalReference[] = [],
): Record<string, unknown> {
  const v7=config.model===FAL_VIDEO_UPSCALE_MODEL&&config.mode==='超分'?undefined:falV7ForEndpoint(config.model);
  if(v7){
    if(config.model.endsWith('/edit')&&!references.length)throw Error('编辑端点需要源图片');
    if(config.provider!=='fal'||kind!==falV7[v7].kind)throw Error('模型与节点类型不匹配');
    const p={...config.parameters,ratio:config.ratio,resolution:config.resolution,duration:config.duration,count:config.count,mode:config.mode};
    return falV7Input(v7,prompt,p,references.map(r=>({...r,url:r.dataUri})));
  }
  const v6=falV6ForEndpoint(config.model);
  if(v6){
    if(config.provider!=='fal'||kind!==falV6[v6].kind)throw Error('模型与节点类型不匹配');
    references.filter(r=>(r.kind??'image')==='image').forEach(r=>assertReferenceDataUri(r.dataUri));
    const p={...config.parameters,ratio:config.ratio,resolution:config.resolution,count:config.count,mode:config.mode,
      ...(v6.startsWith('kling-v4')||v6==='minimax-music-3'||v6==='elevenlabs-sfx'?{duration:config.duration}:{})};
    return falV6Input(v6,prompt,p,references.map(r=>({...r,url:r.dataUri})));
  }
  // Preset modes (歌词成曲/描述成曲/纯音乐/HeyGen voice) build their input below;
  // any other fal audio endpoint or raw mode passes config.parameters verbatim.
  if (kind === 'audio' && !config.model.startsWith('openkino-cloud/') && !falAudioPresetMode(config)) {
    if (FAL_MODELS.some(model=>model.kind!=='audio'&&(model.id===config.model||(model.aliases as readonly string[]).includes(config.model))))
      throw Error('此端点是已知的图片或视频模型，请选择 fal 音频 endpoint');
    return falMusicInput(prompt, config, references);
  }
  if(config.model.startsWith('openkino-cloud/'))return hostedInput(kind,prompt,config,references.map(ref=>{
    if(typeof ref.dataUri!=='string')throw Error('平台模型当前仅支持图片参考');
    return {...ref,dataUri:ref.dataUri};
  }));
  if(typeof prompt!=="string")throw new Error("fal 提示词必须为字符串");
  if (config.provider !== "fal") throw new Error("任务不是 fal 供应商");
  if (!Number.isSafeInteger(config.count)||config.count<1)throw new Error("生成数量必须为正整数");
  const model = resolveFalModel(kind, config, references);
  if (isFalVeoGrokVideo(model)) {
    if (config.parameters && Object.keys(config.parameters).length) throw new Error("此视频适配器不支持额外参数，请使用已列出的模式、时长、分辨率和图片参考。");
    const veo = FAL_VEO_31_MODELS.includes(model);
    const reference = isFalVeoGrokReference(model);
    const preset = FAL_MODELS.find(item => item.id === config.model || (item.aliases as readonly string[]).includes(config.model))!;
    if (config.count !== 1 || !Number.isInteger(config.duration) || !(preset.durations as readonly number[]).includes(config.duration))
      throw new Error(veo ? (reference ? "Veo 参考生视频仅支持 8 秒，每次一段。" : "Veo 时长仅支持 4、6、8 秒，每次一段。") : "Grok 时长必须为 1–15 秒整数，每次一段。");
    if (!(preset.resolutions as readonly string[]).includes(config.resolution) || !falVeoGrokRatios(model, config.mode)!.includes(config.ratio))
      throw new Error(!veo && reference ? "Grok 参考生视频最高 720p，请选择有效分辨率和比例。" : "当前视频端点不支持该分辨率或比例。");
    if (!prompt.trim() || prompt.length > (veo ? 20000 : 4096)) throw new Error("视频提示词为空或超过模型长度上限。");
    if (references.some(ref => ref.kind && ref.kind !== "image")) throw new Error("该视频端点只支持图片，不支持视频或参考音频。");
    references.forEach(ref => assertReferenceDataUri(ref.dataUri, true));
    // Exact fields: each endpoint's official /api URL is recorded in fal-input-schemas.ts.
    const input: Record<string, unknown> = { prompt, duration: veo ? `${config.duration}s` : config.duration, resolution: config.resolution,
      ...(veo ? { generate_audio: true } : { enable_safety_checker: true }) };
    if (reference) input[veo ? "image_urls" : "reference_image_urls"] = references.map(ref => ref.dataUri);
    else if (model.endsWith("first-last-frame-to-video")) {
      const { first, last } = frameReferences(references, config.mode, "Veo 3.1");
      input.first_frame_url = first.dataUri; input.last_frame_url = last!.dataUri;
    } else if (model.endsWith("image-to-video")) input.image_url = frameReferences(references, config.mode).first.dataUri;
    // Grok image-to-video inherits the source aspect ratio; it has no aspect_ratio field.
    if (veo || !model.endsWith("image-to-video")) input.aspect_ratio = config.ratio === "原图" ? "auto" : config.ratio;
    return input;
  }
  if (kind === "audio") {
    if (references.length) throw new Error("音频模型不支持参考素材，请移除引用。");
    if (config.count !== 1) throw new Error("音频每次只能生成一条。");
    if (model === FAL_HEYGEN_VOICE_MODEL) {
      if (!HEYGEN_VOICES.some(voice => voice === config.mode) || !prompt.trim()) throw new Error("请输入配音文字并选择有效音色。");
      return { text: prompt, voice: config.mode, enable_safety_checker: true };
    }
    const lyrics = model === FAL_MUREKA_SONG_MODEL && config.mode === "歌词成曲";
    if (!(model === FAL_MUREKA_SONG_MODEL ? ["歌词成曲", "描述成曲"] : ["纯音乐"]).includes(config.mode))
      throw new Error("Mureka 模式无效。");
    if (!prompt.trim() || prompt.length > (lyrics ? 5000 : 2000)) throw new Error(lyrics ? "歌词需为 1–5000 字。" : "音乐描述需为 1–2000 字。");
    return { model: "mureka-9.5", enable_safety_checker: true, [lyrics ? "lyrics" : "prompt"]: prompt };
  }
  if ([FAL_HEYGEN_VIDEO_MODEL, FAL_HEYGEN_IMAGE_MODEL].includes(model)) {
    if (config.count !== 1 || !Number.isInteger(config.duration) || config.duration < 5 || config.duration > 15 ||
      !["480p", "768p", "1080p", "2k"].includes(config.resolution) ||
      (model === FAL_HEYGEN_VIDEO_MODEL && !["21:9", "16:9", "4:3", "1:1", "3:4", "9:16"].includes(config.ratio)))
      throw new Error("HeyGen 视频需要单条 5–15 秒整数时长及有效分辨率、比例。");
    if (references.some(ref => ref.kind && ref.kind !== "image")) throw new Error("HeyGen 视频只接受首帧图片。");
    references.forEach(ref => assertReferenceDataUri(ref.dataUri));
    return { prompt, duration: Number(config.duration), resolution: config.resolution, prompt_enhancement: "disabled", enable_safety_checker: true,
      ...(model === FAL_HEYGEN_IMAGE_MODEL ? { image_url: references[0].dataUri } : { aspect_ratio: config.ratio }) };
  }
  if (model === FAL_VIDEO_UPSCALE_MODEL) {
    const source = references[0];
    if (source.kind !== "video" || config.count !== 1 || config.mode !== "超分" || config.ratio !== "原图" || config.inpaint)
      throw new Error("视频超分仅支持单个视频、原比例和超分模式。");
    const plan = videoUpscalePlan(source, config.resolution);
    if (Math.abs(config.duration - plan.duration) > 0.1) throw new Error("超分时长必须沿用原视频。");
    return { video_url: source.dataUri, model: "Proteus", upscale_factor: plan.factor, H264_output: true };
  }
  if (isMultimodalReferenceModel(model)) {
    const seedance2 = model === FAL_SEEDANCE_REFERENCE_MODEL;
    const editing=model===FAL_SEEDANCE_25_GLOBAL_REFERENCE_MODEL&&config.mode==="视频编辑";
    if (
      config.count !== 1 ||
      (!editing && (!Number.isInteger(config.duration) || config.duration < 4 ||
        config.duration > (seedance2 ? 15 : 30)))
    )
      throw new Error(
        seedance2
          ? "Seedance 2.0 每次生成 1 段 4–15 秒视频"
          : "Seedance 2.5 每次生成 1 段 4–30 秒视频",
      );
    if (
      !(
        seedance2
          ? ["480p", "720p", "1080p", "4k"]
          : ["480p", "720p", "1080p"]
      ).includes(config.resolution) ||
      !editing && !["auto", "16:9", "9:16", "1:1", "4:3", "3:4", "21:9"].includes(
        config.ratio,
      )
    )
      throw new Error("Seedance 2.5 不支持所选分辨率或比例");
    const images = references.filter(
      (ref) => !ref.kind || ref.kind === "image",
    );
    const videos = references.filter((ref) => ref.kind === "video");
    const audios = references.filter((ref) => ref.kind === "audio");
    if (!editing && !images.length && !videos.length)
      throw new Error("全能参考至少需要一张图片或一段视频");
    if (
      (!editing && (images.length > (seedance2 ? 9 : 30) ||
      videos.length > (seedance2 ? 3 : 10) ||
      audios.length > (seedance2 ? 3 : 10))) ||
      references.length > (seedance2 ? 12 : 50)
    )
      throw new Error(
        seedance2
          ? "Seedance 2.0 最多 9 张图片、3 段视频、3 段音频，共 12 个素材"
          : editing ? "视频编辑最多共 50 个参考素材" : "全能参考最多 30 张图片、10 段视频、10 段音频，共 50 个素材",
      );
    images.forEach((ref) => assertReferenceDataUri(ref.dataUri, true, editing ? Infinity : falImageReferenceMaxBytes(model)));
    for (const ref of [...videos, ...audios]) {
      const source = ref.dataUri;
      if (typeof source !== "string") {
        if (
          source.type !== "fal-local-file" ||
          (ref.kind === "video"
            ? !source.mimeType.startsWith("video/")
            : !source.mimeType.startsWith("audio/"))
        )
          throw new Error("全能参考媒体来源无效");
        continue;
      }
      const prefix =
        ref.kind === "video"
          ? editing ? /^data:video\/[a-zA-Z0-9.+-]+;base64,/ : /^data:video\/(mp4|quicktime);base64,/
          : editing ? /^data:audio\/[a-zA-Z0-9.+-]+;base64,/ : /^data:audio\/(mpeg|wav);base64,/;
      if (
        !prefix.test(source) ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(source.split(",")[1] ?? "")
      )
        throw new Error("全能参考媒体编码无效");
    }
    return {
      prompt,
      ...(!seedance2 ? { task: editing?"editing":"reference" } : {}),
      ...(!editing && supportsFalDraft(config) ? { draft: usesFalDraft(config) } : {}),
      ...(images.length
        ? { image_urls: images.map((ref) => ref.dataUri) }
        : {}),
      ...(videos.length
        ? { video_urls: videos.map((ref) => ref.dataUri) }
        : {}),
      ...(audios.length
        ? { audio_urls: audios.map((ref) => ref.dataUri) }
        : {}),
      resolution: config.resolution,
      duration: editing?"auto":String(config.duration),
      aspect_ratio: editing?"auto":config.ratio,
      generate_audio: true,
      bitrate_mode: "standard",
    };
  }
  if (model === FAL_SEEDANCE_25_IMAGE_MODEL) {
    if (
      config.count !== 1 ||
      !Number.isInteger(config.duration) ||
      config.duration < 4 ||
      config.duration > 30
    )
      throw new Error("Seedance 2.5 每次生成 1 段 4–30 秒视频");
    if (!["480p", "720p", "1080p"].includes(config.resolution))
      throw new Error("Seedance 2.5 不支持所选分辨率");
    if (!["原图", "auto"].includes(config.ratio))
      throw new Error("Seedance 2.5 图生视频比例须跟随原图");
    references.forEach((reference) =>
      assertReferenceDataUri(reference.dataUri, true, falImageReferenceMaxBytes(model)),
    );
    const { first, last } = frameReferences(
      references,
      config.mode,
      "Seedance 2.5",
    );
    return {
      prompt,
      image_url: first.dataUri,
      ...(last ? { end_image_url: last.dataUri } : {}),
      draft: usesFalDraft(config),
      resolution: config.resolution,
      aspect_ratio: "auto",
      duration: String(config.duration),
      generate_audio: true,
      bitrate_mode: "standard",
    };
  }
  if (model === FAL_KLING_O3_REFERENCE_MODEL) {
    if (
      config.count !== 1 ||
      !Number.isInteger(config.duration) ||
      config.duration < 3 ||
      config.duration > 15
    )
      throw new Error("Kling O3 Standard 每次生成 1 段 3–15 秒视频");
    if (
      !["16:9", "9:16", "1:1"].includes(config.ratio) ||
      config.resolution !== "模型默认"
    )
      throw new Error(
        "Kling O3 Standard 仅支持 16:9、9:16、1:1，分辨率由模型决定",
      );
    if (config.mode !== "全能参考")
      throw new Error("Kling O3 参考端点需要全能参考模式");
    if (
      references.some(
        (reference) => reference.role && reference.role !== "reference",
      )
    )
      throw new Error(
        "Kling O3 角色参考只接受普通图片引用，不接受首尾帧或派生连线",
      );
    references.forEach((reference) =>
      assertReferenceDataUri(reference.dataUri, true),
    );
    const mentionList = [...prompt.matchAll(/@Element(\d+)/g)].map(
      (match) => match[1],
    );
    const [identity, ...appearance] = references.map(
      (reference) => reference.dataUri,
    );
    return {
      prompt,
      ...(mentionList.length
        ? {
            elements: [{ frontal_image_url: identity }],
            ...(appearance.length ? { image_urls: appearance } : {}),
          }
        : { image_urls: references.map((reference) => reference.dataUri) }),
      duration: String(config.duration),
      aspect_ratio: config.ratio,
      generate_audio: true,
    };
  }
  if ([FAL_FLUX_2_PRO_MODEL, FAL_FLUX_2_PRO_EDIT_MODEL].includes(model)) {
    if (!["标准", "文生图"].includes(config.mode))
      throw new Error(`${FLUX_2_PRO_LABEL} 当前仅支持标准生成或参考图编辑`);
    if (config.count !== 1)
      throw new Error(`${FLUX_2_PRO_LABEL} 当前每次生成 1 张图片`);
    if (
      references.some(
        (reference) => reference.kind && reference.kind !== "image",
      )
    )
      throw new Error(`${FLUX_2_PRO_LABEL} 仅支持图片参考`);
    const imageSize = explicitImageSize(config);
    references.forEach((reference) =>
      assertReferenceDataUri(reference.dataUri, true),
    );
    return {
      prompt,
      image_size: imageSize??config.resolution,
      output_format: "png",
      enable_safety_checker: true,
      sync_mode: false,
      ...(model === FAL_FLUX_2_PRO_EDIT_MODEL
        ? { image_urls: references.map((reference) => reference.dataUri) }
        : {}),
    };
  }
  const gptFamily = falGptImageFamily(model);
  if (gptFamily) {
    if (!["标准", "文生图"].includes(config.mode))
      throw new Error(`${gptFamily.label} 当前仅支持标准生成或参考图编辑`);
    if (references.some(reference => reference.kind && reference.kind !== "image"))
      throw new Error(`${gptFamily.label} 仅支持图片参考`);
    const imageSize = explicitImageSize(config);
    references.forEach((reference) =>
      assertReferenceDataUri(reference.dataUri, true),
    );
    return {
      prompt,
      image_size: imageSize??config.resolution,
      quality: "high",
      num_images: config.count,
      output_format: "png",
      sync_mode: false,
      ...(model === gptFamily.edit
        ? { image_urls: references.map((reference) => reference.dataUri) }
        : {}),
    };
  }
  if (
    [
      FAL_DEFAULT_VIDEO_MODEL,
      FAL_SEEDANCE_IMAGE_MODEL,
      FAL_SEEDANCE_REFERENCE_MODEL,
    ].includes(model)
  ) {
    if (
      config.count !== 1 ||
      !Number.isInteger(config.duration) ||
      config.duration < 4 ||
      config.duration > 15
    )
      throw new Error("Seedance 2.0 每次生成 1 段 4–15 秒视频");
    if (!["480p", "720p", "1080p", "4k"].includes(config.resolution))
      throw new Error("Seedance 2.0 不支持所选分辨率");
    if (
      !["auto", "21:9", "16:9", "4:3", "1:1", "3:4", "9:16"].includes(
        config.ratio,
      )
    )
      throw new Error("Seedance 2.0 不支持所选比例");
    references.forEach((reference) =>
      assertReferenceDataUri(reference.dataUri, true),
    );
    const input: Record<string, unknown> = {
      prompt,
      resolution: config.resolution,
      aspect_ratio: config.ratio,
      duration: String(config.duration),
      generate_audio: true,
    };
    if (model === FAL_SEEDANCE_REFERENCE_MODEL)
      input.image_urls = references.map((reference) => reference.dataUri);
    else if (model === FAL_SEEDANCE_IMAGE_MODEL) {
      const { first, last } = frameReferences(references, config.mode);
      input.image_url = first.dataUri;
      if (last) input.end_image_url = last.dataUri;
    }
    return input;
  }
  if (kind === "image" && config.model === FAL_IMAGE_MODEL) {
    if (references.length)
      throw new Error(`${FLUX_1_SCHNELL_LABEL} 是文生图模型，不支持参考图片或局部编辑`);
    if (!["标准", "文生图"].includes(config.mode))
      throw new Error("此 fal 图片适配器只支持标准文生图");
    const sizes: Record<string, string> = {
      "1:1": "square_hd",
      "4:3": "landscape_4_3",
      "3:4": "portrait_4_3",
      "16:9": "landscape_16_9",
      "9:16": "portrait_16_9",
    };
    return {
      prompt,
      image_size: config.resolution==="1K"&&sizes[config.ratio]?sizes[config.ratio]:explicitImageSize({...config,model:FAL_FLUX_2_PRO_MODEL})??config.resolution,
      num_images: config.count,
      output_format: "png",
      enable_safety_checker: true,
      sync_mode: false,
    };
  }
  if (kind === "video" && config.model === FAL_VIDEO_MODEL) {
    if (!["首帧", "标准"].includes(config.mode))
      throw new Error("此 fal 视频适配器只支持单张首帧图生视频");
    if (config.count !== 1 || ![5, 10].includes(config.duration))
      throw new Error("Kling 2.1 Standard 每次生成 1 段 5 秒或 10 秒视频");
    if (config.ratio !== "原图" || config.resolution !== "模型默认")
      throw new Error(
        "此 fal 视频端点不支持指定比例或分辨率，请使用原图／模型默认",
      );
    if (
      references.length !== 1 ||
      references[0].role === "last-frame" ||
      references[0].role === "derived"
    )
      throw new Error("Kling 2.1 Standard 需要且仅支持一张首帧参考图片");
    const dataUri = references[0].dataUri;
    // These endpoint docs explicitly accept base64 data URIs for file inputs.
    // Native caller reads only project-owned image assets; no arbitrary URLs.
    assertReferenceDataUri(dataUri);
    return {
      prompt,
      image_url: dataUri,
      duration: String(config.duration),
    };
  }
  throw new Error("此模型尚未接入经过验证的输入协议；不会提交或扣费");
}
