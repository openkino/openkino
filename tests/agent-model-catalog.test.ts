import { openkinoCatalog } from '../packages/shared/models/openkino-catalog';
import { openkinoModelSpec } from '../packages/shared/models/openkino-models';
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultConfig } from "../packages/shared/domain/domain";
import { defaultCanvasGrant } from "../packages/shared/domain/canvas-agent";
import {
  AGENT_SOURCE_OPTIONS,
  agentSourceOptionsForRoute,
  cloudAgentModelsForRoute,
} from "../packages/shared/ipc/agent-source-options";
import { directoryDescription } from "../packages/shared/ipc/agent-tool-directory";
import { byokService } from "../packages/shared/ipc/byok";
import { hostedGenerationConfig } from "../packages/shared/ipc/platform-generation";
import { configuredGeneration } from "../packages/shared/models/generation-ui";
import {
  CanvasAgentTools,
  canvasGenerationFingerprint,
  canvasToolDescriptions,
} from "../apps/desktop/main/agent/canvas-agent-tools";
import { ProjectStore } from "../apps/desktop/main/canvas/storage";
import { GenerationNotSubmittedError } from "../apps/desktop/main/generation/providers";
import { PlatformService } from "../apps/desktop/main/platform/platform";

const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

describe("OpenKino defaults, Agent catalog deduplication, batch normalization & BYOK picker routes", () => {
  it("produces valid OpenKino Cloud defaults from defaultConfig (production mode & hosted) and hostedGenerationConfig without openkino-cloud/*", async () => {

    // Production builds set MOCK_PROVIDER_ENABLED = false (import.meta.env.DEV === false).
    // Verify real defaultConfig("image" | "video" | "audio") under MOCK_PROVIDER_ENABLED = false.
    vi.resetModules();
    vi.doMock("../packages/shared/models/mock-provider", async (importOriginal) => {
      const actual = await importOriginal<typeof import("../packages/shared/models/mock-provider")>();
      return { ...actual, MOCK_PROVIDER_ENABLED: false };
    });
    try {
      const prodDomain = await import("../packages/shared/domain/domain");
      const imgDefault = prodDomain.defaultConfig("image");
      const vidDefault = prodDomain.defaultConfig("video");
      const audDefault = prodDomain.defaultConfig("audio");

      expect(imgDefault).toMatchObject({
        provider: "byok",
        model: "openkino/nano-banana-3",
        mode: "标准",
      });
      expect(vidDefault).toMatchObject({
        provider: "byok",
        model: "openkino/magi-2",
        resolution: "1080p",
        mode: "全能参考",
      });
      expect(audDefault).toMatchObject({
        provider: "byok",
        model: "openkino/suno",
        resolution: "mp3",
        mode: "描述成曲",
      });
    } finally {
      vi.doUnmock("../packages/shared/models/mock-provider");
      vi.resetModules();
    }

    for (const kind of ["image", "video", "audio"] as const) {
      const hosted = hostedGenerationConfig(kind);
      expect(hosted.provider).toBe("byok");
      expect(hosted.resolution).toBe(openkinoModelSpec(hosted.model)!.defaultResolution);
      expect(hosted.model).not.toContain("openkino-cloud/");
      expect(hosted.model.startsWith("openkino/")).toBe(true);
      expect(defaultConfig(kind, true)).toEqual(hosted);
    }
    expect(hostedGenerationConfig("video")).toMatchObject({
      provider: "byok",
      model: "openkino/magi-2",
      resolution: "1080p",
      mode: "全能参考",
    });
    expect(hostedGenerationConfig("image")).toMatchObject({
      provider: "byok",
      model: "openkino/nano-banana-3",
      mode: "标准",
    });
    expect(hostedGenerationConfig("audio")).toMatchObject({
      provider: "byok",
      model: "openkino/suno",
      resolution: "mp3",
      mode: "描述成曲",
    });
  });

  it("keeps tool descriptions free of hardcoded OpenKino model lists and updates claude-opus-5-5 context/output limits", () => {
    const generateDesc = directoryDescription("canvas_generate_media", "");
    const platformDesc = canvasToolDescriptions.canvas_platform;

    for (const desc of [generateDesc, platformDesc]) {
      expect(desc).toContain("config.provider='byok'");
      expect(desc).toContain("openkino/<id>");
      expect(desc).not.toContain("openkino/happywan");
      expect(desc).not.toContain("openkino/magi-2");
      expect(desc).not.toContain("openkino/nano-banana-3");
      expect(desc).not.toContain("openkino/suno");
      expect(desc).not.toContain("openkino/seedance-2.5");
    }

    const opus = byokService("openkino").defaultChatModels.find(m => m.id === "claude-opus-5-5");
    expect(opus).toMatchObject({
      contextWindow: 1_000_000,
      maxOutputTokens: 128_000,
    });
  });

  it("returns route-specific chat models from cloudAgentModelsForRoute and agentSourceOptionsForRoute", () => {
    const openkinoIds = byokService("openkino").defaultChatModels.map(m => m.id);
    const openrouterIds = byokService("openrouter").defaultChatModels.map(m => m.id);
    const falIds = byokService("fal").defaultChatModels.map(m => m.id);
    const customIds = byokService("openai-compatible").defaultChatModels.map(m => m.id);

    expect(cloudAgentModelsForRoute(undefined).map(m => m.id)).toEqual(openkinoIds);
    expect(cloudAgentModelsForRoute("platform").map(m => m.id)).toEqual(openkinoIds);
    expect(cloudAgentModelsForRoute("openkino").map(m => m.id)).toEqual(openkinoIds);
    expect(cloudAgentModelsForRoute("openrouter").map(m => m.id)).toEqual(openrouterIds);
    expect(cloudAgentModelsForRoute("fal").map(m => m.id)).toEqual(falIds);
    expect(cloudAgentModelsForRoute("openai-compatible").map(m => m.id)).toEqual(customIds);

    const orOptions = agentSourceOptionsForRoute("openrouter");
    expect(orOptions.find(o => o.source === "cloud")?.models.map(m => m.id)).toEqual(openrouterIds);
    expect(orOptions.length).toBe(AGENT_SOURCE_OPTIONS.length);
  });

  it("returns unified OpenKino Cloud models from PlatformService action=models through the gateway /v1/models", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "openkino-platform-models-"));
    tempDirs.push(root);
    const store = new ProjectStore(root);
    await store.create("Platform Test");

    const requestedUrls: string[] = [];
    const fakeFetch: typeof fetch = async (url) => {
      const target = String(url);
      requestedUrls.push(target);
      if (target.endsWith("/api/auth/sign-in/email")) {
        return new Response(
          JSON.stringify({ token: "tok_signed_in", user: { id: "usr_1", email: "user@openkino.app" } }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }
      if (target.endsWith("/v1/models")) return Response.json(openkinoCatalog());
      throw new Error(`Unexpected network call: ${target}`);
    };
    const noopCipher = {
      encryptString: (s: string) => Buffer.from(s, "utf8"),
      decryptString: (b: Buffer) => b.toString("utf8"),
    };
    const platform = new PlatformService(root, store, noopCipher, fakeFetch, {
      origin: "http://127.0.0.1:8787",
      openExternal: async () => undefined,
      development: true,
    });

    // Dead agentEndpoint / agentModels methods are removed
    expect("agentEndpoint" in platform).toBe(false);
    expect("agentModels" in platform).toBe(false);

    await platform.authenticate({ action: "login", email: "user@openkino.app", password: "secret-password" });
    requestedUrls.length = 0;

    const allModels = await platform.command({ action: "models" });
    expect(requestedUrls).toEqual(["https://desktop.openkino.app/v1/models"]);
    expect(allModels.gatewayCatalog?.data.some(m => m.id === "magi-2")).toBe(true);
    expect(allModels.gatewayCatalog?.data.some(m => m.id === "suno")).toBe(true);
    await expect(platform.command({ action: "models", capability: "music" })).rejects.toThrow();

  });

  it("deduplicates openkino/* in canvas_get_context detail=full, normalizes canvas_batch_edit items, and uses provider=byok in fal-key recovery", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "openkino-agent-tools-"));
    tempDirs.push(root);
    const store = new ProjectStore(root);
    const project = await store.create("Agent Catalog Test");
    const openkinoSvc = byokService("openkino");

    const tools = new CanvasAgentTools({
      store,
      receiptRoot: path.join(root, "receipts"),
      imageDefaults: () => defaultConfig("image"),
      videoDefaults: () => defaultConfig("video"),
      audioDefaults: () => defaultConfig("audio"),
      byokCatalog: () => ({
        configured: ["openkino", "openrouter"],
        agentModelRoute: "openrouter",
        imageModels: [
          ...(openkinoSvc.defaultImageModels ?? []).map(m => ({
            id: m.id,
            provider: "byok" as const,
            service: "openkino" as const,
            label: `OpenKino Cloud · ${m.name}`,
            kind: "image" as const,
          })),
          {
            id: "openrouter/openai/gpt-image-1",
            provider: "byok" as const,
            service: "openrouter" as const,
            label: "OpenRouter · openai/gpt-image-1",
            kind: "image" as const,
          },
        ],
        videoModels: (openkinoSvc.defaultVideoModels ?? []).map(m => ({
          id: m.id,
          provider: "byok" as const,
          service: "openkino" as const,
          label: `OpenKino Cloud · ${m.name}`,
          kind: "video" as const,
        })),
      }),
      quoteNonVideo: async () => ({ credits: 12.345, retail_micro_usd: 1_234_500, resolved: {} }),
      generate: async (request) => {
        throw new GenerationNotSubmittedError(request.project.id, request.taskId, new Error("fal API Key 未配置"));
      },
    });

    const grant = defaultCanvasGrant(project.id);
    grant.generation.image = true;
    grant.generation.video = true;
    const bound = tools.bind(
      {
        id: "session-catalog-test",
        permissionMode: "acceptEdits",
        canvasContext: {
          projectId: project.id,
          access: "edit",
          selectedNodeIds: [],
          grant,
        },
      },
      { approve: async () => ({ allow: true }) },
      new AbortController().signal,
    );

    try {
      // 1. canvas_get_context detail=full has ZERO duplicate openkino/* model IDs
      const ctxRes = await bound.call("canvas_get_context", { detail: "full" });
      expect(ctxRes.isError).toBeFalsy();
      const ctx = ctxRes.structuredContent as {
        imageModels: Array<{ id: string }>;
        videoModels: Array<{ id: string }>;
        audioModels: Array<{ id: string }>;
        byok?: { agentModelRoute: string };
      };
      expect(ctx.byok?.agentModelRoute).toBe("openrouter");

      const imageIds = ctx.imageModels.map(m => m.id);
      const videoIds = ctx.videoModels.map(m => m.id);
      const audioIds = ctx.audioModels.map(m => m.id);
      expect(new Set(imageIds).size).toBe(imageIds.length);
      expect(new Set(videoIds).size).toBe(videoIds.length);
      expect(new Set(audioIds).size).toBe(audioIds.length);

      for (const m of openkinoSvc.defaultImageModels ?? []) {
        expect(imageIds.filter(id => id === m.id)).toHaveLength(1);
      }
      for (const m of openkinoSvc.defaultVideoModels ?? []) {
        expect(videoIds.filter(id => id === m.id)).toHaveLength(1);
      }
      expect(imageIds).toContain("openrouter/openai/gpt-image-1");

      // 2. Create an image node and a video node, then batch-edit them with mismatched provider="fal" + openkino/* model
      const createdImg = await bound.call("canvas_create_node", {
        operationId: "op-create-img",
        kind: "image",
        title: "Shot 1 Image",
        x: 0,
        y: 0,
        prompt: "A red lantern",
        config: configuredGeneration("image", {
          provider: "fal",
          hasFalKey: false,
          imageModel: "openkino/nano-banana-3",
          videoModel: "openkino/magi-2",
        }),
      });
      const imgNodeId = (createdImg.structuredContent as { nodeId: string }).nodeId;

      const createdVid = await bound.call("canvas_create_node", {
        operationId: "op-create-vid",
        kind: "video",
        title: "Shot 1 Video",
        x: 300,
        y: 0,
        prompt: "Camera slowly orbits lantern",
      });
      const vidNodeId = (createdVid.structuredContent as { nodeId: string }).nodeId;

      const batchRes = await bound.call("canvas_batch_edit", {
        operationId: "op-batch-normalize",
        items: [
          {
            nodeId: imgNodeId,
            patch: {
              config: {
                provider: "fal",
                model: "openkino/kling-image-4",
                ratio: "16:9",
                resolution: "4K",
                duration: 0,
                count: 1,
                mode: "标准",
              },
            },
          },
          {
            nodeId: vidNodeId,
            patch: {
              config: {
                provider: "fal",
                model: "openkino/happywan",
                ratio: "16:9",
                resolution: "720P",
                duration: 8,
                count: 1,
                mode: "全能参考",
              },
            },
          },
        ],
      });
      expect(batchRes.isError).toBeFalsy();
      const updated = store.get(project.id);
      expect(updated.nodes.find(n => n.id === imgNodeId)?.config?.provider).toBe("byok");
      expect(updated.nodes.find(n => n.id === imgNodeId)?.config?.model).toBe("openkino/kling-image-4");
      expect(updated.nodes.find(n => n.id === vidNodeId)?.config?.provider).toBe("byok");
      expect(updated.nodes.find(n => n.id === vidNodeId)?.config?.model).toBe("openkino/happywan");

      // 3. fal API Key missing recovery directs Agent to provider="byok" and never mentions "it quotes the node itself"
      const fp = canvasGenerationFingerprint(updated, imgNodeId);
      const genRes = await bound.call("canvas_generate_media", {
        operationId: "op-gen-fal-missing",
        kind: "image",
        nodeId: imgNodeId,
        expectedFingerprint: fp,
      });
      expect(genRes.isError).toBe(true);
      const errText = genRes.content.filter(c => c.type === "text").map(c => c.text).join("");
      const errPayload = JSON.parse(errText) as { code: string; nextAction?: { recovery?: string } };
      expect(errPayload.code).toBe("GENERATION_NOT_SUBMITTED");
      expect(errPayload.nextAction?.recovery).toContain('config.provider="byok"');
      expect(errPayload.nextAction?.recovery).toContain('config.model="openkino/<model>"');
      expect(errPayload.nextAction?.recovery).not.toContain("config.provider=fal");
      expect(errPayload.nextAction?.recovery).not.toContain("it quotes the node itself");
    } finally {
      bound.dispose();
      tools.disposeQueries();
    }
  });
});
