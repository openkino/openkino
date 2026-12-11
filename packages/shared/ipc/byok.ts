export type ByokServiceId = "openkino" | "fal" | "openrouter" | "openai-compatible";
export type AgentModelRoute = "platform" | ByokServiceId;
export type ByokAuthScheme = "bearer" | "key";
export type ByokCapability = "chat" | "image" | "video" | "audio";

export interface ByokServiceDefinition {
  readonly id: ByokServiceId;
  readonly label: string;
  readonly featured: boolean;
  readonly defaultBaseUrl: string;
  readonly allowedHosts: readonly string[];
  readonly authScheme: ByokAuthScheme;
  readonly getKeyUrl?: string;
  readonly envVar: string;
  readonly supportsCustomModel: boolean;
  readonly capabilities: readonly ByokCapability[];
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
  readonly defaultImageModels?: readonly {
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
  readonly defaultVideoModels?: readonly {
    id: string;
    name: string;
    vendor?: string;
    specEn?: string;
    specZh?: string;
    defaultDuration: number;
    maxDuration: number;
    creditsPerSecond: number;
    listUsdPerSecond?: number;
    officialUsdPerSecond?: number | null;
    officialNoteEn?: string;
    officialNoteZh?: string;
    officialDiscountRatio?: number;
  }[];
  readonly defaultAudioModels?: readonly {
    id: string;
    name: string;
    vendor?: string;
    specEn?: string;
    specZh?: string;
    creditsPerTrack: number;
    listUsdPerTrack?: number;
    officialUsdPerTrack?: number | null;
    officialNoteEn?: string;
    officialNoteZh?: string;
    officialDiscountRatio?: number;
  }[];
  readonly defaultImageModel?: string;
  readonly defaultVideoModel?: string;
  readonly noteEn?: string;
  readonly noteZh?: string;
}

export const BYOK_SERVICE_IDS: readonly ByokServiceId[] = [
  "openkino",
  "fal",
  "openrouter",
  "openai-compatible",
] as const;

export const BYOK_SERVICES: readonly ByokServiceDefinition[] = [
  {
    id: "openkino",
    label: "OpenKino Cloud",
    featured: true,
    defaultBaseUrl: "https://desktop.openkino.app/v1",
    allowedHosts: ["desktop.openkino.app"],
    authScheme: "bearer",
    envVar: "OPENKINO_API_KEY",
    supportsCustomModel: true,
    capabilities: ["chat", "image", "video", "audio"],
    defaultChatModels: [
      // Anthropic (3) — anchored to official Anthropic direct API pricing
      { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", vendor: "Anthropic", contextWindow: 1000000, maxOutputTokens: 32000, inputUsdPerMillion: 1.9, outputUsdPerMillion: 9.5, cacheReadUsdPerMillion: 0.19, officialInputUsdPerMillion: 2.0, officialOutputUsdPerMillion: 10.0, officialCacheReadUsdPerMillion: 0.2, officialDiscountRatio: 0.95 },
      { id: "claude-opus-5-5", name: "Claude Opus 5.5", vendor: "Anthropic", contextWindow: 1000000, maxOutputTokens: 128000, inputUsdPerMillion: 3.8, outputUsdPerMillion: 19.0, cacheReadUsdPerMillion: 0.38, officialInputUsdPerMillion: 4.0, officialOutputUsdPerMillion: 20.0, officialCacheReadUsdPerMillion: 0.2, officialDiscountRatio: 0.95 },
      { id: "claude-haiku-5-5", name: "Claude Haiku 5.5", vendor: "Anthropic", contextWindow: 200000, maxOutputTokens: 16000, inputUsdPerMillion: 0.095, outputUsdPerMillion: 0.475, cacheReadUsdPerMillion: 0.0095, officialInputUsdPerMillion: 0.1, officialOutputUsdPerMillion: 0.5, officialCacheReadUsdPerMillion: 0.01, officialDiscountRatio: 0.95 },
      // OpenAI (5) — anchored to official OpenAI direct API pricing
      { id: "gpt-6.2-sol", name: "GPT-6.2 Sol", vendor: "OpenAI", contextWindow: 272000, maxOutputTokens: 32000, inputUsdPerMillion: 1.6, outputUsdPerMillion: 8.0, cacheReadUsdPerMillion: 0.16, officialInputUsdPerMillion: 2.0, officialOutputUsdPerMillion: 10.0, officialCacheReadUsdPerMillion: 0.1, officialDiscountRatio: 0.8 },
      { id: "gpt-6.2-astra", name: "GPT-6.2 Astra", vendor: "OpenAI", contextWindow: 272000, maxOutputTokens: 32000, inputUsdPerMillion: 6.4, outputUsdPerMillion: 32.0, cacheReadUsdPerMillion: 0.64, officialInputUsdPerMillion: 8.0, officialOutputUsdPerMillion: 40.0, officialCacheReadUsdPerMillion: 0.4, officialDiscountRatio: 0.8 },
      { id: "gpt-6.1-terra", name: "GPT-6.1 Terra", vendor: "OpenAI", contextWindow: 272000, maxOutputTokens: 12800, inputUsdPerMillion: 0.8, outputUsdPerMillion: 4.0, cacheReadUsdPerMillion: 0.08, officialInputUsdPerMillion: 1.0, officialOutputUsdPerMillion: 5.0, officialCacheReadUsdPerMillion: 0.05, officialDiscountRatio: 0.8 },
      { id: "gpt-6-luna", name: "GPT-6 Luna", vendor: "OpenAI", contextWindow: 272000, maxOutputTokens: 16000, inputUsdPerMillion: 0.08, outputUsdPerMillion: 0.4, cacheReadUsdPerMillion: 0.008, officialInputUsdPerMillion: 0.1, officialOutputUsdPerMillion: 0.5, officialCacheReadUsdPerMillion: 0.01, officialDiscountRatio: 0.8 },
      { id: "gpt-5.3-codex", name: "GPT-5.3 Codex", vendor: "OpenAI", contextWindow: 272000, maxOutputTokens: 32000, inputUsdPerMillion: 1.4, outputUsdPerMillion: 11.2, cacheReadUsdPerMillion: 0.14, officialInputUsdPerMillion: 1.75, officialOutputUsdPerMillion: 14.0, officialCacheReadUsdPerMillion: 0.175, officialDiscountRatio: 0.8 },
      // Google Gemini (3) — anchored to official Google AI direct API pricing
      { id: "gemini-4-carbon", name: "Gemini 4 Carbon", vendor: "Google", contextWindow: 1000000, maxOutputTokens: 65536, inputUsdPerMillion: 3.2, outputUsdPerMillion: 16.0, cacheReadUsdPerMillion: 0.32, officialInputUsdPerMillion: 4.0, officialOutputUsdPerMillion: 20.0, officialCacheReadUsdPerMillion: 0.2, officialDiscountRatio: 0.8 },
      { id: "gemini-4-hydrogen", name: "Gemini 4 Hydrogen", vendor: "Google", contextWindow: 1000000, maxOutputTokens: 65536, inputUsdPerMillion: 1.2, outputUsdPerMillion: 6.0, cacheReadUsdPerMillion: 0.12, officialInputUsdPerMillion: 1.5, officialOutputUsdPerMillion: 7.5, officialCacheReadUsdPerMillion: 0.075, officialDiscountRatio: 0.8 },
      { id: "gemini-3.8-flash", name: "Gemini 3.8 Flash", vendor: "Google", contextWindow: 1000000, maxOutputTokens: 65536, inputUsdPerMillion: 0.6, outputUsdPerMillion: 3.0, cacheReadUsdPerMillion: 0.06, officialInputUsdPerMillion: 0.75, officialOutputUsdPerMillion: 3.75, officialCacheReadUsdPerMillion: 0.075, officialDiscountRatio: 0.8 },
      // DeepSeek (2) — anchored to official DeepSeek off-peak direct API pricing
      { id: "deepseek-v4.1-flash", name: "DeepSeek V4.1 Flash", vendor: "DeepSeek", contextWindow: 1000000, maxOutputTokens: 32000, inputUsdPerMillion: 0.1143, outputUsdPerMillion: 0.4571, cacheReadUsdPerMillion: 0.0226, officialInputUsdPerMillion: 0.15, officialOutputUsdPerMillion: 0.6, officialCacheReadUsdPerMillion: 0.003, officialDiscountRatio: 0.76 },
      { id: "deepseek-v4-pro", name: "DeepSeek V4 Pro", vendor: "DeepSeek", contextWindow: 128000, maxOutputTokens: 32000, inputUsdPerMillion: 0.5143, outputUsdPerMillion: 1.5429, cacheReadUsdPerMillion: 0.0514, officialInputUsdPerMillion: 0.66, officialOutputUsdPerMillion: 1.98, officialCacheReadUsdPerMillion: 0.022, officialDiscountRatio: 0.78 },
      // Alibaba Qwen (2) — anchored to official Alibaba Cloud DashScope pricing
      { id: "qwen4-max", name: "Qwen 4 Max", vendor: "Alibaba", contextWindow: 256000, maxOutputTokens: 32000, inputUsdPerMillion: 1.4286, outputUsdPerMillion: 4.2857, cacheReadUsdPerMillion: 0.1429, officialInputUsdPerMillion: 1.5, officialOutputUsdPerMillion: 4.5, officialCacheReadUsdPerMillion: 0.075, officialDiscountRatio: 0.95 },
      { id: "qwen3.8-flash", name: "Qwen 3.8 Flash", vendor: "Alibaba", contextWindow: 1000000, maxOutputTokens: 32000, inputUsdPerMillion: 0.0914, outputUsdPerMillion: 0.3086, cacheReadUsdPerMillion: 0.0091, officialInputUsdPerMillion: 0.113, officialOutputUsdPerMillion: 0.382, officialCacheReadUsdPerMillion: 0.0113, officialDiscountRatio: 0.81 },
      // xAI Grok (1) — anchored to official xAI direct API pricing
      { id: "grok-4.7", name: "Grok 4.7", vendor: "xAI", contextWindow: 256000, maxOutputTokens: 32000, inputUsdPerMillion: 1.9, outputUsdPerMillion: 5.7, cacheReadUsdPerMillion: 0.19, officialInputUsdPerMillion: 2.0, officialOutputUsdPerMillion: 6.0, officialCacheReadUsdPerMillion: 0.5, officialDiscountRatio: 0.95 },
      // Moonshot Kimi (2) — anchored to official Moonshot direct API pricing
      { id: "kimi-k3", name: "Kimi K3", vendor: "Moonshot", contextWindow: 256000, maxOutputTokens: 32000, inputUsdPerMillion: 2.4, outputUsdPerMillion: 12.0, cacheReadUsdPerMillion: 0.24, officialInputUsdPerMillion: 3.0, officialOutputUsdPerMillion: 15.0, officialCacheReadUsdPerMillion: 0.3, officialDiscountRatio: 0.8 },
      { id: "kimi-k2.7-code", name: "Kimi K2.7 Code", vendor: "Moonshot", contextWindow: 256000, maxOutputTokens: 32000, inputUsdPerMillion: 0.76, outputUsdPerMillion: 3.2, cacheReadUsdPerMillion: 0.076, officialInputUsdPerMillion: 0.95, officialOutputUsdPerMillion: 4.0, officialCacheReadUsdPerMillion: 0.19, officialDiscountRatio: 0.8 },
      // Zhipu GLM (1) — anchored to official Zhipu direct API pricing
      { id: "glm-5.3", name: "GLM 5.3", vendor: "Zhipu AI", contextWindow: 200000, maxOutputTokens: 32000, inputUsdPerMillion: 1.12, outputUsdPerMillion: 3.52, cacheReadUsdPerMillion: 0.112, officialInputUsdPerMillion: 1.4, officialOutputUsdPerMillion: 4.4, officialCacheReadUsdPerMillion: 0.26, officialDiscountRatio: 0.8 },
      // MiniMax (1) — anchored to official MiniMax direct API pricing
      { id: "minimax-m4", name: "MiniMax M4", vendor: "MiniMax", contextWindow: 256000, maxOutputTokens: 32000, inputUsdPerMillion: 0.64, outputUsdPerMillion: 2.48, cacheReadUsdPerMillion: 0.064, officialInputUsdPerMillion: 0.8, officialOutputUsdPerMillion: 3.1, officialCacheReadUsdPerMillion: 0.05, officialDiscountRatio: 0.8 },
    ],
    defaultImageModels: [
      { id: "openkino/nano-banana-3", name: "Nano Banana 3", vendor: "Google", specEn: "1K–8K · 14 refs", specZh: "1K–8K · 最多 14 图参考", creditsPerImage: 8, listUsdPerImage: 0.08, officialUsdPerImage: 0.0504, officialNoteEn: "Google 2K $0.0504 · 4K $0.113", officialNoteZh: "Google 2K $0.0504 · 4K $0.113", officialDiscountRatio: 1 },
      { id: "openkino/seedream-5.5", name: "Seedream 5.5", vendor: "ByteDance", specEn: "1K–4K · 10 refs", specZh: "1K–4K · 最多 10 图参考", creditsPerImage: 2, listUsdPerImage: 0.016, officialUsdPerImage: 0.02, officialDiscountRatio: 0.8 },
      { id: "openkino/gpt-image-2.6-flare", name: "GPT Image 2.6 Flare", vendor: "OpenAI", specEn: "1K–4K · 16 refs", specZh: "1K–4K · 最多 16 图参考", creditsPerImage: 8, listUsdPerImage: 0.08, officialUsdPerImage: null, officialNoteEn: "Token-billed direct", officialNoteZh: "官方按 Token 计费", officialDiscountRatio: 1 },
      { id: "openkino/gpt-image-2.6-sunburst", name: "GPT Image 2.6 Sunburst", vendor: "OpenAI", specEn: "1K–4K · 16 refs", specZh: "1K–4K · 最多 16 图参考", creditsPerImage: 8, listUsdPerImage: 0.08, officialUsdPerImage: null, officialNoteEn: "Token-billed direct", officialNoteZh: "官方按 Token 计费", officialDiscountRatio: 1 },
      { id: "openkino/gpt-image-2", name: "GPT Image 2", vendor: "OpenAI", specEn: "1K–4K · 16 refs", specZh: "1K–4K · 最多 16 图参考", creditsPerImage: 8, listUsdPerImage: 0.08, officialUsdPerImage: null, officialNoteEn: "Token-billed direct", officialNoteZh: "官方按 Token 计费", officialDiscountRatio: 1 },
      { id: "openkino/flux-3", name: "FLUX 3 Image", vendor: "Black Forest Labs", specEn: "768sq–4K · 10 refs", specZh: "768sq–4K · 最多 10 图参考", creditsPerImage: 4, listUsdPerImage: 0.041, officialUsdPerImage: 0.048, officialNoteEn: "BFL 1K $0.048 · 2K $0.10", officialNoteZh: "BFL 1K $0.048 · 2K $0.10", officialDiscountRatio: 0.85 },
      { id: "openkino/kling-image-4", name: "Kling Image 4.0", vendor: "Kuaishou", specEn: "2K / 4K / 8K", specZh: "2K / 4K / 8K", creditsPerImage: 6, listUsdPerImage: 0.0571, officialUsdPerImage: 0.063, officialNoteEn: "Kling 2K $0.063 · 4K $0.094", officialNoteZh: "可灵 2K $0.063 · 4K $0.094", officialDiscountRatio: 0.91 },
      { id: "openkino/muse-image", name: "Muse Image", vendor: "Muse", specEn: "~2.5MP WebP", specZh: "~2.5MP 概念图", creditsPerImage: 1, listUsdPerImage: 0.0048, officialUsdPerImage: null, officialNoteEn: "No direct API", officialNoteZh: "无官方直连 API", officialDiscountRatio: 1 },
    ],
    defaultVideoModels: [
      { id: "openkino/magi-2", name: "MAGI-2", vendor: "Sand AI", specEn: "1080p · 4–30s + Audio", specZh: "1080p · 4–30s 原生有声", defaultDuration: 5, maxDuration: 30, creditsPerSecond: 8, listUsdPerSecond: 0.08, officialUsdPerSecond: 0.08, officialDiscountRatio: 1 },
      { id: "openkino/seedance-2.5", name: "Seedance 2.5", vendor: "ByteDance", specEn: "480p / 720p / 1080p / 4K", specZh: "480p / 720p / 1080p / 4K", defaultDuration: 5, maxDuration: 30, creditsPerSecond: 6, listUsdPerSecond: 0.0576, officialUsdPerSecond: 0.1, officialNoteEn: "BytePlus 480p $0.10 · 720p ~$0.23", officialNoteZh: "BytePlus 480p $0.10 · 720p 约 $0.23", officialDiscountRatio: 0.58 },
      { id: "openkino/seedance-2.5-flash", name: "Seedance 2.5 Flash", vendor: "ByteDance", specEn: "480p / 720p Fast", specZh: "480p / 720p 高速", defaultDuration: 5, maxDuration: 30, creditsPerSecond: 4, listUsdPerSecond: 0.0384, officialUsdPerSecond: 0.07, officialNoteEn: "BytePlus 480p $0.07 · 720p ~$0.15", officialNoteZh: "BytePlus 480p $0.07 · 720p 约 $0.15", officialDiscountRatio: 0.55 },
      { id: "openkino/kling-4.0", name: "Kling 4.0", vendor: "Kuaishou", specEn: "720p / 1080p · 3–30s", specZh: "720p / 1080p · 3–30s", defaultDuration: 5, maxDuration: 30, creditsPerSecond: 9, listUsdPerSecond: 0.084, officialUsdPerSecond: 0.126, officialNoteEn: "Kling 720p $0.126 · 1080p ~$0.189", officialNoteZh: "可灵 720p $0.126 · 1080p 约 $0.189", officialDiscountRatio: 0.67 },
      { id: "openkino/kling-4.0-flash", name: "Kling 4.0 Flash", vendor: "Kuaishou", specEn: "720p · 3–20s", specZh: "720p · 3–20s", defaultDuration: 5, maxDuration: 20, creditsPerSecond: 6, listUsdPerSecond: 0.0571, officialUsdPerSecond: 0.0756, officialDiscountRatio: 0.76 },
      { id: "openkino/happywan", name: "HappyWan", vendor: "Alibaba", specEn: "480P–1080P · 2–45s + Audio", specZh: "480P–1080P · 2–45s 原生有声", defaultDuration: 5, maxDuration: 45, creditsPerSecond: 5, listUsdPerSecond: 0.0429, officialUsdPerSecond: 0.0825, officialNoteEn: "Alibaba Cloud 720P $0.0825", officialNoteZh: "阿里云官方 720P $0.0825", officialDiscountRatio: 0.52 },
      { id: "openkino/vidu-q3-pro", name: "Vidu Q3 Pro", vendor: "Shengshu", specEn: "540p–1080p · 1–16s", specZh: "540p–1080p · 1–16s", defaultDuration: 5, maxDuration: 16, creditsPerSecond: 6, listUsdPerSecond: 0.056, officialUsdPerSecond: 0.1, officialNoteEn: "Vidu 720p $0.10 · 1080p $0.12", officialNoteZh: "Vidu 720p $0.10 · 1080p $0.12", officialDiscountRatio: 0.56 },
      { id: "openkino/muse-video", name: "Muse Video", vendor: "Muse", specEn: "720p · 2–10s + Audio", specZh: "720p · 2–10s 原生有声", defaultDuration: 10, maxDuration: 10, creditsPerSecond: 1, listUsdPerSecond: 0.012, officialUsdPerSecond: null, officialNoteEn: "No direct API", officialNoteZh: "无官方直连 API", officialDiscountRatio: 1 },
    ],
    defaultAudioModels: [
      { id: "openkino/suno", name: "Suno Music", vendor: "Suno", specEn: "Standard / Custom song (v6)", specZh: "标准 / 自定义歌词（v6）", creditsPerTrack: 6, listUsdPerTrack: 0.0625, officialUsdPerTrack: null, officialNoteEn: "No direct API", officialNoteZh: "无官方直连 API", officialDiscountRatio: 1 },
    ],
    defaultImageModel: "openkino/nano-banana-3",
    defaultVideoModel: "openkino/magi-2",
    noteEn: "Sign in once with Google OAuth to use all 20 LLMs, 8 image, 8 video & Suno music models directly in OpenKino Desktop — no API key required.",
    noteZh: "使用 Google 授权登录 OpenKino 账号，即可免 Key 直接在桌面端使用全部 20 款大模型、8 款图模型、8 款视频模型与 Suno 音乐模型。",
  },
  {
    id: "fal",
    label: "fal.ai",
    featured: true,
    defaultBaseUrl: "https://fal.run/openrouter/router/openai/v1",
    allowedHosts: ["fal.run", "queue.fal.run", "api.fal.ai", "rest.alpha.fal.ai"],
    authScheme: "key",
    getKeyUrl: "https://fal.ai/dashboard/keys",
    envVar: "FAL_KEY",
    supportsCustomModel: true,
    capabilities: ["chat", "image", "video", "audio"],
    defaultChatModels: [
      { id: "anthropic/claude-sonnet-4.5", name: "Claude Sonnet 4.5", contextWindow: 200000, maxOutputTokens: 16384 },
      { id: "openai/gpt-4o", name: "GPT-4o", contextWindow: 128000, maxOutputTokens: 16384 },
      { id: "google/gemini-2.5-pro", name: "Gemini 2.5 Pro", contextWindow: 1000000, maxOutputTokens: 65536 },
      { id: "deepseek/deepseek-chat", name: "DeepSeek Chat", contextWindow: 128000, maxOutputTokens: 8192 },
    ],
    defaultImageModel: "fal-ai/flux/schnell",
    defaultVideoModel: "fal-ai/kling-video/v2.1/master/text-to-video",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    featured: true,
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    allowedHosts: ["openrouter.ai"],
    authScheme: "bearer",
    getKeyUrl: "https://openrouter.ai/settings/keys",
    envVar: "OPENROUTER_API_KEY",
    supportsCustomModel: true,
    capabilities: ["chat", "image", "video"],
    defaultChatModels: [
      { id: "anthropic/claude-sonnet-4.5", name: "Claude Sonnet 4.5", contextWindow: 200000, maxOutputTokens: 16384 },
      { id: "openai/gpt-4o", name: "GPT-4o", contextWindow: 128000, maxOutputTokens: 16384 },
      { id: "google/gemini-2.5-pro", name: "Gemini 2.5 Pro", contextWindow: 1000000, maxOutputTokens: 65536 },
      { id: "deepseek/deepseek-chat", name: "DeepSeek Chat", contextWindow: 128000, maxOutputTokens: 8192 },
    ],
    defaultImageModel: "openrouter/openai/gpt-image-1",
    noteEn: "Local audio/video reference uploads require OpenKino Cloud or fal.ai.",
    noteZh: "本地音视频参考素材请使用 OpenKino 云端账号或 fal.ai。",
  },
  {
    id: "openai-compatible",
    label: "Custom OpenAI-compatible",
    featured: false,
    defaultBaseUrl: "",
    allowedHosts: [],
    authScheme: "bearer",
    getKeyUrl: "",
    envVar: "OPENKINO_CUSTOM_API_KEY",
    supportsCustomModel: true,
    capabilities: ["chat", "image", "video"],
    defaultChatModels: [
      { id: "gpt-4o", name: "Default model", contextWindow: 128000, maxOutputTokens: 8192 },
    ],
  },
] as const;

const BYOK_SERVICE_MAP: Readonly<Record<ByokServiceId, ByokServiceDefinition>> = Object.fromEntries(
  BYOK_SERVICES.map(service => [service.id, service]),
) as Record<ByokServiceId, ByokServiceDefinition>;

const CUSTOM_BASE_URL_SUFFIXES = [
  "/chat/completions",
  "/images/generations",
  "/videos/generations",
  "/models",
] as const;

export function byokService(id: ByokServiceId): ByokServiceDefinition {
  const found = BYOK_SERVICE_MAP[id];
  if (!found) {
    throw new Error(`Unknown BYOK service: ${String(id)}`);
  }
  return found;
}

export function isByokServiceId(value: unknown): value is ByokServiceId {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(BYOK_SERVICE_MAP, value);
}

export function normalizeCustomBaseUrl(raw: string): string {
  let normalized = raw.trim().replace(/\/+$/, "");
  if (!normalized) return "";
  const lower = normalized.toLowerCase();
  for (const suffix of CUSTOM_BASE_URL_SUFFIXES) {
    if (lower.endsWith(suffix)) {
      normalized = normalized.slice(0, -suffix.length).replace(/\/+$/, "");
      break;
    }
  }
  return normalized;
}

function stripBracketsAndZone(ip: string): string {
  let value = ip.trim().toLowerCase();
  if (value.startsWith("[") && value.endsWith("]")) {
    value = value.slice(1, -1);
  }
  const zoneIndex = value.indexOf("%");
  if (zoneIndex !== -1) {
    value = value.slice(0, zoneIndex);
  }
  return value;
}

function parseIpv4(raw: string): readonly [number, number, number, number] | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(raw);
  if (!match) return null;
  const octets = [
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
    Number(match[4]),
  ] as const;
  for (const octet of octets) {
    if (!Number.isInteger(octet) || octet < 0 || octet > 255) return null;
  }
  return octets;
}

function isPrivateOrReservedIpv4(a: number, b: number, c: number, _d: number): boolean {
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 (TEST-NET-2)
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 (TEST-NET-3)
  if (a >= 224) return true; // 224.0.0.0/4 multicast & 240.0.0.0/4 reserved/broadcast
  return false;
}

function parseIpv6(raw: string): readonly number[] | null {
  if (!raw.includes(":")) return null;
  let working = raw;
  let embeddedIpv4Words: [number, number] | null = null;
  const lastColon = working.lastIndexOf(":");
  const tail = working.slice(lastColon + 1);
  if (tail.includes(".")) {
    const ipv4 = parseIpv4(tail);
    if (!ipv4) return null;
    embeddedIpv4Words = [(ipv4[0] << 8) | ipv4[1], (ipv4[2] << 8) | ipv4[3]];
    working = working.slice(0, lastColon);
    if (working.endsWith(":")) {
      // Preserve trailing `::` compression marker (e.g. `::127.0.0.1` -> `::`)
      working = `${working}:`;
    }
  }

  const targetGroups = embeddedIpv4Words ? 6 : 8;
  const doubleColonParts = working.split("::");
  if (doubleColonParts.length > 2) return null;

  const parseSegmentList = (segment: string): number[] | null => {
    if (!segment) return [];
    const parts = segment.split(":");
    const result: number[] = [];
    for (const part of parts) {
      if (!/^[0-9a-f]{1,4}$/i.test(part)) return null;
      result.push(Number.parseInt(part, 16));
    }
    return result;
  };

  let groups: number[];
  if (doubleColonParts.length === 2) {
    const left = parseSegmentList(doubleColonParts[0]);
    const right = parseSegmentList(doubleColonParts[1]);
    if (!left || !right) return null;
    const missing = targetGroups - (left.length + right.length);
    if (missing < 1) return null;
    groups = [...left, ...Array<number>(missing).fill(0), ...right];
  } else {
    const parsed = parseSegmentList(working);
    if (!parsed || parsed.length !== targetGroups) return null;
    groups = parsed;
  }

  if (embeddedIpv4Words) {
    groups.push(embeddedIpv4Words[0], embeddedIpv4Words[1]);
  }
  return groups.length === 8 ? groups : null;
}

function isPrivateOrReservedIpv6(groups: readonly number[]): boolean {
  const allZeroPrefix5 =
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0;

  // :: (unspecified) and ::1 (loopback)
  if (allZeroPrefix5 && groups[5] === 0 && groups[6] === 0 && (groups[7] === 0 || groups[7] === 1)) {
    return true;
  }

  // ::ffff:0:0/96 (IPv4-mapped IPv6)
  if (allZeroPrefix5 && groups[5] === 0xffff) {
    const a = (groups[6] >> 8) & 0xff;
    const b = groups[6] & 0xff;
    const c = (groups[7] >> 8) & 0xff;
    const d = groups[7] & 0xff;
    return isPrivateOrReservedIpv4(a, b, c, d);
  }

  // ::/96 (deprecated IPv4-compatible IPv6)
  if (allZeroPrefix5 && groups[5] === 0) {
    const a = (groups[6] >> 8) & 0xff;
    const b = groups[6] & 0xff;
    const c = (groups[7] >> 8) & 0xff;
    const d = groups[7] & 0xff;
    return isPrivateOrReservedIpv4(a, b, c, d);
  }

  // 64:ff9b::/96 (NAT64)
  if (
    groups[0] === 0x0064 &&
    groups[1] === 0xff9b &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0 &&
    groups[5] === 0
  ) {
    const a = (groups[6] >> 8) & 0xff;
    const b = groups[6] & 0xff;
    const c = (groups[7] >> 8) & 0xff;
    const d = groups[7] & 0xff;
    return isPrivateOrReservedIpv4(a, b, c, d);
  }

  // fc00::/7 (Unique Local Address)
  if ((groups[0] & 0xfe00) === 0xfc00) return true;
  // fe80::/10 (Link-local)
  if ((groups[0] & 0xffc0) === 0xfe80) return true;
  // fec0::/10 (Deprecated site-local)
  if ((groups[0] & 0xffc0) === 0xfec0) return true;
  // ff00::/8 (Multicast)
  if ((groups[0] & 0xff00) === 0xff00) return true;
  // 2001:db8::/32 (Documentation)
  if (groups[0] === 0x2001 && groups[1] === 0x0db8) return true;
  // 100::/64 (Discard-only)
  if (groups[0] === 0x0100 && groups[1] === 0 && groups[2] === 0 && groups[3] === 0) return true;

  return false;
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const cleaned = stripBracketsAndZone(ip);
  const ipv4 = parseIpv4(cleaned);
  if (ipv4) {
    return isPrivateOrReservedIpv4(ipv4[0], ipv4[1], ipv4[2], ipv4[3]);
  }
  const ipv6 = parseIpv6(cleaned);
  if (ipv6) {
    return isPrivateOrReservedIpv6(ipv6);
  }
  return false;
}

export function isLoopbackHost(hostname: string): boolean {
  const cleaned = stripBracketsAndZone(hostname);
  return cleaned === "localhost" || cleaned === "127.0.0.1" || cleaned === "::1";
}

function isIpLiteral(hostname: string): boolean {
  const cleaned = stripBracketsAndZone(hostname);
  return parseIpv4(cleaned) !== null || parseIpv6(cleaned) !== null;
}

export function validateSafeBaseUrl(
  raw: string,
): { ok: true; url: URL; isLoopback: boolean } | { ok: false; reason: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, reason: "Base URL is required." };
  }

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { ok: false, reason: "Invalid base URL." };
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, reason: "Base URL must use https:// (or http:// for localhost)." };
  }

  if (url.username || url.password) {
    return { ok: false, reason: "Base URL must not include embedded credentials." };
  }

  const host = url.hostname.toLowerCase();
  if (!host) {
    return { ok: false, reason: "Base URL must include a host." };
  }

  if (host === "openfilm.dev" || host.endsWith(".openfilm.dev")) {
    return { ok: false, reason: "Host openfilm.dev is not allowed." };
  }

  const isLoopback = isLoopbackHost(host);
  if (!isLoopback && url.protocol !== "https:") {
    return { ok: false, reason: "Non-loopback base URL must use https://." };
  }

  if (isIpLiteral(host) && !isLoopback && isPrivateOrReservedIp(host)) {
    return { ok: false, reason: "Private or reserved IP addresses are not allowed." };
  }

  return { ok: true, url, isLoopback };
}

export function parseByokModelId(model: string): { service: ByokServiceId; upstreamModel: string } | null {
  const trimmed = model.trim();
  const slash = trimmed.indexOf("/");
  if (slash <= 0) return null;
  const prefix = trimmed.slice(0, slash);
  const upstreamModel = trimmed.slice(slash + 1).trim();
  if (!upstreamModel || !isByokServiceId(prefix)) return null;
  return { service: prefix, upstreamModel };
}

export function maskApiKeyHint(key: string): string {
  const trimmed = key.trim();
  return trimmed.length >= 8 ? `••••${trimmed.slice(-4)}` : "••••";
}
