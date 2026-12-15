import { desktopMessage } from "../i18n/desktop-i18n";
import type { DesktopLocale } from "../ipc/desktop-language";
import { z } from "zod";
import type { CanvasNode, Project, Command } from "../ipc/types";
import { productionReviewEventSchema, productionReviewView } from "./production-review";

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/);
const text = (max: number) =>
  z
    .string()
    .max(max)
    .refine(value => !value.includes("\0"), "Text contains NUL");
export const planSourceSchema = z
  .object({
    nodeId: id,
    assetId: id,
    nodeVersion: z.string().regex(/^[a-f0-9]{64}$/),
    sourceInSeconds: z.number().finite().min(0),
    durationInFrames: z.number().int().positive().max(108000),
  })
  .strict();
export const productionShotSchema = z
  .object({
    id,
    title: text(300),
    purpose: text(2000),
    durationInFrames: z.number().int().positive().max(108000),
    entry: text(2000),
    exit: text(2000),
    sources: z.array(planSourceSchema).max(20),
    dependsOn: z.array(id).max(100),
    gaps: z.array(text(1000)).max(20),
    cutItemId: id.optional(),
    slotId: id.optional(),
  })
  .strict();
export const productionRequirementsSchema = z
  .object({
    brief: text(20000),
    duration: z.discriminatedUnion("mode", [
      z.object({ mode: z.literal("fixed"), frames: z.number().int().positive().max(108000) }).strict(),
      z.object({ mode: z.literal("derive") }).strict(),
    ]),
    ratio: text(50),
    language: text(80),
    assumptions: z.array(text(1000)).max(30),
    audio: z.enum(["undecided", "existing", "user_supplied", "none"]),
    delivery: z
      .array(z.enum(["editable", "mp4"]))
      .min(1)
      .max(3),
  })
  .strict();
export const productionScopeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("canvas") }).strict(),
  z.object({ kind: z.literal("selection"), nodeIds: z.array(id).min(1).max(1000) }).strict(),
  z.object({ kind: z.literal("cut"), nodeId: id }).strict(),
]);
export const productionPlanSchema = z
  .object({
    schemaVersion: z.literal(1),
    revision: z.number().int().nonnegative(),
    archived: z.boolean(),
    requirements: productionRequirementsSchema,
    scope: productionScopeSchema,
    shots: z.array(productionShotSchema).max(100),
    cutNodeId: id.optional(),
    reviews: z.array(productionReviewEventSchema).max(500).optional(),
  })
  .strict()
  .superRefine((plan, ctx) => {
    const ids = new Set(plan.shots.map(shot => shot.id));
    if ((plan.reviews ?? []).reduce((sum, row) => sum + row.basis.length, 0) > 2_000_000)
      ctx.addIssue({ code: "custom", message: "审阅历史达到单计划容量上限，请归档后建立新计划" });
    if (ids.size !== plan.shots.length) ctx.addIssue({ code: "custom", message: "Duplicate shot IDs" });
    if (plan.shots.reduce((sum, shot) => sum + shot.durationInFrames, 0) > 108000)
      ctx.addIssue({ code: "custom", message: "Planned duration exceeds 60 minutes" });
    for (const shot of plan.shots)
      if (
        new Set(shot.dependsOn).size !== shot.dependsOn.length ||
        shot.dependsOn.some(target => !ids.has(target) || target === shot.id)
      )
        ctx.addIssue({ code: "custom", message: "Invalid shot dependency" });
    const visiting = new Set<string>(),
      visited = new Set<string>();
    const visit = (key: string): boolean => {
      if (!ids.has(key)) return false;
      if (visiting.has(key)) return false;
      if (visited.has(key)) return true;
      visiting.add(key);
      if (!plan.shots.find(shot => shot.id === key)!.dependsOn.every(visit)) return false;
      visiting.delete(key);
      visited.add(key);
      return true;
    };
    if ([...ids].some(key => !visit(key))) ctx.addIssue({ code: "custom", message: "Cyclic shot dependency" });
    // Empty and incomplete plans are editable drafts. A fixed target mismatch is
    // exposed in the view and blocks an accepted delivery, not planning itself.
  });
export type ProductionPlan = z.infer<typeof productionPlanSchema>;
export type ProductionShot = z.infer<typeof productionShotSchema>;

export function productionPlanText(plan: ProductionPlan, locale: DesktopLocale = "zh-CN") {
  const { brief, duration, ratio } = plan.requirements;
  const durationText = (frames: number) =>
    desktopMessage(locale, "productionPlan.mediaDuration", { seconds: frames / 30 });
  return [
    desktopMessage(locale, "productionPlan.summaryTitle", { brief }),
    desktopMessage(locale, "productionPlan.summaryTarget", {
      ratio,
      duration:
        duration.mode === "fixed"
          ? durationText(duration.frames)
          : desktopMessage(locale, "productionPlan.summaryDerive"),
    }),
    ...plan.shots.map(
      (shot, index) =>
        desktopMessage(locale, "productionPlan.summaryShot", {
          number: index + 1,
          title: shot.title,
          duration: durationText(shot.durationInFrames),
          purpose: shot.purpose,
          entry: shot.entry,
          exit: shot.exit,
        }) +
        (shot.gaps.length
          ? desktopMessage(locale, "productionPlan.summaryGaps", {
              gaps: shot.gaps.join(desktopMessage(locale, "productionPlan.summaryGapSeparator")),
            })
          : ""),
    ),
  ].join("\n\n");
}
const escapeHtml = (text: string) => text.replace(/[&<>]/g, char => `&#${char.charCodeAt(0)};`);

/** A read-only projection. Plan fields are text, never executable page content. */
function productionPlanHtml(plan: ProductionPlan) {
  const { brief, duration, ratio, language, assumptions } = plan.requirements;
  const seconds = (frames: number) => `${Number((frames / 30).toFixed(2))} 秒`;
  const target = duration.mode === "fixed" ? seconds(duration.frames) : "按内容确定时长";
  const shots = plan.shots
    .map(
      (shot, index) => `<section>
    <h2>${index + 1}. ${escapeHtml(shot.title)} <small>${seconds(shot.durationInFrames)}</small></h2>
    ${shot.purpose ? `<p>${escapeHtml(shot.purpose)}</p>` : ""}
    ${shot.entry ? `<p><strong>入口</strong> ${escapeHtml(shot.entry)}</p>` : ""}
    ${shot.exit ? `<p><strong>出口</strong> ${escapeHtml(shot.exit)}</p>` : ""}
    ${shot.gaps.length ? `<p><strong>素材缺口</strong> ${escapeHtml(shot.gaps.join("；"))}</p>` : ""}
  </section>`,
    )
    .join("");
  return {
    source: `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>制作计划</title><style>
    :root { color-scheme: dark; font: 15px/1.6 system-ui, sans-serif; background: #202021; color: #f1f1f1; }
    body { margin: 0; padding: clamp(16px, 5vw, 40px); overflow-wrap: anywhere; }
    h1 { font-size: 1.65rem; margin: 0 0 12px; }
    h2 { font-size: 1.1rem; margin: 0 0 8px; }
    p { white-space: pre-wrap; margin: 0 0 6px; }
    small, .meta { color: #b6b6b8; font-weight: 400; }
    section { border-top: 1px solid #3d3d40; margin-top: 18px; padding-top: 16px; }
    li { white-space: pre-wrap; }
  </style></head><body><main><h1>制作计划${plan.archived ? " · 已归档" : ""}</h1>
  ${brief ? `<p>${escapeHtml(brief)}</p>` : ""}
  <p class="meta">${escapeHtml([target, ratio, language].filter(Boolean).join(" · "))}</p>
  ${shots}${assumptions.length ? `<section><h2>假设</h2><ul>${assumptions.map(assumption => `<li>${escapeHtml(assumption)}</li>`).join("")}</ul></section>` : ""}
  </main></body></html>`,
  };
}

export function refreshProductionPlanContent(node: CanvasNode, plan: ProductionPlan) {
  if (node.kind === "html") node.html = productionPlanHtml(plan);
  else node.text = productionPlanText(plan);
}

export function productionPlanView(project: Project, node: CanvasNode) {
  const plan = productionPlanSchema.parse(node.productionPlan);
  const frames = plan.shots.reduce((sum, shot) => sum + shot.durationInFrames, 0);
  const cut = plan.cutNodeId ? project.nodes.find(node => node.id === plan.cutNodeId)?.edit : undefined;
  return {
    nodeId: node.id,
    title: node.title,
    plan,
    targetFrames: plan.requirements.duration.mode === "fixed" ? plan.requirements.duration.frames : null,
    plannedFrames: frames,
    durationMatches: plan.requirements.duration.mode === "derive" || plan.requirements.duration.frames === frames,
    cut: plan.cutNodeId
      ? {
          nodeId: plan.cutNodeId,
          exists: Boolean(cut),
          frames: cut?.summary ? cut.summary.durationSeconds * 30 : undefined,
        }
      : null,
    shots: plan.shots.map(shot => ({
      shotId: shot.id,
      sources: shot.sources.map(source => {
        const live = project.nodes.find(node => node.id === source.nodeId);
        const asset = project.assets[source.assetId];
        return {
          ...source,
          mediaExists: Boolean(asset),
          sourceNodeExists: Boolean(live),
          currentNodeAssetMatches: live?.assetId === source.assetId,
          sourceRangeValid:
            Boolean(asset) &&
            ((asset.kind !== "video" && asset.kind !== "audio") ||
              (typeof asset.duration === "number" &&
                source.sourceInSeconds + source.durationInFrames / 30 <= asset.duration + 1e-5)),
          review: "not_reviewed",
        };
      }),
      gaps: shot.gaps,
    })),
    reviews: productionReviewView(project, plan),
    note: "计划时长与实际剪辑分别计算；绑定素材不等于已观看或已采用。问题复查通过不代表全片验收。",
  };
}

export function validatePlanLinks(project: Project, plan: ProductionPlan) {
  if (plan.scope.kind === "selection" && new Set(plan.scope.nodeIds).size !== plan.scope.nodeIds.length)
    throw Error("重复的计划范围节点");
  for (const shot of plan.shots)
    for (const source of shot.sources) {
      const asset = project.assets[source.assetId];
      if (!asset || !["image", "video", "audio"].includes(asset.kind)) throw Error("计划引用的媒体不存在");
      if (
        (asset.kind === "video" || asset.kind === "audio") &&
        (typeof asset.duration !== "number" ||
          source.sourceInSeconds + source.durationInFrames / 30 > asset.duration + 1e-5)
      )
        throw Error("计划素材范围超出源时长");
    }
  if (plan.cutNodeId) {
    const cut = project.nodes.find(node => node.id === plan.cutNodeId)?.edit;
    if (!cut) throw Error("计划关联的剪辑节点不存在");
  }
}

/** Same compare-and-set command for human UI and Agent tool callers. */
export function replaceProductionPlan(
  project: Project,
  nodeId: string,
  expectedRevision: number,
  draft: ProductionPlan,
): Command {
  const node = project.nodes.find(node => node.id === nodeId);
  if (!node?.productionPlan || node.productionPlan.revision !== expectedRevision)
    throw Error("制作计划已变化，请重新读取");
  const plan = productionPlanSchema.parse({ ...draft, revision: expectedRevision + 1 });
  if (JSON.stringify(plan.reviews ?? []) !== JSON.stringify(node.productionPlan.reviews ?? []))
    throw Error("审阅历史只能追加，请使用记录审阅操作");
  validatePlanLinks(project, plan);
  return { type: "set_production_plan", nodeId, expectedPlanRevision: expectedRevision, plan };
}
