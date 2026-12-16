// Bundle for Node and invoke verifyAgent with a disposable profile for a real Agent tool invocation.
import { ProjectStore } from "../../apps/desktop/main/canvas/storage.ts";
import { CanvasAgentTools } from "../../apps/desktop/main/agent/canvas-agent-tools.ts";
import { GenerationService } from "../../apps/desktop/main/generation/providers.ts";
import { requestOpenkinoQuote } from "../../apps/desktop/main/generation/openkino-quote.ts";
import { applyCommand, createNode, defaultConfig } from "../../packages/shared/domain/domain.ts";
import { defaultCanvasGrant } from "../../packages/shared/domain/canvas-agent.ts";
import path from "node:path";
import assert from "node:assert/strict";

export async function verifyAgent(root) {
  const store = new ProjectStore(path.join(root, "agent-project"));
  await store.initialize();
  const node = createNode("video");
  node.prompt = "Offline agent quote";
  node.config = {
    provider: "openkino",
    model: "openkino/happywan",
    mode: "全能参考",
    ratio: "16:9",
    resolution: "720P",
    duration: 5,
    count: 1,
  };
  await store.updateDocument(store.current.id, project => applyCommand(project, { type: "create_node", node }));
  const calls = [];
  const service = new GenerationService(store, root, {
    openkinoSessionToken: () => "offline-test-token",
    openkinoQuote: (token, body, signal) =>
      requestOpenkinoQuote(token, body, signal, {
        fetchImpl: async (url, init) => {
          calls.push({ url: String(url), body: JSON.parse(init.body) });
          assert.equal(new URL(url).pathname, "/v1/quotes");
          return Response.json({
            credits: 12.3,
            breakdown: {
              unit_credits: 2.46,
              quantity: 5,
              input_seconds: 0,
              input_billing: "input",
              reference_count: 0,
              reference_credits: 0,
              markup_bps: 10000,
              internal_units: 123,
            },
          });
        },
      }),
    openkinoClientFactory: () => {
      throw Error("Forbidden generation");
    },
  });
  const tools = new CanvasAgentTools({
    store,
    receiptRoot: path.join(root, "agent-receipts"),
    imageDefaults: () => defaultConfig("image"),
    generate: async () => {
      throw Error("Forbidden generation");
    },
    quoteGeneration: (projectId, nodeId, signal) => service.quoteCanvasGeneration(projectId, nodeId, signal),
  });
  const bound = tools.bind(
    {
      id: "offline-preview",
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
        throw Error("Unexpected approval");
      },
    },
    new AbortController().signal,
  );
  try {
    const result = await bound.call("canvas_preview_generation", { nodeId: node.id });
    assert.ok(!result.isError, JSON.stringify(result));
    const preview = JSON.parse(result.content.find(item => item.type === "text").text);
    assert.equal(preview.credits, 12.3);
    assert.equal(preview.cost.credits, 12.3);
    assert.equal(calls.length, 1);
    assert.deepEqual(store.current.tasks, []);
    return { preview, calls };
  } finally {
    bound.dispose();
    tools.disposeQueries();
    await service.dispose();
  }
}
