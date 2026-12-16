import { z } from "zod";
import type { Project } from "../ipc/types";
import type { ProductionPlan } from "./production-plan";

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/);
const text = (max: number) =>
  z
    .string()
    .max(max)
    .refine(value => !value.includes("\0"));
export const productionEvidenceSchema = z
  .object({
    nodeId: id,
    assetId: id,
    sourceInSeconds: z.number().finite().nonnegative(),
    sourceOutSeconds: z.number().finite().nonnegative(),
    visual: z.enum(["not_reviewed", "sampled", "continuous"]),
    audio: z.enum(["not_reviewed", "sampled", "continuous", "absent"]),
    sampledTimes: z.array(z.number().finite().nonnegative()).max(100),
    note: text(2000),
  })
  .strict()
  .refine(row => row.sourceOutSeconds >= row.sourceInSeconds, "无效证据范围");
export const productionReviewInputSchema = z
  .object({
    issueId: id,
    shotIds: z.array(id).min(1).max(2),
    state: z.enum(["open", "resolved", "rechecked"]),
    outcome: z.enum(["pending", "pass", "fail"]),
    expected: text(4000),
    actual: text(4000),
    recommendation: text(4000),
    confidence: z.enum(["uncertain", "likely", "confirmed"]),
    evidence: z.array(productionEvidenceSchema).max(8),
  })
  .strict()
  .superRefine((row, ctx) => {
    if (new Set(row.shotIds).size !== row.shotIds.length) ctx.addIssue({ code: "custom", message: "重复镜头" });
    if (row.state !== "rechecked" && row.outcome === "pass")
      ctx.addIssue({ code: "custom", message: "解决问题后仍需单独复查" });
    if (
      row.outcome === "pass" &&
      !row.evidence.some(
        item => item.visual !== "not_reviewed" || (item.audio !== "not_reviewed" && item.audio !== "absent"),
      )
    )
      ctx.addIssue({ code: "custom", message: "复查通过需要实际观察证据" });
  });
export const productionReviewEventSchema = z
  .object({
    id,
    createdAt: z.string().datetime(),
    author: z.enum(["human", "agent"]),
    input: productionReviewInputSchema,
    basis: text(240000),
  })
  .strict();
export type ProductionReviewInput = z.infer<typeof productionReviewInputSchema>;
export type ProductionReviewEvent = z.infer<typeof productionReviewEventSchema>;

/** Only semantic dependencies: layout/title changes on unrelated nodes do not stale reviews. */
export function productionReviewBasis(project: Project, plan: ProductionPlan, input: ProductionReviewInput) {
  const selected = new Set(input.shotIds),
    pending = [...selected];
  while (pending.length) {
    const shotId = pending.pop();
    const shot = plan.shots.find(row => row.id === shotId);
    if (!shot) throw Error("审阅镜头不存在");
    for (const dependency of shot.dependsOn)
      if (!selected.has(dependency)) {
        selected.add(dependency);
        pending.push(dependency);
      }
  }
  const cut = project.nodes.find(node => node.id === plan.cutNodeId)?.edit;
  const shots = plan.shots.filter(shot => selected.has(shot.id));
  const assets = new Set([
    ...input.evidence.map(row => row.assetId),
    ...shots.flatMap(shot => shot.sources.map(row => row.assetId)),
  ]);
  const media = [...assets].sort().map(assetId => {
    const asset = project.assets[assetId];
    return {
      assetId,
      ...(asset ? { duration: asset.duration, kind: asset.kind, createdAt: asset.createdAt } : { missing: true }),
    };
  });
  return JSON.stringify({
    requirements: plan.requirements,
    shots: shots.map(({ gaps: _gaps, ...shot }) => shot),
    media,
    observedNodes: input.evidence.map(row => ({
      nodeId: row.nodeId,
      assetId: project.nodes.find(node => node.id === row.nodeId)?.assetId ?? null,
    })),
    cut: plan.cutNodeId
      ? {
          nodeId: plan.cutNodeId,
          edit: cut,
          composition: project.nodes.find(node => node.id === plan.cutNodeId)?.composition,
        }
      : null,
  });
}

export function appendProductionReview(
  project: Project,
  plan: ProductionPlan,
  input: unknown,
  eventId: unknown,
  author: unknown,
  createdAt: unknown,
): ProductionReviewEvent {
  const parsed = productionReviewInputSchema.parse(input);
  const previous = (plan.reviews ?? []).filter(row => row.input.issueId === parsed.issueId).at(-1);
  if (plan.reviews?.some(row => row.id === eventId)) throw Error("审阅操作已存在，请读取原回执");
  if (parsed.state !== "open" && !previous) throw Error("请先记录问题，再解决和复查");
  if (parsed.state === "rechecked" && (!previous || previous.input.state === "open"))
    throw Error("问题尚未记录解决措施");
  for (const row of parsed.evidence) {
    const asset = project.assets[row.assetId],
      node = project.nodes.find(node => node.id === row.nodeId);
    if (
      !asset ||
      !node ||
      ![
        node.assetId,
        ...(node.edit?.sources ?? []).flatMap(id => {
          const source = project.nodes.find(node => node.id === id);
          return source?.assetId ? [source.assetId] : [];
        }),
      ].includes(row.assetId)
    )
      throw Error("证据素材不属于指定节点");
    if (asset.kind === "image" && (row.sourceInSeconds || row.sourceOutSeconds)) throw Error("图片没有视频时间范围");
    if (asset.kind !== "image" && (asset.duration === undefined || row.sourceOutSeconds > asset.duration + 1e-5))
      throw Error("证据超过素材范围");
    if (row.sampledTimes.some(time => time < row.sourceInSeconds || time > row.sourceOutSeconds))
      throw Error("采样时间超出证据范围");
    if (row.visual === "sampled" && !row.sampledTimes.length) throw Error("画面抽样必须记录实际时间");
    if (author === "agent" && (row.visual === "continuous" || row.audio !== "not_reviewed"))
      throw Error("当前 Agent 只能记录已返回的画面抽样；连续画面及听审需要人工检查");
  }
  return productionReviewEventSchema.parse({
    id: eventId,
    createdAt,
    author,
    input: parsed,
    basis: productionReviewBasis(project, plan, parsed),
  });
}

export function productionReviewView(project: Project, plan: ProductionPlan) {
  const latest = new Map<string, ProductionReviewEvent>();
  for (const event of plan.reviews ?? []) latest.set(event.input.issueId, event);
  return [...latest.values()].map(event => {
    let stale = true;
    try {
      stale = event.basis !== productionReviewBasis(project, plan, event.input);
    } catch {
      /* removed shot remains historical */
    }
    return {
      ...event,
      stale,
      accepted: !stale && event.input.state === "rechecked" && event.input.outcome === "pass",
      coverage: "declared_observation_not_delivery_acceptance" as const,
    };
  });
}
