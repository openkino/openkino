import {
  CanvasQueryError,
  queryFields,
  queryTextExcerptLength,
  type CanvasQuery,
  type QueryCondition,
  type QueryData,
  type QueryNode,
} from './canvas-query';

export const normalizeQueryText = (s: string) => s.normalize('NFC').toLowerCase();
const grams = (s: string) => {
  const c = Array.from(s);
  return [...new Set(c.length < 2 ? c : c.slice(0, -1).map((x, i) => x + c[i + 1]))];
};
type Evidence = Record<string, unknown>;
const exactFields = [
  'id',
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
  'pins',
  'tags',
  'usageStatus',
  'annotationStatus',
] as const;
const postingFields = [...queryFields, ...exactFields] as const;
export interface QueryEvaluation {
  items: Record<string, unknown>[];
  aggregates?: Record<string, number>;
  fingerprints?: Record<string, string>;
  indexedNodeCount: number;
  visitedNodes: number;
  visitedEdges: number;
}

/** Derived record index; refresh removes old postings before adding changed records. */
export class CanvasQueryIndex {
  data: QueryData;

  nodes = new Map<string, QueryNode>();

  private postings = new Map<string, Set<string>>();

  private tasks = new Map<string, { task: QueryData['tasks'][number]; order: number }>();

  private tasksByNode = new Map<string, Set<string>>();

  private links = new Map<
    string,
    {
      source: string;
      target: string;
      relation: string;
      edgeId: string;
      sourceMode: 'container' | 'resolved';
      referenceData?: unknown;
    }[]
  >();

  private taskSignature?: string;

  private topologySignature?: string;

  fingerprintData(id: string) {
    return JSON.stringify([this.nodes.get(id), this.links.get(id)]);
  }

  constructor(data: QueryData) {
    this.data = data;
    this.update(data);
  }

  private keys(n: QueryNode) {
    const keys: string[] = [];
    for (const f of queryFields) for (const g of grams(normalizeQueryText(n[f] ?? ''))) keys.push(`${f}:${g}`);
    for (const f of exactFields) {
      const value = n[f];
      for (const v of Array.isArray(value) ? value : [value])
        if (v !== undefined) keys.push(`@${f}:${typeof v === 'string' ? normalizeQueryText(v) : v}`);
    }
    return keys;
  }

  private samePostings(a: QueryNode, b: QueryNode) {
    // Geometry, OCR sample timestamps and other projection-only fields still
    // replace the current record, but do not invalidate search postings.
    for (const field of postingFields) {
      const left = a[field],
        right = b[field];
      if (left === right) continue;
      if (
        Array.isArray(left) &&
        Array.isArray(right) &&
        left.length === right.length &&
        left.every((value, i) => value === right[i])
      )
        continue;
      return false;
    }
    return true;
  }

  update(data: QueryData) {
    const next = new Map(data.nodes.map(n => [n.id, n]));
    const reindex = new Set<string>();
    for (const [id, n] of this.nodes) {
      const replacement = next.get(id);
      if (!replacement || !this.samePostings(n, replacement)) {
        for (const k of this.keys(n)) {
          const p = this.postings.get(k);
          p?.delete(id);
          if (!p?.size) this.postings.delete(k);
        }
        reindex.add(id);
      }
    }
    for (const [id, n] of next)
      if (!this.nodes.has(id) || reindex.has(id)) {
        for (const k of this.keys(n)) {
          const p = this.postings.get(k) ?? new Set<string>();
          p.add(id);
          this.postings.set(k, p);
        }
      }
    // Always advance records, canvas ordering and revision, including layout-only
    // edits. Reusing derived indexes never makes a stale snapshot safe to edit.
    this.nodes = next;
    this.data = data;
    const taskSignature = JSON.stringify(data.tasks);
    if (taskSignature !== this.taskSignature) {
      this.tasks.clear();
      this.tasksByNode.clear();
      data.tasks.forEach((task, order) => {
        this.tasks.set(task.id, { task, order });
        for (const id of new Set(task.nodeIds)) {
          const tasks = this.tasksByNode.get(id) ?? new Set<string>();
          tasks.add(task.id);
          this.tasksByNode.set(id, tasks);
        }
      });
      this.taskSignature = taskSignature;
    }
    // Full edge metadata matters to refresh fingerprints, including resolved
    // stack members and asset IDs. Node order preserves traversal evidence order.
    const topologySignature = JSON.stringify([data.edges, data.nodes.map(n => [n.id, n.parentId, n.stackId])]);
    if (topologySignature === this.topologySignature) return;
    this.rebuildLinks(data);
    this.topologySignature = topologySignature;
  }

  private rebuildLinks(data: QueryData) {
    this.links.clear();
    const add = (l: {
      source: string;
      target: string;
      relation: string;
      edgeId: string;
      sourceMode: 'container' | 'resolved';
      referenceData?: unknown;
    }) => {
      for (const id of new Set([l.source, l.target])) {
        const a = this.links.get(id) ?? [];
        a.push(l);
        this.links.set(id, a);
      }
    };
    for (const e of data.edges) {
      add({
        source: e.source,
        target: e.target,
        relation: e.storyRelation ?? e.role,
        edgeId: e.id,
        sourceMode: 'container',
        referenceData: e,
      });
      if (e.resolvedSourceNodeId)
        add({
          source: e.resolvedSourceNodeId,
          target: e.target,
          relation: e.storyRelation ?? e.role,
          edgeId: e.id,
          sourceMode: 'resolved',
          referenceData: e,
        });
    }
    for (const n of data.nodes)
      for (const parent of new Set([n.parentId, n.stackId].filter((id): id is string => !!id)))
        for (const sourceMode of ['container', 'resolved'] as const)
          add({ source: parent, target: n.id, relation: 'contains', edgeId: `contains:${parent}:${n.id}`, sourceMode });
  }

  search(
    query: string,
    fields: readonly (typeof queryFields)[number][],
    match: 'contains' | 'exact',
    scope?: ReadonlySet<string>,
    visit?: (id: string) => void,
  ) {
    const needle = normalizeQueryText(query);
    if (!needle) return new Set(scope ?? this.nodes.keys());
    const result = new Set<string>();
    for (const f of fields) {
      // Single-character searches use exact verification over all nodes; bigram postings handle Chinese short terms.
      const sets =
        Array.from(needle).length < 2
          ? [scope ?? new Set(this.nodes.keys())]
          : grams(needle)
              .map(g => this.postings.get(`${f}:${g}`) ?? new Set<string>())
              .sort((a, b) => a.size - b.size);
      for (const id of sets[0] ?? []) {
        if (scope && !scope.has(id)) continue;
        visit?.(id);
        if (!sets.every(s => s.has(id))) continue;
        const value = normalizeQueryText(this.nodes.get(id)?.[f] ?? '');
        if (match === 'exact' ? value === needle : value.includes(needle)) result.add(id);
      }
    }
    return result;
  }

  private matches(n: QueryNode, c: QueryCondition): boolean {
    if ('and' in c) return c.and.every(x => this.matches(n, x));
    if ('or' in c) return c.or.some(x => this.matches(n, x));
    if ('not' in c) return !this.matches(n, c.not);
    const v = n[c.field as keyof QueryNode];
    if (Array.isArray(v)) {
      if (c.op === 'exists') return v.length > 0 === (c.value !== false);
      if (c.op === 'contains')
        return v.some(
          tag => typeof tag === 'string' && normalizeQueryText(tag).includes(normalizeQueryText(c.value as string)),
        );
      const values = Array.isArray(c.value) ? c.value : [c.value];
      return values.some(
        value =>
          typeof value === 'string' &&
          v.some(tag => typeof tag === 'string' && normalizeQueryText(tag) === normalizeQueryText(value)),
      );
    }
    if (c.op === 'exists') return (v !== undefined && v !== '') === (c.value !== false);
    if (c.op === 'contains')
      return typeof v === 'string' && normalizeQueryText(v).includes(normalizeQueryText(c.value as string));
    if (c.op === 'in')
      return (c.value as string[]).some(x => typeof v === 'string' && normalizeQueryText(v) === normalizeQueryText(x));
    return typeof v === 'string' && typeof c.value === 'string'
      ? normalizeQueryText(v) === normalizeQueryText(c.value)
      : v === c.value;
  }

  private candidates(c: QueryCondition, visit: (id: string) => void): Set<string> {
    if ('and' in c) {
      const sets = c.and.map(x => this.candidates(x, visit)).sort((a, b) => a.size - b.size);
      return new Set([...sets[0]].filter(id => sets.every(s => s.has(id))));
    }
    if ('or' in c) return new Set(c.or.flatMap(x => [...this.candidates(x, visit)]));
    if ('not' in c) return new Set(this.nodes.keys()); // never complement an approximate superset
    if (
      queryFields.includes(c.field as (typeof queryFields)[number]) &&
      ['eq', 'contains'].includes(c.op) &&
      typeof c.value === 'string'
    )
      return this.search(
        c.value,
        [c.field as (typeof queryFields)[number]],
        c.op === 'eq' ? 'exact' : 'contains',
        undefined,
        visit,
      );
    if (![...queryFields].includes(c.field as (typeof queryFields)[number]) && ['eq', 'in'].includes(c.op)) {
      const values = Array.isArray(c.value) ? c.value : [c.value];
      return new Set(
        values.flatMap(v => [
          ...(this.postings.get(`@${c.field}:${typeof v === 'string' ? normalizeQueryText(v) : v}`) ?? []),
        ]),
      );
    }
    return new Set(this.nodes.keys()); // exact postfilter handles exists and uncommon field operations
  }

  evaluate(q: CanvasQuery): QueryEvaluation {
    const start = performance.now(),
      budget = q.budget ?? { nodes: 20000, edges: 100000, timeMs: 2000 };
    let visitedNodes = 0,
      visitedEdges = 0;
    const guard = () => {
      if (visitedNodes > budget.nodes || visitedEdges > budget.edges || performance.now() - start > budget.timeMs)
        throw new CanvasQueryError('BUDGET_EXCEEDED', '查询预算耗尽；没有完整结果，请缩小范围或深度', 'narrow_query');
    };
    const visited = new Set<string>();
    const visit = (key: string) => {
      if (!visited.has(key)) {
        visited.add(key);
        visitedNodes++;
      }
      guard();
    };
    const visitNode = (id: string) => visit(`node:${id}`);
    const all = () => new Set(this.nodes.keys());
    const sets = new Map<string, Set<string>>(),
      evidence = new Map<string, Evidence[]>();
    let history: Record<string, unknown>[] | undefined;
    const steps = q.steps ?? [
      {
        id: 'results',
        op: 'search' as const,
        query: q.query ?? '',
        fields: q.fields ?? [...queryFields],
        match: 'contains' as const,
        where: q.where,
      },
    ];
    for (const s of steps) {
      guard();
      let out: Set<string>;
      if (s.op === 'seed') {
        const missing = s.nodeIds.filter(id => !this.nodes.has(id));
        if (missing.length) throw new CanvasQueryError('INVALID_QUERY', `节点不存在：${missing.slice(0, 8).join(',')}`);
        s.nodeIds.forEach(visitNode);
        out = new Set(s.nodeIds);
      } else if (s.op === 'search' || s.op === 'filter') {
        const base = s.from ? sets.get(s.from)! : s.where ? this.candidates(s.where, visitNode) : all();
        const candidates = s.op === 'search' ? this.search(s.query, s.fields, s.match, base, visitNode) : base;
        out = new Set();
        for (const id of candidates) {
          if (!base.has(id)) continue;
          visitNode(id);
          const n = this.nodes.get(id)!;
          if (s.where && !this.matches(n, s.where)) continue;
          out.add(id);
          if (s.op === 'search' && s.query) {
            const f = s.fields.find(f =>
              s.match === 'exact'
                ? normalizeQueryText(n[f] ?? '') === normalizeQueryText(s.query)
                : normalizeQueryText(n[f] ?? '').includes(normalizeQueryText(s.query)),
            )!;
            const value = n[f] ?? '',
              pos = normalizeQueryText(value).indexOf(normalizeQueryText(s.query));
            const samples =
              f === 'ocrText'
                ? n.ocrSamples?.filter(sample => normalizeQueryText(sample.text).includes(normalizeQueryText(s.query)))
                : undefined;
            evidence.set(
              id,
              samples?.length
                ? samples.map(sample => {
                    const at = normalizeQueryText(sample.text).indexOf(normalizeQueryText(s.query));
                    return {
                      type: 'video_sample',
                      field: f,
                      assetId: sample.assetId,
                      seconds: sample.seconds,
                      sampling: 'five-frames-v1',
                      coverage: 'sampled_frames_only',
                      snippet: sample.text.slice(Math.max(0, at - 40), at + s.query.length + 80),
                    };
                  })
                : [{ type: 'text', field: f, snippet: value.slice(Math.max(0, pos - 40), pos + s.query.length + 80) }],
            );
          }
        }
      } else if (s.op === 'set') {
        const inputs = s.inputs.map(x => sets.get(x)!);
        out =
          s.action === 'union'
            ? new Set(inputs.flatMap(x => [...x]))
            : new Set(
                [...inputs[0]].filter(id =>
                  s.action === 'intersection'
                    ? inputs.slice(1).every(x => x.has(id))
                    : inputs.slice(1).every(x => !x.has(id)),
                ),
              );
      } else if (s.op === 'traverse') {
        const seeds = sets.get(s.from)!,
          seen = new Set(seeds);
        out = s.includeSeeds ? new Set(seeds) : new Set();
        let frontier = [...seeds];
        const paths = new Map<string, unknown[]>();
        for (let depth = 0; depth < s.maxDepth && frontier.length; depth++) {
          const next: string[] = [];
          for (const id of frontier)
            for (const link of this.links.get(id) ?? []) {
              visitedEdges++;
              guard();
              if (link.sourceMode !== s.sourceMode) continue;
              if (!s.relations.includes(link.relation as (typeof s.relations)[number])) continue;
              const target =
                s.direction === 'out'
                  ? link.source === id
                    ? link.target
                    : undefined
                  : s.direction === 'in'
                    ? link.target === id
                      ? link.source
                      : undefined
                    : link.source === id
                      ? link.target
                      : link.source;
              if (!target || seen.has(target) || !this.nodes.has(target)) continue;
              visitNode(target);
              const n = this.nodes.get(target)!;
              seen.add(target);
              out.add(target);
              if (!s.through || this.matches(n, s.through)) next.push(target);
              const { sourceMode: _mode, referenceData: _reference, ...edge } = link;
              const path = [...(paths.get(id) ?? []), edge];
              paths.set(target, path);
              evidence.set(target, [{ type: 'path', path }]);
            }
          frontier = next;
        }
      } else {
        out = sets.get(s.from)!;
        history = [];
        const taskIds = new Set<string>();
        for (const id of out)
          for (const taskId of this.tasksByNode.get(id) ?? []) {
            if (s.taskId && taskId !== s.taskId) continue;
            visit(`task:${taskId}`);
            taskIds.add(taskId);
          }
        const tasks = [...taskIds].map(id => this.tasks.get(id)!).sort((a, b) => a.order - b.order);
        for (const { task: t } of tasks) {
          guard();
          const refs = t.inputReferences;
          if (refs)
            refs.forEach((r, index) => {
              visit(`input:${t.id}:${index}`);
              history!.push({
                id: `${t.id}:${index}`,
                entity: 'historical_input',
                taskId: t.id,
                ...r,
                sourceDeleted: !this.nodes.has(r.sourceNodeId),
                resolved: !!(r.assetId || r.text),
                provenance: 'frozen_task_input',
              });
            });
          else
            history.push({
              id: `${t.id}:legacy`,
              entity: 'historical_input',
              taskId: t.id,
              assetIds: t.referenceAssetIds,
              resolved: false,
              provenance: 'legacy_unordered',
              note: '未保存输入角色/顺序，不能用当前连线重建',
            });
        }
      }
      sets.set(s.id, out);
      guard();
    }
    const ids = [...sets.get(q.result ?? steps.at(-1)!.id)!];
    const order = new Map(this.data.nodes.map((n, i) => [n.id, i]));
    const key = (id: string) =>
      q.sort === 'canvas' ? order.get(id)! : q.sort === 'id' ? id : (this.nodes.get(id)![q.sort] ?? '');
    ids.sort((a, b) => {
      const x = key(a),
        y = key(b);
      const c = x < y ? -1 : x > y ? 1 : a.localeCompare(b);
      return q.descending ? -c : c;
    });
    const aggregates: Record<string, number> = Object.create(null);
    const items =
      history ??
      ids.map(id => {
        const n = this.nodes.get(id)!,
          item: Record<string, unknown> = { id, entity: 'node' };
        for (const f of q.project) {
          if (f === 'geometry') item.geometry = { x: n.x, y: n.y, width: n.width, height: n.height };
          else if (f === 'matchEvidence') item.matchEvidence = evidence.get(id) ?? [];
          else if (f === 'text') {
            item.text = n.text?.slice(0, queryTextExcerptLength);
            if (n.text !== undefined) {
              item.textLength = n.text.length;
              item.textTruncated = n.text.length > queryTextExcerptLength;
            }
          } else item[f] = n[f];
        }
        if (q.groupBy) {
          const k = String(n[q.groupBy] ?? '(none)');
          aggregates[k] = (aggregates[k] ?? 0) + 1;
        }
        return item;
      });
    guard();
    return {
      items,
      ...(q.groupBy && !history ? { aggregates } : {}),
      indexedNodeCount: this.nodes.size,
      visitedNodes,
      visitedEdges,
    };
  }
}
