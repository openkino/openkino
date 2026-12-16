import { createHash, randomUUID } from 'node:crypto';
import { readFile, realpath, stat } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import {
  annotationIdentity,
  annotationPayloadSchema,
  annotationStatus,
} from '../../../../packages/shared/domain/node-annotation';
import type { CanvasNode, MediaAsset, Project } from '../../../../packages/shared/ipc/types';
import type { AnnotationAnalysisCache } from './annotation-analysis-cache';
import { atomicWrite, type ProjectStore } from '../canvas/storage';
import {
  analysisActivationSchema,
  type AnalysisActivation,
} from '../../../../packages/shared/media/annotation-analysis-control';
export {
  analysisActivationSchema,
  type AnalysisActivation,
} from '../../../../packages/shared/media/annotation-analysis-control';

export const analysisObservationSchema = annotationPayloadSchema
  .pick({ category: true, tags: true, description: true })
  .extend({
    description: z
      .string()
      .min(1)
      .max(4000)
      .refine(s => !s.includes('\0')),
  })
  .strict();
type Observation = z.infer<typeof analysisObservationSchema>;
export interface AnalysisProviderResult {
  observation: Observation;
  costUSD: number;
  inputTokens: number;
  outputTokens: number;
  actualModel: string;
  sampledTimes?: number[];
}
export type AnalysisUsage = Omit<AnalysisProviderResult, 'observation' | 'sampledTimes'>;
export class AnalysisProviderFailure extends Error {
  constructor(
    message: string,
    readonly usage: AnalysisUsage,
  ) {
    super(message);
  }
}
export interface AnalysisProviderRequest {
  asset: MediaAsset;
  model: string;
  maxCostUSD: number;
  videoTimes?: number[];
  signal: AbortSignal;
}
const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const analysisCacheVersion = (config: Pick<AnalysisActivation, 'provider' | 'model' | 'analysisVersion'>) =>
  digest([config.provider, config.model, config.analysisVersion]);
const entrySchema = z
  .object({
    key: z.string().regex(/^[a-f0-9]{64}$/),
    kind: z.enum(['image', 'video']),
    assetId: z.string(),
    model: z.string(),
    provider: z.string(),
    analysisVersion: z.string(),
    videoTimes: z.array(z.number()).optional(),
    runId: z.string(),
    state: z.enum(['pending', 'unknown', 'ready']),
    reservedUSD: z.number().finite().nonnegative(),
    result: z
      .object({
        observation: analysisObservationSchema,
        costUSD: z.number().finite().nonnegative(),
        inputTokens: z.number().int().nonnegative(),
        outputTokens: z.number().int().nonnegative(),
        actualModel: z.string().min(1).max(160),
        sampledTimes: z.array(z.number().finite().min(0).max(86400)).min(1).max(4).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
const usageSchema = entrySchema.shape.result.unwrap().omit({ observation: true, sampledTimes: true });
const durableEntrySchema = entrySchema.extend({ failureUsage: usageSchema.optional() });
type Entry = z.infer<typeof durableEntrySchema>;
const journalSchema = z
  .object({ version: z.literal(1), projectId: z.string(), entries: z.array(durableEntrySchema).max(2000) })
  .strict()
  .refine(
    j =>
      new Set(j.entries.map(e => e.key)).size === j.entries.length &&
      j.entries.every(
        e =>
          e.key ===
            digest([
              e.assetId,
              e.kind,
              e.model,
              e.provider,
              e.analysisVersion,
              e.kind === 'video' ? e.videoTimes : null,
            ]) &&
          (e.state !== 'ready' || !!e.result),
      ),
    '分析账本身份不匹配',
  );
type Run = {
  id: string;
  config: AnalysisActivation;
  controller: AbortController;
  submittedCalls: number;
  reservedUSD: number;
  reportedUSD: number;
  appliedNodes: number;
  state: 'enabled' | 'cancelled' | 'budget_exhausted' | 'error';
  error?: string;
};

/** Event-driven, opt-in executor. No timers, no provider replay, no activation on restart. */
export class AnnotationAnalysisExecutor {
  private run?: Run;

  private entries = new Map<string, Entry>();

  private loadedProject?: string;

  private pumping?: Promise<void>;

  private starting = false;

  private wakeRequested = false;

  private activationEpoch = 0;

  private unsubscribe: () => void;

  constructor(
    private store: ProjectStore,
    private cache: AnnotationAnalysisCache,
    private analyze: (request: AnalysisProviderRequest) => Promise<AnalysisProviderResult>,
    private priorityBusy: () => boolean = () => false,
  ) {
    this.unsubscribe = store.subscribeCommitted(p => {
      cache.committed(p);
      if (this.run?.config.projectId === p.id) this.wake();
    });
  }

  private file(projectId: string) {
    return path.join(this.store.root, 'annotation-analysis', projectId + '.json');
  }

  private async save(projectId: string) {
    const data = { version: 1, projectId, entries: [...this.entries.values()] };
    if (Buffer.byteLength(JSON.stringify(data)) > 16 * 1024 * 1024) throw new Error('分析记录超出预算');
    await atomicWrite(this.file(projectId), data);
  }

  private async load(projectId: string) {
    if (this.loadedProject === projectId) return;
    const entries = new Map<string, Entry>();
    try {
      const bytes = await readFile(this.file(projectId));
      if (bytes.length > 16 * 1024 * 1024) throw new Error('分析记录超出预算');
      const saved = journalSchema.parse(JSON.parse(bytes.toString()));
      if (saved.projectId !== projectId) throw new Error('分析项目不匹配');
      for (const entry of saved.entries)
        entries.set(entry.key, { ...entry, state: entry.state === 'pending' ? 'unknown' : entry.state });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
        throw new Error('分析记录不可恢复；为避免重复调用，未启动模型');
    }
    this.entries = entries;
    this.loadedProject = projectId;
    await this.save(projectId);
  }

  async enable(input: unknown, validate: () => void = () => {}) {
    validate();
    const config = analysisActivationSchema.parse(input);
    if (this.starting || this.run?.state === 'enabled' || this.pumping)
      throw new Error('已有分析任务，请先取消并等待结束');
    if (config.projectId !== this.store.currentId) throw new Error('画布已切换，未启动分析');
    const project = this.store.get(config.projectId);
    if (
      config.nodeIds &&
      (new Set(config.nodeIds).size !== config.nodeIds.length ||
        config.nodeIds.some(id => !project.nodes.some(n => n.id === id)))
    )
      throw new Error('分析范围包含重复或不存在的节点');
    const epoch = ++this.activationEpoch;
    this.starting = true;
    try {
      await this.load(config.projectId);
      validate();
      if (epoch !== this.activationEpoch) throw new Error('分析启用已取消');
      // Activation itself is not resumed from disk; every run needs an explicit caller scope/budget.
      const runId = randomUUID();
      await atomicWrite(path.join(this.store.root, 'annotation-analysis-runs', runId + '.json'), {
        version: 1,
        runId,
        config,
        startedAt: new Date().toISOString(),
        activationSource: 'explicit_enable_call',
        autoResume: false,
      });
      validate();
      if (epoch !== this.activationEpoch) throw new Error('分析启用已取消');
      if (config.projectId !== this.store.currentId) throw new Error('画布已切换，未启动分析');
      // Remain inactive through asynchronous cache durability/authorization checks.
      // A concurrent project commit must not wake the provider before admission ends.
      this.run = {
        id: runId,
        config,
        controller: new AbortController(),
        submittedCalls: 0,
        reservedUSD: 0,
        reportedUSD: 0,
        appliedNodes: 0,
        state: 'cancelled',
      };
      this.cache.committed(this.store.get(config.projectId));
      await this.cache.flush();
      try {
        validate();
      } catch (error) {
        this.cancel();
        throw error;
      }
      if (epoch !== this.activationEpoch) {
        this.run.controller.abort();
        return this.status();
      }
      this.run.state = 'enabled';
      this.wake();
      return this.status();
    } finally {
      this.starting = false;
    }
  }

  status() {
    const r = this.run;
    return r
      ? {
          runId: r.id,
          projectId: r.config.projectId,
          state: r.state,
          working: !!this.pumping,
          submittedCalls: r.submittedCalls,
          reservedUSD: r.reservedUSD,
          reportedUSD: r.reportedUSD,
          appliedNodes: r.appliedNodes,
          unknownRequests: [...this.entries.values()].filter(e => e.state === 'unknown' || e.state === 'pending')
            .length,
          error: r.error,
        }
      : undefined;
  }

  cancel() {
    this.activationEpoch++;
    if (this.run) {
      this.run.state = 'cancelled';
      this.run.controller.abort();
    }
    return this.status();
  }

  async idle() {
    while (this.pumping) await this.pumping;
    await this.cache.flush();
  }

  async dispose() {
    this.cancel();
    this.unsubscribe();
    await this.idle();
  }

  wake() {
    if (this.pumping) {
      this.wakeRequested = true;
      return;
    }
    if (this.run?.state !== 'enabled') return;
    const r = this.run;
    this.wakeRequested = false;
    this.pumping = this.pump(r)
      .catch(() => {
        r.state = 'error';
        r.error = '分析执行失败；保留原请求记录，未自动重试';
      })
      .finally(() => {
        this.pumping = undefined;
        if (this.wakeRequested) this.wake();
      });
  }

  private eligible(p: Project, n: CanvasNode, r: Run) {
    if (r.config.nodeIds && !r.config.nodeIds.includes(n.id)) return false;
    const pending = [n],
      seen = new Set<string>();
    while (pending.length) {
      const current = pending.pop()!;
      if (seen.has(current.id)) continue;
      seen.add(current.id);
      if (current.locked) return false;
      for (const id of [current.parentId, current.stackId]) {
        const owner = p.nodes.find(n => n.id === id);
        if (owner) pending.push(owner);
      }
    }
    return true;
  }

  private async candidates(p: Project, r: Run) {
    const result = [];
    let afterNodeId: string | undefined;
    do {
      const page = await this.cache.candidates(p, {
        limit: 50,
        afterNodeId,
        analysisVersion: analysisCacheVersion(r.config),
        videoTimes: r.config.videoTimes,
      });
      if (page.paused) return [];
      result.push(...page.nodes);
      afterNodeId = page.nextAfterNodeId ?? undefined;
    } while (afterNodeId);
    return result.filter(item => {
      const node = p.nodes.find(n => n.id === item.nodeId)!;
      if (!this.eligible(p, node, r)) return false;
      const entry = this.entries.get(
        digest([
          item.assetId,
          item.kind,
          r.config.model,
          r.config.provider,
          r.config.analysisVersion,
          item.kind === 'video' ? r.config.videoTimes : null,
        ]),
      );
      return !(
        entry?.state === 'ready' &&
        entry.result?.sampledTimes &&
        node.annotation?.analysisVersion === analysisCacheVersion(r.config) &&
        annotationStatus(node) === 'current' &&
        node.annotation.evidence.kind === 'video' &&
        JSON.stringify(node.annotation.evidence.sampledTimes) === JSON.stringify(entry.result.sampledTimes)
      );
    });
  }

  private async apply(p: Project, ids: string[], observation: Observation, r: Run, sampledTimes?: number[]) {
    for (let offset = 0; offset < ids.length; offset += 50) {
      if (r.state !== 'enabled' || r.controller.signal.aborted) return;
      const current = this.store.get(p.id),
        commands = [];
      if (this.priorityBusy() || current.tasks.some(t => t.status === 'queued' || t.status === 'running')) return;
      for (const id of ids.slice(offset, offset + 50)) {
        const before = p.nodes.find(n => n.id === id),
          node = current.nodes.find(n => n.id === id);
        if (
          !before ||
          !node ||
          JSON.stringify(annotationIdentity(before, p.nodes)) !==
            JSON.stringify(annotationIdentity(node, current.nodes)) ||
          !this.eligible(current, node, r) ||
          node.annotation?.author === 'human'
        )
          continue;
        const evidence =
          node.kind === 'image'
            ? { kind: 'image' as const, assetId: node.assetId! }
            : { kind: 'video' as const, assetId: node.assetId!, sampledTimes: sampledTimes ?? r.config.videoTimes! };
        const annotation = annotationPayloadSchema.parse({
          ...observation,
          evidence,
          analysisVersion: analysisCacheVersion(r.config),
          purpose: node.annotation?.purpose,
          usageStatus: node.annotation?.usageStatus ?? 'candidate',
        });
        commands.push({
          type: 'set_node_annotation' as const,
          nodeId: id,
          actor: 'agent' as const,
          expected: annotationIdentity(node, current.nodes),
          annotation: {
            ...annotation,
            schemaVersion: 1 as const,
            author: 'agent' as const,
            updatedAt: new Date().toISOString(),
          },
        });
      }
      if (commands.length) {
        await this.store.dispatch({ type: 'batch', commands }, p.id, undefined, false, () => {
          if (r.state !== 'enabled' || r.controller.signal.aborted) throw new Error('分析已取消');
        });
        r.appliedNodes += commands.length;
      }
    }
  }

  private async pump(r: Run) {
    while (r.state === 'enabled' && !r.controller.signal.aborted) {
      const p = this.store.get(r.config.projectId);
      if (this.priorityBusy() || p.tasks.some(t => t.status === 'queued' || t.status === 'running')) return;
      const candidates = await this.candidates(p, r);
      if (r.state !== 'enabled') return;
      const item = candidates.find(c => {
        const key = digest([
          c.assetId,
          c.kind,
          r.config.model,
          r.config.provider,
          r.config.analysisVersion,
          c.kind === 'video' ? r.config.videoTimes : null,
        ]);
        return (
          (c.kind !== 'video' || !!r.config.videoTimes) &&
          (!this.entries.has(key) || this.entries.get(key)!.state === 'ready' || !!c.cached)
        );
      });
      if (!item) return;
      const key = digest([
        item.assetId,
        item.kind,
        r.config.model,
        r.config.provider,
        r.config.analysisVersion,
        item.kind === 'video' ? r.config.videoTimes : null,
      ]);
      const members = candidates.filter(c => c.assetId === item.assetId && c.kind === item.kind).map(c => c.nodeId);
      const existing = this.entries.get(key),
        cached = item.cached;
      if (cached || existing?.state === 'ready') {
        const source = cached ?? existing!.result!.observation;
        await this.apply(
          p,
          members,
          analysisObservationSchema.parse({
            category: source.category,
            tags: source.tags,
            description: source.description,
          }),
          r,
          cached?.evidence.kind === 'video' ? cached.evidence.sampledTimes : existing?.result?.sampledTimes,
        );
        continue;
      }
      if (r.submittedCalls >= r.config.maxCalls || r.reservedUSD + r.config.perCallUSD > r.config.maxCostUSD + 1e-9) {
        r.state = 'budget_exhausted';
        return;
      }
      if (this.entries.size >= 2000) throw new Error('分析记录已满；未清理未知请求');
      const asset = p.assets[item.assetId],
        root = await realpath(this.store.assetDirectory),
        file = await realpath(asset.path),
        relative = path.relative(root, file);
      if (path.isAbsolute(relative) || relative.startsWith('..') || (await stat(file)).size > 80 * 1024 * 1024)
        throw new Error('素材不是有效的持久资产');
      if (item.kind === 'video' && r.config.videoTimes!.some(t => asset.duration === undefined || t >= asset.duration))
        throw new Error('视频取样点超出范围');
      if (r.state !== 'enabled' || r.controller.signal.aborted) return;
      const entry: Entry = {
        key,
        kind: item.kind === 'video' ? 'video' : 'image',
        assetId: asset.id,
        model: r.config.model,
        provider: r.config.provider,
        analysisVersion: r.config.analysisVersion,
        videoTimes: item.kind === 'video' ? r.config.videoTimes : undefined,
        runId: r.id,
        state: 'pending',
        reservedUSD: r.config.perCallUSD,
      };
      this.entries.set(key, entry);
      await this.save(p.id);
      r.submittedCalls++;
      r.reservedUSD += r.config.perCallUSD;
      try {
        if (r.state !== 'enabled' || r.controller.signal.aborted) {
          entry.state = 'unknown';
          await this.save(p.id);
          return;
        }
        const raw = await this.analyze({
          asset,
          model: r.config.model,
          maxCostUSD: r.config.perCallUSD,
          videoTimes: entry.videoTimes,
          signal: r.controller.signal,
        });
        const result = entrySchema.shape.result.unwrap().parse(raw);
        entry.result = result;
        entry.state = 'ready';
        r.reportedUSD += result.costUSD;
        r.reservedUSD += result.costUSD - r.config.perCallUSD;
        await this.save(p.id);
        if (r.reservedUSD > r.config.maxCostUSD) {
          r.state = 'budget_exhausted';
          return;
        }
        await this.apply(p, members, result.observation, r, result.sampledTimes);
      } catch (error) {
        if (error instanceof AnalysisProviderFailure) {
          entry.failureUsage = usageSchema.parse(error.usage);
          r.reportedUSD += entry.failureUsage.costUSD;
          r.reservedUSD += entry.failureUsage.costUSD - r.config.perCallUSD;
        }
        if (entry.state === 'pending') entry.state = 'unknown';
        await this.save(p.id);
        if (r.state === 'enabled') {
          r.state = r.reservedUSD > r.config.maxCostUSD ? 'budget_exhausted' : 'error';
          r.error = '本次分析未完成；已保留请求，不会自动重提';
        }
        return;
      }
    }
  }
}
