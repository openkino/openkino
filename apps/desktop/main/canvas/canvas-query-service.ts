import { Worker } from 'node:worker_threads';
import { canvasNodeLink } from '../../../../packages/shared/domain/canvas-link';
import { randomUUID, createHash } from 'node:crypto';
import path from 'node:path';
import { existsSync } from 'node:fs';
import {
  CanvasQueryError,
  parseCanvasQuery,
  queryData,
  type CanvasQuery,
} from '../../../../packages/shared/domain/canvas-query';
import type { QueryEvaluation } from '../../../../packages/shared/domain/canvas-query-engine';
import type { Project } from '../../../../packages/shared/ipc/types';
interface Snapshot {
  owner: string;
  projectId: string;
  revision: number;
  query: CanvasQuery;
  result: QueryEvaluation;
  bytes: number;
  expires: number;
  cursors: Map<string, number>;
  offsetCursors: Map<number, string>;
}
export class CanvasQueryService {
  nativeText?: (project: Project) => Record<string, string>;

  nativeSamples?: (project: Project) => Record<string, { assetId: string; seconds: number; text: string }[]>;

  invalidate(projectId: string) {
    this.synced.delete(projectId);
  }

  private worker?: Worker;

  private synced = new Map<string, number>();

  private pending = new Map<string, { resolve: (result: QueryEvaluation) => void; reject: (error: Error) => void }>();

  private snapshots = new Map<string, Snapshot>();

  private closed = false;

  constructor(
    private workerFile = (() => {
      const adjacent = path.join(
        typeof __dirname === 'string' ? __dirname : path.resolve('dist-electron'),
        'canvas-query-worker.cjs',
      );
      return existsSync(adjacent) ? adjacent : path.resolve('dist-electron/canvas-query-worker.cjs');
    })(),
  ) {}

  committed(project: Project) {
    if (this.synced.has(project.id)) this.sync(project);
  }

  isSynced(project: Pick<Project, 'id' | 'revision'>) {
    return this.synced.get(project.id) === project.revision;
  }

  private start() {
    if (this.closed) throw new CanvasQueryError('BINDING_REVOKED', '查询服务已关闭');
    if (this.worker) return this.worker;
    const worker = (this.worker = new Worker(this.workerFile));
    worker.unref();
    worker.on('message', ({ id, result, error }) => {
      const p = this.pending.get(id);
      if (!p) return;
      this.pending.delete(id);
      if (!this.pending.size) worker.unref();
      if (error) p.reject(new CanvasQueryError(error.code, error.message));
      else p.resolve(result);
    });
    worker.on('error', () => {
      if (this.worker === worker) this.reset(new CanvasQueryError('INDEX_NOT_READY', '查询工作线程不可用，请重新查询'));
    });
    worker.on('exit', code => {
      if (this.worker === worker) this.reset(new CanvasQueryError('INDEX_NOT_READY', `查询工作线程退出（${code}）`));
    });
    return worker;
  }

  private reset(error: Error) {
    const worker = this.worker;
    this.worker = undefined;
    this.synced.clear();
    for (const p of this.pending.values()) p.reject(error);
    this.pending.clear();
    void worker?.terminate();
  }

  sync(project: Project) {
    if (this.synced.get(project.id) === project.revision) return;
    const worker = this.start();
    const data = queryData(project),
      text = this.nativeText?.(project);
    if (text) for (const node of data.nodes) node.ocrText = text[node.id];
    const samples = this.nativeSamples?.(project);
    if (samples) for (const node of data.nodes) node.ocrSamples = samples[node.id];
    worker.postMessage({ type: 'sync', data });
    this.synced.set(project.id, project.revision);
    // Match worker project eviction to ensure a revisit resynchronizes.
    while (this.synced.size > 4) this.synced.delete(this.synced.keys().next().value!);
  }

  release(owner: string) {
    for (const [id, s] of this.snapshots) if (s.owner === owner) this.snapshots.delete(id);
  }

  selection(owner: string, project: Project, resultSetId: string) {
    const s = this.snapshot(owner, project.id, resultSetId);
    if (s.revision !== project.revision)
      throw new CanvasQueryError('SNAPSHOT_EXPIRED', '查询后画布已变化，请 refresh_context 后重新预览');
    if (!s.result.items.length || s.result.items.length > 200)
      throw new CanvasQueryError('BUDGET_EXCEEDED', '操作范围须为 1–200 个节点；请缩小查询，不能只处理第一页');
    if (
      s.result.items.some(
        n => n.entity === 'historical_input' || typeof n.id !== 'string' || !project.nodes.some(p => p.id === n.id),
      )
    )
      throw new CanvasQueryError('INVALID_QUERY', '只有当前节点结果集可用于编辑预览');
    return s.result.items.map(n => String(n.id));
  }

  dispose() {
    this.closed = true;
    this.snapshots.clear();
    this.reset(new CanvasQueryError('BINDING_REVOKED', '查询服务已关闭'));
  }

  private snapshot(owner: string, projectId: string, id: string) {
    const s = this.snapshots.get(id);
    if (!s || s.expires < Date.now() || s.owner !== owner || s.projectId !== projectId)
      throw new CanvasQueryError('SNAPSHOT_EXPIRED', '结果集已过期或不属于当前绑定，请重新查询');
    this.snapshots.delete(id);
    this.snapshots.set(id, s);
    return s;
  }

  private page(id: string, s: Snapshot, offset: number, pageSize: number) {
    const items: Record<string, unknown>[] = [];
    let bytes = 0;
    for (const source of s.result.items.slice(offset, offset + pageSize)) {
      const item =
        source.entity !== 'historical_input' && typeof source.id === 'string'
          ? { ...source, deepLink: canvasNodeLink(s.projectId, source.id) }
          : source;
      const size = Buffer.byteLength(JSON.stringify(item));
      if (size > 28000) throw new CanvasQueryError('BUDGET_EXCEEDED', '单项过大，请减少投影字段');
      if (bytes + size > 28000) break;
      items.push(item);
      bytes += size;
    }
    const next = offset + items.length;
    let nextCursor: string | null = null;
    if (next < s.result.items.length) {
      nextCursor = s.offsetCursors.get(next) ?? randomUUID();
      s.cursors.set(nextCursor, next);
      s.offsetCursors.set(next, nextCursor);
    }
    const aggregates = s.result.aggregates;
    const referenceOnlySteps = (s.query.steps ?? [])
      .filter(step => step.op === 'traverse' && step.relations.length === 1 && step.relations[0] === 'reference')
      .map(step => step.id);
    const response = {
      projectId: s.projectId,
      snapshotRevision: s.revision,
      indexedRevision: s.revision,
      resultSetId: id,
      complete: true,
      totalCount: s.result.items.length,
      returnedCount: items.length,
      pageComplete: next >= s.result.items.length,
      truncated: next < s.result.items.length,
      truncationReason: next < s.result.items.length ? 'PAGE_LIMIT' : null,
      nextCursor,
      items,
      aggregates,
      ...(referenceOnlySteps.length
        ? {
            relationScope: {
              stepIds: referenceOnlySteps,
              roles: ['reference'],
              excludedInputRoles: ['first-frame', 'last-frame'],
              note: '这些步骤只查字面 reference 边，排除了首帧/末帧输入。若用户要全部输入参考或共同输入参考，应在相同种子范围内使用默认三种输入关系；若用户明确只查 reference 边，保持当前条件。complete 表示所给条件的精确集合，不代表条件已覆盖用户意图。',
            },
          }
        : {}),
      ...(s.result.items.length === 0
        ? {
            note: '精确查询已完成，当前快照按所给条件没有匹配。索引已覆盖节点；visitedNodes=0 表示无需扫描，不表示未搜索。无需逐页重复核验同一查询。若用户要求选中查询结果，请 canvas_view action=select,nodeIds=[] 清空选区；空集合无需 focus。',
          }
        : {}),
      stats: {
        indexedNodeCount: s.result.indexedNodeCount,
        visitedNodes: s.result.visitedNodes,
        visitedEdges: s.result.visitedEdges,
      },
    };
    if (Buffer.byteLength(JSON.stringify(response)) > 32768)
      throw new CanvasQueryError('BUDGET_EXCEEDED', '聚合响应过大，请缩小分组范围');
    return response;
  }

  async query(owner: string, project: Project | Pick<Project, 'id' | 'revision'>, input: unknown, signal: AbortSignal) {
    signal.throwIfAborted();
    const q = parseCanvasQuery(input);
    if (q.resultSetId) {
      // SDK Zod handlers insert schema defaults before invoking us. Treat only
      // those exact defaults as omitted; explicit query/projection changes still fail.
      const defaults: Record<string, unknown> = {
        project: ['title', 'kind', 'parentId', 'assetId', 'matchEvidence'],
        sort: 'canvas',
        descending: false,
      };
      if (
        Object.entries(input as Record<string, unknown>).some(
          ([k, v]) =>
            !['resultSetId', 'cursor', 'pageSize'].includes(k) &&
            v !== undefined &&
            (!(k in defaults) || JSON.stringify(v) !== JSON.stringify(defaults[k])),
        )
      )
        throw new CanvasQueryError('INVALID_QUERY', '翻页只接受 resultSetId、cursor、pageSize 及 SDK 自动插入的默认值');
      if (q.steps || q.query !== undefined || q.fields || q.where || q.result || q.groupBy || q.budget)
        throw new CanvasQueryError('INVALID_QUERY', '翻页不能替换原查询');
      const s = this.snapshot(owner, project.id, q.resultSetId);
      const offset = q.cursor ? s.cursors.get(q.cursor) : 0;
      if (offset === undefined) throw new CanvasQueryError('SNAPSHOT_EXPIRED', 'cursor 不属于当前结果集');
      return this.page(q.resultSetId, s, offset, q.pageSize);
    }
    if ('nodes' in project) this.sync(project);
    else if (!this.isSynced(project)) throw new CanvasQueryError('INDEX_NOT_READY', '索引需要重新同步');
    this.synced.delete(project.id);
    this.synced.set(project.id, project.revision);
    const worker = this.start(),
      requestId = randomUUID();
    worker.ref();
    const result = await new Promise<QueryEvaluation>((resolve, reject) => {
      const abort = () => this.reset(new CanvasQueryError('BINDING_REVOKED', '查询已取消；请重新查询'));
      const timer = setTimeout(
        () => this.reset(new CanvasQueryError('BUDGET_EXCEEDED', '工作线程准备或计算超时')),
        10000,
      );
      const done = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
      };
      this.pending.set(requestId, {
        resolve: r => {
          done();
          resolve(r);
        },
        reject: e => {
          done();
          reject(e);
        },
      });
      signal.addEventListener('abort', abort, { once: true });
      worker.postMessage({ id: requestId, projectId: project.id, revision: project.revision, query: q });
      if (signal.aborted) abort();
    });
    signal.throwIfAborted();
    const bytes = Buffer.byteLength(JSON.stringify(result));
    if (bytes > 64 * 1024 * 1024) throw new CanvasQueryError('BUDGET_EXCEEDED', '结果集过大，请缩小范围');
    for (const [id, s] of this.snapshots) if (s.expires < Date.now()) this.snapshots.delete(id);
    const owned = [...this.snapshots].filter(([, s]) => s.owner === owner);
    while (owned.length >= 8) this.snapshots.delete(owned.shift()![0]);
    let usage = [...this.snapshots.values()].reduce((sum, s) => sum + s.bytes, 0);
    while (usage + bytes > 128 * 1024 * 1024 && this.snapshots.size) {
      const [id, s] = this.snapshots.entries().next().value!;
      usage -= s.bytes;
      this.snapshots.delete(id);
    }
    const id = randomUUID(),
      s: Snapshot = {
        owner,
        projectId: project.id,
        revision: project.revision,
        query: q,
        result,
        bytes,
        expires: Date.now() + 600000,
        cursors: new Map(),
        offsetCursors: new Map(),
      };
    this.snapshots.set(id, s);
    return this.page(id, s, 0, q.pageSize);
  }

  async refresh(
    owner: string,
    project: Project | Pick<Project, 'id' | 'revision'>,
    input: { resultSetId: string; pageSize: number },
    signal: AbortSignal,
  ) {
    const old = this.snapshot(owner, project.id, input.resultSetId);
    const page = await this.query(owner, project, { ...old.query, pageSize: input.pageSize }, signal);
    const next = this.snapshot(owner, project.id, page.resultSetId);
    const digest = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex');
    const a = new Map(old.result.items.map(x => [String(x.id), old.result.fingerprints?.[String(x.id)] ?? digest(x)])),
      b = new Map(next.result.items.map(x => [String(x.id), next.result.fingerprints?.[String(x.id)] ?? digest(x)]));
    const diff = {
      added: [...b.keys()].filter(id => !a.has(id)),
      removed: [...a.keys()].filter(id => !b.has(id)),
      updated: [...b.keys()].filter(id => a.has(id) && a.get(id) !== b.get(id)),
    };
    const changed = Object.values(diff).reduce((n, ids) => n + ids.length, 0);
    // Explicitly bounded diff; exact fresh membership is available through page cursors.
    return {
      ...page,
      previousRevision: old.revision,
      refreshMethod: 'recompute_and_diff',
      diffComplete: changed <= 100,
      changeCounts: { added: diff.added.length, removed: diff.removed.length, updated: diff.updated.length },
      changes: Object.fromEntries(Object.entries(diff).map(([k, ids]) => [k, ids.slice(0, 100)])),
    };
  }
}
