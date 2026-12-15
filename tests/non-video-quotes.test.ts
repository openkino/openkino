import { gatewayQuote as quote } from "./gateway-quote";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { applyCommand, createNode, defaultConfig } from "../packages/shared/domain/domain";
import { defaultCanvasGrant } from "../packages/shared/domain/canvas-agent";
import type { CanvasToolApproval } from "../packages/shared/domain/canvas-tool-runtime";
import { generationNotSubmittedError } from "../packages/shared/models/generation-submission";
import { CanvasAgentTools, canvasGenerationFingerprint } from "../apps/desktop/main/agent/canvas-agent-tools";
import { ProjectStore } from "../apps/desktop/main/canvas/storage";
import { importAsset } from "../apps/desktop/main/media/media";
import { OpenkinoMediaClient } from "../apps/desktop/main/generation/openkino-cloud-client";
import { buildOpenkinoGenerationRequest } from "../apps/desktop/main/generation/openkino-generation-request";
import { GenerationService } from "../apps/desktop/main/generation/providers";
import type { requestOpenkinoQuote } from "../apps/desktop/main/generation/openkino-quote";

const roots: string[] = [],
  services: GenerationService[] = [];
const bindings: Array<{ dispose(): void }> = [],
  toolsToDispose: CanvasAgentTools[] = [];
let images: Buffer[];
const audio = Buffer.alloc(44 + 1600);
audio.write("RIFF");
audio.writeUInt32LE(audio.length - 8, 4);
audio.write("WAVEfmt ", 8);
audio.writeUInt32LE(16, 16);
audio.writeUInt16LE(1, 20);
audio.writeUInt16LE(1, 22);
audio.writeUInt32LE(8000, 24);
audio.writeUInt32LE(16000, 28);
audio.writeUInt16LE(2, 32);
audio.writeUInt16LE(16, 34);
audio.write("data", 36);
audio.writeUInt32LE(1600, 40);

beforeAll(async () => {
  images = await Promise.all(
    ["blue", "green"].map(background =>
      sharp({ create: { width: 32, height: 32, channels: 3, background } })
        .png()
        .toBuffer(),
    ),
  );
});
afterEach(async () => {
  for (const binding of bindings.splice(0)) binding.dispose();
  for (const tools of toolsToDispose.splice(0)) tools.disposeQueries();
  for (const service of services.splice(0)) await service.dispose();
  for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function setup(kind: "image" | "audio", failQuote = false) {
  const root = await mkdtemp(path.join(os.tmpdir(), "openkino-non-video-quote-"));
  roots.push(root);
  const store = new ProjectStore(root);
  await store.initialize();
  const node = createNode(kind);
  node.prompt = kind === "image" ? "Use these colors" : "Rain falls over the city";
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
  if (kind === "image") {
    const file = path.join(root, "reference.png");
    await writeFile(file, images[0]);
    const asset = await importAsset(file, store.assetDirectory, "import");
    const source = { ...createNode("image"), assetId: asset.id };
    await store.updateDocument(store.current.id, project =>
      applyCommand(project, {
        type: "batch",
        commands: [
          { type: "add_asset", asset },
          { type: "create_node", node: source },
          { type: "connect", edge: { id: "reference-edge", source: source.id, target: node.id, role: "reference" } },
        ],
      }),
    );
  }
  const wireBodies: Record<string, unknown>[] = [];
  const client = new OpenkinoMediaClient("mock-session-token", {
    dnsLookup: async () => ["93.184.216.34"],
    fetchImpl: async url => {
      const target = String(url);
      if (target.endsWith("/media/upload")) return Response.json({ url: "https://cdn.example.com/reference.png" });
      if (target.endsWith("/images/generations"))
        return Response.json({
          data: images.map(bytes => ({ url: `data:image/png;base64,${bytes.toString("base64")}` })),
        });
      if (target.endsWith("/audio/generations")) return Response.json({ task_id: "music-job" }, { status: 202 });
      if (target.endsWith("/music/tasks/music-job"))
        return Response.json({ status: "completed", data: [{ url: "https://cdn.example.com/music.wav" }] });
      if (target === "https://cdn.example.com/music.wav")
        return new Response(Uint8Array.from(audio), { headers: { "Content-Type": "audio/wav" } });
      if (target.endsWith("/music/generations"))
        return Response.json({ data: [{ url: `data:audio/wav;base64,${audio.toString("base64")}` }] });
      throw new Error(`Unexpected HTTP request: ${target}`);
    },
  });
  const originalSubmit = client.submit.bind(client);
  const submit = vi.spyOn(client, "submit").mockImplementation(async (model, input, signal) => {
    wireBodies.push(buildOpenkinoGenerationRequest(model, input).body);
    return originalSubmit(model, input, signal);
  });
  const openkinoQuote = vi.fn<typeof requestOpenkinoQuote>(async () => {
    if (failQuote) throw new Error("Gateway rejected parameters");
    return quote;
  });
  const factory = vi.fn(() => client);
  const session = { token: "mock-session-token" };
  const service = new GenerationService(store, root, {
    openkinoSessionToken: () => session.token,
    openkinoQuote,
    openkinoClientFactory: factory,
  });
  services.push(service);
  return { root, node, store, session, service, openkinoQuote, submit, factory, wireBodies };
}

it("quotes, saves and reopens a MiniMax instrumental on its audio node", async () => {
  const { root, store, node, service, openkinoQuote, wireBodies } = await setup("audio");
  const config = {
    ...node.config!,
    model: "openkino/minimax-music-3",
    parameters: { instrumental: true, duration: 30 },
  };
  await store.updateDocument(store.current.id, project =>
    applyCommand(project, { type: "patch_node", id: node.id, patch: { config } }),
  );
  await service.quoteCanvasNonVideo(store.current.id, node.id, new AbortController().signal);
  const task = await service.generate(node.id, true);
  const finished = await service.waitForTask(task.id, store.current.id);
  expect(finished.error).toBeUndefined();
  expect(finished.status).toBe("succeeded");
  expect(wireBodies).toEqual([openkinoQuote.mock.calls[0][1]]);
  expect(wireBodies[0]).toMatchObject({ model: "minimax-music-3", instrumental: true, duration: 30 });
  const reopened = new ProjectStore(root);
  await reopened.initialize();
  const saved = reopened.current.nodes.find(item => item.id === node.id)!;
  expect(saved.assetId).toBe(finished.resultAssetIds[0]);
  expect(await readFile(reopened.current.assets[saved.assetId!].path)).toEqual(audio);
});

for (const kind of ["image", "audio"] as const)
  describe(`${kind} Agent gateway quote`, () => {
    for (const outcome of ["allow", "deny", "quote-error", "inputs-changed", "credentials-changed"] as const)
      it(`${outcome} preserves the exact quote and submission boundary`, async () => {
        const fixture = await setup(kind, outcome === "quote-error");
        const { root, store, node, session, service, openkinoQuote, submit, factory, wireBodies } = fixture;
        const approvals: CanvasToolApproval[] = [];
        const generate = vi.fn<ConstructorParameters<typeof CanvasAgentTools>[0]["generate"]>(request =>
          service.generateForRun({
            projectId: request.project.id,
            nodeId: request.nodeId,
            taskId: request.taskId,
            baseline: request.project,
            canvasAgent: true,
            canvasAgentOrigin: request.origin,
            allowPaid: true,
            paidCredentialVersion: request.paidCredentialVersion,
            signal: request.signal,
            validateProject: request.validate,
          }),
        );
        const tools = new CanvasAgentTools({
          store,
          receiptRoot: path.join(root, "receipts"),
          imageDefaults: () => defaultConfig("image"),
          credentialVersion: () => service.paidCredentialVersion(),
          generate,
          quoteNonVideo: (projectId, nodeId, signal) => service.quoteCanvasNonVideo(projectId, nodeId, signal),
          authorizeNonVideoGeneration: async confirm => {
            if (!(await confirm())) throw generationNotSubmittedError("Denied non-video generation");
          },
        });
        toolsToDispose.push(tools);
        const grant = defaultCanvasGrant(store.current.id);
        grant.generation.image = true;
        grant.generation.video = true;
        const bound = tools.bind(
          {
            id: `quote-${kind}-${outcome}`,
            permissionMode: "acceptEdits",
            canvasContext: { projectId: store.current.id, access: "edit", selectedNodeIds: [], grant },
          },
          {
            approve: async approval => {
              approvals.push(approval);
              expect(factory).not.toHaveBeenCalled();
              expect(submit).not.toHaveBeenCalled();
              if (outcome === "inputs-changed")
                await store.updateDocument(store.current.id, project =>
                  applyCommand(project, { type: "patch_node", id: node.id, patch: { prompt: "A newer user prompt" } }),
                );
              if (outcome === "credentials-changed") session.token = "changed-session";
              return { allow: outcome !== "deny" };
            },
          },
          new AbortController().signal,
        );
        bindings.push(bound);
        const result = await bound.call("canvas_generate_media", {
          operationId: `operation-${kind}-${outcome}`,
          kind,
          nodeId: node.id,
          expectedFingerprint: canvasGenerationFingerprint(store.current, node.id),
        });
        expect(openkinoQuote).toHaveBeenCalledOnce();
        expect(openkinoQuote.mock.calls[0][0]).toBe("mock-session-token");
        const body = openkinoQuote.mock.calls[0][1];
        if (kind === "image") {
          expect(body.n).toBe(2);
          expect(body.image_urls).toEqual([`data:image/png;base64,${images[0].toString("base64")}`]);
        } else
          expect(body).toMatchObject({
            model: "suno",
            custom: true,
            max_mode: true,
            audio_format: "wav",
            version: "v6",
          });
        if (outcome === "quote-error") expect(approvals).toHaveLength(0);
        else {
          expect(approvals).toHaveLength(1);
          expect(approvals[0].description).toContain("12.3 积分");
          expect(JSON.parse(approvals[0].detail).quote).toEqual(quote);
        }
        if (outcome === "allow") {
          expect(result.isError, JSON.stringify(result)).toBeFalsy();
          await expect.poll(() => service.liveTaskIds().size, { timeout: 10_000 }).toBe(0);
          expect(generate).toHaveBeenCalledOnce();
          expect(submit).toHaveBeenCalledOnce();
          expect(wireBodies).toEqual([body]);
          expect(store.current.tasks.at(-1)?.status).toBe("succeeded");
        } else {
          const failure = JSON.parse(result.content.find(item => item.type === "text")!.text);
          expect(failure).toMatchObject({ code: "GENERATION_NOT_SUBMITTED", committed: false, paid: false });
          expect(generate).not.toHaveBeenCalled();
          expect(submit).not.toHaveBeenCalled();
          expect(store.current.tasks).toEqual([]);
        }
      });
  });

for (const kind of ["image", "audio"] as const)
  it(`${kind} Agent preview exposes the same fractional quote as approval without submitting`, async () => {
    const { root, node, store, service, submit } = await setup(kind);
    const tools = new CanvasAgentTools({
      store,
      receiptRoot: path.join(root, "preview-receipts"),
      imageDefaults: () => defaultConfig("image"),
      generate: async () => {
        throw new Error("Preview must not generate");
      },
      quoteGeneration: (projectId, nodeId, signal) => service.quoteCanvasGeneration(projectId, nodeId, signal),
    });
    toolsToDispose.push(tools);
    const bound = tools.bind(
      {
        id: `preview-${kind}`,
        permissionMode: "acceptEdits",
        canvasContext: {
          projectId: store.current.id,
          access: "read",
          selectedNodeIds: [],
          grant: defaultCanvasGrant(store.current.id),
        },
      },
      {
        approve: async () => {
          throw new Error("Preview must not ask for approval");
        },
      },
      new AbortController().signal,
    );
    bindings.push(bound);
    const result = await bound.call("canvas_preview_generation", { nodeId: node.id });
    expect(result.isError, JSON.stringify(result)).toBeFalsy();
    const preview = JSON.parse(result.content.find(item => item.type === "text")!.text);
    const approved = await service.quoteCanvasNonVideo(store.current.id, node.id, new AbortController().signal);
    expect(preview).toMatchObject({ credits: 12.3, breakdown: approved.breakdown, cost: approved });
    expect(submit).not.toHaveBeenCalled();
    expect(store.current.tasks).toEqual([]);
  });
