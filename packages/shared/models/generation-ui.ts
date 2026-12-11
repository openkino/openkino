import {falV7ForEndpoint,falV7UsesSourceDuration} from './fal-models-v7';
import { DIRECT_MEDIA_MODELS, buildXaiInput } from "../media/direct-media";
import type {
  GenerationConfig,
  GenerationReference,
  MediaAsset,
  NodeKind,
  ProviderSettings,
  Project,
} from "../ipc/types";
import { defaultConfig } from "../domain/domain";
import { assertMockProviderAvailable, mockProviderIssue, MOCK_PROVIDER_ENABLED } from "./mock-provider";
import { isFalAudioEndpoint, falMusicBilling, falAudioPreset } from './fal-music';
import type { DesktopLocale } from '../ipc/desktop-language';
import { desktopMessage } from '../i18n/desktop-i18n';
import { desktopNodeComposerCopy } from '../i18n/desktop-node-composer-copy';
import { byokService, parseByokModelId } from "../ipc/byok";
import {
  buildFalInput,
  falVeoGrokMode,
  falVeoGrokRatios,
  falVideoModelGroup,
  falAudioPresetMode,
  falAudioInputEndpoint,
  usesFalDraft,
  FAL_MODELS as FAL_ONLY_MODELS,
  isMultimodalReferenceModel,
  type FalReference,
} from "./fal-models";
import { buildFalPrompt } from "./fal-prompt";
import { assertPromptProviderSupport, type PromptDocument } from "../media/prompt-document";
import { PromptIssue } from "../media/prompt-issue";
import { orderedReferences } from "../domain/references";
import { BYTEPLUS_VIDEO_PRESET } from "./byteplus";
import { FAL_VIDEO_UPSCALE_MODEL } from "../media/video-upscale";
import { platformGenerationModels,hostedGenerationConfig,hostedModel,hostedEntry } from '../ipc/platform-generation';
import { LOCAL_CLI_PRESETS, isLocalCliProvider, localCliOf } from '../media/local-cli-media';
import { LOCAL_TEXT_MODELS, isLocalTextModel, localTextModel } from './text-models';

const OPENKINO_API_MEDIA_MODELS = [
  ...(byokService("openkino").defaultImageModels ?? []).map(model => {
    const isBanana3 = model.id === "openkino/nano-banana-3";
    return {
      id: model.id,
      label: model.name,
      kind: "image" as const,
      provider: "byok" as const,
      aliases: [] as readonly string[],
      ratios: (isBanana3
        ? ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "21:9"]
        : ["1:1", "16:9", "9:16", "4:3", "3:4"]) as readonly string[],
      resolutions: (isBanana3
        ? ["1K", "2K", "4K", "8K"]
        : ["1K", "2K"]) as readonly string[],
      durations: [0] as readonly number[],
      counts: [1, 2, 4] as readonly number[],
      modes: ["标准"] as readonly string[],
      references: "images" as const,
      minReferences: 0,
      ...(isBanana3 ? { maxReferences: 14 } : {}),
      batchMode: "per-output" as const,
    };
  }),
  ...(byokService("openkino").defaultVideoModels ?? []).map(model => {
    const candidates = [model.defaultDuration, 5, 10, 15].filter(
      (d, i, arr) => d > 0 && d <= model.maxDuration && arr.indexOf(d) === i,
    );
    const durations = candidates.length > 0 ? candidates : [model.defaultDuration];
    return {
      id: model.id,
      label: model.name,
      kind: "video" as const,
      provider: "byok" as const,
      aliases: [] as readonly string[],
      ratios: ["16:9", "9:16", "1:1"] as readonly string[],
      resolutions: ["720p", "1080p"] as readonly string[],
      durations: durations as readonly number[],
      defaultDuration: model.defaultDuration,
      counts: [1] as readonly number[],
      modes: ["标准"] as readonly string[],
      references: "images" as const,
      minReferences: 0,
      batchMode: "per-output" as const,
    };
  }),
  ...(byokService("openkino").defaultAudioModels ?? []).map(model => ({
    id: model.id,
    label: model.name,
    kind: "audio" as const,
    provider: "byok" as const,
    aliases: [] as readonly string[],
    ratios: ["1:1"] as readonly string[],
    resolutions: ["standard"] as readonly string[],
    durations: [0] as readonly number[],
    counts: [1] as readonly number[],
    modes: ["标准"] as readonly string[],
    references: "none" as const,
    minReferences: 0,
    batchMode: "per-output" as const,
  })),
];

/** UI count and provider request count are different for videos. */
export const GENERATION_MODELS = [
  ...OPENKINO_API_MEDIA_MODELS,
  ...DIRECT_MEDIA_MODELS.map(model => ({ ...model, batchMode: "per-output" as const })),
  ...LOCAL_CLI_PRESETS.map(preset => ({ ...preset, batchMode: "per-output" as const })),
  ...LOCAL_TEXT_MODELS.map(model => ({ ...model, batchMode: "single-request" as const })),
  { ...BYTEPLUS_VIDEO_PRESET, provider: "byteplus" as const, batchMode: "per-output" as const },
  ...FAL_ONLY_MODELS.map((model) => ({
    ...model,
    group: falVideoModelGroup(model.id),
    provider: "fal" as const,
    batchMode: "per-output" as
      | "per-output"
      | "single-request",
  })),
];

/** Ratios that depend on the video mode (frame images fix the output shape). */
export function videoModeRatios(model: string, mode?: string): string[] | undefined {
  return falVeoGrokRatios(model, mode);
}
function byokFallbackModel(kind: NodeKind, modelId: string) {
  if (kind !== "image" && kind !== "video" && kind !== "audio") return undefined;
  const parsed = parseByokModelId(modelId);
  if (!parsed) return undefined;
  const service = byokService(parsed.service);
  if (!service.capabilities.includes(kind)) return undefined;
  return {
    id: modelId,
    label: parsed.upstreamModel,
    kind,
    provider: "byok" as const,
    aliases: [] as readonly string[],
    ratios: kind === "audio" ? (["1:1"] as readonly string[]) : (["16:9", "9:16", "1:1", "4:3", "3:4"] as readonly string[]),
    resolutions: kind === "video" ? (["720p", "1080p"] as readonly string[]) : kind === "audio" ? (["standard"] as readonly string[]) : (["1K", "2K", "4K"] as readonly string[]),
    durations: kind === "video" ? ([5, 10] as readonly number[]) : ([0] as readonly number[]),
    counts: kind === "image" ? ([1, 2, 4] as readonly number[]) : ([1] as readonly number[]),
    modes: ["标准"] as readonly string[],
    references: kind === "audio" ? ("none" as const) : ("images" as const),
    minReferences: 0,
    batchMode: "per-output" as const,
  };
}

/** Shared BYOK / OpenKino Cloud media request payload builder used by both UI generation and Agent video preparation. */
export function buildByokMediaInput(
  kind: "image" | "video" | "audio",
  prompt: string,
  config: GenerationConfig,
  prepared: ReadonlyArray<{ kind?: "image" | "video" | "audio"; dataUri: unknown }>,
): Record<string, unknown> {
  const imageUrls = prepared
    .filter(item => item.kind === "image" || !item.kind)
    .map(item => item.dataUri)
    .filter((uri): uri is string => typeof uri === "string" && uri.length > 0);
  const videoUrls = prepared
    .filter(item => item.kind === "video")
    .map(item => item.dataUri)
    .filter((uri): uri is string => typeof uri === "string" && uri.length > 0);
  const audioUrls = prepared
    .filter(item => item.kind === "audio")
    .map(item => item.dataUri)
    .filter((uri): uri is string => typeof uri === "string" && uri.length > 0);
  const params = config.parameters && typeof config.parameters === "object" ? config.parameters : undefined;
  return {
    _kind: kind,
    prompt,
    count: config.count,
    aspect_ratio: config.ratio,
    resolution: config.resolution,
    duration: config.duration,
    ...(imageUrls[0] ? { image_url: imageUrls[0] } : {}),
    ...(imageUrls.length > 0 ? { image_urls: imageUrls } : {}),
    ...(videoUrls.length > 0 ? { video_urls: videoUrls } : {}),
    ...(audioUrls.length > 0 ? { audio_urls: audioUrls } : {}),
    ...(typeof params?.background === "string" ? { background: params.background } : {}),
    ...(typeof params?.thinking_level === "string" ? { thinking_level: params.thinking_level } : {}),
    ...(typeof params?.task === "string" ? { task: params.task } : {}),
    ...(typeof params?.mask_url === "string" ? { mask_url: params.mask_url } : {}),
    ...(typeof params?.generate_audio === "boolean" ? { generate_audio: params.generate_audio } : {}),
    ...(typeof params?.seed === "number" && Number.isInteger(params.seed) ? { seed: params.seed } : {}),
    ...(typeof params?.omni_reference_task_type === "string" ? { omni_reference_task_type: params.omni_reference_task_type } : {}),
  };
}

/** Resolves the canonical provider for a model ID so `<service>/<model>` (e.g. `openkino/happywan`) always routes to `byok` instead of failing with a provider/model mismatch. */
export function normalizeGenerationConfigProvider<T extends { provider?: GenerationConfig["provider"]; model: string }>(
  kind: NodeKind,
  config: T,
): T & { provider: GenerationConfig["provider"] } {
  if (config.provider === "mock") return config as T & { provider: GenerationConfig["provider"] };
  const byokParsed = parseByokModelId(config.model);
  if (byokParsed && (kind === "image" || kind === "video" || kind === "audio")) {
    return { ...config, provider: "byok" };
  }
  const preset = generationModel(kind, config.model);
  if (!config.provider) {
    return { ...config, provider: (preset?.provider ?? "fal") as GenerationConfig["provider"] };
  }
  if (preset && preset.provider !== config.provider && !isLocalCliProvider(config.provider)) {
    return { ...config, provider: preset.provider as GenerationConfig["provider"] };
  }
  return config as T & { provider: GenerationConfig["provider"] };
}

export function generationModel(kind: NodeKind, modelId: string, mode?: string) {
  const hosted = hostedModel(modelId);
  const preset = [...GENERATION_MODELS,...platformGenerationModels()].find(
    (model) =>
      model.kind === kind &&
      (model.id === (hosted ? 'openkino-cloud/' + hosted : modelId) || model.aliases.some((id) => id === modelId)),
  );
  const ratios = kind === "video" ? videoModeRatios(modelId, mode) : undefined;
  return preset && ratios ? { ...preset, ratios, ...(modelId !== preset.id ? { modes: [falVeoGrokMode(modelId)!] } : {}) }
    : preset ?? (kind === 'audio' && isFalAudioEndpoint(modelId) ? falAudioPreset(modelId) : byokFallbackModel(kind, modelId));
}

/** An unsupported provider/model pair fails before a real client is created. */
export function providerRequestPlan(kind: NodeKind, config: GenerationConfig) {
  assertMockProviderAvailable(config.provider);
  if (config.provider === "mock")
    return { requests: 1, outputsPerRequest: config.count };
  if (kind === "text" && config.provider === "local_cli") {
    if (!isLocalTextModel(config.model))
      throw new Error("文本节点需要有效本机 CLI 文本模型；不会提交或扣费。");
    return { requests: 1, outputsPerRequest: 1 };
  }
  const model = generationModel(kind, config.model);
  if (!model || model.provider !== config.provider)
    throw new Error("当前供应商与模型不匹配或尚无输入适配器；不会提交或扣费。");
  if (!Number.isSafeInteger(config.count) || config.count < 1)
    throw new Error("生成数量需要为正整数。");
  if (isLocalCliProvider(config.provider) && !model.counts.some(count => count === config.count))
    throw new Error("本机 CLI 模型不支持所选生成数量；尚未提交。");
  return model.batchMode === "per-output"
    ? { requests: config.count, outputsPerRequest: 1 }
    : { requests: 1, outputsPerRequest: config.count };
}

type GenerationPreflightInput = [
  kind: NodeKind,
  config: GenerationConfig,
  prompt: string,
  references: readonly GenerationReference[],
  assets: Record<string, Pick<MediaAsset, "kind"> & Partial<Pick<MediaAsset, "width" | "height" | "duration">>>,
  promptDocument?: PromptDocument,
];

export function generationPreflightIssue(...input: GenerationPreflightInput): string | undefined {
  return generationPreflightFailure("zh-CN", ...input)?.message;
}

/** Shared structural preflight; file bytes and credentials remain native checks. */
export function generationPreflightFailure(
  locale: DesktopLocale,
  ...[kind, config, prompt, references, assets, promptDocument]: GenerationPreflightInput
): { message: string } | undefined {
  if (config.provider === "mock") {
    const message = mockProviderIssue(config.provider);
    return message ? { message } : undefined;
  }
  try {
    if (kind !== "image" && kind !== "video" && kind !== "audio" && kind !== "text")
      throw new Error("真实生成目前只支持图片、视频、音频和文本。");
    const plan = providerRequestPlan(kind, config);
    if (kind === "text") {
      if (config.provider === "vertex") throw new Error("Vertex 文本模型已停止支持；旧任务仍可查看。");
      if (config.provider === "local_cli") {
        const textModel = localTextModel(config.model);
        if (!textModel) throw new Error("文本节点需要有效本机 CLI 文本模型；不会提交或扣费。");
        for (const reference of references) {
          if (reference.text !== undefined) continue;
          const asset = reference.assetId && assets[reference.assetId];
          if (!asset) throw new Error("引用的素材尚未生成或已丢失，请先补齐引用。");
          throw new Error(`本机 ${textModel.label} 文本生成只接受文本引用，请移除${asset.kind === "image" ? "图片" : asset.kind === "video" ? "视频" : asset.kind === "audio" ? "音频" : "该素材"}引用。`);
        }
        buildFalPrompt(prompt, references, config.model, promptDocument, assets);
        return undefined;
      }
      if (config.provider !== "fal") throw new Error("文本节点需要有效文本模型。");
      assertPromptProviderSupport(config.provider, promptDocument, config.model);
      for (const reference of references) {
        if (reference.text !== undefined) continue;
        if (!reference.assetId || !assets[reference.assetId]) throw new Error("引用的素材尚未生成或已丢失，请先补齐引用。");
      }
      buildFalPrompt(prompt, references, config.model, promptDocument, assets);
      return undefined;
    }
    if (config.provider === "byteplus") {
      const media = references.filter(r => r.text === undefined);
      if (kind !== "video" || media.some(r => !r.assetId || assets[r.assetId]?.kind !== "image"))
        throw new Error("BytePlus 需要有效视频节点与已登记参考素材");
      assertPromptProviderSupport(config.provider, promptDocument, config.model);
      buildFalPrompt(prompt, references, config.model, promptDocument, assets);
      return undefined;
    }
    assertPromptProviderSupport(config.provider, promptDocument, config.model);
    const media = references.filter((reference) => reference.text === undefined);
    if (config.inpaint && (kind !== "image" || config.provider !== "fal" || !["openai/gpt-image-2", "openai/gpt-image-2/edit"].includes(config.model) || media[0]?.assetId !== config.inpaint.sourceAssetId || !assets[config.inpaint.maskAssetId]))
      throw new Error("局部遮罩修改需要 GPT Image 2、原图为首个参考及有效遮罩");
    const prepared: FalReference[] = media.map((reference) => {
      const asset = reference.assetId && assets[reference.assetId];
      if (!asset || asset.kind === "font" || asset.kind === "lut" || asset.kind === "model") throw new Error("引用的素材尚未生成、已丢失或类型不支持。");
      if (falAudioInputEndpoint(kind, config) && !falV7ForEndpoint(config.model)) {
        if (asset.kind !== "audio") throw new Error("fal 音频端点只接受连入的音频。");
      } else if (
        config.provider !== "byok" && !hostedModel(config.model) && !isMultimodalReferenceModel(config.model) && config.model !== FAL_VIDEO_UPSCALE_MODEL
      )
        if (asset.kind !== "image")
          throw new Error("当前模型只接受图片参考，请移除视频或音频引用。");
      return {
        role: reference.role,
        kind: asset.kind,
        width: asset.width, height: asset.height, duration: asset.duration,
        dataUri: asset.kind === "video"
          ? "data:video/mp4;base64,YQ=="
          : asset.kind === "audio"
            ? "data:audio/mpeg;base64,YQ=="
            : "data:image/png;base64,YQ==",
      };
    });
    const hosted = hostedModel(config.model);
    const videoSeconds = hosted && hostedEntry(hosted)?.capabilities.referenceVideoSeconds;
    if (videoSeconds) for (const reference of prepared)
      if (reference.kind === "video" && !(reference.duration! >= videoSeconds.min && reference.duration! <= videoSeconds.max))
        throw new Error(`${generationModel(kind, config.model)!.label} 的参考视频时长需在 ${videoSeconds.min}–${videoSeconds.max} 秒之间，当前为 ${reference.duration!.toFixed(2)} 秒。请换一段或延长参考视频。`);
    const requestPrompt = buildFalPrompt(
      prompt,
      references,
      config.model,
      promptDocument,
      assets,
    );
    if (isLocalCliProvider(config.provider)) {
      const cli = localCliOf(config.model);
      if (!cli) throw new Error(`未知的本机 CLI 模型：${config.model}`);
      cli.assertInput(kind, {...config,count:plan.outputsPerRequest}, requestPrompt, references);
      return undefined;
    }
    if (config.provider === "xai") {
      buildXaiInput(kind, requestPrompt, {...config,count:plan.outputsPerRequest}, prepared);
      return undefined;
    }
    if (config.provider === "byok") {
      if (!parseByokModelId(config.model)) throw new Error("BYOK 模型格式应为 <service>/<model-id>");
      if (!requestPrompt.trim()) throw new Error("请填写提示词");
      return undefined;
    }
    if (config.provider === "vertex") throw new Error("Vertex 媒体模型已停止支持；旧任务仍可查看。");
    buildFalInput(kind, requestPrompt, { ...config, count: plan.outputsPerRequest }, prepared);
    return undefined;
  } catch (error) {
    if (error instanceof PromptIssue) return { message: desktopMessage(locale, error.copy.id, error.copy.values) };
    return { message: error instanceof Error ? error.message : String(error) };
  }
}

/** BYOK has no trustworthy in-app price quote; show ownership and uncertainty. */
export function generationBillingSummary(
  kind: NodeKind,
  config: GenerationConfig,
  referenceCount: number,
  locale: DesktopLocale = "zh-CN",
  presentation: "full" | "canvas" = "full",
) {
  if (MOCK_PROVIDER_ENABLED && config.provider === "mock") return "Mock · 0";
  if (kind === 'audio' && config.provider === 'fal' && isFalAudioEndpoint(config.model) && !falAudioPresetMode(config)) return falMusicBilling(config, locale);
  if(config.model.startsWith('openkino-cloud/'))return config.platformQuote?`平台模型 · 预留 ${config.platformQuote.credits*config.count} 积分 · ${kind==='audio'?config.count+' 条 · '+config.mode:config.resolution}${kind==='video'?((config.model.includes('avatar4')||falV7UsesSourceDuration(config.model))?' · 时长随输入':' · '+config.duration+' 秒'):''} · 按确认报价结算`:'平台模型 · 参数报价不可用，请检查提示后重试';
  if (isLocalCliProvider(config.provider)) return localCliOf(config.model)?.billingText(config, referenceCount) ?? "本机 CLI 额度";
  const byokParsed = config.provider === "byok" ? parseByokModelId(config.model) : null;
  const payer = config.provider === "byok" ? (byokParsed ? byokService(byokParsed.service).label : "BYOK")
    : config.provider === "byteplus" ? "BytePlus" : config.provider === "xai" ? "xAI"
    : config.provider === "vertex" ? desktopMessage(locale, "generation.billing.legacyGoogle") : "fal";
  const compactFal = presentation === "canvas" && config.provider === "fal";
  const parts = [
    desktopMessage(locale, compactFal ? "generation.billing.account" : "generation.billing.payer", { payer }),
    desktopMessage(locale, "generation.billing.references", { count: referenceCount }),
  ];
  if (kind === "text") parts.push(desktopMessage(locale, "generation.billing.text"));
  else {
    if (!(compactFal && kind === "video")) {
      const output = kind === "audio" ? "generation.billing.tracks"
        : kind === "video" ? "generation.billing.videos" : "generation.billing.images";
      parts.push(desktopMessage(locale, output, { count: config.count }));
    }
    if (kind === "video") {
      parts.push(config.model.includes("avatar4") || falV7UsesSourceDuration(config.model)
        ? desktopMessage(locale, "generation.billing.inputDuration")
        : desktopMessage(locale, "desktop.duration", { seconds: config.duration }));
    }
    const spec = kind === "audio" ? desktopNodeComposerCopy(locale).option(config.mode)
      : usesFalDraft(config) ? compactFal && kind === "video" ? "480p" : "Draft · 480p" : config.resolution;
    parts.push(spec);
  }
  if (!compactFal) parts.push(desktopMessage(locale, "generation.billing.unknownAmount"));
  return parts.join(" · ");
}

/** A requested model only pre-fills the native-owned settings form; it does not save credentials. */
export type GenerationSetupIntent = { kind: "image" | "video" | "audio"; model: string; prompt?: string;referenceAssetIds?:string[] };

/** Pick only capabilities actually sent by the selected adapter. */
export function configuredGeneration(
  kind: NodeKind,
  settings: ProviderSettings,
): GenerationConfig {
  if (kind === "text") return defaultConfig("text");
  // Local CLI models run on the user's own CLI login, so a platform-managed build keeps them instead of falling back to the hosted default.
  if(settings.platformManaged&&(kind==='image'||kind==='video'||kind==='audio')){
    const selected=kind==='audio'?(settings.audioModel??''):kind==='image'?settings.imageModel:settings.videoModel;
    const hostedDefault = hostedGenerationConfig(kind);
    if (selected === hostedDefault.model || (!hostedModel(selected) && !isLocalCliProvider(generationModel(kind, selected)?.provider)))
      return hostedDefault;
  }
  const modelId = kind === "audio" ? settings.audioModel ?? defaultConfig("audio").model : kind === "video" ? settings.videoModel : settings.imageModel;
  const preset = generationModel(kind, modelId);
  const config = {
    ...defaultConfig(kind),
    provider: MOCK_PROVIDER_ENABLED && settings.provider === "mock" ? "mock" as const : (preset?.provider ?? "fal"),
    model: modelId,
  };
  if (config.provider === "mock")
    return kind === "video"
      ? { ...config, mode: "全能参考", ratio: "16:9" }
      : config;
  if (preset) {
    const mode = falVeoGrokMode(modelId) ?? (falV7ForEndpoint(config.model)&&config.model.endsWith('/precision')&&(preset.modes as readonly string[]).includes('precision')?'precision':preset.modes[0]);
    const ratios: readonly string[] = (kind === "video" ? videoModeRatios(modelId, mode) : undefined) ?? preset.ratios;
    return {
      ...config,
      ratio: kind === "video" && ratios.includes("16:9") ? "16:9" : ratios[0],
      resolution: preset.resolutions[0],
      duration: ("defaultDuration" in preset ? preset.defaultDuration : undefined) ?? preset.durations.find((duration: number) => duration === (kind === "video" ? 15 : 10)) ?? preset.durations.find((duration: number) => duration === 10) ?? preset.durations[0],
      count: preset.counts[0],
      mode,
    };
  }
  return config;
}

/** Approval covers the actual request, not unrelated canvas panning or job progress. */
export function generationFingerprint(
  project: Project,
  nodeId: string,
): string | undefined {
  const node = project.nodes.find((item) => item.id === nodeId);
  if (!node?.config) return undefined;
  const references = orderedReferences(project, nodeId);
  return JSON.stringify({
    projectId: project.id,
    nodeId,
    kind: node.kind,
    assetId: node.assetId,
    prompt: node.prompt ?? "",
    promptDocument: node.promptDocument,
    config: node.config,
    references,
  });
}
