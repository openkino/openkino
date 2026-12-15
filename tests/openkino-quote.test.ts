import { gatewayQuote as quote } from "./gateway-quote";
import sharp from "sharp";
import { importAsset, runMedia } from "../apps/desktop/main/media/media";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyCommand, createNode } from "../packages/shared/domain/domain";
import { ProjectStore } from "../apps/desktop/main/canvas/storage";
import { GenerationService } from "../apps/desktop/main/generation/providers";
import { OpenkinoMediaClient } from "../apps/desktop/main/generation/openkino-cloud-client";
import { buildOpenkinoGenerationRequest } from "../apps/desktop/main/generation/openkino-generation-request";
import { requestOpenkinoQuote } from "../apps/desktop/main/generation/openkino-quote";

const signal = new AbortController().signal;

describe("OpenKino quote boundary", () => {
  it("posts the generation body with the signed-in credential and returns the complete gateway quote", async () => {
    const body = {
      model: "happywan",
      prompt: "Rain",
      duration: 10,
      resolution: "720P",
      generate_audio: true,
    };
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json(quote));
    await expect(
      requestOpenkinoQuote("desktop-session-token", body, signal, {
        fetchImpl,
      }),
    ).resolves.toEqual(quote);
    expect(fetchImpl).toHaveBeenCalledOnce();
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://desktop.openkino.app/v1/quotes");
    expect(init?.method).toBe("POST");
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer desktop-session-token");
    expect(JSON.parse(String(init?.body))).toEqual(body);
    expect(init?.redirect).toBe("manual");
  });

  it("keeps Kling display credits and the gateway max-input billing breakdown intact", async () => {
    const response = {
      credits: 7.5,
      breakdown: {
        unit_credits: 0.5,
        quantity: 5,
        input_seconds: 10,
        input_billing: "max_output_input",
        reference_count: 0,
        reference_credits: 0,
        markup_bps: 10_000,
        internal_units: 75,
      },
    };
    await expect(
      requestOpenkinoQuote("test-session", { model: "kling-4.0", duration: 5 }, signal, {
        fetchImpl: async () => Response.json(response),
      }),
    ).resolves.toEqual(response);
  });

  it("rejects incomplete contracts instead of inventing a credit estimate", async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => Response.json({ credits: 137 }));
    await expect(
      requestOpenkinoQuote("desktop-session-token", { model: "happywan" }, signal, { fetchImpl }),
    ).rejects.toThrow();
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it("propagates the gateway failure with secrets redacted and without retrying", async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      async () =>
        new Response("unsupported resolution desktop-session-token", {
          status: 400,
        }),
    );
    await expect(
      requestOpenkinoQuote("desktop-session-token", { model: "happywan" }, signal, { fetchImpl }),
    ).rejects.toThrow("Quote HTTP 400: unsupported resolution [REDACTED]");
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
});

describe("Generation and quote request parity", () => {
  it.each([
    {
      model: "openkino/happywan",
      input: {
        _kind: "video",
        prompt: "Rain",
        duration: -1,
        resolution: "720P",
        video_urls: ["https://cdn.example.com/source.mp4"],
        generation_type: "edit",
        return_last_frame: true,
      },
    },
    {
      model: "openkino/nano-banana-3",
      input: {
        _kind: "image",
        prompt: "Rain",
        count: 2,
        resolution: "4K",
        aspect_ratio: "16:9",
        google_search: true,
      },
    },
    {
      model: "openkino/seed-dubbing",
      input: { _kind: "video", video_urls: ["https://media.openkino.app/input.mp4"], target_language: "en" },
    },
    {
      model: "openkino/minimax-speech",
      input: { _kind: "audio", prompt: "你好", voice_id: "Wise_Woman", vol: 1, pitch: -1 },
    },
    {
      model: "openkino/suno-sounds",
      input: { _kind: "audio", prompt: "Rain", type: "loop", key: "Cm" },
    },
    {
      model: "openkino/suno",
      input: {
        _kind: "audio",
        prompt: "Rain",
        custom: true,
        instrumental: false,
        duration: 30,
        version: "v5",
        style: "ambient",
      },
    },
  ])("uses the same wire body for $model", async ({ model, input }) => {
    const calls: Array<{ url: string; body: unknown }> = [];
    const fetchImpl: typeof fetch = async (url, init) => {
      calls.push({ url: String(url), body: JSON.parse(String(init?.body)) });
      return Response.json(String(url).endsWith("/quotes") ? quote : { task_id: "mock-job" });
    };
    const request = buildOpenkinoGenerationRequest(model, input);
    await requestOpenkinoQuote("desktop-session-token", request.body, signal, {
      fetchImpl,
    });
    await new OpenkinoMediaClient("desktop-session-token", {
      fetchImpl,
    }).submit(model, input, signal);
    expect(calls.map(call => call.url)).toEqual([
      "https://desktop.openkino.app/v1/quotes",
      `https://desktop.openkino.app/v1${request.path}`,
    ]);
    expect(calls[0].body).toEqual(calls[1].body);
    expect(calls[0].body).not.toHaveProperty("_kind");
    expect(calls[0].body).not.toHaveProperty("kind");
  });
});

const roots: string[] = [];
const services: GenerationService[] = [];
afterEach(async () => {
  for (const service of services.splice(0)) await service.dispose();
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function preparedService(openkinoQuote: typeof requestOpenkinoQuote) {
  const root = await mkdtemp(path.join(os.tmpdir(), "openkino-quote-plan-"));
  roots.push(root);
  const store = new ProjectStore(root);
  await store.initialize();
  const node = createNode("video");
  node.prompt = "Rain";
  node.config = {
    provider: "openkino",
    model: "openkino/happywan",
    mode: "全能参考",
    ratio: "16:9",
    resolution: "720P",
    duration: 10,
    count: 2,
  };
  await store.updateDocument(store.current.id, project => applyCommand(project, { type: "create_node", node }));
  const generationClient = vi.fn();
  const service = new GenerationService(store, root, {
    openkinoSessionToken: () => "desktop-session-token",
    openkinoQuote,
    openkinoClientFactory: generationClient,
  });
  services.push(service);
  return { root, service, node, store, generationClient };
}

describe("Prepared video quote", () => {
  it("quotes a promptless dubbing node with a local clip and imports the returned MP4", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "openkino-dub-"));
    roots.push(root);
    const store = new ProjectStore(root);
    await store.initialize();
    const file = path.join(root, "source.mp4");
    await runMedia("ffmpeg", [
      "-f",
      "lavfi",
      "-i",
      "color=c=blue:s=128x128:d=2",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:duration=2",
      "-c:v",
      "libx264",
      "-c:a",
      "aac",
      file,
    ]);
    const bytes = await readFile(file);
    const asset = await importAsset(file, store.assetDirectory, "import");
    const source = { ...createNode("video"), assetId: asset.id };
    const node = createNode("video");
    node.prompt = "";
    node.config = {
      provider: "openkino",
      model: "openkino/seed-dubbing",
      mode: "视频配音",
      duration: -1,
      count: 1,
      resolution: "auto",
      ratio: "auto",
      parameters: { target_language: "zh" },
    };
    await store.updateDocument(store.current.id, project =>
      applyCommand(project, {
        type: "batch",
        commands: [
          { type: "add_asset", asset },
          { type: "create_node", node: source },
          { type: "create_node", node },
          { type: "connect", edge: { id: "ref", source: source.id, target: node.id, role: "reference" } },
        ],
      }),
    );
    const bodies: unknown[] = [];
    const client = new OpenkinoMediaClient("mock", {
      dnsLookup: async () => ["93.184.216.34"],
      fetchImpl: async (url, init) => {
        switch (new URL(String(url)).pathname) {
          case "/v1/media/upload":
            return Response.json({ url: "https://cdn.example.com/input.mp4" });
          case "/v1/videos/generations":
            bodies.push(JSON.parse(String(init!.body)));
            return Response.json({ task_id: "dub" });
          case "/v1/videos/generations/dub":
            return Response.json({ status: "completed", data: [{ url: "https://cdn.example.com/dub.mp4" }] });
          case "/dub.mp4":
            return new Response(Uint8Array.from(bytes), { headers: { "Content-Type": "video/mp4" } });
          default:
            throw Error(String(url));
        }
      },
    });
    const service = new GenerationService(store, root, {
      openkinoClientFactory: () => client,
      openkinoSessionToken: () => "mock",
      openkinoQuote: async (_, body) => {
        bodies.push(body);
        return quote;
      },
    });
    services.push(service);
    const plan = await service.prepareCanvasVideo(store.current.id, node.id, signal);
    expect(plan.generateAudio).toBe(true);
    expect(plan.quote).toEqual(quote);
    const task = await service.generate(node.id, true);
    const finished = await service.waitForTask(task.id, store.current.id);
    expect(finished.error).toBeUndefined();
    expect(finished.status).toBe("succeeded");
    expect(bodies).toEqual([
      {
        model: "seed-dubbing",
        target_language: "zh",
        video_urls: ["data:video/mp4;base64," + bytes.toString("base64")],
      },
      { model: "seed-dubbing", target_language: "zh", video_urls: ["https://cdn.example.com/input.mp4"] },
    ]);
    const result = store.current.assets[finished.resultAssetIds[0]];
    expect(store.current.nodes.find(n => n.id === node.id)!.assetId).toBe(result.id);
    expect(await readFile(result.path)).toEqual(bytes);
  });

  it("returns the complete preview quote using the same request as approval", async () => {
    const openkinoQuote = vi.fn<typeof requestOpenkinoQuote>(async () => quote);
    const { root, service, node, store, generationClient } = await preparedService(openkinoQuote);
    expect(await service.quoteCanvasGeneration(store.current.id, node.id, signal)).toEqual(quote);
    const plan = await service.prepareCanvasVideo(store.current.id, node.id, signal);
    expect(plan.quoteCredits).toBe(quote.credits);
    expect(plan.quote).toEqual(quote);
    expect(openkinoQuote.mock.calls[0][1]).toEqual(openkinoQuote.mock.calls[1][1]);
    await service.discardCanvasVideoPlan(plan.planId);
    expect(await readdir(path.join(root, "agent-video-prepared"))).toEqual([]);
    expect(generationClient).not.toHaveBeenCalled();
    expect(store.current.tasks).toEqual([]);
  });

  it.each(["image", "audio"] as const)("uses the approval quote path for %s preview", async kind => {
    const openkinoQuote = vi.fn<typeof requestOpenkinoQuote>(async () => quote);
    const { service, store, generationClient } = await preparedService(openkinoQuote);
    const node = createNode(kind);
    node.prompt = "Rain";
    node.config =
      kind === "image"
        ? {
            provider: "openkino",
            model: "openkino/kling-image-4",
            mode: "标准",
            ratio: "1:1",
            resolution: "2K",
            duration: 0,
            count: 2,
          }
        : {
            provider: "openkino",
            model: "openkino/suno",
            mode: "歌词成曲",
            ratio: "原声",
            resolution: "wav",
            duration: 0,
            count: 1,
            parameters: { max_mode: true, style: "ambient", title: "Rain", version: "v6" },
          };
    await store.updateDocument(store.current.id, project => applyCommand(project, { type: "create_node", node }));
    expect(await service.quoteCanvasGeneration(store.current.id, node.id, signal)).toEqual(quote);
    expect(await service.quoteCanvasNonVideo(store.current.id, node.id, signal)).toEqual(quote);
    expect(openkinoQuote.mock.calls[0][1]).toEqual(openkinoQuote.mock.calls[1][1]);
    expect(generationClient).not.toHaveBeenCalled();
    expect(store.current.tasks).toEqual([]);
  });

  it("does not request an OpenKino quote for another provider", async () => {
    const openkinoQuote = vi.fn<typeof requestOpenkinoQuote>(async () => quote);
    const { service, store, generationClient } = await preparedService(openkinoQuote);
    const node = createNode("image");
    await store.updateDocument(store.current.id, project => applyCommand(project, { type: "create_node", node }));
    expect(await service.quoteCanvasGeneration(store.current.id, node.id, signal)).toBeUndefined();
    expect(openkinoQuote).not.toHaveBeenCalled();
    expect(generationClient).not.toHaveBeenCalled();
  });

  it("quotes a native GUI request and releases its preparation without generation", async () => {
    const openkinoQuote = vi.fn<typeof requestOpenkinoQuote>(async () => quote);
    const { root, service, node, store, generationClient } = await preparedService(openkinoQuote);
    const plan = await service.quoteCanvasVideo(store.current.id, node.id, signal);
    expect(plan.quoteCredits).toBe(12.3);
    expect(await readdir(path.join(root, "agent-video-prepared"))).toEqual([]);
    expect(generationClient).not.toHaveBeenCalled();
    expect(store.current.tasks).toEqual([]);
  });

  it("quotes the historical retry snapshot rather than current node inputs", async () => {
    const openkinoQuote = vi.fn<typeof requestOpenkinoQuote>(async () => quote);
    const { service, node, store, generationClient } = await preparedService(openkinoQuote);
    const historical = {
      config: { ...node.config!, duration: 5, count: 1 },
      prompt: "Historical rain",
      references: [],
    };
    const plan = await service.quoteCanvasVideo(store.current.id, node.id, signal, historical);
    expect(plan.config.count).toBe(1);
    expect(openkinoQuote.mock.calls[0][1]).toMatchObject({ prompt: "Historical rain", duration: 5 });
    expect(generationClient).not.toHaveBeenCalled();
    expect(store.current.nodes.find(item => item.id === node.id)?.prompt).toBe("Rain");
  });
  it("shows the gateway's exact per-job credits and request count before approval", async () => {
    const openkinoQuote = vi.fn<typeof requestOpenkinoQuote>(async () => quote);
    const { service, node, store, generationClient } = await preparedService(openkinoQuote);
    const plan = await service.prepareCanvasVideo(store.current.id, node.id, signal);
    expect(plan.cost).toBe("每段 12.3 积分，共 2 段（网关报价，按实际账单结算）；仅本次，不自动重试");
    expect(openkinoQuote).toHaveBeenCalledOnce();
    expect(openkinoQuote.mock.calls[0][0]).toBe("desktop-session-token");
    expect(openkinoQuote.mock.calls[0][1]).toMatchObject({
      model: "happywan",
      duration: 10,
      resolution: "720P",
      prompt: "Rain",
    });
    expect(openkinoQuote.mock.calls[0][1]).not.toHaveProperty("n");
    expect(JSON.stringify(plan)).not.toContain("desktop-session-token");
    expect(generationClient).not.toHaveBeenCalled();
  });

  it("propagates a failed quote and removes the unapproved preparation", async () => {
    const openkinoQuote = vi.fn<typeof requestOpenkinoQuote>(async () => {
      throw new Error("Unsupported resolution");
    });
    const { root, service, node, store, generationClient } = await preparedService(openkinoQuote);
    await expect(service.prepareCanvasVideo(store.current.id, node.id, signal)).rejects.toThrow(
      "Unsupported resolution",
    );
    expect(await readdir(path.join(root, "agent-video-prepared"))).toEqual([]);
    expect(generationClient).not.toHaveBeenCalled();
    expect(store.current.tasks).toEqual([]);
  });
});

it("binary-stages a valid large image so quote JSON stays below the gateway 20 MiB limit", async () => {
  const bytes = await sharp({ create: { width: 2400, height: 2400, channels: 3, background: "#356879" } })
    .png({ compressionLevel: 0 })
    .toBuffer();
  const input = {
    _kind: "image",
    prompt: "Keep the scene",
    count: 1,
    resolution: "2K",
    aspect_ratio: "auto",
    image_urls: [`data:image/png;base64,${bytes.toString("base64")}`],
  };
  const model = "openkino/seedream-5.5";
  const request = buildOpenkinoGenerationRequest(model, input);
  expect(Buffer.byteLength(JSON.stringify(request.body))).toBeGreaterThan(20 * 1024 * 1024);
  const calls: string[] = [];
  const bodies: Record<string, unknown>[] = [];
  const fetchImpl: typeof fetch = async (url, init) => {
    const target = String(url);
    calls.push(target);
    if (target.endsWith("/media/upload")) {
      expect(new Headers(init?.headers).get("Content-Type")).toBe("image/jpeg");
      const uploaded = Buffer.from(init!.body as Uint8Array);
      expect(uploaded.byteLength).toBeLessThan(bytes.byteLength);
      const uploadedMeta = await sharp(uploaded).metadata();
      expect(Math.max(uploadedMeta.width ?? 0, uploadedMeta.height ?? 0)).toBeLessThanOrEqual(2048);
      return Response.json({ url: "https://media.example.com/signed-reference.png" });
    }
    const raw = String(init?.body);
    if (Buffer.byteLength(raw) > 20 * 1024 * 1024) return new Response("Content Too Large", { status: 413 });
    bodies.push(JSON.parse(raw));
    return Response.json(target.endsWith("/quotes") ? quote : { task_id: "image-task" });
  };
  await expect(requestOpenkinoQuote("desktop-session-token", request.body, signal, { fetchImpl })).resolves.toEqual(
    quote,
  );
  expect(calls).toEqual(["https://desktop.openkino.app/v1/media/upload", "https://desktop.openkino.app/v1/quotes"]);
  expect(bodies[0].image_urls).toEqual(["https://media.example.com/signed-reference.png"]);
  await new OpenkinoMediaClient("desktop-session-token", { fetchImpl }).submit(model, input, signal);
  expect(bodies[0]).toEqual(bodies[1]);
});
