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
import { SUNO_CUSTOM_PARAMETERS } from "./suno-parameters";
import { onOpenkinoCatalogChanged } from "./openkino-catalog";
import { OPENKINO_MEDIA_UPLOAD_MAX_BYTES, openkinoModelSpec, type OpenkinoModelSpec } from "./openkino-models";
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
import { hostedGenerationConfig } from '../ipc/platform-generation';
import { LOCAL_CLI_PRESETS, isLocalCliProvider, localCliOf } from '../media/local-cli-media';
import { LOCAL_TEXT_MODELS, isLocalTextModel, localTextModel } from './text-models';

function openkinoPresetFromSpec<K extends "image" | "video" | "audio">(
  id: string,
  label: string,
  kind: K,
  spec: OpenkinoModelSpec,
) {
  const maxReferences = spec.maxTotalReferences ?? (spec.maxImages + spec.maxVideos + spec.maxAudios);
  return {
    id,
    label,
    kind,
    provider: "byok" as const,
    aliases: [] as readonly string[],
    ratios: spec.ratios,
    ...(spec.defaultRatio ? { defaultRatio: spec.defaultRatio } : {}),
    resolutions: spec.resolutions,
    defaultResolution: spec.defaultResolution,
    durations: spec.durations,
    defaultDuration: spec.defaultDuration,
    counts: spec.counts,
    modes: spec.modes,
    references: spec.references,
    minReferences: 0,
    maxReferences,
    maxImages: spec.maxImages, maxVideos: spec.maxVideos, maxAudios: spec.maxAudios,
    maxDocuments: spec.maxDocuments, maxKeyframes: spec.maxKeyframes,
    ...(spec.allowEmptyPromptWithMedia ? { allowEmptyPromptWithMedia: true as const } : {}),
    ...(spec.allowEmptyPromptModes ? { allowEmptyPromptModes: spec.allowEmptyPromptModes } : {}),
    batchMode: kind === "image" ? "single-request" as const : "per-output" as const,
  };
}

function requireOpenkinoSpec(modelId: string): OpenkinoModelSpec {
  const spec = openkinoModelSpec(modelId);
  if (!spec) {
    throw new Error(`Missing OpenKino model capability spec for ${modelId}`);
  }
  return spec;
}

function openkinoMediaPresets() { return [
  ...(byokService("openkino").defaultImageModels ?? []).map(model =>
    openkinoPresetFromSpec(model.id, model.name, "image", requireOpenkinoSpec(model.id)),
  ),
  ...(byokService("openkino").defaultVideoModels ?? []).map(model =>
    openkinoPresetFromSpec(model.id, model.name, "video", requireOpenkinoSpec(model.id)),
  ),
  ...(byokService("openkino").defaultAudioModels ?? []).map(model =>
    openkinoPresetFromSpec(model.id, model.name, "audio", requireOpenkinoSpec(model.id)),
  ),
]; }

/** UI count and provider request count are different for videos. */
function allGenerationModels() { return [
  ...openkinoMediaPresets(),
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
]; }
export let GENERATION_MODELS = allGenerationModels();
onOpenkinoCatalogChanged(() => { GENERATION_MODELS = allGenerationModels(); });

/** Ratios that depend on the video mode (frame images fix the output shape). */
export function videoModeRatios(model: string, mode?: string): string[] | undefined {
  const spec = openkinoModelSpec(model);
  if (spec && spec.kind === "video") {
    const modeSpecific = mode && spec.modeRatios?.[mode];
    if (modeSpecific) return [...modeSpecific];
    return [...spec.ratios];
  }
  return falVeoGrokRatios(model, mode);
}
function byokFallbackModel(kind: NodeKind, modelId: string) {
  if (kind !== "image" && kind !== "video" && kind !== "audio") return undefined;
  const parsed = parseByokModelId(modelId);
  if (!parsed) return undefined;
  const spec = openkinoModelSpec(modelId);
  if (spec && spec.kind === kind) {
    return openkinoPresetFromSpec(modelId, parsed.upstreamModel, kind, spec);
  }
  if (parsed.service === "openkino") return undefined;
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

function canonicalOpenkinoResolution(raw: string, spec?: OpenkinoModelSpec): string {
  const trimmed = raw.trim();
  return spec?.resolutions.find(candidate => candidate.toLowerCase() === trimmed.toLowerCase()) ?? trimmed;
}

/** Shared BYOK / OpenKino Cloud media request payload builder used by both UI generation and Agent video preparation. */
export function buildByokMediaInput(
  kind: "image" | "video" | "audio",
  prompt: string,
  config: GenerationConfig,
  prepared: ReadonlyArray<{ kind?: "image" | "video" | "audio"; role?: FalReference["role"]; dataUri: unknown }>,
): Record<string, unknown> {
  const imageRefs = prepared
    .filter(item => (item.kind === "image" || !item.kind) && typeof item.dataUri === "string" && item.dataUri.length > 0)
    .map(item => ({ role: item.role, dataUri: item.dataUri as string }));
  const imageUrls = imageRefs.map(item => item.dataUri);
  const videoUrls = prepared
    .filter(item => item.kind === "video" && typeof item.dataUri === "string" && item.dataUri.length > 0)
    .map(item => item.dataUri as string);
  const audioUrls = prepared
    .filter(item => item.kind === "audio" && typeof item.dataUri === "string" && item.dataUri.length > 0)
    .map(item => item.dataUri as string);
  const params = config.parameters && typeof config.parameters === "object" ? config.parameters : undefined;
  const spec = openkinoModelSpec(config.model);
  const upstreamModel = parseByokModelId(config.model)?.upstreamModel ?? config.model;
  const resolvedRes = canonicalOpenkinoResolution(config.resolution, spec);

  if (kind === "audio") {
    const isSuno = upstreamModel === "suno";
    const custom = config.mode === "歌词成曲";
    const audioFormat = resolvedRes && ["mp3", "m4a", "wav"].includes(resolvedRes.toLowerCase())
      ? resolvedRes.toLowerCase()
      : undefined;
    const customModelId = typeof params?.custom_model_id === "string" && params.custom_model_id.trim()
      ? params.custom_model_id.trim()
      : undefined;
    const personaId = custom && !customModelId && typeof params?.persona_id === "string" && params.persona_id.trim()
      ? params.persona_id.trim()
      : undefined;
    const customDuration = custom && typeof params?.duration === "number" && Number.isFinite(params.duration) && params.duration > 0
      ? params.duration
      : undefined;
    const weirdnessConstraint = typeof params?.weirdness_constraint === "number" && Number.isFinite(params.weirdness_constraint)
      ? params.weirdness_constraint
      : typeof params?.weirdness === "number" && Number.isFinite(params.weirdness)
        ? params.weirdness
        : undefined;
    if (isSuno) {
      if (!custom && params) {
        const customOnly = Object.keys(params).filter(key => SUNO_CUSTOM_PARAMETERS.has(key));
        if (customOnly.length) throw new Error(`Suno ${customOnly.join(', ')} 仅支持歌词成曲（custom=true），请切换模式或移除参数。`);
      }
      if (custom && params?.duration !== undefined) {
        const field = spec!.fields.find(field => field.key === 'duration')!;
        if (typeof params.duration !== 'number' || !Number.isInteger(params.duration) || params.duration < field.min! || params.duration > field.max!) throw new Error(`Suno 自定义时长需为 ${field.min}–${field.max} 秒之间的整数。`);
      }
      if (customModelId && (params?.version !== undefined || params?.persona_id !== undefined)) throw new Error('Suno custom_model_id 与 version/persona_id 不能同时设置。');
      return {
        _kind: "audio",
        prompt,
        count: config.count,
        custom,
        ...(typeof params?.instrumental === "boolean" ? { instrumental: params.instrumental } : {}),
        ...(customModelId
          ? { custom_model_id: customModelId }
          : typeof params?.version === "string" && params.version.trim()
            ? { version: params.version.trim() }
            : {}),
        ...(custom && typeof params?.style === "string" && params.style.trim() ? { style: params.style.trim() } : {}),
        ...(custom && typeof params?.title === "string" && params.title.trim() ? { title: params.title.trim() } : {}),
        ...(custom && typeof params?.negative_tags === "string" && params.negative_tags.trim() ? { negative_tags: params.negative_tags.trim() } : {}),
        ...(custom && typeof params?.auto_lyrics === "boolean" ? { auto_lyrics: params.auto_lyrics } : {}),
        ...(personaId ? { persona_id: personaId } : {}),
        ...(custom && typeof params?.max_mode === "boolean" ? { max_mode: params.max_mode } : {}),
        ...(customDuration !== undefined ? { duration: customDuration } : {}),
        ...(typeof params?.vocal_gender === "string" && params.vocal_gender.trim() ? { vocal_gender: params.vocal_gender.trim() } : {}),
        ...(typeof params?.variety === "string" && params.variety.trim() ? { variety: params.variety.trim() } : {}),
        ...(typeof params?.style_weight === "number" && Number.isFinite(params.style_weight) ? { style_weight: params.style_weight } : {}),
        ...(weirdnessConstraint !== undefined ? { weirdness_constraint: weirdnessConstraint } : {}),
        ...(typeof params?.audio_weight === "number" && Number.isFinite(params.audio_weight) ? { audio_weight: params.audio_weight } : {}),
        ...(audioFormat ? { audio_format: audioFormat } : {}),
        ...(typeof params?.nsfw_check === "boolean" ? { nsfw_check: params.nsfw_check } : {}),
      };
    }
    return {
      _kind: "audio",
      prompt,
      count: config.count,
      ...(typeof params?.instrumental === "boolean" ? { instrumental: params.instrumental } : {}),
      ...(typeof params?.version === "string" && params.version.trim() ? { version: params.version.trim() } : {}),
      ...(typeof params?.style === "string" && params.style.trim() ? { style: params.style.trim() } : {}),
      ...(typeof params?.title === "string" && params.title.trim() ? { title: params.title.trim() } : {}),
      ...(typeof params?.negative_tags === "string" && params.negative_tags.trim() ? { negative_tags: params.negative_tags.trim() } : {}),
      ...(typeof params?.vocal_gender === "string" && params.vocal_gender.trim() ? { vocal_gender: params.vocal_gender.trim() } : {}),
      ...(audioFormat ? { audio_format: audioFormat } : {}),
      ...(config.duration > 0 ? { duration: config.duration } : {}),
      ...(typeof params?.nsfw_check === "boolean" ? { nsfw_check: params.nsfw_check } : {}),
    };
  }

  if (kind === "video") {
    if (params?.draft_task_id !== undefined) {
      if (!spec?.fields.some(field => field.key === 'draft_task_id')) throw new Error('当前模型不支持草稿成片。');
      if (typeof params.draft_task_id !== 'string' || !params.draft_task_id.trim()) throw new Error('draft_task_id 不能为空。');
      if (params.draft === true || prompt.trim() || prepared.length) throw new Error('草稿成片继承提示词和参考素材；请清空提示词和参考连接，不要同时开启 draft。');
      for (const key of Object.keys(params)) if (!['draft_task_id','draft','output_format','return_last_frame','watermark'].includes(key)) throw new Error(`草稿成片不接受继承参数 ${key}。`);
      if (resolvedRes !== '1080p' && resolvedRes !== '4k') throw new Error('草稿成片仅支持 1080p / 4k。');
      return {_kind:'video',count:config.count,draft_task_id:params.draft_task_id.trim(),resolution:resolvedRes,
        ...(typeof params.output_format === 'string' ? {output_format:params.output_format} : {}),
        ...(typeof params.return_last_frame === 'boolean' ? {return_last_frame:params.return_last_frame} : {}),
        ...(typeof params.watermark === 'boolean' ? {watermark:params.watermark} : {})};
    }
    if (params?.draft === true && resolvedRes !== '480p') throw new Error('草稿预演仅支持 480p。');
    const isHappywan = upstreamModel === "happywan";
    const isSeedanceBase = upstreamModel === "seedance-2.5";
    const isSeedanceFlash = upstreamModel === "seedance-2.5-flash";
    const isSeedance = isSeedanceBase || isSeedanceFlash;
    const isKling = upstreamModel === "kling-4.0" || upstreamModel === "kling-4.0-flash";
    const isKlingFlash = upstreamModel === "kling-4.0-flash";
    const isMagi = upstreamModel === "magi-2";
    const isVidu = upstreamModel === "vidu-q3-pro";
    const isMuseVideo = upstreamModel === "muse-video";

    const hasFrameRole = imageRefs.some(ref => ref.role === "first-frame" || ref.role === "last-frame");
    const isEditMode = config.mode === "视频编辑";
    const isExtendMode = config.mode === "视频续写";
    const isFrameMode = config.mode === "首尾帧"
      || config.mode === "首帧"
      || (isVidu && imageRefs.length > 0)
      || (!isEditMode && !isExtendMode && config.mode !== "全能参考" && hasFrameRole);

    const videoTools: unknown[] = Array.isArray(params?.tools) ? [...params.tools] : [];
    if (
      isSeedanceBase &&
      params?.web_search === true &&
      !videoTools.some(item => item && typeof item === "object" && (item as { type?: unknown }).type === "web_search")
    ) {
      videoTools.push({ type: "web_search" });
    }

    const videoVendorParams: Record<string, unknown> = {
      ...(typeof params?.generate_audio === "boolean" ? { generate_audio: params.generate_audio } : {}),
      ...(typeof params?.enhance_prompt === "boolean" ? { enhance_prompt: params.enhance_prompt } : {}),
      ...(typeof params?.seed === "number" && Number.isInteger(params.seed) ? { seed: params.seed } : {}),
      ...(typeof params?.output_format === "string" && params.output_format.trim() ? { output_format: params.output_format.trim() } : {}),
      ...(typeof params?.return_last_frame === "boolean" ? { return_last_frame: params.return_last_frame } : {}),
      ...(typeof params?.watermark === "boolean" ? { watermark: params.watermark } : {}),
      ...(!isSeedanceBase && typeof params?.web_search === "boolean" ? { web_search: params.web_search } : {}),
      ...(videoTools.length > 0 ? { tools: videoTools } : {}),
      ...(isSeedanceBase && typeof params?.draft === "boolean" ? { draft: params.draft } : {}),
      ...(typeof params?.audio_setting === "string" && params.audio_setting.trim() ? { audio_setting: params.audio_setting.trim() } : {}),
      ...(typeof params?.nsfw_check === "boolean" ? { nsfw_check: params.nsfw_check } : {}),
    };

    if (isEditMode) {
      if ((isHappywan || isSeedance) && config.ratio !== 'adaptive') throw new Error('该视频编辑模式只支持 adaptive 比例，请显式选择跟随参考。');
      return {
        _kind: "video",
        prompt,
        count: config.count,
        omni_reference_task_type: "edit",
        ...(resolvedRes ? { resolution: resolvedRes } : {}),
        ...(isHappywan || isSeedance
          ? { duration: -1, aspect_ratio: "adaptive" }
          : { duration:config.duration, ...(config.ratio && config.ratio !== "auto" ? { aspect_ratio: config.ratio } : {}) }),
        ...(videoUrls.length > 0 ? { video_urls: videoUrls } : {}),
        ...(imageUrls.length > 0 ? { image_urls: imageUrls } : {}),
        ...(audioUrls.length > 0 && (spec?.maxAudios ?? 1) > 0 ? { audio_urls: audioUrls } : {}),
        ...videoVendorParams,
      };
    }

    if (isExtendMode) {
      if (audioUrls.length || params?.audio_setting !== undefined) throw new Error('视频续写不支持 audio_urls/audio_setting，请移除对应输入。');
      if ((isHappywan || isSeedance) && config.ratio !== 'adaptive') throw new Error('该视频续写模式只支持 adaptive 比例。');
      if (isKling && config.ratio !== 'auto') throw new Error('Kling 视频续写不支持指定比例，请选择 auto 跟随输入视频。');
      const extendLastFrame = isKling && !isKlingFlash
        ? (imageRefs.find(ref => ref.role === "last-frame")?.dataUri ?? imageRefs[0]?.dataUri)
        : undefined;
      const extendRefImages = !isKling && imageUrls.length > 0 ? imageUrls : undefined;
      return {
        _kind: "video",
        prompt,
        count: config.count,
        omni_reference_task_type: "extend",
        duration: config.duration,
        ...(resolvedRes ? { resolution: resolvedRes } : {}),
        ...(isHappywan || isSeedance
          ? { aspect_ratio: "adaptive" }
          : isKling
            ? {}
            : { ...(config.ratio && config.ratio !== "auto" ? { aspect_ratio: config.ratio } : {}) }),
        ...(videoUrls.length > 0 ? { video_urls: videoUrls } : {}),
        ...(extendLastFrame ? { last_frame_image: extendLastFrame } : {}),
        ...(extendRefImages ? { image_urls: extendRefImages, ...(isHappywan ? { generation_type: "reference" } : {}) } : {}),
        ...videoVendorParams,
      };
    }

    if (config.mode === '关键帧') {
      if (!spec?.modes.includes('关键帧')) throw new Error('当前模型不支持关键帧。');
      if (imageRefs.filter(ref => ref.role === 'first-frame').length > 1 || imageRefs.filter(ref => ref.role === 'last-frame').length > 1) throw new Error('关键帧模式只能指定一张首帧和一张尾帧。');
      const explicitFirst = imageRefs.find(ref => ref.role === 'first-frame')?.dataUri;
      const last = imageRefs.find(ref => ref.role === 'last-frame')?.dataUri;
      const remaining = imageRefs.filter(ref => ref.role !== 'first-frame' && ref.role !== 'last-frame');
      const first = explicitFirst ?? remaining[0]?.dataUri;
      const keyframes = remaining.slice(explicitFirst ? 0 : 1);
      if (!first || keyframes.length > spec.maxKeyframes! || imageRefs.length > spec.maxImages || videoUrls.length || audioUrls.length) throw new Error(`关键帧模式需要首帧、至多 ${spec.maxKeyframes} 张中间帧和可选尾帧，不接受音视频参考。`);
      return {_kind:'video',prompt,count:config.count,duration:config.duration,resolution:resolvedRes,
        ...(config.ratio !== 'auto' ? {aspect_ratio:config.ratio} : {}),
        image_with_roles:[{url:first,role:'first_frame'},...keyframes.map(ref => ({url:ref.dataUri,role:'keyframe'})),...(last ? [{url:last,role:'last_frame'}] : [])],...videoVendorParams};
    }

    if (isFrameMode) {
      const explicitFirst = imageRefs.find(ref => ref.role === "first-frame")?.dataUri;
      const explicitLast = imageRefs.find(ref => ref.role === "last-frame")?.dataUri;
      const untagged = imageRefs
        .filter(ref => ref.role !== "first-frame" && ref.role !== "last-frame")
        .map(ref => ref.dataUri);
      const firstFrame = explicitFirst ?? untagged[0];
      const allowLastFrame = config.mode !== "首帧" && !isKlingFlash;
      const lastFrame = allowLastFrame
        ? (explicitLast ?? (explicitFirst ? untagged[0] : untagged[1]))
        : undefined;
      const hasFrames = Boolean(firstFrame || lastFrame);

      let aspectRatio: string | undefined;
      if (hasFrames) {
        if (isMagi && config.ratio === '21:9') throw new Error('MAGI-2 首尾帧模式不支持 21:9 比例。');
        if (isSeedance && config.ratio !== 'adaptive') throw new Error('Seedance 首尾帧模式只支持 adaptive 比例。');
        if (isKlingFlash && config.ratio !== 'auto') throw new Error('Kling Flash 首帧模式不支持指定比例，请选择 auto。');
        if (isKlingFlash || isVidu) {
          aspectRatio = undefined;
        } else if (isSeedance) {
          aspectRatio = "adaptive";
        } else if (isMagi) {
          aspectRatio = config.ratio && config.ratio !== "21:9" && config.ratio !== "auto" ? config.ratio : undefined;
        } else {
          aspectRatio = config.ratio && config.ratio !== "auto" ? config.ratio : undefined;
        }
      } else {
        aspectRatio = config.ratio && config.ratio !== "auto" ? config.ratio : undefined;
      }

      if (isVidu && hasFrames) {
        const frameUrls = [firstFrame, lastFrame].filter((u): u is string => Boolean(u));
        return {
          _kind: "video",
          prompt,
          count: config.count,
          duration: config.duration,
          ...(resolvedRes ? { resolution: resolvedRes } : {}),
          image_urls: frameUrls,
          ...videoVendorParams,
        };
      }

      const imageWithRoles: Array<{ url: string; role: "first_frame" | "last_frame" }> = [];
      if (firstFrame) imageWithRoles.push({ url: firstFrame, role: "first_frame" });
      if (lastFrame) imageWithRoles.push({ url: lastFrame, role: "last_frame" });

      return {
        _kind: "video",
        prompt,
        count: config.count,
        duration: config.duration,
        ...(resolvedRes ? { resolution: resolvedRes } : {}),
        ...(aspectRatio ? { aspect_ratio: aspectRatio } : {}),
        ...(imageWithRoles.length > 0 ? { image_with_roles: imageWithRoles } : {}),
        ...(firstFrame ? { first_frame_image: firstFrame } : {}),
        ...(lastFrame ? { last_frame_image: lastFrame } : {}),
        ...videoVendorParams,
      };
    }

    // Omni-reference / standard mode (or T2V when no media refs are attached)
    const hasAnyMedia = imageUrls.length > 0 || videoUrls.length > 0 || audioUrls.length > 0;
    const aspectRatio = config.ratio && config.ratio !== "auto" ? config.ratio : undefined;

    if (!hasAnyMedia) {
      return {
        _kind: "video",
        prompt,
        count: config.count,
        duration: config.duration,
        ...(resolvedRes ? { resolution: resolvedRes } : {}),
        ...(aspectRatio ? { aspect_ratio: aspectRatio } : {}),
        ...videoVendorParams,
      };
    }

    if (isMuseVideo) {
      return {
        _kind: "video",
        prompt,
        count: config.count,
        duration: config.duration,
        ...(resolvedRes ? { resolution: resolvedRes } : {}),
        ...(aspectRatio ? { aspect_ratio: aspectRatio } : {}),
        ...(imageUrls.length > 0 ? { image_urls: imageUrls } : {}),
        ...videoVendorParams,
      };
    }

    const isOpenkinoMultimodal = Boolean(spec && spec.references === "multimodal");
    return {
      _kind: "video",
      prompt,
      count: config.count,
      duration: config.duration,
      ...(resolvedRes ? { resolution: resolvedRes } : {}),
      ...(aspectRatio ? { aspect_ratio: aspectRatio } : {}),
      ...(imageUrls.length > 0 ? { image_urls: imageUrls } : {}),
      ...(videoUrls.length > 0 ? { video_urls: videoUrls } : {}),
      ...(audioUrls.length > 0 ? { audio_urls: audioUrls } : {}),
      ...(isOpenkinoMultimodal
        ? {
            omni_reference_task_type: typeof params?.omni_reference_task_type === "string"
              ? params.omni_reference_task_type
              : "reference",
            ...(isHappywan ? { generation_type: "reference" } : {}),
          }
        : typeof params?.omni_reference_task_type === "string"
          ? { omni_reference_task_type: params.omni_reference_task_type }
          : {}),
      ...videoVendorParams,
    };
  }

  // Image generation
  const isMuseImage = upstreamModel === "muse-image";
  const isKlingImage4 = upstreamModel === "kling-image-4";
  const isGptImage26 = upstreamModel === "gpt-image-2.6-flare" || upstreamModel === "gpt-image-2.6-sunburst";
  const isGptImage = isGptImage26 || upstreamModel === "gpt-image-2";
  const outputFormat = typeof params?.output_format === "string" && params.output_format.trim()
    ? params.output_format.trim().toLowerCase()
    : undefined;
  const isGptGif = isGptImage26 && outputFormat === "gif";
  const isGptSvg = isGptImage26 && outputFormat === "svg";
  const isKlingSeries = isKlingImage4 && params?.sequential_image_generation === "auto";
  const klingSeriesOptions = isKlingSeries
    ? (() => {
        const rawNested = params?.sequential_image_generation_options;
        const nestedMax = rawNested && typeof rawNested === "object" && !Array.isArray(rawNested)
          ? (rawNested as { max_images?: unknown }).max_images
          : undefined;
        const rawMax = params?.sequential_max_images ?? nestedMax;
        if (typeof rawMax !== 'number' || !Number.isInteger(rawMax) || rawMax < 2 || rawMax > 4) throw new Error('Kling 组图必须显式设置 max_images 为 2–4 的整数。');
        if (config.count !== 1) throw new Error('Kling 组图仅支持 count=1；max_images 决定组图数量。');
        return {max_images:rawMax};
      })()
    : undefined;
  const gptSvgConfig = isGptSvg
    ? (params?.svg && typeof params.svg === "object" && !Array.isArray(params.svg)
        ? params.svg
        : typeof params?.svg_model === "string" && params.svg_model.trim() ? {model:params.svg_model.trim()} : undefined)
    : undefined;
  if (isGptSvg && (!gptSvgConfig || typeof (gptSvgConfig as Record<string, unknown>).model !== 'string')) throw new Error('SVG 输出必须显式指定 svg.model（SVG 作者模型）。');
  const urlList = (value: unknown) => Array.isArray(value)
    ? value.filter((url): url is string => typeof url === 'string' && url.trim().length > 0)
    : [];
  const paramVideoUrls = urlList(params?.video_urls);
  const videoUrl = typeof params?.video_url === 'string' ? params.video_url.trim() : urlList(params?.video_url);
  const mergedImageVideoUrls = videoUrls.length ? videoUrls : paramVideoUrls;
  const paramDocumentUrls = urlList(params?.document_urls);
  if (spec) {
    if ((videoUrls.length && paramVideoUrls.length) || (mergedImageVideoUrls.length && videoUrl.length))
      throw new Error('请只使用一种视频参考来源：画布连接、video_urls 或 video_url。');
    const videoCount = typeof videoUrl === 'string' ? Number(Boolean(videoUrl)) : videoUrl.length;
    if (mergedImageVideoUrls.length + videoCount > spec.maxVideos) throw new Error(`最多支持 ${spec.maxVideos} 段参考视频。`);
    if (paramDocumentUrls.length) {
      if (spec.maxDocuments === undefined) throw new Error('当前模型不支持 document_urls。');
      if (paramDocumentUrls.length > spec.maxDocuments) throw new Error(`最多支持 ${spec.maxDocuments} 份参考文档。`);
    }
  }
  const omitResolution = isMuseImage || !resolvedRes || resolvedRes.toLowerCase() === "auto";
  const omitAspectRatio =
    !config.ratio ||
    config.ratio === "原图" ||
    isGptGif ||
    (config.ratio === "auto" && (isMuseImage || (isGptImage && imageUrls.length > 0)));
  if (isGptGif && config.ratio !== 'auto') throw new Error('GIF 输出不支持比例名称，请选择 auto 或显式像素尺寸。');
  const explicitSize = typeof params?.size === 'string' && params.size.trim() ? params.size.trim() : isGptGif ? config.ratio : undefined;

  return {
    _kind: "image",
    prompt,
    count: isKlingSeries ? 1 : config.count,
    ...(explicitSize ? { size: explicitSize } : !omitAspectRatio ? { aspect_ratio: config.ratio } : {}),
    ...(!omitResolution ? { resolution: resolvedRes } : {}),
    ...(imageUrls.length > 0 ? { image_urls: imageUrls } : {}),
    ...(mergedImageVideoUrls.length > 0 ? { video_urls: mergedImageVideoUrls } : {}),
    ...(videoUrl.length ? { video_url: videoUrl } : {}),
    ...(paramDocumentUrls.length > 0 ? { document_urls: paramDocumentUrls } : {}),
    ...(typeof params?.quality === "string" && params.quality.trim() ? { quality: params.quality.trim() } : {}),
    ...(outputFormat ? { output_format: outputFormat } : {}),
    ...(typeof params?.output_compression === "number" && Number.isInteger(params.output_compression)
      ? { output_compression: params.output_compression }
      : {}),
    ...(typeof params?.background === "string" && params.background.trim() ? { background: params.background.trim() } : {}),
    ...(typeof params?.moderation === "string" && params.moderation.trim() ? { moderation: params.moderation.trim() } : {}),
    ...(typeof params?.thinking_level === "string" && params.thinking_level.trim() ? { thinking_level: params.thinking_level.trim() } : {}),
    ...(typeof params?.media_resolution === "string" && params.media_resolution.trim() ? { media_resolution: params.media_resolution.trim() } : {}),
    ...(typeof params?.task === "string" && params.task.trim() ? { task: params.task.trim() } : {}),
    ...(typeof params?.generation_type === "string" && params.generation_type.trim() ? { generation_type: params.generation_type.trim() } : {}),
    ...(typeof params?.mime_type === "string" && params.mime_type.trim() ? { mime_type: params.mime_type.trim() } : {}),
    ...(typeof params?.system_instruction === "string" && params.system_instruction.trim() ? { system_instruction: params.system_instruction } : {}),
    ...(typeof params?.mask_url === "string" && params.mask_url.trim() ? { mask_url: params.mask_url.trim() } : {}),
    ...(typeof params?.markup_url === "string" && params.markup_url.trim() ? { markup_url: params.markup_url.trim() } : {}),
    ...(typeof params?.markup === "string" && params.markup.trim()
      ? { markup: params.markup.trim() }
      : params?.markup && typeof params.markup === "object" && !Array.isArray(params.markup)
        ? { markup: params.markup }
        : {}),
    ...(typeof params?.frame_count === "number" && Number.isInteger(params.frame_count) ? { frame_count: params.frame_count } : {}),
    ...(typeof params?.frame_duration_ms === "number" && Number.isInteger(params.frame_duration_ms) ? { frame_duration_ms: params.frame_duration_ms } : {}),
    ...(gptSvgConfig ? { svg: gptSvgConfig } : {}),
    ...(typeof params?.safety_identifier === "string" && params.safety_identifier.trim() ? { safety_identifier: params.safety_identifier.trim() } : {}),
    ...(typeof params?.google_search === "boolean" ? { google_search: params.google_search } : {}),
    ...(typeof params?.google_image_search === "boolean" ? { google_image_search: params.google_image_search } : {}),
    ...(typeof params?.image_search === "boolean" ? { image_search: params.image_search } : {}),
    ...(typeof params?.layer_decomposition === "boolean" ? { layer_decomposition: params.layer_decomposition } : {}),
    ...(params?.layer_decomposition_options && typeof params.layer_decomposition_options === "object" && !Array.isArray(params.layer_decomposition_options)
      ? { layer_decomposition_options: params.layer_decomposition_options }
      : {}),
    ...(params?.optimize_prompt_options && typeof params.optimize_prompt_options === "object" && !Array.isArray(params.optimize_prompt_options)
      ? { optimize_prompt_options: params.optimize_prompt_options }
      : {}),
    ...(typeof params?.grounding === "boolean" ? { grounding: params.grounding } : {}),
    ...(typeof params?.safety_tolerance === "number" && Number.isFinite(params.safety_tolerance) ? { safety_tolerance: params.safety_tolerance } : {}),
    ...(typeof params?.sequential_image_generation === "string" && params.sequential_image_generation.trim() ? { sequential_image_generation: params.sequential_image_generation.trim() } : {}),
    ...(klingSeriesOptions ? { sequential_image_generation_options: klingSeriesOptions } : {}),
    ...(typeof params?.watermark === "boolean" ? { watermark: params.watermark } : {}),
    ...(typeof params?.complexity === "string" && params.complexity.trim() ? { complexity: params.complexity.trim() } : {}),
    ...(typeof params?.nsfw_check === "boolean" ? { nsfw_check: params.nsfw_check } : {}),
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
  const preset = GENERATION_MODELS.find(
    (model) =>
      model.kind === kind &&
      (model.id === modelId || model.aliases.some((id) => id === modelId)),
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
  assets: Record<string, Pick<MediaAsset, "kind"> & Partial<Pick<MediaAsset, "width" | "height" | "duration">> & { sizeBytes?: number }>,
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
        config.provider !== "byok" && !isMultimodalReferenceModel(config.model) && config.model !== FAL_VIDEO_UPSCALE_MODEL
      )
        if (asset.kind !== "image")
          throw new Error("当前模型只接受图片参考，请移除视频或音频引用。");
      return {
        role: reference.role,
        kind: asset.kind,
        width: asset.width, height: asset.height, duration: asset.duration,
        ...(typeof asset.sizeBytes === "number" ? { sizeBytes: asset.sizeBytes } : {}),
        dataUri: asset.kind === "video"
          ? "data:video/mp4;base64,YQ=="
          : asset.kind === "audio"
            ? "data:audio/mpeg;base64,YQ=="
            : "data:image/png;base64,YQ==",
      };
    });
    if (kind === 'video' && config.provider === 'byok' && config.parameters?.draft_task_id !== undefined) {
      buildByokMediaInput('video',prompt,config,prepared);
      return undefined;
    }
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
      const spec = openkinoModelSpec(config.model);
      if (spec) {
        const modelLabel = generationModel(kind, config.model)?.label ?? config.model;
        const imgRefs = prepared.filter(r => r.kind === "image");
        const vidRefs = prepared.filter(r => r.kind === "video");
        const audRefs = prepared.filter(r => r.kind === "audio");
        const totalRefs = prepared.length;

        if (spec.references === "none" && totalRefs > 0) {
          throw new Error(`${modelLabel} 不支持参考素材输入，请移除参考连接。`);
        }
        if (vidRefs.length > 0 && spec.maxVideos === 0) {
          throw new Error(`${modelLabel} 不支持视频参考，请移除视频引用。`);
        }
        if (audRefs.length > 0 && spec.maxAudios === 0) {
          throw new Error(`${modelLabel} 不支持音频参考，请移除音频引用。`);
        }
        if (imgRefs.length > 0 && spec.maxImages === 0) {
          throw new Error(`${modelLabel} 不支持图片参考，请移除图片引用。`);
        }

        const isEditMode = kind === "video" && config.mode === "视频编辑";
        const isExtendMode = kind === "video" && config.mode === "视频续写";
        const isFirstFrameMode = kind === "video" && config.mode === "首帧";
        const isFirstLastFrameMode = kind === "video" && config.mode === "首尾帧";

        if (isFirstFrameMode) {
          if (imgRefs.length > 1) {
            throw new Error(`${modelLabel} 首帧模式最多支持 1 张图片，当前有 ${imgRefs.length} 张。`);
          }
          if (vidRefs.length > 0 || audRefs.length > 0) {
            throw new Error(`${modelLabel} 首帧模式仅支持图片参考，请移除视频或音频引用。`);
          }
        }
        if (isFirstLastFrameMode) {
          if (imgRefs.length > 2) {
            throw new Error(`${modelLabel} 首尾帧模式最多支持 2 张图片，当前有 ${imgRefs.length} 张。`);
          }
          if (vidRefs.length > 0 || audRefs.length > 0) {
            throw new Error(`${modelLabel} 首尾帧模式仅支持图片参考，请移除视频或音频引用。`);
          }
          const hasExplicitFirst = imgRefs.some(r => r.role === "first-frame");
          const hasExplicitLast = imgRefs.some(r => r.role === "last-frame");
          const hasUntaggedImg = imgRefs.some(r => r.role !== "first-frame" && r.role !== "last-frame");
          if (hasExplicitLast && !hasExplicitFirst && !hasUntaggedImg && config.model !== "openkino/happywan") {
            throw new Error(`${modelLabel} 首尾帧模式不能仅设置尾帧，请先提供首帧图片。`);
          }
        }
        if (isEditMode && vidRefs.length === 0) {
          throw new Error(`${modelLabel} 视频编辑模式至少需要 1 段参考视频。`);
        }
        if (isExtendMode) {
          if (vidRefs.length === 0) {
            throw new Error(`${modelLabel} 视频续写模式至少需要 1 段参考视频。`);
          }
          if (audRefs.length > 0) {
            throw new Error(`${modelLabel} 视频续写模式不支持音频参考，请移除音频引用。`);
          }
          if (config.model === "openkino/kling-4.0-flash" && imgRefs.length > 0) {
            throw new Error(`${modelLabel} 视频续写模式不支持图片参考，请移除图片引用。`);
          }
          if (config.model === "openkino/kling-4.0" && imgRefs.length > 1) {
            throw new Error(`${modelLabel} 视频续写模式最多支持 1 张尾帧图片。`);
          }
        }

        if (imgRefs.length > spec.maxImages) {
          throw new Error(`${modelLabel} 最多支持 ${spec.maxImages} 张参考图片，当前有 ${imgRefs.length} 张。`);
        }
        if (vidRefs.length > spec.maxVideos) {
          throw new Error(`${modelLabel} 最多支持 ${spec.maxVideos} 段参考视频，当前有 ${vidRefs.length} 段。`);
        }
        if (audRefs.length > spec.maxAudios) {
          throw new Error(`${modelLabel} 最多支持 ${spec.maxAudios} 段参考音频，当前有 ${audRefs.length} 段。`);
        }
        if (spec.maxTotalReferences !== undefined && totalRefs > spec.maxTotalReferences) {
          throw new Error(`${modelLabel} 最多支持 ${spec.maxTotalReferences} 个参考素材，当前有 ${totalRefs} 个。`);
        }
        if (spec.maxVideoRefSeconds !== undefined && vidRefs.length > 0) {
          const totalVideoSec = vidRefs.reduce((sum, ref) => sum + (ref.duration ?? 0), 0);
          if (totalVideoSec > spec.maxVideoRefSeconds + 0.2) {
            throw new Error(`${modelLabel} 的参考视频总时长不能超过 ${spec.maxVideoRefSeconds} 秒，当前为 ${totalVideoSec.toFixed(1)} 秒。`);
          }
        }
        if (audRefs.length > 0) {
          for (const ref of audRefs) {
            if (typeof ref.duration === "number" && ref.duration > 0) {
              if (spec.minAudioClipSeconds !== undefined && ref.duration < spec.minAudioClipSeconds - 0.05) {
                throw new Error(`${modelLabel} 单段参考音频时长需至少 ${spec.minAudioClipSeconds} 秒，当前为 ${ref.duration.toFixed(1)} 秒。`);
              }
              if (spec.maxAudioClipSeconds !== undefined && ref.duration > spec.maxAudioClipSeconds + 0.2) {
                throw new Error(`${modelLabel} 单段参考音频时长不能超过 ${spec.maxAudioClipSeconds} 秒，当前为 ${ref.duration.toFixed(1)} 秒。`);
              }
            }
          }
          if (spec.maxAudioRefSeconds !== undefined) {
            const totalAudioSec = audRefs.reduce((sum, ref) => sum + (ref.duration ?? 0), 0);
            if (totalAudioSec > spec.maxAudioRefSeconds + 0.2) {
              throw new Error(`${modelLabel} 的参考音频总时长不能超过 ${spec.maxAudioRefSeconds} 秒，当前为 ${totalAudioSec.toFixed(1)} 秒。`);
            }
          }
        }
        for (const ref of prepared) {
          if (typeof ref.sizeBytes === "number" && ref.sizeBytes > OPENKINO_MEDIA_UPLOAD_MAX_BYTES) {
            throw new Error(`${modelLabel} 单个参考素材不能超过 64 MiB。`);
          }
        }
        if (spec.maxCombinedRefBytes !== undefined) {
          const totalRefBytes = prepared.reduce((sum, ref) => sum + (typeof ref.sizeBytes === "number" ? ref.sizeBytes : 0), 0);
          if (totalRefBytes > spec.maxCombinedRefBytes) {
            const limitMiB = Math.round(spec.maxCombinedRefBytes / (1024 * 1024));
            throw new Error(`${modelLabel} 参考素材总大小不能超过 ${limitMiB} MiB。`);
          }
        }

        if (!spec.modes.includes(config.mode)) throw new Error(`${modelLabel} 不支持模式 ${config.mode}。`);
        if (!spec.ratios.includes(config.ratio)) throw new Error(`${modelLabel} 不支持比例 ${config.ratio}。`);
        if (!spec.counts.includes(plan.outputsPerRequest)) throw new Error(`${modelLabel} 不支持生成数量 ${config.count}。`);
        const resLower = (config.resolution ?? "").trim().toLowerCase();
        const resMatches = spec.resolutions.some(candidate => candidate.toLowerCase() === resLower);
        if (!resMatches) {
          throw new Error(`${modelLabel} 不支持分辨率 ${config.resolution}，可选：${spec.resolutions.join(" / ")}。`);
        }

        if (kind === "video" && !(isEditMode && spec.durations.includes(-1)) && !spec.durations.includes(config.duration)) {
          const minDur = spec.durations.find(duration => duration > 0);
          const maxDur = spec.durations[spec.durations.length - 1];
          throw new Error(`${modelLabel} 视频时长需在 ${minDur}–${maxDur} 秒之间，当前为 ${config.duration} 秒。`);
        }

        const params = config.parameters && typeof config.parameters === "object" ? config.parameters : undefined;
        if (kind === "video" && params?.audio_setting === "origin") {
          if (vidRefs.length === 0) {
            throw new Error(`${modelLabel} 保留原视频音频（audio_setting=origin）需要连接参考视频。`);
          }
          if (
            isExtendMode ||
            isFirstFrameMode ||
            isFirstLastFrameMode ||
            (config.model === "openkino/kling-4.0-flash" && isEditMode)
          ) {
            throw new Error(`${modelLabel} 当前模式不支持 audio_setting=origin。`);
          }
        }

        const effectiveResUpper = (canonicalOpenkinoResolution(config.resolution, spec) ?? "").toUpperCase();
        const taskVal = typeof params?.task === "string" ? params.task.trim() : undefined;
        const genTypeVal = typeof params?.generation_type === "string" ? params.generation_type.trim() : undefined;
        const outFmtVal = typeof params?.output_format === "string" ? params.output_format.trim().toLowerCase() : undefined;
        const bgVal = typeof params?.background === "string" ? params.background.trim().toLowerCase() : undefined;

        const isNb3 = config.model === "openkino/nano-banana-3" || config.model === "openkino/nano-banana-3-ext";
        const isNb3Upscale = isNb3 && (taskVal === "upscale" || genTypeVal === "upscale");
        const isNb3Svg = isNb3 && (taskVal === "svg" || taskVal === "svg_layering" || genTypeVal === "svg_layering" || outFmtVal === "svg");
        if (isNb3Upscale) {
          if (effectiveResUpper === "1K") {
            throw new Error(`${modelLabel} 超分任务不支持 1K，请选择 2K / 4K / 8K。`);
          }
          if (imgRefs.length === 0) {
            throw new Error(`${modelLabel} 超分任务需要至少 1 张参考图片。`);
          }
        }
        if (isNb3Svg) {
          if (effectiveResUpper === "4K" || effectiveResUpper === "8K") {
            throw new Error(`${modelLabel} SVG 分层模式仅支持 1K 或 2K，不支持 ${effectiveResUpper}。`);
          }
          if (bgVal === "transparent" || bgVal === "opaque") {
            throw new Error(`${modelLabel} SVG 分层模式不支持 background=${bgVal}，请留空或设为 auto。`);
          }
        }
        if (config.model === "openkino/nano-banana-3" && params?.google_image_search === true && params?.google_search !== true) {
          throw new Error(`${modelLabel} 开启 Google 图片搜索时必须同时开启 Google 搜索。`);
        }

        const isGptImage26 = config.model === "openkino/gpt-image-2.6-flare" || config.model === "openkino/gpt-image-2.6-sunburst";
        const isGptImage = isGptImage26 || config.model === "openkino/gpt-image-2";
        if (isGptImage26 && outFmtVal === "gif" && bgVal === "transparent") {
          throw new Error(`${modelLabel} GIF 输出不支持透明背景（background=transparent）。`);
        }
        if (isGptImage26 && outFmtVal === "svg" && config.count > 1) {
          throw new Error(`${modelLabel} SVG 输出仅支持生成 1 张（count=1）。`);
        }
        if (isGptImage && params?.output_compression !== undefined) {
          if (outFmtVal !== "jpeg" && outFmtVal !== "jpg" && outFmtVal !== "webp") {
            throw new Error(`${modelLabel} output_compression 仅支持 jpeg 或 webp 输出格式。`);
          }
          if (typeof params.output_compression !== "number" || !Number.isInteger(params.output_compression) || params.output_compression < 0 || params.output_compression > 100) {
            throw new Error(`${modelLabel} output_compression 需为 0–100 之间的整数。`);
          }
        }

        if (config.model === "openkino/suno") {
          const isSunoCustom = config.mode === "歌词成曲";
          if (isSunoCustom && typeof params?.title === "string" && params.title.trim().length > 80) {
            throw new Error("Suno 歌名不能超过 80 个字符。");
          }

        }

        const allowsEmptyByMedia = Boolean(spec.allowEmptyPromptWithMedia)
          && totalRefs > 0
          && (!spec.allowEmptyPromptModes
            || spec.allowEmptyPromptModes.includes(config.mode)
            || (config.mode === "标准" && spec.allowEmptyPromptModes.includes(spec.modes[0])));
        const allowsEmptySunoInstrumental = config.model === "openkino/suno"
          && config.mode === "歌词成曲"
          && params?.instrumental === true;
        const allowsEmptyBananaTask = isNb3Upscale || (isNb3Svg && imgRefs.length > 0);
        const allowsEmptySeedreamDecomp = config.model === "openkino/seedream-5.5"
          && params?.layer_decomposition === true
          && imgRefs.length === 1;
        if (!requestPrompt.trim() && !allowsEmptyByMedia && !allowsEmptySunoInstrumental && !allowsEmptyBananaTask && !allowsEmptySeedreamDecomp) {
          throw new Error("请填写提示词");
        }
        buildByokMediaInput(kind,requestPrompt,{...config,count:plan.outputsPerRequest},prepared);
        return undefined;
      }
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

/** Composer summary; gateway prices are fetched when preparing an approval. */
export function generationBillingSummary(
  kind: NodeKind,
  config: GenerationConfig,
  referenceCount: number,
  locale: DesktopLocale = "zh-CN",
  presentation: "full" | "canvas" = "full",
) {
  if (MOCK_PROVIDER_ENABLED && config.provider === "mock") return "Mock · 0";
  if (kind === 'audio' && config.provider === 'fal' && isFalAudioEndpoint(config.model) && !falAudioPresetMode(config)) return falMusicBilling(config, locale);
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
    if (selected === hostedDefault.model || (!openkinoModelSpec(selected) && !isLocalCliProvider(generationModel(kind, selected)?.provider)))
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
    const defaultRatio = "defaultRatio" in preset && typeof preset.defaultRatio === "string" && ratios.includes(preset.defaultRatio)
      ? preset.defaultRatio
      : undefined;
    const defaultResolution = "defaultResolution" in preset && typeof preset.defaultResolution === "string" && preset.resolutions.includes(preset.defaultResolution)
      ? preset.defaultResolution
      : undefined;
    return {
      ...config,
      ratio: defaultRatio ?? (kind === "video" && ratios.includes("16:9") ? "16:9" : ratios[0]),
      resolution: defaultResolution ?? preset.resolutions[0],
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
