import {
  applyCommand,
  assertProject,
  createNode,
  createProject,
  normalizeProject,
} from "../packages/shared/domain/domain";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, expect, it } from "vitest";
import { AGENT_SOURCE_OPTIONS } from "../packages/shared/ipc/agent-source-options";
import { openkinoCloud } from "../packages/shared/ipc/openkino-cloud";
import { modelVendor } from "../packages/shared/models/generation-model-groups";
import {
  buildOpenkinoMediaInput,
  configuredGeneration,
  generationModel,
  generationPreflightIssue,
} from "../packages/shared/models/generation-ui";
import { openkinoModelSpec } from "../packages/shared/models/openkino-models";
import snapshot from "../packages/shared/models/openkino-catalog.snapshot.json";
import { openkinoCatalog, setOpenkinoCatalog, type OpenkinoCatalog } from "../packages/shared/models/openkino-catalog";
import { fetchOpenkinoCatalog } from "../apps/desktop/main/generation/openkino-catalog";
afterEach(() => setOpenkinoCatalog(snapshot as OpenkinoCatalog));
it("ships gateway capabilities including NB3-ext and the audited duration ranges", () => {
  const models = openkinoCatalog().data;
  expect(models.find(m => m.id === "nano-banana-3-ext")?.capabilities?.max_n).toBe(1);
  expect(models.find(m => m.id === "magi-2")?.capabilities?.max_duration_sec).toBe(30);
  expect(models.find(m => m.id === "happywan")?.capabilities?.max_duration_sec).toBe(45);
  expect(models.find(m => m.id === "kling-4.0")?.capabilities?.supports_keyframes).toBe(true);
});

it("includes gpt-6.3-astra in the bundled catalog snapshot and cloud Agent picker with gateway schema parity", () => {
  const entry = openkinoCatalog().data.find(m => m.id === "gpt-6.3-astra");
  expect(entry).toEqual({
    id: "gpt-6.3-astra",
    object: "model",
    owned_by: "openkino",
    name: "GPT-6.3 Astra",
    vendor: "OpenAI",
    kind: "chat",
    context_window: 922000,
    max_output_tokens: 128000,
    input_usd_per_million: 8,
    output_usd_per_million: 40,
    cache_read_usd_per_million: 0.8,
    official_input_usd_per_million: 8,
    official_output_usd_per_million: 40,
    official_cache_read_usd_per_million: 0.4,
  });
  expect(openkinoCloud.defaultChatModels.find(m => m.id === "gpt-6.3-astra")).toEqual({
    id: "gpt-6.3-astra",
    name: "GPT-6.3 Astra",
    vendor: "OpenAI",
    contextWindow: 922000,
    maxOutputTokens: 128000,
    inputUsdPerMillion: 8,
    outputUsdPerMillion: 40,
    cacheReadUsdPerMillion: 0.8,
    officialInputUsdPerMillion: 8,
    officialOutputUsdPerMillion: 40,
    officialCacheReadUsdPerMillion: 0.4,
  });
  const cloudSource = AGENT_SOURCE_OPTIONS.find(option => option.source === "cloud")!;
  expect(cloudSource.models.find(m => m.id === "gpt-6.3-astra")).toEqual({
    id: "gpt-6.3-astra",
    label: "GPT-6.3 Astra",
  });
  expect(modelVendor("gpt-6.3-astra", "GPT-6.3 Astra")?.key).toBe("openai");
});

it("ships all 50 active models including MiniMax H3 and MiniMax H3 Max with full capabilities and pricing metadata", () => {
  const models = openkinoCatalog().data;
  expect(models).toHaveLength(50);
  expect(openkinoCloud.defaultVideoModels).toHaveLength(11);
  expect(openkinoCloud.defaultImageModels).toHaveLength(9);
  expect(openkinoCloud.defaultChatModels).toHaveLength(24);
  expect(openkinoCloud.defaultAudioModels).toHaveLength(6);

  const h3Spec = openkinoModelSpec("openkino/minimax-h3")!;
  expect(h3Spec).toMatchObject({
    id: "openkino/minimax-h3",
    kind: "video",
    resolutions: ["768P", "2K"],
    defaultResolution: "2K",
    defaultDuration: 5,
    maxImages: 9,
    freeImageRefs: 5,
    maxVideos: 3,
    maxAudios: 3,
    defaultAudio: true,
    references: "multimodal",
    maxVideoRefSeconds: 15,
    maxAudioRefSeconds: 15,
    maxPromptChars: 7000,
  });
  expect(h3Spec.durations[0]).toBe(4);
  expect(h3Spec.durations.at(-1)).toBe(15);
  expect(h3Spec.modes).toEqual(["全能参考", "标准", "首尾帧"]);
  expect(modelVendor("openkino/minimax-h3", "MiniMax H3")?.key).toBe("minimax");

  const h3MaxSpec = openkinoModelSpec("openkino/minimax-h3-max")!;
  expect(h3MaxSpec).toMatchObject({
    id: "openkino/minimax-h3-max",
    kind: "video",
    resolutions: ["480P", "768P", "1080P"],
    defaultResolution: "768P",
    defaultDuration: 5,
    maxImages: 9,
    freeImageRefs: 2,
    maxVideos: 3,
    maxAudios: 3,
    defaultAudio: true,
    references: "multimodal",
  });
  expect(h3MaxSpec.durations[0]).toBe(5);
  expect(h3MaxSpec.durations.at(-1)).toBe(15);
  expect(modelVendor("openkino/minimax-h3-max", "MiniMax H3 Max")?.key).toBe("minimax");

  // Wire contract: T2V, I2V first/last frame (omits aspect_ratio and does not duplicate image_with_roles), R2V, and guards
  const h3Default = configuredGeneration("video", {
    provider: "openkino",
    imageModel: "openkino/nano-banana-3",
    videoModel: "openkino/minimax-h3",
  });
  expect(h3Default).toMatchObject({
    model: "openkino/minimax-h3",
    resolution: "2K",
    duration: 5,
    ratio: "16:9",
  });

  const frameInput = buildOpenkinoMediaInput("video", "sunrise transition", { ...h3Default, mode: "首尾帧" }, [
    { kind: "image", role: "first-frame", dataUri: "https://cdn.example.com/first.png" },
    { kind: "image", role: "last-frame", dataUri: "https://cdn.example.com/last.png" },
  ]);
  expect(frameInput).toMatchObject({
    first_frame_image: "https://cdn.example.com/first.png",
    last_frame_image: "https://cdn.example.com/last.png",
    resolution: "2K",
    duration: 5,
  });
  expect(frameInput).not.toHaveProperty("image_with_roles");
  expect(frameInput).not.toHaveProperty("aspect_ratio");

  const r2vInput = buildOpenkinoMediaInput(
    "video",
    "character walks with music",
    { ...h3Default, model: "openkino/minimax-h3-max", resolution: "768P", mode: "全能参考" },
    [
      { kind: "image", dataUri: "https://cdn.example.com/ref1.png" },
      { kind: "video", dataUri: "https://cdn.example.com/clip.mp4" },
      { kind: "audio", dataUri: "https://cdn.example.com/beat.mp3" },
    ],
  );
  expect(r2vInput).toMatchObject({
    image_urls: ["https://cdn.example.com/ref1.png"],
    video_urls: ["https://cdn.example.com/clip.mp4"],
    audio_urls: ["https://cdn.example.com/beat.mp3"],
  });
  expect(r2vInput).not.toHaveProperty("omni_reference_task_type");

  // Audio-only reference is rejected in preflight
  expect(
    generationPreflightIssue(
      "video",
      { ...h3Default, mode: "全能参考" },
      "beat drop",
      [{ edgeId: "e1", sourceNodeId: "n1", assetId: "aud1", role: "reference" }],
      { aud1: { kind: "audio", duration: 5 } },
    ),
  ).toContain("音频参考");

  // 1080P watermark=true rejected, watermark=false omitted on minimax-h3-max
  expect(() =>
    buildOpenkinoMediaInput(
      "video",
      "sunset",
      { ...h3Default, model: "openkino/minimax-h3-max", resolution: "1080P", parameters: { watermark: true } },
      [],
    ),
  ).toThrow(/watermark/);
  expect(
    buildOpenkinoMediaInput(
      "video",
      "sunset",
      { ...h3Default, model: "openkino/minimax-h3-max", resolution: "1080P", parameters: { watermark: false } },
      [],
    ),
  ).not.toHaveProperty("watermark");
});
it("reads the gateway model contract and updates the shared source", async () => {
  const catalog = structuredClone(snapshot) as OpenkinoCatalog;
  catalog.data.find(m => m.id === "magi-2")!.capabilities!.max_duration_sec = 29;
  catalog.data.find(m => m.id === "magi-2")!.capabilities!.default_aspect_ratio = "4:3";
  catalog.data.find(m => m.kind === "chat")!.name = "Gateway renamed chat model";
  await fetchOpenkinoCatalog({
    apiKey: "mock-session",
    fetchImpl: (async (url, init) => {
      expect(url).toBe("https://desktop.openkino.app/v1/models");
      expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer mock-session");
      return Response.json(catalog);
    }) as typeof fetch,
  });
  expect(openkinoCatalog()).toEqual(catalog);
  expect(
    configuredGeneration("video", {
      provider: "openkino",
      imageModel: "openkino/nano-banana-3",
      videoModel: "openkino/magi-2",
    }).ratio,
  ).toBe("4:3");
  expect(AGENT_SOURCE_OPTIONS[0].models[0].label).toBe("Gateway renamed chat model");
  expect(openkinoModelSpec("openkino/magi-2")!.durations.at(-1)).toBe(29);
  expect(generationModel("video", "openkino/magi-2")!.durations.at(-1)).toBe(29);
  expect(openkinoCloud.defaultVideoModels!.find(m => m.id === "openkino/magi-2")!.maxDuration).toBe(29);
});
it("surfaces gateway errors without substituting the bundled catalog", async () => {
  await expect(
    fetchOpenkinoCatalog({
      apiKey: "mock-session",
      fetchImpl: (async () => new Response("catalog rejected", { status: 503 })) as typeof fetch,
    }),
  ).rejects.toThrow("catalog rejected");
});

it("uses refreshed reference limits for Agent presets, request preflight and keyframe guidance", () => {
  const catalog = structuredClone(snapshot) as OpenkinoCatalog;
  const nb = catalog.data.find(m => m.id === "nano-banana-3-ext")!.capabilities!;
  nb.max_document_refs = 1;
  nb.max_video_refs = 1;
  catalog.data.find(m => m.id === "kling-4.0")!.capabilities!.max_keyframes = 1;
  setOpenkinoCatalog(catalog);

  const config = {
    provider: "openkino" as const,
    model: "openkino/nano-banana-3-ext",
    mode: "标准",
    ratio: "1:1",
    resolution: "2K",
    duration: 0,
    count: 1,
  };
  expect(generationModel("image", config.model)).toMatchObject({ maxDocuments: 1, maxVideos: 1 });
  const urls = ["https://example.org/a", "https://example.org/b"];
  expect(
    generationPreflightIssue("image", { ...config, parameters: { document_urls: urls } }, "cover", [], {}),
  ).toContain("1 份参考文档");
  expect(generationPreflightIssue("image", { ...config, parameters: { video_url: urls } }, "cover", [], {})).toContain(
    "1 段参考视频",
  );
  expect(
    buildOpenkinoMediaInput("image", "cover", { ...config, parameters: { document_urls: [urls[0]] } }, []),
  ).toMatchObject({ document_urls: [urls[0]] });

  const kling = { ...config, model: "openkino/kling-4.0", mode: "关键帧", duration: 5, resolution: "720p" };
  const frames = ["first", "middle", "extra"].map(dataUri => ({ kind: "image" as const, dataUri }));
  expect(() => buildOpenkinoMediaInput("video", "pan", kling, frames)).toThrow("至多 1 张中间帧");
});

it.each([
  ["byok", "openkino/nano-banana-3"],
  ["fal", "fal-ai/flux/schnell"],
])("opens a saved %s project, blocks retired writes/submissions, and preserves non-config edits", (provider, model) => {
  const project = createProject("Legacy");
  const node = createNode("image");
  project.nodes.push(node);
  const saved = JSON.parse(JSON.stringify(project));
  Object.assign(saved.nodes[0].config, { provider, model });
  const loaded = normalizeProject(saved);
  assertProject(loaded);
  expect(generationPreflightIssue("image", loaded.nodes[0].config!, "test", [], {})).toBe(
    "该模型来源已下线，请重新选择模型",
  );

  // Existing retired node can still be moved without rewriting its config
  const moved = applyCommand(loaded, { type: "patch_node", id: loaded.nodes[0].id, patch: { x: 240, y: 180 } });
  expect(moved.nodes[0].x).toBe(240);

  // Creating a new node or patching config to a retired provider is rejected
  const freshNode = createNode("image");
  freshNode.config = { ...freshNode.config!, provider: provider as any, model };
  expect(() => applyCommand(loaded, { type: "create_node", node: freshNode })).toThrow(
    "该模型来源已下线，请重新选择模型",
  );
  expect(() =>
    applyCommand(loaded, {
      type: "patch_node",
      id: loaded.nodes[0].id,
      patch: { config: { ...loaded.nodes[0].config!, provider: provider as any, model } },
    }),
  ).toThrow("该模型来源已下线，请重新选择模型");
});

it("ignores legacy custom services and keys in embedded Film Studio providers.json", async () => {
  const home = await mkdtemp(path.join(tmpdir(), "openkino-film-legacy-keys-"));
  const prevHome = process.env.OPENFILM_HOME;
  const prevShared = process.env.OPENFILM_SHARED_HOME;
  process.env.OPENFILM_HOME = home;
  process.env.OPENFILM_SHARED_HOME = home;
  try {
    await writeFile(
      path.join(home, "providers.json"),
      JSON.stringify({
        keys: { fal: "sk-legacy-fal", openrouter: "sk-legacy-or" },
        use: { video: "fal", asr: "local" },
        custom: [
          { id: "demo", name: "Demo", url: "https://demo.invalid/", key: "sk-secret-custom", auth: "", note: "legacy" },
        ],
      }),
    );
    const keysModUrl = pathToFileURL(path.resolve("packages/film/studio/server/keys.mjs")).href;
    const { readSettings } = await import(keysModUrl);
    const settings = await readSettings(path.join(home, "providers.json"));
    expect(settings.use).toEqual({ asr: "local" });
    expect((settings as Record<string, unknown>).keys).toBeUndefined();
    expect((settings as Record<string, unknown>).custom).toBeUndefined();

    const getModUrl = pathToFileURL(path.resolve("packages/film/studio/server/get.mjs")).href;
    const { catalog, runGet } = await import(getModUrl);
    const all = await catalog();
    expect(all.verbs.map((v: { verb: string }) => v.verb)).not.toContain("call");
    expect(JSON.stringify(all)).not.toMatch(/own key|custom service|fal\.ai|openrouter/i);
    const videoCat = await catalog("video");
    expect(JSON.stringify(videoCat)).not.toMatch(/own key/i);
    await expect(runGet(home, "call", { service: "demo" })).rejects.toThrow();
  } finally {
    if (prevHome === undefined) delete process.env.OPENFILM_HOME;
    else process.env.OPENFILM_HOME = prevHome;
    if (prevShared === undefined) delete process.env.OPENFILM_SHARED_HOME;
    else process.env.OPENFILM_SHARED_HOME = prevShared;
    await rm(home, { recursive: true, force: true });
  }
});

it("accepts auto duration (-1) in project commands while rejecting other negative durations", () => {
  let project = createProject("Auto duration");
  const node = {
    id: "video-auto",
    kind: "video" as const,
    title: "Seedance",
    prompt: "Ocean waves",
    x: 0,
    y: 0,
    width: 320,
    height: 180,
    config: {
      provider: "openkino" as const,
      model: "openkino/seedance-2.5",
      ratio: "16:9",
      resolution: "720P",
      duration: 5,
      count: 1,
      mode: "全能参考",
    },
  };
  project = applyCommand(project, { type: "create_node", node });
  const patched = applyCommand(project, {
    type: "patch_node",
    id: "video-auto",
    patch: { config: { ...node.config, duration: -1 } },
  });
  expect(patched.nodes[0].config?.duration).toBe(-1);
  expect(() =>
    applyCommand(project, {
      type: "patch_node",
      id: "video-auto",
      patch: { config: { ...node.config, duration: -2 } },
    }),
  ).toThrow(/config\.duration/);
  expect(() =>
    applyCommand(project, {
      type: "patch_node",
      id: "video-auto",
      patch: { config: { ...node.config, duration: -0.5 } },
    }),
  ).toThrow(/config\.duration/);
});
