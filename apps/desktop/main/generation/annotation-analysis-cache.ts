import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { annotationPayloadSchema, annotationStatus } from '../../../../packages/shared/domain/node-annotation';
import type { Project } from '../../../../packages/shared/ipc/types';
import { atomicWrite } from '../canvas/storage';
const cachedSchema = annotationPayloadSchema.pick({
  category: true,
  tags: true,
  description: true,
  evidence: true,
  analysisVersion: true,
});
type Cached = z.infer<typeof cachedSchema>;
const fileSchema = z
  .object({ version: z.literal(1), projectId: z.string(), records: z.array(cachedSchema).max(2000) })
  .strict();
const hash = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const method = (a: Cached) => a.analysisVersion ?? 'observation-v1';
const key = (a: Cached) => hash([a.evidence, method(a)]);
/** Derived, project-scoped cache. It never submits inference or mutates project documents. */
export class AnnotationAnalysisCache {
  private projects = new Map<string, Map<string, Cached>>();

  private queue: Promise<void> = Promise.resolve();

  private cancelled = new Set<string>();

  private signatures = new Map<string, string>();

  lastError?: string;

  constructor(private root: string) {}

  private file(projectId: string) {
    if (!/^[a-zA-Z0-9_-]{1,160}$/.test(projectId)) throw new Error('Invalid cache project');
    return path.join(this.root, 'semantic-index', projectId + '.json');
  }

  private async load(projectId: string) {
    const existing = this.projects.get(projectId);
    if (existing) return existing;
    const map = new Map<string, Cached>();
    try {
      const bytes = await readFile(this.file(projectId));
      if (bytes.length > 16 * 1024 * 1024) throw new Error('cache budget exceeded');
      const saved = fileSchema.parse(JSON.parse(bytes.toString('utf8')));
      if (saved.projectId !== projectId) throw new Error('cache project mismatch');
      for (const a of saved.records) if (a.evidence.kind === 'image' || a.evidence.kind === 'video') map.set(key(a), a);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.lastError = '分析缓存未能恢复，将从已保存标注重建';
    }
    this.projects.set(projectId, map);
    while (this.projects.size > 4) this.projects.delete(this.projects.keys().next().value!);
    return map;
  }

  committed(project: Project) {
    // No work is scheduled for geometry/title/edge changes alone; identical saved analysis is a no-op.
    const observations = project.nodes
      .filter(
        n =>
          n.annotation?.author === 'agent' &&
          annotationStatus(n) === 'current' &&
          ['image', 'video'].includes(n.annotation.evidence.kind) &&
          !!n.annotation.description,
      )
      .map(n => {
        const a = n.annotation!;
        return cachedSchema.parse({
          category: a.category,
          tags: a.tags,
          description: a.description,
          evidence: a.evidence,
          analysisVersion: a.analysisVersion,
        });
      });
    if (!observations.length) return;
    const signature = hash(observations);
    if (this.signatures.get(project.id) === signature) return;
    this.signatures.set(project.id, signature);
    this.queue = this.queue
      .then(async () => {
        const records = await this.load(project.id);
        let changed = false;
        for (const observation of observations) {
          const k = key(observation);
          if (JSON.stringify(records.get(k)) !== JSON.stringify(observation)) {
            records.delete(k);
            records.set(k, observation);
            changed = true;
          }
        }
        while (records.size > 2000) {
          records.delete(records.keys().next().value!);
          changed = true;
        }
        if (changed) {
          const value = { version: 1, projectId: project.id, records: [...records.values()] };
          if (Buffer.byteLength(JSON.stringify(value)) > 16 * 1024 * 1024)
            throw new Error('analysis cache budget exceeded');
          await atomicWrite(this.file(project.id), value);
        }
      })
      .catch(() => {
        this.signatures.delete(project.id);
        this.lastError = '分析缓存未能持久保存；标注本身仍保存在项目中';
      });
  }

  async flush() {
    await this.queue;
  }

  cancel(projectId: string) {
    this.cancelled.add(projectId);
  }

  resume(projectId: string) {
    this.cancelled.delete(projectId);
  }

  async candidates(
    project: Project,
    options: { afterNodeId?: string; limit: number; analysisVersion: string; videoTimes?: number[] },
  ) {
    await this.flush();
    const records = await this.load(project.id),
      all = [];
    const active = new Set(
      project.tasks
        .filter(t => t.status === 'running' || t.status === 'queued')
        .flatMap(t => [t.nodeId, t.resultNodeId, ...(t.resultNodeIds ?? [])].filter(Boolean)),
    );
    const lookup = new Map(
      [...records.values()]
        .filter(a => a.evidence.kind === 'image' || a.evidence.kind === 'video')
        .map(a => [key(a), a]),
    );
    for (const node of project.nodes) {
      if (
        !node.assetId ||
        !['image', 'video'].includes(node.kind) ||
        !project.assets[node.assetId] ||
        node.annotation?.author === 'human' ||
        node.annotation?.usageStatus === 'disabled' ||
        active.has(node.id)
      )
        continue;
      const existing = node.annotation;
      if (
        existing &&
        annotationStatus(node) === 'current' &&
        existing.evidence.kind !== 'metadata' &&
        method(existing) === options.analysisVersion &&
        (existing.evidence.kind !== 'video' ||
          options.videoTimes === undefined ||
          JSON.stringify(existing.evidence.sampledTimes) === JSON.stringify(options.videoTimes))
      )
        continue;
      // Video cache reuse requires an exact explicit sample range. Unspecified ranges never silently reuse samples.
      const evidence =
        node.kind === 'image'
          ? { kind: 'image', assetId: node.assetId }
          : options.videoTimes
            ? { kind: 'video', assetId: node.assetId, sampledTimes: options.videoTimes }
            : undefined;
      const cached = evidence ? lookup.get(hash([evidence, options.analysisVersion])) : undefined;
      all.push({
        nodeId: node.id,
        assetId: node.assetId,
        kind: node.kind,
        title: node.title,
        state: cached ? 'cached' : 'needs_analysis',
        cached,
      });
    }
    const start = options.afterNodeId === undefined ? 0 : all.findIndex(n => n.nodeId === options.afterNodeId) + 1;
    if (options.afterNodeId !== undefined && start === 0) throw new Error('候选游标已失效，请重新读取');
    const page: typeof all = [];
    let size = 0;
    for (const item of all.slice(start, start + options.limit)) {
      const bytes = Buffer.byteLength(JSON.stringify(item));
      if (size + bytes > 24000) break;
      page.push(item);
      size += bytes;
    }
    return {
      projectId: project.id,
      revision: project.revision,
      paused: this.cancelled.has(project.id),
      totalCount: all.length,
      nodes: this.cancelled.has(project.id) ? [] : page,
      nextAfterNodeId:
        !this.cancelled.has(project.id) && start + page.length < all.length ? (page.at(-1)?.nodeId ?? null) : null,
      analysisVersion: options.analysisVersion,
      cacheWarning: this.lastError,
      paid: false,
      submitsInference: false,
    };
  }
}
