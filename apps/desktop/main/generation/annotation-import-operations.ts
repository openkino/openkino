import { createHash } from 'node:crypto';
import { mkdir, open, readFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { applyCommand, DomainError } from '../../../../packages/shared/domain/domain';
import type {
  AnnotationImportCommand,
  AnnotationImportReceipt,
  AnnotationImportRequest,
} from '../../../../packages/shared/media/annotation-import-operation';
import { type ProjectStore, atomicWrite } from '../canvas/storage';
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/);
const nodeId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/);
const lookup = z.object({ projectId: id, operationId: id }).strict();
const request = lookup
  .extend({
    commands: z
      .array(
        z.custom<AnnotationImportCommand>(c => {
          if (!c || typeof c !== 'object') return false;
          const value = c as Record<string, unknown>;
          return value.type === 'set_node_annotation' && value.actor === 'agent' && value.annotation !== null;
        }),
      )
      .min(1)
      .max(50),
  })
  .strict();
const hash = (value: unknown) =>
  createHash('sha256')
    .update(JSON.stringify(value) ?? 'null')
    .digest('hex');
interface Stored {
  version: 1;
  signature: string;
  receipt: AnnotationImportReceipt;
  annotations: { nodeId: string; hash: string }[];
}
const storedSchema = z
  .object({
    version: z.literal(1),
    signature: z.string().regex(/^[a-f0-9]{64}$/),
    receipt: lookup
      .extend({
        state: z.enum(['pending', 'completed', 'uncertain', 'failed']),
        nodeIds: z.array(nodeId).min(1).max(50),
        revision: z.number().int().nonnegative().optional(),
        recovered: z.boolean().optional(),
        message: z.string().max(4000).optional(),
      })
      .strict(),
    annotations: z
      .array(z.object({ nodeId, hash: z.string().regex(/^[a-f0-9]{64}$/) }).strict())
      .min(1)
      .max(50),
  })
  .strict();
/** Separate durable journal. Unknown writes are inspected, never automatically resubmitted. */
export class AnnotationImportOperations {
  private running = new Map<string, Promise<AnnotationImportReceipt>>();

  constructor(private store: ProjectStore) {}

  private file(projectId: string, operationId: string) {
    return path.join(this.store.root, 'annotation-imports', projectId, operationId + '.json');
  }

  private scope(projectId: string) {
    if (this.store.currentId !== projectId) throw new Error('画布已切换，导入回执只允许在原项目查询或提交');
  }

  private async read(projectId: string, operationId: string): Promise<Stored | undefined> {
    try {
      const bytes = await readFile(this.file(projectId, operationId));
      if (bytes.length > 256 * 1024) throw new Error('回执超出预算');
      const saved = storedSchema.parse(JSON.parse(bytes.toString()));
      if (
        saved.version !== 1 ||
        saved.receipt.projectId !== projectId ||
        saved.receipt.operationId !== operationId ||
        !Array.isArray(saved.annotations)
      )
        throw new Error('回执无效');
      return saved;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw new Error('导入回执无法读取，请保留原操作 ID 核对，禁止重新提交');
    }
  }

  async get(input: unknown): Promise<AnnotationImportReceipt> {
    const { projectId, operationId } = lookup.parse(input);
    this.scope(projectId);
    if (this.running.has(this.file(projectId, operationId)))
      return { projectId, operationId, state: 'pending', nodeIds: [] };
    const saved = await this.read(projectId, operationId);
    this.scope(projectId);
    if (!saved) return { projectId, operationId, state: 'not_found', nodeIds: [] };
    if (saved.receipt.state !== 'pending') return saved.receipt;
    const p = this.store.get(projectId);
    // A crash between project commit and receipt commit is recoverable only from exact saved annotations.
    const matches =
      saved.annotations.length > 0 &&
      saved.annotations.every(
        expected => hash(p.nodes.find(n => n.id === expected.nodeId)?.annotation) === expected.hash,
      );
    const receipt: AnnotationImportReceipt = {
      ...saved.receipt,
      state: matches ? 'completed' : 'uncertain',
      recovered: matches,
      revision: matches ? p.revision : undefined,
      message: matches ? '已从项目持久标注核对提交结果' : '中断批次无法确认；未重新提交，请核对原项目',
    };
    await atomicWrite(this.file(projectId, operationId), { ...saved, receipt });
    return receipt;
  }

  async execute(input: unknown): Promise<AnnotationImportReceipt> {
    const parsed = request.parse(input);
    this.scope(parsed.projectId);
    if (Buffer.byteLength(JSON.stringify(parsed)) > 256 * 1024) throw new Error('导入批次超过 256 KiB，请减少节点数');
    const key = this.file(parsed.projectId, parsed.operationId);
    // Queue duplicate calls behind the first, then compare the persisted signature.
    const pending = this.running.get(key);
    if (pending) return pending.then(() => this.execute(parsed));
    const run = this.commit(parsed);
    this.running.set(key, run);
    void run
      .finally(() => {
        if (this.running.get(key) === run) this.running.delete(key);
      })
      .catch(() => {});
    return run;
  }

  private async commit(input: AnnotationImportRequest): Promise<AnnotationImportReceipt> {
    const { projectId, operationId, commands } = input,
      signature = hash(input),
      file = this.file(projectId, operationId);
    const existing = await this.read(projectId, operationId);
    this.scope(projectId);
    if (existing) {
      if (existing.signature !== signature) throw new Error('操作 ID 已用于另一批内容');
      return existing.receipt.state === 'pending'
        ? { ...existing.receipt, state: 'uncertain', message: '已有待核对批次，请查询回执；没有重放' }
        : existing.receipt;
    }
    if (new Set(commands.map(c => c.nodeId)).size !== commands.length) throw new Error('导入批次包含重复节点');
    applyCommand(this.store.get(projectId), { type: 'batch', commands });
    const saved: Stored = {
      version: 1,
      signature,
      receipt: { projectId, operationId, state: 'pending', nodeIds: commands.map(c => c.nodeId) },
      annotations: commands.map(c => ({ nodeId: c.nodeId, hash: hash(c.annotation) })),
    };
    await mkdir(path.dirname(file), { recursive: true });
    // Exclusive creation prevents two service instances from admitting the same operation twice.
    const handle = await open(file, 'wx', 0o600);
    try {
      await handle.writeFile(JSON.stringify(saved));
      await handle.sync();
    } finally {
      await handle.close();
    }
    await atomicWrite(file, saved);
    let receipt: AnnotationImportReceipt;
    try {
      const project = await this.store.dispatch({ type: 'batch', commands }, projectId, undefined, true);
      receipt = { ...saved.receipt, state: 'completed', revision: project.revision };
    } catch (error) {
      receipt = {
        ...saved.receipt,
        state: error instanceof DomainError ? 'failed' : 'uncertain',
        message: (error instanceof Error ? error.message : String(error)).slice(0, 4000),
      };
    }
    await atomicWrite(file, { ...saved, receipt });
    return receipt;
  }
}
