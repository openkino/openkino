import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { applyCommand, createNode } from "../packages/shared/domain/domain";
import { ProjectStore } from "../apps/desktop/main/canvas/storage";
import { ByokMediaClient } from "../apps/desktop/main/generation/byok-client";
import { runMedia } from "../apps/desktop/main/media/media";
import { GenerationService, SettingsStore } from "../apps/desktop/main/generation/providers";

const roots: string[] = [];
const services: GenerationService[] = [];
let images: Buffer[];
let video: Buffer;

beforeAll(async () => {
  images = await Promise.all(["red", "green", "blue"].map(background => sharp({
    create: { width: 32, height: 32, channels: 3, background },
  }).png().toBuffer()));
  const root = await mkdtemp(path.join(os.tmpdir(), "openkino-draft-fixture-"));
  try {
    const file = path.join(root, "video.mp4");
    await runMedia("ffmpeg", ["-f", "lavfi", "-i", "color=c=blue:s=32x32:d=0.2", "-an", "-c:v", "libx264", "-pix_fmt", "yuv420p", file]);
    video = await readFile(file);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

afterEach(async () => {
  for (const service of services.splice(0)) await service.dispose();
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

describe("Kling image series persistence", () => {
  it.each([1, 2, 3])("saves %i returned images from one group request with max_images=3", async count => {
    const root = await mkdtemp(path.join(os.tmpdir(), "openkino-series-"));
    roots.push(root);
    const store = new ProjectStore(root);
    await store.initialize();
    const node = createNode("image");
    node.prompt = "A three-panel color study";
    node.config = {
      provider: "byok", model: "openkino/kling-image-4", mode: "标准", ratio: "1:1",
      resolution: "2K", duration: 0, count: 1,
      parameters: { sequential_image_generation: "auto", sequential_max_images: 3 },
    };
    await store.updateDocument(store.current.id, project => applyCommand(project, { type: "create_node", node }));
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    const client = new ByokMediaClient("openkino", "mock-session-token", undefined, {
      dnsLookup: async () => ["93.184.216.34"],
      fetchImpl: async (url, init) => {
        const target = String(url);
        calls.push({ url: target, init });
        if (target === "https://desktop.openkino.app/v1/images/generations") return Response.json({
          data: images.slice(0, count).map((_, index) => ({ url: `https://cdn.example.com/${index}.png` })),
        });
        const index = images.findIndex((_, index) => target === `https://cdn.example.com/${index}.png`);
        if (index >= 0) return new Response(Uint8Array.from(images[index]), { headers: { "Content-Type": "image/png" } });
        throw new Error(`Unexpected HTTP request: ${target}`);
      },
    });
    const settings = new SettingsStore(path.join(root, "settings.json"), {
      encryptString: value => Buffer.from(value), decryptString: value => value.toString(),
    });
    const service = new GenerationService(store, settings, root, {
      openkinoSessionToken: () => "mock-session-token", byokClientFactory: () => client,
    });
    services.push(service);
    const task = await service.generate(node.id, true);
    await expect.poll(() => service.liveTaskIds().size, { timeout: 10_000 }).toBe(0);
    const finished = store.current.tasks.find(item => item.id === task.id)!;
    expect(finished.error).toBeUndefined();
    expect(finished.status).toBe("succeeded");
    expect(finished.config.count).toBe(1);
    expect(finished.resultAssetIds).toHaveLength(count);
    const resultNodes = store.current.nodes.filter(item => item.assetId && finished.resultAssetIds.includes(item.assetId));
    expect(resultNodes).toHaveLength(count);
    for (const [index, id] of finished.resultAssetIds.entries()) {
      expect(store.current.assets[id].kind).toBe("image");
      expect(await readFile(store.current.assets[id].path)).toEqual(images[index]);
    }
    const submitted = calls.filter(call => call.init?.method === "POST");
    expect(submitted).toHaveLength(1);
    expect(JSON.parse(String(submitted[0].init?.body))).toMatchObject({
      n: 1, sequential_image_generation: "auto", sequential_image_generation_options: { max_images: 3 },
    });
    const reopened = new ProjectStore(root);
    await reopened.initialize();
    expect(reopened.current.tasks.find(item => item.id === task.id)?.status).toBe("succeeded");
    expect(reopened.current.nodes.filter(item => item.assetId && finished.resultAssetIds.includes(item.assetId))).toHaveLength(count);
  });
});


it("persists the asynchronous OpenKino draft task ID with its successful video", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "openkino-draft-receipt-"));
  roots.push(root);
  const store = new ProjectStore(root);
  await store.initialize();
  const node = createNode("video");
  node.prompt = "Moving clouds";
  node.config = { provider: "byok", model: "openkino/seedance-2.5", mode: "全能参考", ratio: "adaptive", resolution: "480p", duration: 5, count: 1, parameters: { draft: true } };
  await store.updateDocument(store.current.id, project => applyCommand(project, { type: "create_node", node }));
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const client = new ByokMediaClient("openkino", "mock-session-token", undefined, {
    dnsLookup: async () => ["93.184.216.34"],
    fetchImpl: async (url, init) => {
      const target = String(url);
      calls.push({ url: target, init });
      if (target === "https://desktop.openkino.app/v1/videos/generations") return Response.json({ task_id: "ok_task_draft_123" });
      if (target === "https://desktop.openkino.app/v1/videos/generations/ok_task_draft_123") return Response.json({ status: "completed", data: [{ url: "https://cdn.example.com/draft.mp4" }] });
      if (target === "https://cdn.example.com/draft.mp4") return new Response(Uint8Array.from(video), { headers: { "Content-Type": "video/mp4" } });
      throw new Error(`Unexpected HTTP request: ${target}`);
    },
  });
  const settings = new SettingsStore(path.join(root, "settings.json"), { encryptString: value => Buffer.from(value), decryptString: value => value.toString() });
  const service = new GenerationService(store, settings, root, { openkinoSessionToken: () => "mock-session-token", byokClientFactory: () => client });
  services.push(service);
  const task = await service.generate(node.id, true);
  await expect.poll(() => service.liveTaskIds().size, { timeout: 10_000 }).toBe(0);
  const finished = store.current.tasks.find(item => item.id === task.id)!;
  expect(finished).toMatchObject({ status: "succeeded", providerRequestId: "ok_task_draft_123" });
  expect(finished.resultAssetIds).toHaveLength(1);
  expect(store.current.assets[finished.resultAssetIds[0]].kind).toBe("video");
  const submitted = calls.filter(call => call.init?.method === "POST");
  expect(submitted).toHaveLength(1);
  expect(JSON.parse(String(submitted[0].init?.body))).toMatchObject({ draft: true, resolution: "480p" });
  const reopened = new ProjectStore(root);
  await reopened.initialize();
  expect(reopened.current.tasks.find(item => item.id === task.id)).toMatchObject({ status: "succeeded", providerRequestId: "ok_task_draft_123" });
});
