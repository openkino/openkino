import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { atomicWrite } from './storage';
import {
  annotationSaveSourceSchema,
  annotationSaveCommitSchema,
  annotationSaveStatusSchema,
  type AnnotationSaveSource,
  type AnnotationSaveCommit,
  type AnnotationSaveStatus,
  type AnnotationSaveInfo,
  type AnnotationSaveResult,
} from '../../../../packages/shared/media/image-annotation-save';
interface Host {
  prepare(source: AnnotationSaveSource): Promise<AnnotationSaveInfo> | AnnotationSaveInfo;
  commit(request: AnnotationSaveCommit, signal: AbortSignal): Promise<AnnotationSaveResult>;
  status(request: AnnotationSaveStatus): Promise<AnnotationSaveResult>;
}
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const journalSchema = annotationSaveStatusSchema
  .extend({
    schemaVersion: z.literal(1),
    fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    acknowledged: z.boolean(),
    failedMessage: z.string().max(1200).optional(),
  })
  .strict();
type Journal = z.infer<typeof journalSchema>;
/** Durable admission, never a restart queue. Per-operation fingerprints survive
 * later saves; a separate node pointer identifies the save awaiting UI review. */
export class ImageAnnotationSaves {
  private queues = new Map<string, Promise<unknown>>();

  private active = new Map<string, string>();

  private intents = new Map<
    string,
    { fingerprint: string; controller: AbortController; promise: Promise<AnnotationSaveResult> }
  >();

  constructor(
    private root: string,
    private host: Host,
    private write: typeof atomicWrite = atomicWrite,
  ) {}

  private key(request: { projectId: string; nodeId: string }) {
    return hash([request.projectId, request.nodeId]);
  }

  private operationKey(request: AnnotationSaveStatus) {
    return hash([request.projectId, request.nodeId, request.operationId]);
  }

  private file(key: string) {
    return path.join(this.root, key + '.json');
  }

  private operationFile(request: AnnotationSaveStatus) {
    return path.join(this.root, 'operations', this.operationKey(request) + '.json');
  }

  private async load(file: string) {
    try {
      const stat = await fs.lstat(file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 8192) throw Error('标注保存记录无效；原记录已保留');
      return journalSchema.parse(JSON.parse(await fs.readFile(file, 'utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
  }

  private async durable(file: string, record: Journal) {
    const result = await this.write(file, record);
    if (result.durabilityWarning) throw Error(result.durabilityWarning);
  }

  private serialize<T>(key: string, work: () => Promise<T>) {
    const previous = this.queues.get(key) ?? Promise.resolve(),
      result = previous.catch(() => {}).then(work);
    this.queues.set(key, result);
    void result
      .finally(() => {
        if (this.queues.get(key) === result) this.queues.delete(key);
      })
      .catch(() => {});
    return result;
  }

  async prepare(input: unknown): Promise<AnnotationSaveInfo> {
    const request = annotationSaveSourceSchema.parse(input),
      info = await this.host.prepare(request),
      key = this.key(request);
    return this.serialize(key, async () => {
      const record = await this.load(this.file(key));
      return record && !record.acknowledged
        ? {
            ...info,
            pendingSave: {
              projectId: record.projectId,
              nodeId: record.nodeId,
              operationId: record.operationId,
              result: await this.inspect(record),
            },
          }
        : info;
    });
  }

  async read(input: { projectId: string; nodeId: string }) {
    const request = annotationSaveStatusSchema.omit({ operationId: true }).parse(input),
      key = this.key(request);
    return this.serialize(key, async () => {
      const record = await this.load(this.file(key));
      return {
        projectId: request.projectId,
        nodeId: request.nodeId,
        pendingSave:
          record && !record.acknowledged
            ? { operationId: record.operationId, result: await this.inspect(record) }
            : null,
      };
    });
  }

  private async inspect(request: AnnotationSaveStatus): Promise<AnnotationSaveResult> {
    if (this.intents.has(this.operationKey(request)))
      return { state: 'pending', message: '正在处理或清理标注保存；请等待原操作结束' };
    const record = await this.load(this.operationFile(request));
    if (record?.failedMessage !== undefined) return { state: 'failed', message: record.failedMessage };
    return this.host.status({ projectId: request.projectId, nodeId: request.nodeId, operationId: request.operationId });
  }

  async status(input: unknown) {
    return this.inspect(annotationSaveStatusSchema.parse(input));
  }

  commit(input: unknown, lifetime: AbortSignal): Promise<AnnotationSaveResult> {
    const request = annotationSaveCommitSchema.parse(input),
      key = this.key(request),
      operationKey = this.operationKey(request),
      fingerprint = hash(request);
    const existingIntent = this.intents.get(operationKey);
    if (existingIntent) {
      if (existingIntent.fingerprint !== fingerprint) return Promise.reject(Error('同一标注保存操作的参数已变化'));
      return existingIntent.promise;
    }
    // Install cancellation synchronously, before the first load, validation or
    // durable write. A cancel during admission cannot be dropped.
    const controller = new AbortController(),
      signal = AbortSignal.any([lifetime, controller.signal]);
    let fresh = false,
      record: Journal = {
        schemaVersion: 1,
        projectId: request.projectId,
        nodeId: request.nodeId,
        operationId: request.operationId,
        fingerprint,
        acknowledged: false,
      };
    const persistFailure = async (message: string): Promise<AnnotationSaveResult> => {
      record = { ...record, failedMessage: message.slice(0, 1200) };
      await this.durable(this.operationFile(record), record);
      const latest = await this.load(this.file(key));
      if (latest?.operationId === record.operationId) await this.durable(this.file(key), record);
      return { state: 'failed' as const, message: record.failedMessage };
    };
    const promise = this.serialize<{ promise: Promise<AnnotationSaveResult> }>(key, async () => {
      const priorOperation = await this.load(this.operationFile(request));
      if (priorOperation) {
        if (priorOperation.fingerprint !== fingerprint) throw Error('同一标注保存操作的参数已变化');
        // This branch only observes an old admitted ID, never starts media.
        return {
          promise: Promise.resolve(
            priorOperation.failedMessage !== undefined
              ? { state: 'failed' as const, message: priorOperation.failedMessage }
              : await this.host.status({
                  projectId: request.projectId,
                  nodeId: request.nodeId,
                  operationId: request.operationId,
                }),
          ),
        };
      }
      const previous = await this.load(this.file(key));
      if (previous?.operationId === request.operationId) {
        if (previous.fingerprint !== fingerprint) throw Error('同一标注保存操作的参数已变化');
        // A legacy node pointer is already historical admission evidence. It
        // cannot be reclassified as fresh merely because the new index is absent.
        return {
          promise: this.host.status({
            projectId: request.projectId,
            nodeId: request.nodeId,
            operationId: request.operationId,
          }),
        };
      }
      const oldReceipt = await this.host.status({
        projectId: request.projectId,
        nodeId: request.nodeId,
        operationId: request.operationId,
      });
      if (oldReceipt.state !== 'not_found') {
        fresh = false;
        return {
          promise: Promise.resolve({
            state: 'uncertain' as const,
            message: '该操作已有回执但缺少参数记录，不能验证本次参数；请查询原操作，没有重新提交',
          }),
        };
      }
      // Only a confirmed absence of the historical shared receipt establishes
      // that this ID has never entered the media host. Cancellation or an
      // unreadable old receipt is not evidence of historical non-submission.
      fresh = true;
      signal.throwIfAborted();
      if (this.active.has(key) || (previous && !previous.acknowledged))
        throw Error('请先核对并处理上一次标注保存；没有创建新操作');
      const info = await this.host.prepare({
        projectId: request.projectId,
        nodeId: request.nodeId,
        assetId: request.assetId,
      });
      if (info.expectedVersion !== request.expectedVersion) throw Error('图片来源版本已变化，请重新打开标注编辑器');
      signal.throwIfAborted();
      await this.durable(this.operationFile(request), record);
      await this.durable(this.file(key), record);
      signal.throwIfAborted();
      this.active.set(key, request.operationId);
      const work = Promise.resolve()
        .then(async () => {
          if (signal.aborted) return persistFailure('已取消标注保存，未提交图片；草稿保留');
          try {
            const result = await this.host.commit(request, signal);
            return result.state === 'failed'
              ? await persistFailure(result.message ?? '标注保存未提交；草稿保留')
              : result;
          } catch (error) {
            return { state: 'uncertain' as const, message: String(error) };
          }
        })
        .finally(() => {
          if (this.active.get(key) === request.operationId) this.active.delete(key);
        });
      return { promise: work };
    })
      .then(admitted => admitted.promise)
      .catch(async error => {
        if (!fresh) throw error;
        // This catch is admission-only: host exceptions are handled above as
        // uncertain. A known non-submission gets a durable failed witness.
        try {
          return await persistFailure(String(error));
        } catch (writeError) {
          return { state: 'uncertain' as const, message: `${String(error)}；保存记录未确认：${String(writeError)}` };
        }
      })
      .finally(() => {
        if (this.intents.get(operationKey)?.controller === controller) this.intents.delete(operationKey);
      });
    this.intents.set(operationKey, { fingerprint, controller, promise });
    return promise;
  }

  cancel(input: unknown) {
    const request = annotationSaveStatusSchema.parse(input),
      intent = this.intents.get(this.operationKey(request));
    if (!intent) return { cancelled: false };
    intent.controller.abort();
    return { cancelled: true };
  }

  async acknowledge(input: unknown, validate: () => void = () => {}) {
    const request = annotationSaveStatusSchema.parse(input),
      key = this.key(request);
    return this.serialize(key, async () => {
      validate();
      const result = await this.inspect(request);
      if (result.state !== 'completed' && result.state !== 'failed')
        throw Error('原标注保存状态尚未确定，不能开始新的保存');
      const record = await this.load(this.file(key));
      validate();
      if (record?.operationId === request.operationId)
        await this.durable(this.file(key), { ...record, acknowledged: true });
      else if (!(await this.load(this.operationFile(request)))) throw Error('标注保存记录已变化，请重新核对');
      return { acknowledged: true as const };
    });
  }

  async dispose() {
    const jobs = [...this.intents.values()];
    for (const job of jobs) job.controller.abort();
    await Promise.allSettled(jobs.map(job => job.promise));
  }
}
