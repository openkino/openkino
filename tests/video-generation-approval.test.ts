import { gatewayQuote } from "./gateway-quote";
import { describe, expect, it, vi } from "vitest";
import { createNode } from "../packages/shared/domain/domain";
import type { CanvasVideoPlan } from "../packages/shared/domain/canvas-generation-plan";
import { paymentCostLabel, videoPaymentApproval } from "../packages/shared/ipc/payment-approval";
import { approveVideoGeneration } from "../apps/desktop/main/generation/video-generation-approval";

function request() {
  const node = createNode("video");
  node.prompt = "Rain";
  node.config = {
    provider: "openkino",
    model: "openkino/happywan",
    mode: "全能参考",
    ratio: "16:9",
    resolution: "720P",
    duration: 10,
    count: 1,
  };
  const plan: CanvasVideoPlan = {
    planId: "prepared-quote",
    projectId: "project",
    nodeId: node.id,
    title: node.title,
    fingerprint: "fingerprint",
    credentialVersion: 1,
    provider: "openkino",
    endpoint: node.config.model,
    prompt: node.prompt,
    config: node.config,
    references: [],
    generateAudio: true,
    quoteCredits: gatewayQuote.credits,
    cost: "每段 12.3 积分，共 1 段（网关报价，按实际账单结算）；仅本次，不自动重试",
  };
  return { node, plan };
}

describe("Native video quote confirmation", () => {
  it.each(["en", "zh-CN"] as const)("shows exact fractional gateway credits in %s", async locale => {
    const { node, plan } = request();
    const quote = vi.fn(async () => plan);
    const confirm = vi.fn<Parameters<typeof approveVideoGeneration>[1]>(async () => ({ response: 1 }));
    expect(await approveVideoGeneration(node, confirm, locale, quote)).toBe(true);
    expect(quote).toHaveBeenCalledOnce();
    expect(confirm).toHaveBeenCalledOnce();
    expect(confirm.mock.calls[0][0].detail).toContain("12.3");
    expect(confirm.mock.calls[0][0].detail).not.toContain("undefined");
  });

  it("requires an explicit Allow response after quoting an OpenKino video", async () => {
    const { node, plan } = request();
    const confirm = vi.fn<Parameters<typeof approveVideoGeneration>[1]>(async options => {
      expect(options.buttons).toEqual(["Cancel", "Allow this generation"]);
      expect(options.defaultId).toBe(0);
      expect(options.cancelId).toBe(0);
      return { response: options.cancelId };
    });
    expect(await approveVideoGeneration(node, confirm, "en", async () => plan)).toBe(false);
    expect(confirm).toHaveBeenCalledOnce();
  });

  it("marks a rejected quote as not submitted before showing approval", async () => {
    const { node } = request();
    const confirm = vi.fn<Parameters<typeof approveVideoGeneration>[1]>(async () => ({ response: 1 }));
    await expect(
      approveVideoGeneration(node, confirm, "en", async () => {
        throw new Error("Unsupported resolution");
      }),
    ).rejects.toThrow("GENERATION_NOT_SUBMITTED: Unsupported resolution");
    expect(confirm).not.toHaveBeenCalled();
  });

  it("labels a local CLI provider and does not request an OpenKino quote", async () => {
    const { node, plan } = request();
    node.config!.provider = "local_cli";
    node.config!.model = "codex-cli/video";
    const quote = vi.fn(async () => plan);
    const confirm = vi.fn<Parameters<typeof approveVideoGeneration>[1]>(async () => ({ response: 0 }));
    expect(await approveVideoGeneration(node, confirm, "en", quote)).toBe(false);
    expect(quote).not.toHaveBeenCalled();
    expect(confirm.mock.calls[0][0].detail).toContain("local CLI");
    expect(confirm.mock.calls[0][0].detail).not.toContain("undefined");
  });
});

describe("Agent video payment quote", () => {
  it("shows source timing and target language instead of a negative duration for dubbing", async () => {
    const { node, plan } = request();
    node.config = plan.config = {
      provider: "openkino",
      model: "openkino/seed-dubbing",
      mode: "视频配音",
      count: 1,
      duration: -1,
      resolution: "auto",
      ratio: "auto",
      parameters: { target_language: "es-MX" },
    };
    const item = videoPaymentApproval(plan, "en").items[0];
    expect(item.parameters).toContain("Matches input duration");
    expect(item.parameters).toContain("es-MX");
    expect(item.duration).toBeUndefined();
    const confirm = vi.fn<Parameters<typeof approveVideoGeneration>[1]>(async () => ({ response: 1 }));
    await approveVideoGeneration(node, confirm, "zh-CN", async () => plan);
    expect(confirm.mock.calls[0][0].detail).not.toContain("-1 秒");
  });
  it.each(["en", "zh-CN"] as const)("uses the gateway quote in the %s card headline and note", locale => {
    const { plan } = request();
    const card = videoPaymentApproval(plan, locale);
    expect(card.totalCredits).toBe(12.3);
    expect(card.unpricedCount).toBe(0);
    expect(card.note).toContain("12.3");
    expect(paymentCostLabel(card, locale)).toContain("12.3");
    expect(paymentCostLabel(card, locale)).not.toContain("$");
  });
});
