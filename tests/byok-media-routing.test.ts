import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, describe, expect, it } from "vitest";
import { applyCommand, createProject, createNode } from "../packages/shared/domain/domain";
import { promptDocumentText, supportsPromptProviderReferences } from "../packages/shared/media/prompt-document";
import {
  buildByokMediaInput,
  generationModel,
  generationPreflightIssue,
  normalizeGenerationConfigProvider,
  providerRequestPlan,
} from "../packages/shared/models/generation-ui";
import { prepareCanvasVideoFiles } from "../apps/desktop/main/canvas/canvas-generation-plan";
import { ByokMediaClient } from "../apps/desktop/main/generation/byok-client";

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe("OpenKino Cloud & BYOK unified media routing", () => {
  it("resolves OpenKino Cloud image, video, audio and third-party BYOK models cleanly", () => {
    const cases = [
      { kind: "video" as const, model: "openkino/happywan" },
      { kind: "video" as const, model: "openkino/magi-2" },
      { kind: "image" as const, model: "openkino/nano-banana-3" },
      { kind: "audio" as const, model: "openkino/suno" },
      { kind: "image" as const, model: "openrouter/google/gemini-2.5-flash-image" },
      { kind: "video" as const, model: "fal/custom-video-model" },
    ];
    for (const entry of cases) {
      const preset = generationModel(entry.kind, entry.model);
      expect(preset, `${entry.kind}:${entry.model}`).toBeDefined();
      expect(preset!.provider).toBe("byok");
      const cfg = {
        provider: "byok" as const,
        model: entry.model,
        ratio: entry.kind === "audio" ? "1:1" : "16:9",
        resolution: entry.kind === "video" ? "720p" : entry.kind === "audio" ? "standard" : "1K",
        duration: entry.kind === "video" ? 10 : 0,
        count: 1,
        mode: "标准",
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
          resolution: "720p",
          duration: 10,
          count: 1,
          mode: "标准",
          parameters: { generate_audio: true, seed: 42 },
        },
      },
    });
    expect(updated.nodes[0]!.config?.parameters).toEqual({ generate_audio: true, seed: 42 });
  });

  it("prepares OpenKino Cloud (byok) video files for Agent canvas_generate_media without provider mismatch", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "openkino-byok-video-"));
    tempDirs.push(root);
    const assetDir = path.join(root, "assets");
    const prepDir = path.join(root, "prepared");
    await sharp({
      create: { width: 64, height: 36, channels: 3, background: { r: 30, g: 40, b: 60 } },
    })
      .png()
      .toBuffer()
      .then(async buf => {
        await rm(assetDir, { recursive: true, force: true });
        await import("node:fs/promises").then(fs => fs.mkdir(assetDir, { recursive: true }));
        await writeFile(path.join(assetDir, "ref.png"), buf);
      });

    let project = createProject("HappyWan Agent Video");
    const refNode = { ...createNode("image"), id: "ref-img", title: "定妆参考图", assetId: "asset-ref" };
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
        { type: "text" as const, text: " closely in a warm Tokyo twilight izakaya." },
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
        mode: "标准",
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
      },
      nodes: [refNode, textNode, vidNode],
      edges: [
        { id: "edge-1", source: "ref-img", target: "vid-happywan", role: "reference" },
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
    );
    try {
      expect(prepared.summary.provider).toBe("byok");
      expect(prepared.summary.endpoint).toBe("openkino/happywan");
      expect(prepared.summary.generateAudio).toBe(true);
      expect(prepared.summary.cost).toContain("50 积分");
      expect(prepared.input._kind).toBe("video");
      expect(prepared.input.duration).toBe(10);
      expect(prepared.input.resolution).toBe("720p");
      expect(prepared.input.aspect_ratio).toBe("16:9");
      expect(String(prepared.input.prompt)).toContain("参考图1");
      expect(String(prepared.input.prompt)).toContain("Voice Timbre: Intimate close-mic");
      expect(typeof prepared.input.image_url).toBe("string");
      expect(Array.isArray(prepared.input.image_urls)).toBe(true);
      expect((prepared.input.image_urls as string[]).length).toBe(1);
    } finally {
      await prepared.cleanup();
    }
  });

  it("submits BYOK video multimodal refs to /videos/generations and audio to /music/generations", async () => {
    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fakeFetch: typeof fetch = async (url, init) => {
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      calls.push({ url: String(url), body });
      return new Response(JSON.stringify({ id: "ok_task_123", task_id: "ok_task_123", status: "submitted" }), {
        status: 202,
        headers: { "Content-Type": "application/json" },
      });
    };

    const client = new ByokMediaClient("openkino", "tok_test_session", undefined, { fetchImpl: fakeFetch });
    const videoInput = buildByokMediaInput(
      "video",
      "Rain-kissed Tokyo street",
      {
        provider: "byok",
        model: "openkino/magi-2",
        ratio: "16:9",
        resolution: "1080p",
        duration: 5,
        count: 1,
        mode: "标准",
        parameters: { generate_audio: true },
      },
      [
        { kind: "image", dataUri: "data:image/png;base64,AAA" },
        { kind: "image", dataUri: "data:image/png;base64,BBB" },
      ],
    );
    const vHandle = await client.submit("openkino/magi-2", videoInput);
    expect(vHandle.requestId).toBe("ok_task_123");
    expect(calls[0]!.url).toBe("https://desktop.openkino.app/v1/videos/generations");
    expect(calls[0]!.body).toMatchObject({
      model: "magi-2",
      duration: 5,
      resolution: "1080p",
      aspect_ratio: "16:9",
      generate_audio: true,
      image_url: "data:image/png;base64,AAA",
      image_urls: ["data:image/png;base64,AAA", "data:image/png;base64,BBB"],
    });

    const aHandle = await client.submit("openkino/suno", {
      _kind: "audio",
      prompt: "Warm late-night Tokyo Rhodes lo-fi jazz",
      count: 1,
    });
    expect(aHandle.requestId).toBe("ok_task_123");
    expect(calls[1]!.url).toBe("https://desktop.openkino.app/v1/music/generations");
    expect(calls[1]!.body).toMatchObject({
      model: "suno",
      prompt: "Warm late-night Tokyo Rhodes lo-fi jazz",
    });
  });
});
