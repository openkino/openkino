import type { GenerationConfig } from "../ipc/types";
import type { FalReference } from "../models/fal-models";

export const XAI_VIDEO_MODEL = "xai/grok-imagine-video-1.5";
export const XAI_IMAGE_MODEL = "xai/grok-imagine-image-2.0";
export const DIRECT_MEDIA_MODELS = [
  { id: XAI_IMAGE_MODEL, provider: "xai", label: "Grok Imagine Image 2.0 · xAI", kind: "image", aliases: [], ratios: ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "2:1", "1:2", "19.5:9", "9:19.5", "20:9", "9:20", "21:9", "5:2", "auto"], resolutions: ["1k", "2k"], durations: [0], counts: [1, 2, 3, 4], modes: ["标准"], references: "images" },
  ...[XAI_VIDEO_MODEL, "xai/grok-imagine-video-1.5-lite"].map(id => ({ id, provider: "xai" as const, label: `Grok Imagine Video 1.5${id.endsWith("lite") ? " Lite" : ""} · xAI`, kind: "video" as const, aliases: [], ratios: ["16:9", "9:16", "1:1", "4:3", "3:4", "3:2", "2:3", "21:9", "5:2"], resolutions: ["480p", "720p", "1080p"], durations: Array.from({ length: 15 }, (_, i) => i + 1), counts: [1, 2, 3, 4], modes: id.endsWith("lite") ? ["标准", "首帧"] : ["标准", "首帧", "首尾帧", "参考生视频"], references: "images" as const })),
] as const;

/** Controls contain reference indexes, never arbitrary local paths or remote URLs. */
export function validDirectParameters(provider: unknown, model: unknown, value: unknown): boolean {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const p = value as Record<string, unknown>;
  const xai = provider === "xai" && model === XAI_VIDEO_MODEL;
  const video = xai || provider === "xai" && model === "xai/grok-imagine-video-1.5-lite";
  if (!video || Object.keys(p).some(k => !["generate_audio", ...(xai ? ["reference_audios", "keyframes"] : [])].includes(k))) return false;
  if (p.generate_audio !== undefined && typeof p.generate_audio !== "boolean") return false;
  if (p.reference_audios !== undefined && (!Array.isArray(p.reference_audios) || p.reference_audios.length > 3 || p.reference_audios.some(v => !v || typeof v !== "object" || Object.keys(v).some(k => k !== "voice_id") || typeof v.voice_id !== "string" || !v.voice_id.trim()))) return false;
  if (p.keyframes !== undefined && (!Array.isArray(p.keyframes) || p.keyframes.length > 4 || p.keyframes.some(v => !v || typeof v !== "object" || Object.keys(v).some(k => !["reference_index", "timestamp_s"].includes(k)) || !Number.isInteger(v.reference_index) || v.reference_index < 0 || !Number.isFinite(v.timestamp_s) || v.timestamp_s <= 0))) return false;
  return true;
}
function imagesOnly(refs: readonly FalReference[]) {
  if (refs.some(r => r.kind && r.kind !== "image" || typeof r.dataUri !== "string" || !r.dataUri.startsWith("data:image/"))) throw new Error("此直连模型需要图片参考；音频参考请使用预设 voice_id。");
  if (refs.filter(r => r.role === "first-frame").length > 1 || refs.filter(r => r.role === "last-frame").length > 1) throw new Error("首帧和尾帧各只能有一张图片。");
}

/** https://docs.x.ai/developers/model-capabilities/video/generation
 * https://docs.x.ai/developers/model-capabilities/video/reference-to-video
 * https://docs.x.ai/developers/model-capabilities/images/multi-image-editing */
export function buildXaiInput(kind: string, prompt: string, config: GenerationConfig, refs: readonly FalReference[]): Record<string, unknown> {
  const preset = DIRECT_MEDIA_MODELS.find(p => p.provider === "xai" && p.id === config.model && p.kind === kind);
  if (!preset) throw new Error("不支持的 xAI 模型或输出类型");
  // Keep direct xAI submissions on the same prompt admission boundary as the
  // hosted/Fal adapters.  The transport intentionally accepts a wire-shaped
  // object, so this check belongs in the shared compiler rather than relying
  // on the provider to reject an empty prompt after a paid submission.
  if (typeof prompt !== "string" || !prompt.trim()) throw new Error("提示词不能为空");
  imagesOnly(refs);
  const input: Record<string, unknown> = { prompt, aspect_ratio: config.ratio, resolution: config.resolution };
  if (kind === "image") {
    if (refs.length > 5) throw new Error("xAI 图片编辑最多使用 5 张图片");
    input.n = config.count;
    input.response_format = "b64_json";
    if (refs.length === 1) input.image = { url: refs[0].dataUri, type: "image_url" };
    else if (refs.length) input.images = refs.map(r => ({ url: r.dataUri, type: "image_url" }));
    return input;
  }
  if (config.parameters !== undefined && !validDirectParameters(config.provider, config.model, config.parameters)) throw new Error("无效 xAI 视频参数");
  const p = config.parameters ?? {};
  const frames = (p.keyframes ?? []) as { reference_index: number; timestamp_s: number }[];
  if (frames.some(f => !refs[f.reference_index] || f.timestamp_s >= config.duration)) throw new Error("关键帧需引用现有图片，时间须在视频内部");
  if (new Set(frames.map(f => Math.round(f.timestamp_s * 3))).size !== frames.length) throw new Error("关键帧时间不能落在同一 1/3 秒位置");
  const first = refs.find(r => r.role === "first-frame") ?? (config.mode !== "参考生视频" && refs.length === 1 && !frames.length && refs[0].role !== "last-frame" ? refs[0] : undefined);
  const last = refs.find(r => r.role === "last-frame");
  const references = refs.filter((r, i) => r !== first && r !== last && !frames.some(f => f.reference_index === i));
  // Task C deliberately exposes at most seven reference images.
  if (references.length > 7) throw new Error("本次 xAI 接入最多使用 7 张参考图");
  const guided = references.length > 0 || Boolean(last) || frames.length > 0 || ((p.reference_audios as unknown[] | undefined)?.length ?? 0) > 0;
  if (guided && config.model.endsWith("lite")) throw new Error("Grok Video Lite 不支持参考生视频、尾帧或关键帧");
  if (guided && config.resolution === "1080p") throw new Error("xAI 参考生视频最高支持 720p");
  if (first) input.image = { url: first.dataUri };
  if (last) input.last_frame = { url: last.dataUri };
  if (references.length) input.reference_images = references.map(r => ({ url: r.dataUri }));
  if (frames.length) input.keyframes = frames.map(f => ({ image: { url: refs[f.reference_index].dataUri }, timestamp_s: f.timestamp_s }));
  if (p.reference_audios !== undefined) input.reference_audios = p.reference_audios;
  input.duration = config.duration;
  input.generate_audio = p.generate_audio ?? true;
  return input;
}
