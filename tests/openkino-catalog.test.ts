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
    kind: "chat",
    context_window: 922000,
    max_output_tokens: 128000,
  });
  expect(openkinoCloud.defaultChatModels.find(m => m.id === "gpt-6.3-astra")).toEqual({
    id: "gpt-6.3-astra",
    name: "GPT-6.3 Astra",
    contextWindow: 922000,
    maxOutputTokens: 128000,
  });
  const cloudSource = AGENT_SOURCE_OPTIONS.find(option => option.source === "cloud")!;
  expect(cloudSource.models.find(m => m.id === "gpt-6.3-astra")).toEqual({
    id: "gpt-6.3-astra",
    label: "GPT-6.3 Astra",
  });
  expect(modelVendor("gpt-6.3-astra", "GPT-6.3 Astra")?.key).toBe("openai");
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
