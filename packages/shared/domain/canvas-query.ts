import { z } from 'zod';
import { nodePins } from './pins';
import type { Project } from '../ipc/types';
import { resultBatchProjection } from './result-batch';
import { annotationProjection } from './node-annotation';

const id = z.string().min(1).max(160);
export const queryFields = [
  'title',
  'prompt',
  'text',
  'assetName',
  'description',
  'annotationTags',
  'category',
  'purpose',
  'ocrText',
] as const;
export const queryRelations = [
  'reference',
  'first-frame',
  'last-frame',
  'derived',
  'sequence',
  'cause',
  'contrast',
  'contains',
] as const;
const kinds = z.enum(['image', 'video', 'audio', 'text', 'html', 'playlist', 'group', 'stack']);
const field = z
  .enum([
    'id',
    ...queryFields,
    'pins',
    'tags',
    'usageStatus',
    'annotationStatus',
    'kind',
    'mediaKind',
    'parentId',
    'stackId',
    'model',
    'locked',
    'favorite',
    'latestTaskStatus',
    'createdAt',
    'assetId',
  ])
  .describe(
    'Exact tag membership uses tags, not annotationTags (joined full-text search projection). annotationStatus values: missing/current/stale. usageStatus values: active/candidate/disabled.',
  );
export type QueryCondition =
  | { field: z.infer<typeof field>; op: 'eq' | 'contains' | 'in' | 'exists'; value?: string | boolean | string[] }
  | { and: QueryCondition[] }
  | { or: QueryCondition[] }
  | { not: QueryCondition };
const condition: z.ZodType<QueryCondition> = z.lazy(() =>
  z.union([
    z
      .object({
        field,
        op: z.enum(['eq', 'contains', 'in', 'exists']),
        value: z.union([z.string().max(1000), z.boolean(), z.array(z.string().max(160)).max(200)]).optional(),
      })
      .strict(),
    z.object({ and: z.array(condition).min(1).max(20) }).strict(),
    z.object({ or: z.array(condition).min(1).max(20) }).strict(),
    z.object({ not: condition }).strict(),
  ]),
);
const stepId = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);
const from = { from: stepId.optional() };
export const queryStep = z
  .discriminatedUnion('op', [
    z
      .object({
        id: stepId,
        op: z.literal('search'),
        ...from,
        query: z.string().max(1000).default(''),
        fields: z
          .array(z.enum(queryFields))
          .min(1)
          .max(9)
          .default([...queryFields]),
        match: z.enum(['contains', 'exact']).default('contains'),
        where: condition.optional(),
      })
      .strict(),
    z.object({ id: stepId, op: z.literal('seed'), nodeIds: z.array(id).max(200) }).strict(),
    z.object({ id: stepId, op: z.literal('filter'), ...from, where: condition }).strict(),
    z
      .object({
        id: stepId,
        op: z.literal('traverse'),
        from: stepId,
        direction: z
          .enum(['in', 'out', 'both'])
          .default('out')
          .describe(
            'Edge flow: out = source → target, downstream nodes that use the seed; in = target → source, upstream inputs/references of the seed; both = either direction. Example A is an input to B: seed A + out returns B; seed B + in returns A.',
          ),
        relations: z
          .array(z.enum(queryRelations))
          .min(1)
          .max(8)
          .default(['reference', 'first-frame', 'last-frame'])
          .describe(
            'For generation inputs, input references, or common input references, OMIT this field to use reference + first-frame + last-frame. Frame images are input references too. reference alone is only the exact generic edge role and EXCLUDES first/last frame inputs. Narrow roles only when the user explicitly asks for particular edge roles.',
          ),
        sourceMode: z.enum(['container', 'resolved']).default('container'),
        maxDepth: z.number().int().min(1).max(4).default(1),
        includeSeeds: z.boolean().default(false),
        through: condition.optional(),
      })
      .strict(),
    z
      .object({
        id: stepId,
        op: z.literal('set'),
        action: z.enum(['union', 'intersection', 'difference']),
        inputs: z.array(stepId).min(2).max(12),
      })
      .strict(),
    z.object({ id: stepId, op: z.literal('history'), from: stepId, taskId: id.optional() }).strict(),
  ])
  .describe(
    'For group/stack members use seed with the exact container ID, then traverse relations=[contains], direction=out, includeSeeds=false. maxDepth=1 returns direct members; up to 4 returns nested descendants. The container itself is not its own member. direction=in returns ancestors. Do not search a known ID as title text.',
  );
const projection = z.enum([
  'title',
  'kind',
  'mediaKind',
  'geometry',
  'parentId',
  'stackId',
  'assetId',
  'model',
  'latestTaskStatus',
  'matchEvidence',
  'category',
  'tags',
  'purpose',
  'description',
  'usageStatus',
  'annotationStatus',
  'ocrText',
  'pins',
  'text',
]);
/** Query pages list matches; a projected body is an excerpt, canvas_read_nodes reads it whole. */
export const queryTextExcerptLength = 2000;
export const canvasQuerySchema = z
  .object({
    query: z.string().max(1000).optional(),
    fields: z.array(z.enum(queryFields)).min(1).max(9).optional(),
    where: condition.optional(),
    steps: z.array(queryStep).min(1).max(12).optional(),
    result: stepId.optional(),
    project: z
      .array(projection)
      .min(1)
      .max(19)
      .default(['title', 'kind', 'parentId', 'assetId', 'matchEvidence'])
      .describe(
        "assetId is the node's own persisted asset. A group/stack without its own asset has no assetId; do not substitute its primary member's displayAsset. Request member IDs and their assetId separately when needed. ocrText is derived local Apple Vision text, not a human annotation. text is the node body (text nodes, stored analysis summaries): the first 2000 UTF-16 units plus textLength; textTruncated=true means read the whole body with canvas_read_nodes fields=['text'] or contentPage.",
      ),
    groupBy: z
      .enum([
        'kind',
        'mediaKind',
        'parentId',
        'stackId',
        'model',
        'latestTaskStatus',
        'category',
        'usageStatus',
        'annotationStatus',
      ])
      .optional(),
    sort: z.enum(['canvas', 'id', 'title', 'createdAt']).default('canvas'),
    descending: z.boolean().default(false),
    pageSize: z.number().int().min(1).max(50).default(20),
    cursor: z.string().min(1).max(100).optional(),
    resultSetId: z.string().min(1).max(100).optional(),
    budget: z
      .object({
        nodes: z.number().int().min(1).max(20000).default(20000),
        edges: z.number().int().min(1).max(100000).default(100000),
        timeMs: z.number().int().min(1).max(2000).default(2000),
      })
      .strict()
      .optional(),
  })
  .strict();
export type CanvasQuery = z.infer<typeof canvasQuerySchema>;
export const refreshContextSchema = z
  .object({ resultSetId: z.string().min(1).max(100), pageSize: z.number().int().min(1).max(50).default(20) })
  .strict();
export class CanvasQueryError extends Error {
  constructor(
    public code: string,
    message: string,
    public nextAction = 'canvas_query',
    public fieldPath?: string,
  ) {
    super(message);
  }
}
export function parseCanvasQuery(input: unknown): CanvasQuery {
  // Bound recursive parsing before handing attacker-controlled trees to Zod.
  let count = 0;
  const walk = (v: unknown, depth: number) => {
    if (++count > 5000 || depth > 24) throw new CanvasQueryError('INVALID_QUERY', '查询过深或过大');
    if (v && typeof v === 'object') for (const x of Object.values(v)) walk(x, depth + 1);
  };
  walk(input, 0);
  const parsed = canvasQuerySchema.safeParse(input);
  if (!parsed.success)
    throw new CanvasQueryError(
      'INVALID_QUERY',
      parsed.error.issues[0].message,
      'correct_query',
      parsed.error.issues[0].path.join('.'),
    );
  const q = parsed.data;
  const check = (c: QueryCondition, depth = 1, fieldPath = 'where') => {
    if (depth > 6) throw new CanvasQueryError('INVALID_QUERY', '条件嵌套不能超过 6 层');
    if ('and' in c) c.and.forEach((x, i) => check(x, depth + 1, `${fieldPath}.and.${i}`));
    else if ('or' in c) c.or.forEach((x, i) => check(x, depth + 1, `${fieldPath}.or.${i}`));
    else if ('not' in c) check(c.not, depth + 1, `${fieldPath}.not`);
    else {
      if (
        (c.op === 'exists' && c.value !== undefined && typeof c.value !== 'boolean') ||
        (c.op === 'in' && !Array.isArray(c.value)) ||
        (['eq', 'contains'].includes(c.op) && (c.value === undefined || Array.isArray(c.value))) ||
        (c.op === 'contains' && typeof c.value !== 'string')
      )
        throw new CanvasQueryError('INVALID_QUERY', '条件运算符与值类型不一致');
      const booleanField = c.field === 'locked' || c.field === 'favorite';
      if (
        c.op !== 'exists' &&
        (booleanField ? c.op !== 'eq' || typeof c.value !== 'boolean' : typeof c.value === 'boolean')
      )
        throw new CanvasQueryError(
          'INVALID_QUERY',
          booleanField ? '布尔字段只接受 eq 布尔值或 exists' : '字符串字段和值类型不一致',
          'correct_query',
          `${fieldPath}.value`,
        );
      if (
        c.op !== 'exists' &&
        c.field === 'kind' &&
        (Array.isArray(c.value) ? c.value : [c.value]).some(
          x => !['image', 'video', 'audio', 'text', 'html', 'playlist', 'group', 'stack'].includes(String(x)),
        )
      )
        throw new CanvasQueryError(
          'INVALID_QUERY',
          'kind 可选 image/video/audio/text/html/playlist/group/stack；剪辑节点没有单独的 kind，用 list_edits 列出',
          'correct_query',
          `${fieldPath}.value`,
        );
      if (c.op === 'eq' || c.op === 'in') {
        if (c.field === 'annotationTags')
          throw new CanvasQueryError(
            'INVALID_QUERY',
            '标签精确成员匹配请用 field=tags；annotationTags 只用于全文搜索或 contains',
            'correct_query',
            `${fieldPath}.field`,
          );
        const allowed =
          c.field === 'annotationStatus'
            ? ['missing', 'current', 'stale']
            : c.field === 'usageStatus'
              ? ['active', 'candidate', 'disabled']
              : undefined;
        if (allowed && (Array.isArray(c.value) ? c.value : [c.value]).some(value => !allowed.includes(String(value))))
          throw new CanvasQueryError(
            'INVALID_QUERY',
            `${c.field} 可选 ${allowed.join('/')}`,
            'correct_query',
            `${fieldPath}.value`,
          );
      }
    }
  };
  if (q.where) check(q.where);
  if (q.steps && (q.query !== undefined || q.fields || q.where))
    throw new CanvasQueryError('INVALID_QUERY', '简单查询与 steps 不能混用');
  const seen = new Set<string>();
  let history = false;
  for (const [index, s] of (q.steps ?? []).entries()) {
    if (history) throw new CanvasQueryError('INVALID_QUERY', 'history 必须是最后一步；历史资产与节点集合不能混合');
    if (seen.has(s.id)) throw new CanvasQueryError('INVALID_QUERY', '步骤 ID 重复');
    const deps = s.op === 'set' ? s.inputs : 'from' in s && s.from ? [s.from] : [];
    if (deps.some(x => !seen.has(x))) throw new CanvasQueryError('INVALID_QUERY', '步骤只能引用之前的集合');
    if ('where' in s && s.where) check(s.where, 1, `steps.${index}.where`);
    if (s.op === 'traverse' && s.through) check(s.through, 1, `steps.${index}.through`);
    seen.add(s.id);
    history = s.op === 'history';
  }
  if (q.result && !seen.has(q.result)) throw new CanvasQueryError('INVALID_QUERY', 'result 步骤不存在');
  if (q.result && history && q.result !== q.steps!.at(-1)!.id)
    throw new CanvasQueryError('INVALID_QUERY', 'history 查询的 result 必须指向最后一步');
  if (q.cursor && !q.resultSetId) throw new CanvasQueryError('INVALID_QUERY', 'cursor 需要 resultSetId');
  return q;
}
export interface QueryNode {
  ocrText?: string;
  pins?: string[];
  ocrSamples?: { assetId: string; seconds: number; text: string }[];
  description?: string;
  annotationTags?: string;
  category?: string;
  purpose?: string;
  tags?: string[];
  usageStatus?: string;
  annotationStatus: 'missing' | 'current' | 'stale';
  id: string;
  title: string;
  kind: string;
  prompt?: string;
  text?: string;
  assetName?: string;
  mediaKind?: string;
  x: number;
  y: number;
  width: number;
  height: number;
  parentId?: string;
  stackId?: string;
  assetId?: string;
  model?: string;
  locked: boolean;
  favorite: boolean;
  latestTaskStatus?: string;
  createdAt?: string;
}
export interface QueryData {
  id: string;
  revision: number;
  nodes: QueryNode[];
  edges: (Project['edges'][number] & {
    resolvedSourceNodeId?: string;
    resolvedAssetId?: string;
    referenceResolved?: boolean;
  })[];
  tasks: {
    id: string;
    nodeIds: string[];
    createdAt: string;
    inputReferences?: Project['tasks'][number]['inputReferences'];
    referenceAssetIds: string[];
  }[];
  resolved: Record<string, unknown[]>;
}
export function queryData(p: Project): QueryData {
  const byId = new Map(p.nodes.map(n => [n.id, n]));
  const members = new Map<string, Project['nodes']>();
  for (const n of p.nodes)
    if (n.stackId) {
      const list = members.get(n.stackId) ?? [];
      list.push(n);
      members.set(n.stackId, list);
    }
  const batches = p.tasks.some(t => t.resultNodeIds && t.resultNodeIds.length > 1)
    ? resultBatchProjection(p).roots
    : new Map();
  const edges = p.edges.map(e => {
    const source = byId.get(e.source);
    let n = source;
    if (e.sourceMemberId) n = byId.get(e.sourceMemberId)?.stackId === e.source ? byId.get(e.sourceMemberId) : undefined;
    else if (e.sourceOutputIndex !== undefined) n = batches.get(e.source)?.members[e.sourceOutputIndex];
    else if (source?.kind === 'stack') {
      const list = members.get(source.id) ?? [];
      n =
        list.find(n => n.id === source.stackPrimaryId && n.assetId && p.assets[n.assetId]) ??
        [...list].reverse().find(n => n.assetId && p.assets[n.assetId]);
    } else if (batches.has(e.source)) n = batches.get(e.source)!.primary;
    return {
      ...e,
      resolvedSourceNodeId: n?.id,
      resolvedAssetId: n?.assetId,
      referenceResolved: !!((n?.assetId && p.assets[n.assetId]) || (n?.kind === 'text' && n.text)),
    };
  });
  const latest = new Map<string, Project['tasks'][number]>();
  for (const t of p.tasks)
    for (const id of [t.nodeId, t.resultNodeId, ...(t.resultNodeIds ?? [])])
      if (id && (!latest.has(id) || t.createdAt >= latest.get(id)!.createdAt)) latest.set(id, t);
  return {
    id: p.id,
    revision: p.revision,
    nodes: p.nodes.map(n => ({
      ...annotationProjection(n, p.nodes),
      pins: [...nodePins(n)],
      id: n.id,
      title: n.title,
      kind: n.kind,
      prompt: n.prompt,
      text: n.text,
      assetName: n.assetId ? p.assets[n.assetId]?.name : undefined,
      mediaKind: n.assetId ? p.assets[n.assetId]?.kind : undefined,
      x: n.x,
      y: n.y,
      width: n.width,
      height: n.height,
      parentId: n.parentId,
      stackId: n.stackId,
      assetId: n.assetId,
      model: n.config?.model,
      locked: !!n.locked,
      favorite: !!(n.favoriteImage || n.favoriteVideo || n.favoriteAudio || n.favoriteText),
      latestTaskStatus: latest.get(n.id)?.status,
      createdAt: n.createdAt,
    })),
    edges,
    tasks: p.tasks.map(t => ({
      id: t.id,
      nodeIds: [t.nodeId, t.resultNodeId, ...(t.resultNodeIds ?? [])].filter((x): x is string => !!x),
      createdAt: t.createdAt,
      inputReferences: t.inputReferences?.map(r => ({
        edgeId: r.edgeId,
        sourceNodeId: r.sourceNodeId,
        role: r.role,
        ...(r.sourceMemberId !== undefined ? { sourceMemberId: r.sourceMemberId } : {}),
        ...(r.sourceOutputIndex !== undefined ? { sourceOutputIndex: r.sourceOutputIndex } : {}),
        ...(r.assetId !== undefined ? { assetId: r.assetId } : {}),
        ...(r.text !== undefined ? { text: r.text } : {}),
      })),
      referenceAssetIds: t.referenceAssetIds,
    })),
    resolved: {},
  };
}
export const canvasQueryCapabilities = {
  version: 1,
  fields: queryFields,
  relations: queryRelations,
  operators: ['eq', 'contains', 'in', 'exists', 'and', 'or', 'not'],
  pinField: { field: 'pins', exactMembership: 'eq', anyOf: 'in', hasAny: 'exists', projection: 'pins' },
  booleanFields: { fields: ['locked', 'favorite'], operators: ['eq', 'exists'], valueType: 'boolean' },
  steps: ['seed', 'search', 'filter', 'traverse', 'set', 'history'],
  direction: {
    out: 'source to target: downstream consumers of seeds',
    in: 'target to source: upstream inputs of seeds',
    both: 'either direction',
  },
  maxDepth: 4,
  maxSteps: 12,
  semantics:
    'exact sets, case-insensitive NFC text, history separate from current graph, incomplete traversal throws; node budget counts distinct candidates and history records, pageSize only limits output',
};
