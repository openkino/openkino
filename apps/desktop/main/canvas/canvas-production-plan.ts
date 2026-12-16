import { z } from 'zod';
import { createHash } from 'node:crypto';
import {
  productionPlanSchema,
  productionScopeSchema,
  productionPlanView,
  replaceProductionPlan,
} from '../../../../packages/shared/domain/production-plan';
import {
  createProductionPlan,
  archiveProductionPlan,
  productionInventory,
} from '../../../../packages/shared/ipc/production-plan-commands';
import { canvasNodeVersion } from './canvas-node-version';
import type { Project } from '../../../../packages/shared/ipc/types';
import { productionReviewInputSchema } from '../../../../packages/shared/domain/production-review';

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/);
const paging = { offset: z.number().int().min(0).default(0), limit: z.number().int().min(1).max(50).default(30) };
const target = {
  nodeId: id,
  expectedVersion: z.string().regex(/^[a-f0-9]{64}$/),
  expectedPlanRevision: z.number().int().nonnegative(),
};
const operation = { operationId: id, dryRun: z.boolean().optional() };
const requests = z.discriminatedUnion('action', [
  z.object({ action: z.literal('list'), ...paging, includeArchived: z.boolean().default(false) }).strict(),
  z
    .object({
      action: z.literal('read'),
      nodeId: id,
      contentOffset: z.number().int().nonnegative().optional(),
      readVersion: z
        .string()
        .regex(/^[a-f0-9]{64}$/)
        .optional(),
    })
    .strict(),
  z.object({ action: z.literal('inventory'), scope: productionScopeSchema, ...paging }).strict(),
  z
    .object({
      action: z.literal('create'),
      ...operation,
      title: z.string().trim().min(1).max(300),
      plan: productionPlanSchema,
    })
    .strict(),
  z.object({ action: z.literal('update'), ...operation, ...target, plan: productionPlanSchema }).strict(),
  z.object({ action: z.literal('archive'), ...operation, ...target, archived: z.boolean() }).strict(),
  z
    .object({ action: z.literal('record_review'), ...operation, ...target, review: productionReviewInputSchema })
    .strict(),
]);
// Keep an object shape for the Claude SDK tool factory, while a single union
// remains the strict action interpreter for both public and direct calls.
export const canvasProductionPlanSchema = z
  .object({
    action: z.enum(['list', 'read', 'inventory', 'create', 'update', 'archive', 'record_review']),
    offset: z.number().int().min(0).optional(),
    limit: z.number().int().min(1).max(50).optional(),
    includeArchived: z.boolean().optional(),
    nodeId: id.optional(),
    scope: productionScopeSchema.optional(),
    operationId: id.optional(),
    dryRun: z.boolean().optional(),
    title: z.string().trim().min(1).max(300).optional(),
    plan: productionPlanSchema.optional(),
    expectedVersion: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    expectedPlanRevision: z.number().int().nonnegative().optional(),
    archived: z.boolean().optional(),
    review: productionReviewInputSchema.optional(),
    contentOffset: z.number().int().nonnegative().optional(),
    readVersion: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
  })
  .strict()
  .superRefine((args, ctx) => {
    const parsed = requests.safeParse(args);
    if (!parsed.success)
      for (const issue of parsed.error.issues)
        ctx.addIssue({ code: 'custom', path: issue.path, message: issue.message });
  });
export const canvasProductionPlanDescription =
  'Create/read/update/archive a persistent creative production plan, shared with the UI. list/read/inventory are read-only; inventory uses explicit scope=canvas|selection(nodeIds)|cut(nodeId), follows pagination, includes hidden members and never claims media was reviewed. create saves one structured plan displayed as an expanded webpage: supply action,operationId,title,plan(revision0), optional dryRun; omit nodeId,expectedVersion,expectedPlanRevision. The plan generates the webpage body, and subsequent changes use this tool. It links frozen media/edit-node facts rather than duplicating them. update/archive/record_review target an existing plan and require current node expectedVersion and expectedPlanRevision. record_review appends immutable issue history: same issueId, shotIds(1 or2 for a seam), state=open|resolved|rechecked, outcome=pending|pass|fail, expected/actual/recommendation/confidence/evidence. Solve first, then separately recheck; pass needs actual observations. Agent visual evidence is sampled only with exact sampledTimes returned by full-image/video inspection IN THIS TURN; audio stays not_reviewed. Read returns stale reviews after relevant source/trim/requirements/dependency changes. Existing reviews cannot be rewritten via update. Writes require stable operationId and text/edit authorization, are undoable, never generate media. dryRun previews without writing. Plan source ranges use source seconds and 30fps durationInFrames. Read the planning Skill before full creative planning; read current schema, do not guess fields.';
export const productionPlanPagingDescription =
  'Read results distinguish projectRevision from planRevision; legacy revision is an alias of projectRevision, NOT the plan counter. For writes use expectedVersion=version (node hash), expectedPlanRevision=planRevision (also plan.revision). Large read/write results use format=json_chunks: follow nextAction with contentOffset/readVersion, concatenate content then parse JSON. readVersion seals the entire read payload, not the node version; never substitute version. Each page has at most8000 Unicode characters. Changed metadata or derived source/review state rejects continuation. Historical review bases are host-owned; omit plan.reviews on normal updates to preserve history.';
export const isProductionPlanRead = (action: string) => ['list', 'read', 'inventory'].includes(action);
export function readProductionPlan(project: Project, input: unknown) {
  const args = requests.parse(input);
  if (args.action === 'inventory') {
    const result = productionInventory(project, args.scope, args.offset, args.limit);
    return {
      ...result,
      entries: result.entries.map(entry => ({
        ...entry,
        nodeVersion: canvasNodeVersion(
          project,
          project.nodes.find(node => node.id === entry.nodeId)!,
        ),
      })),
    };
  }
  if (args.action === 'list') {
    const nodes = project.nodes.filter(
      node => node.productionPlan && (args.includeArchived || !node.productionPlan.archived),
    );
    return {
      total: nodes.length,
      entries: nodes.slice(args.offset, args.offset + args.limit).map(node => ({
        nodeId: node.id,
        title: node.title,
        version: canvasNodeVersion(project, node),
        planRevision: node.productionPlan!.revision,
        archived: node.productionPlan!.archived,
        shotCount: node.productionPlan!.shots.length,
        readAction: { action: 'read', nodeId: node.id },
      })),
      nextOffset: args.offset + args.limit < nodes.length ? args.offset + args.limit : null,
    };
  }
  if (args.action !== 'read') throw Error('Not a production-plan read');
  const node = project.nodes.find(node => node.id === args.nodeId);
  if (!node?.productionPlan) throw Error('制作计划不存在');
  const version = canvasNodeVersion(project, node);
  const view = productionPlanView(project, node);
  // Historical bases are host-owned comparison data, not useful Agent context.
  // Omitted history is preserved server-side on update; explicit replacement is still rejected.
  const { reviews: _history, ...plan } = view.plan;
  const result = {
    projectId: project.id,
    revision: project.revision,
    projectRevision: project.revision,
    planRevision: plan.revision,
    version,
    ...view,
    plan,
    reviews: view.reviews.map(({ basis: _basis, ...review }) => review),
  };
  const content = Array.from(JSON.stringify(result));
  // Derived cut/review/source facts and the project counter can change while
  // the plan node hash stays identical. Seal the exact serialized payload.
  const readVersion = createHash('sha256').update(content.join('')).digest('hex');
  if ((args.readVersion && args.readVersion !== readVersion) || ((args.contentOffset ?? 0) > 0 && !args.readVersion))
    throw Error('计划分页版本已变化或缺失，请从第一页重新读取');
  if (content.length <= 32000 && args.contentOffset === undefined) return result;
  const offset = args.contentOffset ?? 0;
  if (offset > content.length) throw Error('计划分页位置超出内容');
  const nextOffset = offset + 8000 < content.length ? offset + 8000 : null;
  return {
    projectId: project.id,
    projectRevision: project.revision,
    planRevision: plan.revision,
    nodeId: node.id,
    version,
    readVersion,
    format: 'json_chunks',
    offset,
    totalCharacters: content.length,
    content: content.slice(offset, offset + 8000).join(''),
    nextOffset,
    nextAction:
      nextOffset === null ? null : { action: 'read', nodeId: node.id, contentOffset: nextOffset, readVersion },
    note: '按顺序拼接所有 content 后解析JSON；版本变化须重读。审阅历史由宿主保留，普通计划更新可省略reviews。',
  };
}
export function planProductionPlan(project: Project, input: unknown, stableId: string) {
  const args = requests.parse(input);
  if (isProductionPlanRead(args.action)) throw Error('Not a production-plan write');
  if (args.action === 'create') {
    if (args.plan.reviews?.length) throw Error('新计划不能携带伪造的审阅历史，请先保存计划再记录实际检查');
    return { nodeId: stableId, command: createProductionPlan(project, stableId, args.title, args.plan) };
  }
  if (args.action === 'record_review') {
    const node = project.nodes.find(node => node.id === args.nodeId);
    if (
      !node?.productionPlan ||
      canvasNodeVersion(project, node) !== args.expectedVersion ||
      node.productionPlan.revision !== args.expectedPlanRevision
    )
      throw Error('制作计划已变化，请重新读取');
    return {
      nodeId: args.nodeId,
      command: {
        type: 'record_production_review' as const,
        nodeId: args.nodeId,
        expectedPlanRevision: args.expectedPlanRevision,
        eventId: stableId,
        author: 'agent' as const,
        createdAt: new Date().toISOString(),
        review: args.review,
      },
    };
  }
  if (args.action !== 'update' && args.action !== 'archive') throw Error('Unsupported plan write');
  const node = project.nodes.find(node => node.id === args.nodeId);
  if (!node || canvasNodeVersion(project, node) !== args.expectedVersion) throw Error('制作计划已变化，请重新读取');
  return {
    nodeId: args.nodeId,
    command:
      args.action === 'update'
        ? replaceProductionPlan(
            project,
            args.nodeId,
            args.expectedPlanRevision,
            args.plan.reviews === undefined
              ? { ...args.plan, ...(node.productionPlan!.reviews ? { reviews: node.productionPlan!.reviews } : {}) }
              : args.plan,
          )
        : archiveProductionPlan(project, args.nodeId, args.expectedPlanRevision, args.archived),
  };
}
