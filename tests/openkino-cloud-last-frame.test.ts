import { indexPromptSources, promptGenerationState } from "../packages/shared/media/prompt-generation-state";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { applyCommand, createNode } from "../packages/shared/domain/domain";
import { ProjectStore } from "../apps/desktop/main/canvas/storage";
import { OpenkinoMediaClient } from "../apps/desktop/main/generation/openkino-cloud-client";
import { GenerationService } from "../apps/desktop/main/generation/providers";
import { runMedia } from "../apps/desktop/main/media/media";

const roots: string[] = [];
const services: GenerationService[] = [];
let video: Buffer;
let image: Buffer;

beforeAll(async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "openkino-last-frame-fixture-"));
  try {
    const file = path.join(root, "video.mp4");
    await runMedia("ffmpeg", [
      "-f",
      "lavfi",
      "-i",
      "color=c=blue:s=64x64:d=0.2",
      "-an",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      file,
    ]);
    video = await readFile(file);
    image = await sharp({ create: { width: 64, height: 64, channels: 3, background: "blue" } })
      .png()
      .toBuffer();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

afterEach(async () => {
  for (const service of services.splice(0)) await service.dispose();
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

function provider(options: { lastFrame: boolean; immediate?: boolean }) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const result = {
    status: "completed",
    data: [{ url: "https://cdn.example.com/video.mp4" }],
    ...(options.lastFrame ? { last_frame_url: "https://cdn.example.com/last-frame.png" } : {}),
  };
  const fetchImpl: typeof fetch = async (url, init) => {
    const target = String(url);
    calls.push({ url: target, init });
    if (target === "https://desktop.openkino.app/v1/videos/generations" && init?.method === "POST")
      return Response.json(options.immediate ? result : { id: "video-task", status: "submitted" });
    if (target === "https://desktop.openkino.app/v1/videos/generations/video-task" && init?.method === "GET")
      return Response.json(result);
    if (target === "https://cdn.example.com/video.mp4")
      return new Response(Uint8Array.from(video), { headers: { "Content-Type": "video/mp4" } });
    if (target === "https://cdn.example.com/last-frame.png")
      return new Response(Uint8Array.from(image), { headers: { "Content-Type": "image/png" } });
    throw new Error(`Unexpected HTTP request: ${init?.method} ${target}`);
  };
  return {
    calls,
    client: new OpenkinoMediaClient("mock-session-token", {
      dnsLookup: async () => ["93.184.216.34"],
      fetchImpl,
    }),
  };
}

it("submits one approved generation on a node with an interrupted OpenKino task", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "openkino-interrupted-"));
  roots.push(root);
  const store = new ProjectStore(root);
  await store.initialize();
  const node = createNode("video");
  node.prompt = "blue";
  node.config = {
    provider: "openkino",
    model: "openkino/happywan",
    mode: "全能参考",
    ratio: "16:9",
    resolution: "720P",
    duration: 5,
    count: 1,
  };
  const now = new Date().toISOString();
  await store.updateDocument(store.current.id, project => {
    const next = applyCommand(project, { type: "create_node", node });
    next.tasks.push({
      id: "previous",
      nodeId: node.id,
      kind: "video",
      prompt: "red",
      config: node.config!,
      status: "interrupted",
      progress: 0,
      createdAt: now,
      updatedAt: now,
      referenceAssetIds: [],
      resultAssetIds: [],
    });
    return next;
  });
  const { client, calls } = provider({ lastFrame: false, immediate: true });
  const service = new GenerationService(store, root, {
    openkinoSessionToken: () => "mock-session-token",
    openkinoClientFactory: () => client,
  });
  services.push(service);
  await expect(service.generate(node.id, false)).rejects.toThrow("需要本次付费确认");
  const task = await service.generate(node.id, true);
  await expect.poll(() => service.liveTaskIds().size, { timeout: 10_000 }).toBe(0);
  const posts = calls.filter(call => call.init?.method === "POST");
  expect(posts).toHaveLength(1);
  expect(JSON.parse(String(posts[0].init?.body)).prompt).toBe("blue");
  expect(store.current.tasks.find(item => item.id === "previous")?.status).toBe("interrupted");
  expect(store.current.tasks.find(item => item.id === task.id)?.status).toBe("succeeded");
});

describe("OpenKino returned last frame", () => {
  it.each([false, true])("downloads video and a typed image for immediate=%s", async immediate => {
    const { client, calls } = provider({ lastFrame: true, immediate });
    const handle = await client.submit("openkino/happywan", {
      _kind: "video",
      prompt: "blue",
      return_last_frame: true,
    });
    expect(await client.status(handle)).toEqual({ status: "COMPLETED" });
    const outputs = await client.result(handle, "video");
    expect(outputs.map(({ kind, extension, role }) => ({ kind, extension, role }))).toEqual([
      { kind: "video", extension: ".mp4", role: undefined },
      { kind: "image", extension: ".png", role: "last-frame" },
    ]);
    const root = await mkdtemp(path.join(os.tmpdir(), "openkino-last-frame-download-"));
    roots.push(root);
    for (const [index, output] of outputs.entries()) {
      const file = path.join(root, `${index}${output.extension}`);
      await client.download(output, file);
      expect(await readFile(file)).toEqual(index === 0 ? video : image);
    }
    expect(calls.filter(call => call.init?.method === "POST")).toHaveLength(1);
    expect(JSON.parse(String(calls[0].init?.body))).toMatchObject({ return_last_frame: true });
    for (const call of calls.filter(call => call.url.startsWith("https://cdn.example.com/")))
      expect(new Headers(call.init?.headers).has("authorization")).toBe(false);
  });

  it("keeps a result without last_frame_url as one video", async () => {
    const { client } = provider({ lastFrame: false });
    const handle = await client.submit("openkino/seedance-2.5", { _kind: "video", prompt: "blue" });
    const outputs = await client.result(handle, "video");
    expect(outputs.map(output => output.kind)).toEqual(["video"]);
  });

  it.each(["happywan", "seedance-2.5", "seedance-2.5-flash"])(
    "persists %s video and last-frame image to the canvas",
    async model => {
      const root = await mkdtemp(path.join(os.tmpdir(), "openkino-last-frame-canvas-"));
      roots.push(root);
      const store = new ProjectStore(root);
      await store.initialize();
      const node = createNode("video");
      node.prompt = "blue";
      node.config = {
        provider: "openkino",
        model: `openkino/${model}`,
        mode: "全能参考",
        ratio: "16:9",
        resolution: model === "happywan" ? "720P" : "720p",
        duration: 5,
        count: 1,
        parameters: { return_last_frame: true },
      };
      await store.updateDocument(store.current.id, project => applyCommand(project, { type: "create_node", node }));
      const { client, calls } = provider({ lastFrame: true });
      const service = new GenerationService(store, root, {
        openkinoSessionToken: () => "mock-session-token",
        openkinoClientFactory: () => client,
      });
      services.push(service);
      const task = await service.generate(node.id, true);
      await expect.poll(() => service.liveTaskIds().size, { timeout: 10_000 }).toBe(0);
      const finished = store.current.tasks.find(item => item.id === task.id)!;
      expect(finished.error).toBeUndefined();
      expect(finished).toMatchObject({ status: "succeeded" });
      expect(finished.resultAssetIds).toHaveLength(1);
      const assets = [
        store.current.assets[finished.resultAssetIds[0]],
        ...Object.values(store.current.assets).filter(asset => asset.kind === "image"),
      ];
      expect(assets.map(asset => asset.kind)).toEqual(["video", "image"]);
      expect(path.extname(assets[1].path)).toBe(".png");
      expect(await readFile(assets[1].path)).toEqual(image);
      const videoNode = store.current.nodes.find(item => item.id === node.id)!;
      const frameNode = store.current.nodes.find(item => item.assetId === assets[1].id)!;
      expect(videoNode.assetId).toBe(assets[0].id);
      expect(frameNode.kind).toBe("image");
      expect(frameNode.config?.model).not.toBe(node.config.model);
      expect(store.current.edges).toContainEqual(
        expect.objectContaining({ source: node.id, target: frameNode.id, role: "derived" }),
      );
      const reopened = new ProjectStore(root);
      await reopened.initialize();
      expect(reopened.current.assets[assets[1].id].kind).toBe("image");
      const savedFrame = reopened.current.nodes.find(item => item.id === frameNode.id)!;
      expect(savedFrame.kind).toBe("image");
      expect(promptGenerationState(savedFrame, indexPromptSources(reopened.current))).toBe("clean");
      expect(reopened.current.assets[assets[1].id].generationPrompt?.prompt).toBe("blue");
      expect(calls.filter(call => call.init?.method === "POST")).toHaveLength(1);
    },
  );
});
