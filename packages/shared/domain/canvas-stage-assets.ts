import { z } from "zod";
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/);
const target = z.object({ nodeId: id, expectedVersion: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
export const canvasStageAssetsSchema = z
  .object({
    action: z
      .enum(["stage", "renew", "pin", "unpin"])
      .optional()
      .describe(
        "Default stage. renew extends this lease one hour from now. pin protects a running local task until matching unpin; no task duration cap. Backend media tasks pin automatically through process completion/cancellation drain.",
      ),
    operationId: id
      .optional()
      .describe(
        "stage only: replay key for this binding's snapshot. Omit to have one generated and returned; reuse the returned operationId to replay the same snapshot.",
      ),
    assetIds: z.array(id).optional(),
    nodes: z
      .array(target)
      .optional()
      .describe("Versioned project text/analysis nodes copied verbatim as UTF-8 data; no media asset required."),
    analysisFile: z
      .object({ operationId: id, runId: id.optional() })
      .strict()
      .optional()
      .describe(
        "Stage the analysisFile from a completed analyze_audio or analyze_subjects receipt in this project/session. For canvas_run_steps supply its runId and original step operationId. No caller file path is accepted.",
      ),
    compositionManifest: z
      .object({ operationId: id, runId: id.optional() })
      .strict()
      .optional()
      .describe(
        "Stage the immutable dependency/encoding/audio/source-usage manifest from a completed render_composition receipt. For run_steps include runId and the original step operationId. Hash-checked against that receipt; no caller path.",
      ),
    leaseId: z.string().uuid().optional(),
    taskId: id
      .optional()
      .describe(
        "pin/unpin only: stable ID for your running local CLI task; always unpin in finally. Pins are scoped to this binding.",
      ),
  })
  .strict()
  .superRefine((args, ctx) => {
    const stage = (args.action ?? "stage") === "stage";
    const fail = (message: string) => ctx.addIssue({ code: "custom", message });
    if (stage) {
      if (!(args.assetIds?.length || args.nodes?.length || args.analysisFile || args.compositionManifest))
        fail("stage requires assetIds, nodes, analysisFile or compositionManifest");
      if (args.leaseId || args.taskId) fail("stage forbids leaseId/taskId");
    } else {
      if (!args.leaseId) fail("renew/pin/unpin require leaseId");
      if (args.operationId || args.assetIds || args.nodes || args.analysisFile || args.compositionManifest)
        fail("lease control forbids stage inputs");
      if (args.action !== "renew" && !args.taskId) fail("pin/unpin require taskId");
      if (args.action === "renew" && args.taskId) fail("renew forbids taskId");
    }
  });
