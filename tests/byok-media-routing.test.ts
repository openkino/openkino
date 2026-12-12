import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";
import { applyCommand, createProject, createNode } from "../packages/shared/domain/domain";
import { byokService } from "../packages/shared/ipc/byok";
import { modelParameterFields } from "../packages/shared/ipc/platform-generation";
import type { ProviderSettings } from "../packages/shared/ipc/types";
import { promptDocumentText, supportsPromptProviderReferences } from "../packages/shared/media/prompt-document";
import { buildFalPrompt } from "../packages/shared/models/fal-prompt";
import {
  buildByokMediaInput,
  configuredGeneration,
  generationModel,
  generationPreflightIssue,
  normalizeGenerationConfigProvider,
  providerRequestPlan,
  videoModeRatios,
} from "../packages/shared/models/generation-ui";
import { intRange, MUSE_COMBINED_REF_MAX_BYTES, OPENKINO_MEDIA_UPLOAD_MAX_BYTES, OPENKINO_MODEL_SPECS, openkinoModelSpec } from "../packages/shared/models/openkino-models";
import { videoInputModeError } from "../packages/shared/media/video-inputs";
import { prepareCanvasVideoFiles } from "../apps/desktop/main/canvas/canvas-generation-plan";
import { ByokMediaClient } from "../apps/desktop/main/generation/byok-client";
import { FalError } from "../apps/desktop/main/generation/fal";

const tempDirs: string[] = [];

const SAMPLE_PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82]);
const SAMPLE_PNG_2 = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 83]);
const SAMPLE_MP4 = Buffer.from([0, 0, 0, 20, 102, 116, 121, 112, 105, 115, 111, 109, 0, 0, 2, 0]);
const SAMPLE_MP3 = Buffer.from([73, 68, 51, 3, 0, 0, 0, 0, 0, 10, 255, 251, 144, 0, 0, 0]);

const SAMPLE_PNG_URI = `data:image/png;base64,${SAMPLE_PNG.toString("base64")}`;
const SAMPLE_PNG_2_URI = `data:image/png;base64,${SAMPLE_PNG_2.toString("base64")}`;
const SAMPLE_MP4_URI = `data:video/mp4;base64,${SAMPLE_MP4.toString("base64")}`;
const SAMPLE_MP3_URI = `data:audio/mpeg;base64,${SAMPLE_MP3.toString("base64")}`;

afterEach(async () => {
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe("OpenKino Cloud single-source-of-truth capability registry", () => {
  it("defines exact durations, resolutions, modes, ratios and fields for all 17 visible models + nano-banana-3-ext", () => {
    const svc = byokService("openkino");
    const visibleIds = [
      ...(svc.defaultImageModels ?? []).map(m => m.id),
      ...(svc.defaultVideoModels ?? []).map(m => m.id),
      ...(svc.defaultAudioModels ?? []).map(m => m.id),
    ];
    expect(visibleIds).toHaveLength(17);
    for (const id of [...visibleIds, "openkino/nano-banana-3-ext"]) {
      const spec = openkinoModelSpec(id);
      expect(spec, `missing spec for ${id}`).toBeDefined();
      const preset = generationModel(spec!.kind, id);
      expect(preset?.provider).toBe("byok");
      expect(preset?.resolutions).toEqual(spec!.resolutions);
      expect(preset?.durations).toEqual(spec!.durations);
      expect(preset?.modes).toEqual(spec!.modes);
    }

    // Video specs
    expect(OPENKINO_MODEL_SPECS["openkino/magi-2"].durations).toEqual(intRange(4, 30));
    expect(OPENKINO_MODEL_SPECS["openkino/magi-2"].resolutions).toEqual(["1080p"]);
    expect(OPENKINO_MODEL_SPECS["openkino/magi-2"].modes).toEqual(["全能参考", "首尾帧"]);
    expect(videoModeRatios("openkino/magi-2", "首尾帧")).toEqual(["auto", "16:9", "9:16", "1:1", "4:3", "3:4"]);
    expect(videoModeRatios("openkino/magi-2", "首尾帧")).not.toContain("21:9");

    expect(OPENKINO_MODEL_SPECS["openkino/happywan"].durations).toEqual(intRange(2, 45));
    expect(OPENKINO_MODEL_SPECS["openkino/happywan"].resolutions).toEqual(["480P", "720P", "1080P"]);
    expect(OPENKINO_MODEL_SPECS["openkino/happywan"].defaultResolution).toBe("720P");
    expect(videoModeRatios("openkino/happywan", "视频编辑")).toEqual(["adaptive"]);
    expect(videoModeRatios("openkino/happywan", "视频续写")).toEqual(["adaptive"]);

    expect(OPENKINO_MODEL_SPECS["openkino/seedance-2.5"].durations).toEqual(intRange(4, 30));
    expect(OPENKINO_MODEL_SPECS["openkino/seedance-2.5"].resolutions).toEqual(["480p", "720p", "1080p", "4k"]);
    expect(videoModeRatios("openkino/seedance-2.5", "首尾帧")).toEqual(["adaptive"]);

    expect(OPENKINO_MODEL_SPECS["openkino/seedance-2.5-flash"].durations).toEqual(intRange(4, 30));
    expect(OPENKINO_MODEL_SPECS["openkino/seedance-2.5-flash"].resolutions).toEqual(["480p", "720p"]);
    expect(modelParameterFields("openkino/seedance-2.5-flash").map(f => f.key)).toContain("web_search");

    expect(OPENKINO_MODEL_SPECS["openkino/kling-4.0"].durations).toEqual(intRange(3, 30));
    expect(OPENKINO_MODEL_SPECS["openkino/kling-4.0"].resolutions).toEqual(["720p", "1080p"]);
    expect(OPENKINO_MODEL_SPECS["openkino/kling-4.0"].maxTotalReferences).toBe(15);
    expect(videoModeRatios("openkino/kling-4.0", "视频编辑")).toEqual(["auto"]);

    expect(OPENKINO_MODEL_SPECS["openkino/kling-4.0-flash"].durations).toEqual(intRange(3, 20));
    expect(OPENKINO_MODEL_SPECS["openkino/kling-4.0-flash"].resolutions).toEqual(["720p"]);
    expect(OPENKINO_MODEL_SPECS["openkino/kling-4.0-flash"].modes).toEqual(["全能参考", "首帧", "视频编辑", "视频续写"]);
    expect(OPENKINO_MODEL_SPECS["openkino/kling-4.0-flash"].maxAudios).toBe(0);
    expect(videoModeRatios("openkino/kling-4.0-flash", "首帧")).toEqual(["auto"]);
    expect(videoModeRatios("openkino/kling-4.0-flash", "视频编辑")).toEqual(["16:9", "9:16", "1:1", "21:9"]);

    expect(OPENKINO_MODEL_SPECS["openkino/vidu-q3-pro"].durations).toEqual(intRange(1, 16));
    expect(OPENKINO_MODEL_SPECS["openkino/vidu-q3-pro"].resolutions).toEqual(["540p", "720p", "1080p"]);
    expect(OPENKINO_MODEL_SPECS["openkino/vidu-q3-pro"].modes).toEqual(["首尾帧"]);

    expect(OPENKINO_MODEL_SPECS["openkino/muse-video"].durations).toEqual(intRange(2, 10));
    expect(OPENKINO_MODEL_SPECS["openkino/muse-video"].defaultDuration).toBe(10);
    expect(OPENKINO_MODEL_SPECS["openkino/muse-video"].resolutions).toEqual(["720p"]);

    // Image specs
    expect(OPENKINO_MODEL_SPECS["openkino/nano-banana-3"].resolutions).toEqual(["1K", "2K", "4K", "8K"]);
    expect(OPENKINO_MODEL_SPECS["openkino/nano-banana-3"].defaultResolution).toBe("2K");
    expect(modelParameterFields("openkino/nano-banana-3").map(f => f.key)).toEqual(
      expect.arrayContaining(["media_resolution", "layer_decomposition", "google_image_search"]),
    );
    expect(OPENKINO_MODEL_SPECS["openkino/nano-banana-3-ext"].resolutions).toEqual(["1K", "2K", "4K", "8K"]);
    expect(OPENKINO_MODEL_SPECS["openkino/nano-banana-3-ext"].counts).toEqual([1]);
    expect(modelParameterFields("openkino/nano-banana-3-ext").map(f => f.key)).toContain("media_resolution");
    expect(OPENKINO_MODEL_SPECS["openkino/seedream-5.5"].resolutions).toEqual(["1K", "1.5K", "2K", "4K"]);
    expect(OPENKINO_MODEL_SPECS["openkino/seedream-5.5"].ratios).toContain("auto");
    expect(modelParameterFields("openkino/seedream-5.5").map(f => f.key)).toContain("layer_decomposition");
    expect(OPENKINO_MODEL_SPECS["openkino/gpt-image-2.6-flare"].resolutions).toEqual(["1K", "2K", "4K"]);
    expect(modelParameterFields("openkino/gpt-image-2.6-flare").map(f => f.key)).toEqual(
      expect.arrayContaining(["output_compression", "moderation"]),
    );
    expect(OPENKINO_MODEL_SPECS["openkino/gpt-image-2.6-sunburst"].resolutions).toEqual(["1K", "2K", "4K"]);
    expect(OPENKINO_MODEL_SPECS["openkino/gpt-image-2"].resolutions).toEqual(["1K", "2K", "4K"]);
    expect(modelParameterFields("openkino/gpt-image-2").map(f => f.key)).toEqual(
      expect.arrayContaining(["output_compression", "moderation"]),
    );
    expect(OPENKINO_MODEL_SPECS["openkino/flux-3"].resolutions).toEqual(["768sq", "1K", "1.5K", "2K", "4K"]);
    expect(OPENKINO_MODEL_SPECS["openkino/kling-image-4"].resolutions).toEqual(["2K", "4K", "8K"]);
    expect(OPENKINO_MODEL_SPECS["openkino/kling-image-4"].defaultResolution).toBe("2K");
    expect(OPENKINO_MODEL_SPECS["openkino/kling-image-4"].counts).toEqual([1, 2, 4, 6, 9]);
    expect(modelParameterFields("openkino/kling-image-4").map(f => f.key)).toContain("sequential_max_images");
    expect(OPENKINO_MODEL_SPECS["openkino/muse-image"].resolutions).toEqual(["auto"]);
    expect(modelParameterFields("openkino/seedance-2.5").map(f => f.key)).toContain("web_search");

    // Preset propagates allowEmptyPromptModes
    const klingPreset = generationModel("video", "openkino/kling-4.0");
    expect(klingPreset && "allowEmptyPromptModes" in klingPreset ? klingPreset.allowEmptyPromptModes : undefined).toEqual(["首尾帧"]);
    const klingFlashPreset = generationModel("video", "openkino/kling-4.0-flash");
    expect(klingFlashPreset && "allowEmptyPromptModes" in klingFlashPreset ? klingFlashPreset.allowEmptyPromptModes : undefined).toEqual(["首帧"]);

    // Audio spec
    expect(OPENKINO_MODEL_SPECS["openkino/suno"].modes).toEqual(["描述成曲", "歌词成曲"]);
    expect(OPENKINO_MODEL_SPECS["openkino/suno"].resolutions).toEqual(["mp3", "m4a", "wav"]);
    expect(modelParameterFields("openkino/suno").find(f => f.key === "title")?.maxLength).toBe(80);
    expect(modelParameterFields("openkino/suno").map(f => f.key)).toEqual([
      "version",
      "instrumental",
      "style",
      "title",
      "negative_tags",
      "vocal_gender",
      "duration",
      "max_mode",
      "auto_lyrics",
      "variety",
    ]);
  });

  it("respects defaultResolution and defaultRatio in configuredGeneration", () => {
    const baseSettings = {
      provider: "fal",
      imageModel: "openkino/kling-image-4",
      videoModel: "openkino/happywan",
      audioModel: "openkino/suno",
    } as ProviderSettings;

    const imgCfg = configuredGeneration("image", baseSettings);
    expect(imgCfg.resolution).toBe("2K");
    expect(imgCfg.ratio).toBe("auto");

    const vidCfg = configuredGeneration("video", baseSettings);
    expect(vidCfg.resolution).toBe("720P");
    expect(vidCfg.mode).toBe("全能参考");
    expect(vidCfg.duration).toBe(5);

    const audCfg = configuredGeneration("audio", baseSettings);
    expect(audCfg.resolution).toBe("mp3");
    expect(audCfg.ratio).toBe("原声");
    expect(audCfg.mode).toBe("描述成曲");
  });

  it("enforces model-specific resolution, duration, reference and empty-prompt preflight rules", () => {
    // Resolution rejections
    expect(
      generationPreflightIssue(
        "video",
        { provider: "byok", model: "openkino/seedance-2.5-flash", ratio: "16:9", resolution: "1080p", duration: 5, count: 1, mode: "全能参考" },
        "neon rain",
        [],
        {},
      ),
    ).toMatch(/分辨率/);

    expect(
      generationPreflightIssue(
        "video",
        { provider: "byok", model: "openkino/magi-2", ratio: "16:9", resolution: "480p", duration: 5, count: 1, mode: "全能参考" },
        "neon rain",
        [],
        {},
      ),
    ).toMatch(/分辨率/);

    expect(
      generationPreflightIssue(
        "image",
        { provider: "byok", model: "openkino/seedream-5.5", ratio: "1:1", resolution: "8K", duration: 0, count: 1, mode: "标准" },
        "editorial portrait",
        [],
        {},
      ),
    ).toMatch(/分辨率/);

    // Duration rejections
    expect(
      generationPreflightIssue(
        "video",
        { provider: "byok", model: "openkino/magi-2", ratio: "16:9", resolution: "1080p", duration: 3, count: 1, mode: "全能参考" },
        "too short",
        [],
        {},
      ),
    ).toMatch(/4–30/);

    expect(
      generationPreflightIssue(
        "video",
        { provider: "byok", model: "openkino/happywan", ratio: "16:9", resolution: "720P", duration: 45, count: 1, mode: "全能参考" },
        "valid 45s",
        [],
        {},
      ),
    ).toBeUndefined();

    expect(
      generationPreflightIssue(
        "video",
        { provider: "byok", model: "openkino/happywan", ratio: "16:9", resolution: "720P", duration: 46, count: 1, mode: "全能参考" },
        "too long",
        [],
        {},
      ),
    ).toMatch(/2–45/);

    expect(
      generationPreflightIssue(
        "video",
        { provider: "byok", model: "openkino/kling-4.0-flash", ratio: "16:9", resolution: "720p", duration: 21, count: 1, mode: "全能参考" },
        "too long for flash",
        [],
        {},
      ),
    ).toMatch(/3–20/);

    // Audio ref rejected on kling-4.0-flash (maxAudios: 0)
    expect(
      generationPreflightIssue(
        "video",
        { provider: "byok", model: "openkino/kling-4.0-flash", ratio: "16:9", resolution: "720p", duration: 5, count: 1, mode: "全能参考" },
        "music beat",
        [{ edgeId: "e1", sourceNodeId: "a1", role: "reference", assetId: "aud1" }],
        { aud1: { kind: "audio", duration: 5 } },
      ),
    ).toMatch(/不支持音频参考/);

    // Video ref rejected on muse-video (maxVideos: 0)
    expect(
      generationPreflightIssue(
        "video",
        { provider: "byok", model: "openkino/muse-video", ratio: "16:9", resolution: "720p", duration: 10, count: 1, mode: "全能参考" },
        "motion",
        [{ edgeId: "e1", sourceNodeId: "v1", role: "reference", assetId: "vid1" }],
        { vid1: { kind: "video", duration: 5 } },
      ),
    ).toMatch(/不支持视频参考/);

    // Empty prompt allowed on HappyWan with media, Kling 4.0 首尾帧 with media, Suno custom+instrumental, Nano Banana 3 upscale
    expect(
      generationPreflightIssue(
        "video",
        { provider: "byok", model: "openkino/happywan", ratio: "16:9", resolution: "720P", duration: 5, count: 1, mode: "首尾帧" },
        "",
        [{ edgeId: "e1", sourceNodeId: "i1", role: "first-frame", assetId: "img1" }],
        { img1: { kind: "image" } },
      ),
    ).toBeUndefined();

    expect(
      generationPreflightIssue(
        "video",
        { provider: "byok", model: "openkino/kling-4.0", ratio: "16:9", resolution: "720p", duration: 5, count: 1, mode: "首尾帧" },
        "",
        [{ edgeId: "e1", sourceNodeId: "i1", role: "first-frame", assetId: "img1" }],
        { img1: { kind: "image" } },
      ),
    ).toBeUndefined();

    expect(
      generationPreflightIssue(
        "video",
        { provider: "byok", model: "openkino/kling-4.0", ratio: "16:9", resolution: "720p", duration: 5, count: 1, mode: "全能参考" },
        "",
        [{ edgeId: "e1", sourceNodeId: "i1", role: "reference", assetId: "img1" }],
        { img1: { kind: "image" } },
      ),
    ).toMatch(/提示词/);

    expect(
      generationPreflightIssue(
        "audio",
        { provider: "byok", model: "openkino/suno", ratio: "原声", resolution: "mp3", duration: 0, count: 1, mode: "歌词成曲", parameters: { instrumental: true, style: "lo-fi jazz" } },
        "",
        [],
        {},
      ),
    ).toBeUndefined();

    expect(
      generationPreflightIssue(
        "image",
        { provider: "byok", model: "openkino/nano-banana-3", ratio: "1:1", resolution: "4K", duration: 0, count: 1, mode: "标准", parameters: { task: "upscale" } },
        "",
        [{ edgeId: "e1", sourceNodeId: "i1", role: "reference", assetId: "img1" }],
        { img1: { kind: "image" } },
      ),
    ).toBeUndefined();
  });
});

describe("OpenKino Cloud prompt mention styles & payload builder", () => {
  it("formats prompt references using HappyWan plain-zh, Seedance at-zh, and MAGI/Kling at-en even for image-only refs", () => {
    const assets = {
      aImg: { kind: "image" as const },
      aVid: { kind: "video" as const },
      aAud: { kind: "audio" as const },
    };
    const refs = [
      { edgeId: "e1", sourceNodeId: "n1", role: "reference" as const, assetId: "aImg" },
      { edgeId: "e2", sourceNodeId: "n2", role: "reference" as const, assetId: "aVid" },
      { edgeId: "e3", sourceNodeId: "n3", role: "reference" as const, assetId: "aAud" },
    ];
    const doc = {
      version: 1 as const,
      parts: [
        { type: "text" as const, text: "Keep " },
        { type: "reference" as const, id: "p1", edgeId: "e1", sourceNodeId: "n1", label: "角色" },
        { type: "text" as const, text: " with motion from " },
        { type: "reference" as const, id: "p2", edgeId: "e2", sourceNodeId: "n2", label: "动作" },
        { type: "text" as const, text: " and sound " },
        { type: "reference" as const, id: "p3", edgeId: "e3", sourceNodeId: "n3", label: "配乐" },
      ],
    };
    const raw = promptDocumentText(doc);

    expect(buildFalPrompt(raw, refs, "openkino/happywan", doc, assets)).toBe(
      "Keep 图1 with motion from 视频1 and sound 音频1",
    );
    expect(buildFalPrompt(raw, refs, "openkino/seedance-2.5", doc, assets)).toBe(
      "Keep @图片1 with motion from @视频1 and sound @音频1",
    );
    expect(buildFalPrompt(raw, refs, "openkino/magi-2", doc, assets)).toBe(
      "Keep @Image1 with motion from @Video1 and sound @Audio1",
    );

    // Image-only reference still uses model-native style (no fallback to 参考图1)
    const imgOnlyDoc = {
      version: 1 as const,
      parts: [
        { type: "text" as const, text: "Portrait of " },
        { type: "reference" as const, id: "p1", edgeId: "e1", sourceNodeId: "n1", label: "角色" },
      ],
    };
    const imgOnlyRaw = promptDocumentText(imgOnlyDoc);
    expect(buildFalPrompt(imgOnlyRaw, [refs[0]], "openkino/happywan", imgOnlyDoc, assets)).toBe("Portrait of 图1");
    expect(buildFalPrompt(imgOnlyRaw, [refs[0]], "openkino/seedance-2.5", imgOnlyDoc, assets)).toBe("Portrait of @图片1");
    expect(buildFalPrompt(imgOnlyRaw, [refs[0]], "openkino/kling-image-4", imgOnlyDoc, assets)).toBe("Portrait of @Image1");
  });

  it("builds distinct payloads for omni-reference, first/last frame, video edit, video extend, T2V and image without image_url hijack", () => {
    // 1. Multi-image omni-reference on MAGI-2: NO image_url, YES image_urls + omni_reference_task_type: "reference"
    const magiOmni = buildByokMediaInput(
      "video",
      "Rainy neon street with @Image1 and @Image2",
      {
        provider: "byok",
        model: "openkino/magi-2",
        ratio: "21:9",
        resolution: "1080p",
        duration: 12,
        count: 1,
        mode: "全能参考",
        parameters: { generate_audio: true, enhance_prompt: true, seed: 7 },
      },
      [
        { kind: "image", role: "reference", dataUri: SAMPLE_PNG_URI },
        { kind: "image", role: "reference", dataUri: SAMPLE_PNG_2_URI },
      ],
    );
    expect(magiOmni).not.toHaveProperty("image_url");
    expect(magiOmni).toMatchObject({
      aspect_ratio: "21:9",
      resolution: "1080p",
      duration: 12,
      image_urls: [SAMPLE_PNG_URI, SAMPLE_PNG_2_URI],
      omni_reference_task_type: "reference",
      generate_audio: true,
      enhance_prompt: true,
      seed: 7,
    });

    // 2. First/last frame on MAGI-2: emits image_with_roles + first_frame_image/last_frame_image, omits 21:9, NO omni_reference_task_type
    const magiFrame = buildByokMediaInput(
      "video",
      "Smooth dolly transition",
      {
        provider: "byok",
        model: "openkino/magi-2",
        ratio: "21:9",
        resolution: "1080p",
        duration: 6,
        count: 1,
        mode: "首尾帧",
      },
      [
        { kind: "image", role: "first-frame", dataUri: SAMPLE_PNG_URI },
        { kind: "image", role: "last-frame", dataUri: SAMPLE_PNG_2_URI },
      ],
    );
    expect(magiFrame).not.toHaveProperty("image_url");
    expect(magiFrame).not.toHaveProperty("image_urls");
    expect(magiFrame).not.toHaveProperty("omni_reference_task_type");
    expect(magiFrame).not.toHaveProperty("aspect_ratio");
    expect(magiFrame).toMatchObject({
      first_frame_image: SAMPLE_PNG_URI,
      last_frame_image: SAMPLE_PNG_2_URI,
      image_with_roles: [
        { url: SAMPLE_PNG_URI, role: "first_frame" },
        { url: SAMPLE_PNG_2_URI, role: "last_frame" },
      ],
    });

    // 3. Seedance 2.5 frame mode forces aspect_ratio: "adaptive"
    const seedanceFrame = buildByokMediaInput(
      "video",
      "Ocean swell",
      {
        provider: "byok",
        model: "openkino/seedance-2.5",
        ratio: "16:9",
        resolution: "4k",
        duration: 8,
        count: 1,
        mode: "首尾帧",
        parameters: { output_format: "mov", return_last_frame: true },
      },
      [{ kind: "image", role: "first-frame", dataUri: SAMPLE_PNG_URI }],
    );
    expect(seedanceFrame.aspect_ratio).toBe("adaptive");
    expect(seedanceFrame.output_format).toBe("mov");
    expect(seedanceFrame.return_last_frame).toBe(true);

    // 4. Vidu Q3 Pro emits image_urls: [first, last] and omits aspect_ratio
    const viduFrame = buildByokMediaInput(
      "video",
      "",
      { provider: "byok", model: "openkino/vidu-q3-pro", ratio: "16:9", resolution: "1080p", duration: 16, count: 1, mode: "首尾帧" },
      [
        { kind: "image", role: "first-frame", dataUri: SAMPLE_PNG_URI },
        { kind: "image", role: "last-frame", dataUri: SAMPLE_PNG_2_URI },
      ],
    );
    expect(viduFrame).not.toHaveProperty("aspect_ratio");
    expect(viduFrame.image_urls).toEqual([SAMPLE_PNG_URI, SAMPLE_PNG_2_URI]);

    // 5. HappyWan omni-reference sets generation_type: "reference" and canonicalizes 720p -> 720P
    const happyOmni = buildByokMediaInput(
      "video",
      "图1 走向镜头",
      { provider: "byok", model: "openkino/happywan", ratio: "16:9", resolution: "720p", duration: 10, count: 1, mode: "全能参考" },
      [{ kind: "image", role: "reference", dataUri: SAMPLE_PNG_URI }],
    );
    expect(happyOmni.resolution).toBe("720P");
    expect(happyOmni.generation_type).toBe("reference");
    expect(happyOmni.omni_reference_task_type).toBe("reference");
    expect(happyOmni).not.toHaveProperty("image_url");

    // 6. HappyWan video edit sends duration: -1 & aspect_ratio: "adaptive"
    const happyEdit = buildByokMediaInput(
      "video",
      "把背景换成雪夜",
      { provider: "byok", model: "openkino/happywan", ratio: "16:9", resolution: "1080P", duration: 5, count: 1, mode: "视频编辑" },
      [{ kind: "video", role: "reference", dataUri: SAMPLE_MP4_URI }],
    );
    expect(happyEdit).toMatchObject({
      omni_reference_task_type: "edit",
      duration: -1,
      aspect_ratio: "adaptive",
      video_urls: [SAMPLE_MP4_URI],
    });

    // 7. Kling 4.0 video extend omits audio_urls & aspect_ratio, keeps last_frame_image
    const klingExtend = buildByokMediaInput(
      "video",
      "Continue smoothly",
      { provider: "byok", model: "openkino/kling-4.0", ratio: "16:9", resolution: "1080p", duration: 5, count: 1, mode: "视频续写", parameters: { audio_setting: "origin" } },
      [
        { kind: "video", role: "reference", dataUri: SAMPLE_MP4_URI },
        { kind: "image", role: "last-frame", dataUri: SAMPLE_PNG_URI },
        { kind: "audio", role: "reference", dataUri: SAMPLE_MP3_URI },
      ],
    );
    expect(klingExtend).toMatchObject({
      omni_reference_task_type: "extend",
      video_urls: [SAMPLE_MP4_URI],
      last_frame_image: SAMPLE_PNG_URI,
      audio_setting: "origin",
    });
    expect(klingExtend).not.toHaveProperty("audio_urls");
    expect(klingExtend).not.toHaveProperty("aspect_ratio");

    // 8. Muse Image omits resolution & auto aspect ratio
    const museImg = buildByokMediaInput(
      "image",
      "Minimalist poster",
      { provider: "byok", model: "openkino/muse-image", ratio: "auto", resolution: "auto", duration: 0, count: 1, mode: "标准" },
      [],
    );
    expect(museImg).not.toHaveProperty("resolution");
    expect(museImg).not.toHaveProperty("aspect_ratio");
  });
});

describe("OpenKino Cloud & BYOK unified media routing & binary upload", () => {
  it("resolves OpenKino Cloud image, video, audio and third-party BYOK models cleanly", () => {
    const cases = [
      { kind: "video" as const, model: "openkino/happywan", res: "720P", ratio: "16:9", mode: "全能参考" },
      { kind: "video" as const, model: "openkino/magi-2", res: "1080p", ratio: "16:9", mode: "全能参考" },
      { kind: "image" as const, model: "openkino/nano-banana-3", res: "2K", ratio: "1:1", mode: "标准" },
      { kind: "audio" as const, model: "openkino/suno", res: "mp3", ratio: "原声", mode: "描述成曲" },
      { kind: "image" as const, model: "openrouter/google/gemini-2.5-flash-image", res: "1K", ratio: "16:9", mode: "标准" },
      { kind: "video" as const, model: "fal/custom-video-model", res: "720p", ratio: "16:9", mode: "标准" },
    ];
    for (const entry of cases) {
      const preset = generationModel(entry.kind, entry.model);
      expect(preset, `${entry.kind}:${entry.model}`).toBeDefined();
      expect(preset!.provider).toBe("byok");
      const cfg = {
        provider: "byok" as const,
        model: entry.model,
        ratio: entry.ratio,
        resolution: entry.res,
        duration: entry.kind === "video" ? 10 : 0,
        count: 1,
        mode: entry.mode,
      };
      expect(providerRequestPlan(entry.kind, cfg)).toEqual({ requests: 1, outputsPerRequest: 1 });
      expect(generationPreflightIssue(entry.kind, cfg, "A cinematic test prompt", [], {})).toBeUndefined();
    }
  });

  it("normalizes mismatched or omitted providers for openkino/* and BYOK models", () => {
    expect(
      normalizeGenerationConfigProvider("video", { provider: "fal", model: "openkino/happywan" }).provider,
    ).toBe("byok");
    expect(
      normalizeGenerationConfigProvider("video", { model: "openkino/magi-2" }).provider,
    ).toBe("byok");
    expect(
      normalizeGenerationConfigProvider("audio", { provider: "fal", model: "openkino/suno" }).provider,
    ).toBe("byok");
    expect(supportsPromptProviderReferences("byok", "openkino/happywan")).toBe(true);
  });

  it("allows BYOK parameters in domain commands without rejecting valid parameters", () => {
    const project = createProject("BYOK Params Test");
    const node = createNode("video");
    const withNode = applyCommand(project, { type: "create_node", node });
    const updated = applyCommand(withNode, {
      type: "patch_node",
      id: node.id,
      patch: {
        config: {
          provider: "byok",
          model: "openkino/happywan",
          ratio: "16:9",
          resolution: "720P",
          duration: 10,
          count: 1,
          mode: "全能参考",
          parameters: { generate_audio: true, return_last_frame: true },
        },
      },
    });
    expect(updated.nodes[0]!.config?.parameters).toEqual({ generate_audio: true, return_last_frame: true });
  });

  it("prepares OpenKino Cloud (byok) video files with image + 40s video refs and HappyWan 图1/视频1 mentions", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "openkino-byok-video-"));
    tempDirs.push(root);
    const assetDir = path.join(root, "assets");
    const prepDir = path.join(root, "prepared");
    await mkdir(assetDir, { recursive: true });
    const imgBuf = await sharp({
      create: { width: 64, height: 36, channels: 3, background: { r: 30, g: 40, b: 60 } },
    })
      .png()
      .toBuffer();
    await writeFile(path.join(assetDir, "ref.png"), imgBuf);
    await writeFile(path.join(assetDir, "ref.mp4"), SAMPLE_MP4);

    let project = createProject("HappyWan Agent Video");
    const refNode = { ...createNode("image"), id: "ref-img", title: "定妆参考图", assetId: "asset-ref" };
    const refVidNode = { ...createNode("video"), id: "ref-vid", title: "动作参考视频", assetId: "asset-vid" };
    const textNode = {
      ...createNode("text"),
      id: "ref-text",
      title: "高级提示词主控卡",
      text: "Voice Timbre: Intimate close-mic 24-year-old Japanese female voice.",
    };
    const promptDocument = {
      version: 1 as const,
      parts: [
        { type: "text" as const, text: "Match " },
        { type: "reference" as const, id: "part-1", edgeId: "edge-1", sourceNodeId: "ref-img", label: "定妆参考图" },
        { type: "text" as const, text: " following " },
        { type: "reference" as const, id: "part-2", edgeId: "edge-3", sourceNodeId: "ref-vid", label: "动作参考视频" },
        { type: "text" as const, text: " in a warm Tokyo twilight izakaya." },
      ],
    };
    const vidNode = {
      ...createNode("video"),
      id: "vid-happywan",
      title: "HappyWan · Part 1",
      prompt: promptDocumentText(promptDocument),
      promptDocument,
      config: {
        provider: "byok" as const,
        model: "openkino/happywan",
        ratio: "16:9",
        resolution: "720p",
        duration: 10,
        count: 1,
        mode: "全能参考",
      },
    };
    project = {
      ...project,
      assets: {
        "asset-ref": {
          id: "asset-ref",
          kind: "image",
          source: "import",
          name: "ref.png",
          path: path.join(assetDir, "ref.png"),
          url: "studio-media://asset-ref",
          width: 64,
          height: 36,
          createdAt: new Date().toISOString(),
        },
        "asset-vid": {
          id: "asset-vid",
          kind: "video",
          source: "import",
          name: "ref.mp4",
          path: path.join(assetDir, "ref.mp4"),
          url: "studio-media://asset-vid",
          width: 1280,
          height: 720,
          duration: 40, // Exceeds legacy 30.2s limit, valid for HappyWan 45s limit
          createdAt: new Date().toISOString(),
        },
      },
      nodes: [refNode, refVidNode, textNode, vidNode],
      edges: [
        { id: "edge-1", source: "ref-img", target: "vid-happywan", role: "reference" },
        { id: "edge-3", source: "ref-vid", target: "vid-happywan", role: "reference" },
        { id: "edge-2", source: "ref-text", target: "vid-happywan", role: "reference" },
      ],
    };

    const prepared = await prepareCanvasVideoFiles(
      project,
      "vid-happywan",
      assetDir,
      prepDir,
      "fp-test",
      1,
      new AbortController().signal,
      async (model, input) => {
        expect(model).toBe("openkino/happywan");
        expect(input.duration).toBe(10);
        expect(input.resolution).toBe("720P");
        return { credits: 137, retail_micro_usd: 1_370_000, resolved: { model: "happywan", duration: 10, resolution: "720P" } };
      },
    );
    try {
      expect(prepared.summary.provider).toBe("byok");
      expect(prepared.summary.endpoint).toBe("openkino/happywan");
      expect(prepared.summary.generateAudio).toBe(true);
      expect(prepared.summary.cost).toContain("每段 137 积分，共 1 段");
      expect(prepared.input._kind).toBe("video");
      expect(prepared.input.duration).toBe(10);
      expect(prepared.input.resolution).toBe("720P");
      expect(prepared.input.aspect_ratio).toBe("16:9");
      expect(prepared.input.generation_type).toBe("reference");
      expect(prepared.input.omni_reference_task_type).toBe("reference");
      expect(String(prepared.input.prompt)).toContain("图1");
      expect(String(prepared.input.prompt)).toContain("视频1");
      expect(String(prepared.input.prompt)).toContain("Voice Timbre: Intimate close-mic");
      expect(prepared.input).not.toHaveProperty("image_url");
      expect((prepared.input.image_urls as string[]).length).toBe(1);
      expect((prepared.input.video_urls as string[])[0]).toMatch(/^data:video\/mp4;base64,/);
    } finally {
      await prepared.cleanup();
    }
  });

  it("binary-uploads local media via POST /v1/media/upload before submit, deduplicates frame refs, and omits image_url hijack", async () => {
    const uploads: Array<{ contentType: string | null; byteLength: number }> = [];
    const jsonCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    let uploadCounter = 0;

    const fakeFetch: typeof fetch = async (url, init) => {
      const target = String(url);
      if (target === "https://desktop.openkino.app/v1/media/upload") {
        const headers = new Headers(init?.headers);
        const body = init?.body as Uint8Array;
        uploads.push({ contentType: headers.get("Content-Type"), byteLength: body.byteLength });
        uploadCounter += 1;
        return new Response(JSON.stringify({ url: `https://media.openkino.app/staged-${uploadCounter}` }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      jsonCalls.push({ url: target, body });
      return new Response(JSON.stringify({ id: "ok_task_vid_1", task_id: "ok_task_vid_1", status: "submitted" }), {
        status: 202,
        headers: { "Content-Type": "application/json" },
      });
    };

    const client = new ByokMediaClient("openkino", "tok_test_session", undefined, { fetchImpl: fakeFetch });

    // 1. Multi-image + video + audio omni-reference on MAGI-2
    const omniInput = buildByokMediaInput(
      "video",
      "Rain-kissed Tokyo street with @Image1 @Image2 @Video1 @Audio1",
      {
        provider: "byok",
        model: "openkino/magi-2",
        ratio: "16:9",
        resolution: "1080p",
        duration: 8,
        count: 1,
        mode: "全能参考",
        parameters: { generate_audio: true, enhance_prompt: true },
      },
      [
        { kind: "image", role: "reference", dataUri: SAMPLE_PNG_URI },
        { kind: "image", role: "reference", dataUri: SAMPLE_PNG_2_URI },
        { kind: "video", role: "reference", dataUri: SAMPLE_MP4_URI },
        { kind: "audio", role: "reference", dataUri: SAMPLE_MP3_URI },
      ],
    );
    const vHandle = await client.submit("openkino/magi-2", omniInput);
    expect(vHandle.requestId).toBe("ok_task_vid_1");
    expect(uploads).toEqual([
      { contentType: "image/png", byteLength: SAMPLE_PNG.length },
      { contentType: "image/png", byteLength: SAMPLE_PNG_2.length },
      { contentType: "video/mp4", byteLength: SAMPLE_MP4.length },
      { contentType: "audio/mpeg", byteLength: SAMPLE_MP3.length },
    ]);
    expect(jsonCalls[0]!.url).toBe("https://desktop.openkino.app/v1/videos/generations");
    expect(jsonCalls[0]!.body).not.toHaveProperty("image_url");
    expect(jsonCalls[0]!.body).toMatchObject({
      model: "magi-2",
      duration: 8,
      resolution: "1080p",
      aspect_ratio: "16:9",
      omni_reference_task_type: "reference",
      generate_audio: true,
      enhance_prompt: true,
      image_urls: ["https://media.openkino.app/staged-1", "https://media.openkino.app/staged-2"],
      video_urls: ["https://media.openkino.app/staged-3"],
      audio_urls: ["https://media.openkino.app/staged-4"],
    });

    // 2. First/last frame deduplicates uploads shared between first_frame_image & image_with_roles
    uploads.length = 0;
    const frameInput = buildByokMediaInput(
      "video",
      "Frame morph",
      { provider: "byok", model: "openkino/magi-2", ratio: "16:9", resolution: "1080p", duration: 5, count: 1, mode: "首尾帧" },
      [
        { kind: "image", role: "first-frame", dataUri: SAMPLE_PNG_URI },
        { kind: "image", role: "last-frame", dataUri: SAMPLE_PNG_2_URI },
      ],
    );
    await client.submit("openkino/magi-2", frameInput);
    expect(uploads).toHaveLength(2);
    expect(jsonCalls[1]!.body).toMatchObject({
      first_frame_image: "https://media.openkino.app/staged-5",
      last_frame_image: "https://media.openkino.app/staged-6",
      image_with_roles: [
        { url: "https://media.openkino.app/staged-5", role: "first_frame" },
        { url: "https://media.openkino.app/staged-6", role: "last_frame" },
      ],
    });
    expect(jsonCalls[1]!.body).not.toHaveProperty("omni_reference_task_type");
    expect(jsonCalls[1]!.body).not.toHaveProperty("image_url");
  });

  it("submits Suno custom/instrumental songs, polls /music/tasks/:id, and downloads multiple tracks", async () => {
    const seenUrls: string[] = [];
    let submittedBody: Record<string, unknown> | undefined;
    const fakeFetch: typeof fetch = async (url, init) => {
      const target = String(url);
      seenUrls.push(target);
      if (target === "https://desktop.openkino.app/v1/music/generations") {
        submittedBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return new Response(JSON.stringify({ id: "suno_task_9", status: "submitted" }), {
          status: 202,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (target === "https://desktop.openkino.app/v1/music/tasks/suno_task_9") {
        return new Response(
          JSON.stringify({
            id: "suno_task_9",
            status: "completed",
            data: [
              { url: "https://cdn.example.com/track-1.m4a" },
              { url: "https://cdn.example.com/track-2.mp3" },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (target === "https://cdn.example.com/track-1.m4a") {
        return new Response(SAMPLE_MP4, { status: 200, headers: { "Content-Type": "audio/mp4" } });
      }
      if (target === "https://cdn.example.com/track-2.mp3") {
        return new Response(SAMPLE_MP3, { status: 200, headers: { "Content-Type": "audio/mpeg" } });
      }
      return new Response("not found", { status: 404 });
    };

    const client = new ByokMediaClient("openkino", "tok_suno_test", undefined, {
      dnsLookup: async () => ["93.184.216.34"],
      fetchImpl: fakeFetch,
    });
    const sunoInput = buildByokMediaInput(
      "audio",
      "",
      {
        provider: "byok",
        model: "openkino/suno",
        ratio: "原声",
        resolution: "m4a",
        duration: 0,
        count: 1,
        mode: "歌词成曲",
        parameters: {
          version: "v6-wild",
          instrumental: true,
          style: "warm Tokyo Rhodes lo-fi jazz",
          title: "Midnight Rain",
          negative_tags: "heavy metal",
          vocal_gender: "Female",
          duration: 120,
        },
      },
      [],
    );
    const handle = await client.submit("openkino/suno", sunoInput);
    expect(submittedBody).toMatchObject({
      model: "suno",
      custom: true,
      instrumental: true,
      version: "v6-wild",
      style: "warm Tokyo Rhodes lo-fi jazz",
      title: "Midnight Rain",
      negative_tags: "heavy metal",
      vocal_gender: "Female",
      audio_format: "m4a",
      duration: 120,
    });
    expect(handle.statusUrl).toBe("https://desktop.openkino.app/v1/music/tasks/suno_task_9");
    const st = await client.status(handle);
    expect(st.status).toBe("COMPLETED");
    const outputs = await client.result(handle, "audio");
    expect(outputs).toHaveLength(2);
    expect(outputs.map(o => o.extension)).toEqual([".m4a", ".mp3"]);
    expect(seenUrls).toContain("https://desktop.openkino.app/v1/music/tasks/suno_task_9");
  });

  it("treats non-JSON HTTP 413 as definite PROVIDER error (submissionUncertain = false) so nodes never deadlock as interrupted", async () => {
    const client = new ByokMediaClient("openkino", "tok_413_test", undefined, {
      fetchImpl: async () => new Response("Payload Too Large", { status: 413, headers: { "Content-Type": "text/plain" } }),
    });
    let caught: unknown;
    try {
      await client.submit("openkino/nano-banana-3", { _kind: "image", prompt: "huge payload", count: 1 });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(FalError);
    expect((caught as FalError).code).toBe("PROVIDER");
    expect((caught as FalError).submissionUncertain).toBe(false);
    expect((caught as FalError).message).toContain("Payload Too Large");
  });

  it("supports OpenRouter multimodal image_urls, safe HTTPS redirects with DNS re-check, and gif/webp/svg/mov detection", async () => {
    let openrouterPayload: Record<string, unknown> | undefined;
    const gifBytes = Buffer.from("GIF89a\x01\x00\x01\x00\x00\x00\x00;", "binary");
    const webpBytes = Buffer.concat([Buffer.from("RIFF"), Buffer.from([0, 0, 0, 0]), Buffer.from("WEBP"), Buffer.from("VP8 ")]);
    const svgBytes = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>', "utf8");

    const orClient = new ByokMediaClient("openrouter", "or_key_1234", undefined, {
      dnsLookup: async () => ["93.184.216.34"],
      fetchImpl: async (url, init) => {
        const target = String(url);
        if (target.endsWith("/chat/completions")) {
          openrouterPayload = JSON.parse(String(init?.body)) as Record<string, unknown>;
          return new Response(
            JSON.stringify({
              choices: [
                {
                  message: {
                    images: [
                      { url: "https://cdn.example.com/hop-1" },
                      { url: `data:image/webp;base64,${webpBytes.toString("base64")}` },
                      { url: `data:image/svg+xml;base64,${svgBytes.toString("base64")}` },
                    ],
                  },
                },
              ],
            }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          );
        }
        if (target === "https://cdn.example.com/hop-1") {
          return new Response(null, { status: 302, headers: { Location: "https://cdn2.example.com/final.gif" } });
        }
        if (target === "https://cdn2.example.com/final.gif") {
          return new Response(gifBytes, { status: 200, headers: { "Content-Type": "image/gif" } });
        }
        return new Response("not found", { status: 404 });
      },
    });

    const handle = await orClient.submit("openrouter/openai/gpt-image-1", {
      _kind: "image",
      prompt: "restyle this",
      count: 1,
      image_urls: ["https://cdn.example.com/ref.png"],
    });
    expect(openrouterPayload).toMatchObject({
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "restyle this" },
            { type: "image_url", image_url: { url: "https://cdn.example.com/ref.png" } },
          ],
        },
      ],
    });
    const outputs = await orClient.result(handle, "image");
    expect(outputs.map(o => o.extension)).toEqual([".gif", ".webp", ".svg"]);

    // Redirect resolving to private IP must be blocked
    const rebindClient = new ByokMediaClient("openkino", "tok_rebind", undefined, {
      dnsLookup: async (host) => (host === "evil-internal.example" ? ["169.254.169.254"] : ["93.184.216.34"]),
      fetchImpl: async (url) => {
        const target = String(url);
        if (target.endsWith("/videos/generations")) {
          return new Response(JSON.stringify({ video: { url: "https://cdn.example.com/start.mov" } }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return new Response(null, { status: 302, headers: { Location: "https://evil-internal.example/secret" } });
      },
    });
    await expect(
      rebindClient.submit("openkino/magi-2", { _kind: "video", prompt: "test", count: 1 }),
    ).rejects.toThrow(/private IP/i);

    // QuickTime .mov detection in async status() + multi-item b64_json extraction in async image status()
    const movClient = new ByokMediaClient("openkino", "tok_mov", undefined, {
      dnsLookup: async () => ["93.184.216.34"],
      fetchImpl: async (url) => {
        const target = String(url);
        if (target.endsWith("/videos/generations")) {
          return new Response(JSON.stringify({ id: "vid_mov_1", status: "submitted" }), { status: 202 });
        }
        if (target.endsWith("/videos/generations/vid_mov_1")) {
          return new Response(
            JSON.stringify({ id: "vid_mov_1", status: "completed", data: [{ url: "https://cdn.example.com/out.mov" }] }),
            { status: 200 },
          );
        }
        if (target.endsWith("/images/generations")) {
          return new Response(JSON.stringify({ id: "img_b64_1", status: "submitted" }), { status: 202 });
        }
        if (target.endsWith("/tasks/img_b64_1")) {
          return new Response(
            JSON.stringify({
              id: "img_b64_1",
              status: "completed",
              data: [
                { b64_json: SAMPLE_PNG.toString("base64") },
                { b64_json: SAMPLE_PNG_2.toString("base64") },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response(SAMPLE_MP4, { status: 200, headers: { "Content-Type": "video/quicktime" } });
      },
    });
    const movHandle = await movClient.submit("openkino/seedance-2.5", { _kind: "video", prompt: "test", count: 1 });
    await movClient.status(movHandle);
    const movOutputs = await movClient.result(movHandle, "video");
    expect(movOutputs[0]!.extension).toBe(".mov");

    const imgHandle = await movClient.submit("openkino/nano-banana-3", { _kind: "image", prompt: "batch", count: 2 });
    await movClient.status(imgHandle);
    const imgOutputs = await movClient.result(imgHandle, "image");
    expect(imgOutputs).toHaveLength(2);
    expect(imgOutputs.map(o => o.extension)).toEqual([".png", ".png"]);
  });

  it("handles audited model edge cases: kling-image-4 series & n=9, gpt-image-2.6 gif/svg/markup, suno custom=false/max_mode, extend/edit, and preflight guards", async () => {
    // 1. kling-image-4 series mode emits sequential_image_generation_options.max_images (clamped 2..4) and forces n=1
    const klingSeries = buildByokMediaInput(
      "image",
      "Four seasons of one oak tree",
      {
        provider: "byok",
        model: "openkino/kling-image-4",
        ratio: "3:4",
        resolution: "4K",
        duration: 0,
        count: 4,
        mode: "标准",
        parameters: { sequential_image_generation: "auto", sequential_max_images: 3 },
      },
      [],
    );
    expect(klingSeries).toMatchObject({
      count: 1,
      sequential_image_generation: "auto",
      sequential_image_generation_options: { max_images: 3 },
    });

    const klingSeriesDefault = buildByokMediaInput(
      "image",
      "Default max_images",
      {
        provider: "byok",
        model: "openkino/kling-image-4",
        ratio: "auto",
        resolution: "2K",
        duration: 0,
        count: 1,
        mode: "标准",
        parameters: { sequential_image_generation: "auto" },
      },
      [],
    );
    expect(klingSeriesDefault.sequential_image_generation_options).toEqual({ max_images: 4 });

    // ByokMediaClient allows n=9 for kling-image-4 and stages markup_url / document_urls
    const submittedPayloads: Array<{ url: string; body: Record<string, unknown> }> = [];
    const uploadedMimes: string[] = [];
    const fakeClient = new ByokMediaClient("openkino", "tok_edge", undefined, {
      fetchImpl: async (url, init) => {
        const target = String(url);
        if (target.endsWith("/media/upload")) {
          uploadedMimes.push(new Headers(init?.headers).get("Content-Type") ?? "");
          return new Response(JSON.stringify({ url: `https://media.openkino.app/up-${uploadedMimes.length}` }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        submittedPayloads.push({ url: target, body: JSON.parse(String(init?.body)) as Record<string, unknown> });
        return new Response(JSON.stringify({ id: "task_edge_1", status: "submitted" }), {
          status: 202,
          headers: { "Content-Type": "application/json" },
        });
      },
    });
    await fakeClient.submit("openkino/kling-image-4", {
      _kind: "image",
      prompt: "9 variants",
      count: 9,
      aspect_ratio: "1:1",
      resolution: "2K",
    });
    expect(submittedPayloads[0]!.body.n).toBe(9);

    // 2. gpt-image-2.6 GIF omits aspect_ratio, sets size="auto", forwards frame_count/frame_duration_ms; preflight rejects transparent bg
    const gptGif = buildByokMediaInput(
      "image",
      "Swaying paper lantern",
      {
        provider: "byok",
        model: "openkino/gpt-image-2.6-flare",
        ratio: "1:1",
        resolution: "1K",
        duration: 0,
        count: 1,
        mode: "标准",
        parameters: { output_format: "gif", frame_count: 8, frame_duration_ms: 150 },
      },
      [],
    );
    expect(gptGif).not.toHaveProperty("aspect_ratio");
    expect(gptGif).toMatchObject({ size: "auto", output_format: "gif", frame_count: 8, frame_duration_ms: 150 });
    expect(
      generationPreflightIssue(
        "image",
        {
          provider: "byok",
          model: "openkino/gpt-image-2.6-flare",
          ratio: "1:1",
          resolution: "1K",
          duration: 0,
          count: 1,
          mode: "标准",
          parameters: { output_format: "gif", background: "transparent" },
        },
        "Swaying lantern",
        [],
        {},
      ),
    ).toMatch(/GIF.*透明/);

    // gpt-image-2.6 SVG includes default svg.model="gpt-5.4", and markup_url is staged + forwarded
    const gptSvg = buildByokMediaInput(
      "image",
      "Minimalist icon",
      {
        provider: "byok",
        model: "openkino/gpt-image-2.6-sunburst",
        ratio: "1:1",
        resolution: "1K",
        duration: 0,
        count: 1,
        mode: "标准",
        parameters: { output_format: "svg", moderation: "low" },
      },
      [],
    );
    expect(gptSvg.svg).toEqual({ model: "gpt-5.4" });
    expect(gptSvg.moderation).toBe("low");

    const gptMarkup = buildByokMediaInput(
      "image",
      "Recolor vase inside circle",
      {
        provider: "byok",
        model: "openkino/gpt-image-2.6-flare",
        ratio: "auto",
        resolution: "2K",
        duration: 0,
        count: 1,
        mode: "标准",
        parameters: { output_format: "webp", output_compression: 85, markup_url: SAMPLE_PNG_2_URI },
      },
      [{ kind: "image", role: "reference", dataUri: SAMPLE_PNG_URI }],
    );
    expect(gptMarkup).not.toHaveProperty("aspect_ratio");
    await fakeClient.submit("openkino/gpt-image-2.6-flare", gptMarkup);
    const markupBody = submittedPayloads[1]!.body;
    expect(markupBody).not.toHaveProperty("size");
    expect(markupBody).not.toHaveProperty("aspect_ratio");
    expect(markupBody.markup_url).toMatch(/^https:\/\/media\.openkino\.app\/up-/);
    expect(markupBody.output_compression).toBe(85);

    // 3. Suno: custom=false omits custom-only fields; custom=true forwards max_mode/auto_lyrics/variety/weights; title > 80 rejected
    const sunoSimple = buildByokMediaInput(
      "audio",
      "Late night lo-fi rain",
      {
        provider: "byok",
        model: "openkino/suno",
        ratio: "原声",
        resolution: "mp3",
        duration: 0,
        count: 1,
        mode: "描述成曲",
        parameters: {
          title: "Should Be Omitted",
          style: "jazz",
          negative_tags: "metal",
          auto_lyrics: true,
          persona_id: "p_1",
          duration: 90,
          max_mode: true,
          variety: "high",
          vocal_gender: "Female",
          style_weight: 0.7,
        },
      },
      [],
    );
    expect(sunoSimple.custom).toBe(false);
    expect(sunoSimple).not.toHaveProperty("title");
    expect(sunoSimple).not.toHaveProperty("style");
    expect(sunoSimple).not.toHaveProperty("negative_tags");
    expect(sunoSimple).not.toHaveProperty("auto_lyrics");
    expect(sunoSimple).not.toHaveProperty("persona_id");
    expect(sunoSimple).not.toHaveProperty("duration");
    expect(sunoSimple).not.toHaveProperty("max_mode");
    expect(sunoSimple).toMatchObject({ variety: "high", vocal_gender: "Female", style_weight: 0.7 });

    const sunoCustom = buildByokMediaInput(
      "audio",
      "[Verse] Neon streets",
      {
        provider: "byok",
        model: "openkino/suno",
        ratio: "原声",
        resolution: "wav",
        duration: 0,
        count: 1,
        mode: "歌词成曲",
        parameters: {
          max_mode: true,
          auto_lyrics: true,
          variety: "extra",
          style_weight: 0.8,
          weirdness_constraint: 0.3,
          audio_weight: 0.6,
          persona_id: "persona_99",
          title: "Short Title",
        },
      },
      [],
    );
    expect(sunoCustom).toMatchObject({
      custom: true,
      max_mode: true,
      auto_lyrics: true,
      variety: "extra",
      style_weight: 0.8,
      weirdness_constraint: 0.3,
      audio_weight: 0.6,
      persona_id: "persona_99",
      title: "Short Title",
    });
    expect(
      generationPreflightIssue(
        "audio",
        {
          provider: "byok",
          model: "openkino/suno",
          ratio: "原声",
          resolution: "mp3",
          duration: 0,
          count: 1,
          mode: "歌词成曲",
          parameters: { title: "a".repeat(81) },
        },
        "[Verse] lyrics",
        [],
        {},
      ),
    ).toMatch(/80/);

    // 4. Extend mode: kling-4.0-flash forbids images; happywan & seedance-2.5 use image_urls (never last_frame_image)
    expect(
      generationPreflightIssue(
        "video",
        { provider: "byok", model: "openkino/kling-4.0-flash", ratio: "auto", resolution: "720p", duration: 5, count: 1, mode: "视频续写" },
        "continue",
        [
          { edgeId: "ev", sourceNodeId: "v1", role: "reference", assetId: "vid1" },
          { edgeId: "ei", sourceNodeId: "i1", role: "last-frame", assetId: "img1" },
        ],
        { vid1: { kind: "video", duration: 5 }, img1: { kind: "image" } },
      ),
    ).toMatch(/不支持图片/);

    const happyExtend = buildByokMediaInput(
      "video",
      "向后续写",
      { provider: "byok", model: "openkino/happywan", ratio: "adaptive", resolution: "720P", duration: 5, count: 1, mode: "视频续写" },
      [
        { kind: "video", role: "reference", dataUri: SAMPLE_MP4_URI },
        { kind: "image", role: "reference", dataUri: SAMPLE_PNG_URI },
      ],
    );
    expect(happyExtend).not.toHaveProperty("last_frame_image");
    expect(happyExtend.image_urls).toEqual([SAMPLE_PNG_URI]);
    expect(happyExtend.generation_type).toBe("reference");

    const seedanceExtend = buildByokMediaInput(
      "video",
      "向后续写",
      {
        provider: "byok",
        model: "openkino/seedance-2.5",
        ratio: "adaptive",
        resolution: "720p",
        duration: 5,
        count: 1,
        mode: "视频续写",
        parameters: { web_search: true },
      },
      [
        { kind: "video", role: "reference", dataUri: SAMPLE_MP4_URI },
        { kind: "image", role: "reference", dataUri: SAMPLE_PNG_URI },
      ],
    );
    expect(seedanceExtend).not.toHaveProperty("last_frame_image");
    expect(seedanceExtend.image_urls).toEqual([SAMPLE_PNG_URI]);
    expect(seedanceExtend.tools).toEqual([{ type: "web_search" }]);
    expect(seedanceExtend).not.toHaveProperty("web_search");

    // 5. Kling 4.0 & Flash edit preserve explicit aspect_ratio
    const klingEdit = buildByokMediaInput(
      "video",
      "Replace sky with aurora",
      { provider: "byok", model: "openkino/kling-4.0", ratio: "9:16", resolution: "1080p", duration: 5, count: 1, mode: "视频编辑" },
      [{ kind: "video", role: "reference", dataUri: SAMPLE_MP4_URI }],
    );
    expect(klingEdit.aspect_ratio).toBe("9:16");

    // 6. audio_setting=origin preflight requires reference video & supported mode
    expect(
      generationPreflightIssue(
        "video",
        {
          provider: "byok",
          model: "openkino/kling-4.0",
          ratio: "16:9",
          resolution: "720p",
          duration: 5,
          count: 1,
          mode: "全能参考",
          parameters: { audio_setting: "origin" },
        },
        "keep audio",
        [{ edgeId: "e1", sourceNodeId: "i1", role: "reference", assetId: "img1" }],
        { img1: { kind: "image" } },
      ),
    ).toMatch(/参考视频/);
    expect(
      generationPreflightIssue(
        "video",
        {
          provider: "byok",
          model: "openkino/kling-4.0-flash",
          ratio: "16:9",
          resolution: "720p",
          duration: 5,
          count: 1,
          mode: "视频编辑",
          parameters: { audio_setting: "origin" },
        },
        "edit video",
        [{ edgeId: "e1", sourceNodeId: "v1", role: "reference", assetId: "vid1" }],
        { vid1: { kind: "video", duration: 5 } },
      ),
    ).toMatch(/audio_setting=origin/);

    // 7. last-frame without first-frame rejected for non-happywan, allowed for happywan
    expect(
      generationPreflightIssue(
        "video",
        { provider: "byok", model: "openkino/magi-2", ratio: "16:9", resolution: "1080p", duration: 5, count: 1, mode: "首尾帧" },
        "end on frame",
        [{ edgeId: "e1", sourceNodeId: "i1", role: "last-frame", assetId: "img1" }],
        { img1: { kind: "image" } },
      ),
    ).toMatch(/首帧/);
    expect(
      generationPreflightIssue(
        "video",
        { provider: "byok", model: "openkino/happywan", ratio: "16:9", resolution: "720P", duration: 5, count: 1, mode: "首尾帧" },
        "end on frame",
        [{ edgeId: "e1", sourceNodeId: "i1", role: "last-frame", assetId: "img1" }],
        { img1: { kind: "image" } },
      ),
    ).toBeUndefined();

    // 8. nano-banana-3 upscale 1K and svg 4K/8K/transparent rejected
    expect(
      generationPreflightIssue(
        "image",
        { provider: "byok", model: "openkino/nano-banana-3", ratio: "1:1", resolution: "1K", duration: 0, count: 1, mode: "标准", parameters: { task: "upscale" } },
        "",
        [{ edgeId: "e1", sourceNodeId: "i1", role: "reference", assetId: "img1" }],
        { img1: { kind: "image" } },
      ),
    ).toMatch(/1K/);
    expect(
      generationPreflightIssue(
        "image",
        { provider: "byok", model: "openkino/nano-banana-3", ratio: "1:1", resolution: "4K", duration: 0, count: 1, mode: "标准", parameters: { task: "svg" } },
        "vector fox",
        [],
        {},
      ),
    ).toMatch(/SVG.*4K/);
    expect(
      generationPreflightIssue(
        "image",
        { provider: "byok", model: "openkino/nano-banana-3", ratio: "1:1", resolution: "2K", duration: 0, count: 1, mode: "标准", parameters: { output_format: "svg", background: "transparent" } },
        "vector fox",
        [],
        {},
      ),
    ).toMatch(/SVG.*transparent/);

    // 9. Audio ref duration & byte limits (kling-4.0 allows 3x20s audio, rejects <5s; 64 MiB & Muse 11 MiB enforced)
    expect(
      generationPreflightIssue(
        "video",
        { provider: "byok", model: "openkino/kling-4.0", ratio: "16:9", resolution: "720p", duration: 5, count: 1, mode: "全能参考" },
        "with 3 audio clips",
        [
          { edgeId: "a1", sourceNodeId: "n1", role: "reference", assetId: "aud1" },
          { edgeId: "a2", sourceNodeId: "n2", role: "reference", assetId: "aud2" },
          { edgeId: "a3", sourceNodeId: "n3", role: "reference", assetId: "aud3" },
        ],
        {
          aud1: { kind: "audio", duration: 20 },
          aud2: { kind: "audio", duration: 20 },
          aud3: { kind: "audio", duration: 20 },
        },
      ),
    ).toBeUndefined();
    expect(
      generationPreflightIssue(
        "video",
        { provider: "byok", model: "openkino/kling-4.0", ratio: "16:9", resolution: "720p", duration: 5, count: 1, mode: "全能参考" },
        "short audio",
        [{ edgeId: "a1", sourceNodeId: "n1", role: "reference", assetId: "aud1" }],
        { aud1: { kind: "audio", duration: 3 } },
      ),
    ).toMatch(/5 秒/);
    expect(
      generationPreflightIssue(
        "video",
        { provider: "byok", model: "openkino/magi-2", ratio: "16:9", resolution: "1080p", duration: 5, count: 1, mode: "全能参考" },
        "too big video",
        [{ edgeId: "v1", sourceNodeId: "n1", role: "reference", assetId: "vid1" }],
        { vid1: { kind: "video", duration: 5, sizeBytes: OPENKINO_MEDIA_UPLOAD_MAX_BYTES + 1 } },
      ),
    ).toMatch(/64 MiB/);
    expect(
      generationPreflightIssue(
        "image",
        { provider: "byok", model: "openkino/muse-image", ratio: "1:1", resolution: "auto", duration: 0, count: 1, mode: "标准" },
        "too big muse refs",
        [
          { edgeId: "i1", sourceNodeId: "n1", role: "reference", assetId: "img1" },
          { edgeId: "i2", sourceNodeId: "n2", role: "reference", assetId: "img2" },
        ],
        {
          img1: { kind: "image", sizeBytes: 6 * 1024 * 1024 },
          img2: { kind: "image", sizeBytes: MUSE_COMBINED_REF_MAX_BYTES },
        },
      ),
    ).toMatch(/11 MiB/);

    // 10. videoInputModeError detects non-image refs on target vidu-q3-pro config so UI model switch can patch cleanly without deadlock
    const switchProject = createProject("Model Switch");
    const vidSrc = { ...createNode("video"), id: "src-v" };
    const vidTarget = {
      ...createNode("video"),
      id: "dst-v",
      config: { provider: "byok" as const, model: "openkino/magi-2", ratio: "16:9", resolution: "1080p", duration: 5, count: 1, mode: "全能参考" },
    };
    const pWithRef = {
      ...switchProject,
      nodes: [vidSrc, vidTarget],
      edges: [{ id: "e-v", source: "src-v", target: "dst-v", role: "reference" as const }],
    };
    expect(
      videoInputModeError(pWithRef, "dst-v", "首尾帧", {
        provider: "byok",
        model: "openkino/vidu-q3-pro",
        ratio: "16:9",
        resolution: "720p",
        duration: 5,
        count: 1,
        mode: "首尾帧",
      }),
    ).toMatch(/首尾帧/);
  });

  it("sets generateAudio=true for kling-4.0, kling-4.0-flash, and vidu-q3-pro in prepareCanvasVideoFiles and allows 3x20s audio on kling-4.0", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "openkino-kling-plan-"));
    tempDirs.push(root);
    const assetDir = path.join(root, "assets");
    const prepDir = path.join(root, "prepared");
    await mkdir(assetDir, { recursive: true });
    await writeFile(path.join(assetDir, "a1.mp3"), SAMPLE_MP3);
    await writeFile(path.join(assetDir, "a2.mp3"), SAMPLE_MP3);
    await writeFile(path.join(assetDir, "a3.mp3"), SAMPLE_MP3);

    for (const model of ["openkino/kling-4.0", "openkino/kling-4.0-flash", "openkino/vidu-q3-pro"] as const) {
      const isVidu = model === "openkino/vidu-q3-pro";
      const isKling4 = model === "openkino/kling-4.0";
      const vidNode = {
        ...createNode("video"),
        id: "vid-target",
        prompt: "Cinematic rain",
        config: {
          provider: "byok" as const,
          model,
          ratio: "16:9",
          resolution: "720p",
          duration: 5,
          count: 1,
          mode: isVidu ? "首尾帧" : "全能参考",
        },
      };
      const audioNodes = isKling4
        ? [1, 2, 3].map(i => ({ ...createNode("audio"), id: `aud-${i}`, assetId: `asset-aud-${i}` }))
        : [];
      const project = {
        ...createProject("Plan Audio Check"),
        nodes: [...audioNodes, vidNode],
        edges: audioNodes.map((n, idx) => ({ id: `e-${idx}`, source: n.id, target: "vid-target", role: "reference" as const })),
        assets: Object.fromEntries(
          audioNodes.map((n, idx) => [
            n.assetId!,
            {
              id: n.assetId!,
              kind: "audio" as const,
              source: "import" as const,
              name: `a${idx + 1}.mp3`,
              path: path.join(assetDir, `a${idx + 1}.mp3`),
              url: `studio-media://${n.assetId}`,
              duration: 20, // 3 x 20s = 60s total (> 30s), valid for kling-4.0 (5-30s per clip)
              createdAt: new Date().toISOString(),
            },
          ]),
        ),
      };
      const prepared = await prepareCanvasVideoFiles(
        project,
        "vid-target",
        assetDir,
        prepDir,
        "fp-kling",
        1,
        new AbortController().signal,
        async () => ({ credits: 89, retail_micro_usd: 890_000, resolved: {} }),
      );
      try {
        expect(prepared.summary.generateAudio, model).toBe(true);
      } finally {
        await prepared.cleanup();
      }
    }
  });
});
