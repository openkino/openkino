import { syncDirectory } from '../app/durable-fs';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import {
  annotationDraftRequestSchema,
  annotationDraftRecordSchema,
  type AnnotationDraftResult,
} from '../../../../packages/shared/media/image-annotation-draft';
import { atomicWrite, type AtomicWriteResult, type ProjectStore } from './storage';
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const maxBytes = 4_000_000;
type Record = ReturnType<typeof annotationDraftRecordSchema.parse>;
const queues = new Map<string, Promise<unknown>>();

async function confirmDirectory(file: string): Promise<AtomicWriteResult> {
  try {
    await syncDirectory(path.dirname(file));
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? 'UNKNOWN';
    if (!['EINVAL', 'ENOTSUP', 'EISDIR', 'EPERM'].includes(code))
      return { durabilityWarning: `文件已写入，但系统未能确认目录持久化（${code}）。请检查磁盘后重试。` };
  }
  return {};
}

/** Private recovery data, never project edits, credentials or executable paths.
 * Tombstones retain CAS identity so a late autosave cannot resurrect a discard.
 */
export class ImageAnnotationDrafts {
  constructor(
    private readonly store: ProjectStore,
    private readonly options: { write?: typeof atomicWrite; confirm?: typeof confirmDirectory } = {},
  ) {}

  private file(projectId: string, nodeId: string) {
    return path.join(this.store.root, 'image-annotation-drafts', hash([projectId, nodeId]) + '.json');
  }

  private async load(file: string): Promise<Record | undefined> {
    try {
      const stat = await fs.lstat(file);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > maxBytes)
        throw Error('标注草稿文件无效或过大，原文件已保留');
      return annotationDraftRecordSchema.parse(JSON.parse(await fs.readFile(file, 'utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
  }

  async execute(input: unknown, validate: () => void = () => {}): Promise<AnnotationDraftResult> {
    const request = annotationDraftRequestSchema.parse(input),
      file = this.file(request.projectId, request.nodeId);
    const previous = queues.get(file) ?? Promise.resolve();
    const result = previous
      .catch(() => {})
      .then(async () => {
        validate();
        const project = this.store.get(request.projectId),
          node = project.nodes.find(n => n.id === request.nodeId);
        if (node?.kind !== 'image') throw Error('请选择仍存在的图片节点；旧标注草稿未删除');
        const record = await this.load(file);
        if (record && (record.projectId !== request.projectId || record.nodeId !== request.nodeId))
          throw Error('标注草稿身份不符，原文件已保留');
        const describe = (value: Record | undefined): AnnotationDraftResult => ({
          projectId: request.projectId,
          nodeId: request.nodeId,
          version: value?.version ?? 0,
          state:
            value?.marks === undefined
              ? 'empty'
              : this.store.get(request.projectId).nodes.find(n => n.id === request.nodeId)?.assetId ===
                  value.sourceAssetId
                ? 'saved'
                : 'source_changed',
          ...(value?.marks === undefined ? {} : { sourceAssetId: value.sourceAssetId, marks: value.marks }),
          ...(value ? { updatedAt: value.updatedAt, operationId: value.operationId } : {}),
        });
        if (request.action === 'read') {
          validate();
          const response = describe(record);
          if (request.offset !== undefined || request.limit !== undefined) {
            const marks = response.marks ?? [],
              offset = request.offset ?? 0,
              limit = request.limit ?? 20;
            return {
              ...response,
              marks: marks.slice(offset, offset + limit),
              totalCount: marks.length,
              offset,
              nextOffset: offset + limit < marks.length ? offset + limit : null,
            };
          }
          return response;
        }
        const signature = hash(request);
        if (record && record.operationId === request.operationId) {
          if (record.signature !== signature) throw Error('同一operationId不能用于不同标注草稿');
          validate();
          const outcome = await (this.options.confirm ?? confirmDirectory)(file);
          return {
            ...describe(record),
            replayed: true,
            ...(outcome.durabilityWarning ? { durabilityWarning: outcome.durabilityWarning } : {}),
          };
        }
        if (request.expectedDraftVersion !== (record?.version ?? 0))
          throw Error('标注草稿已在其他窗口或Agent中变化，请重新读取；本次未覆盖');
        if (request.action === 'save' && record?.marks !== undefined && record.sourceAssetId !== request.sourceAssetId)
          throw Error('旧源标注草稿仍保留，请恢复原图继续编辑，或明确放弃旧草稿后再保存新源；本次未覆盖');
        if (request.action === 'save' && project.assets[request.sourceAssetId!]?.kind !== 'image')
          throw Error('标注草稿源图片不存在，未覆盖旧草稿');
        const next: Record = {
          schemaVersion: 1,
          projectId: request.projectId,
          nodeId: request.nodeId,
          version: (record?.version ?? 0) + 1,
          updatedAt: new Date().toISOString(),
          operationId: request.operationId!,
          signature,
          ...(request.action === 'save' ? { sourceAssetId: request.sourceAssetId, marks: request.marks } : {}),
        };
        if (Buffer.byteLength(JSON.stringify(next, null, 2)) > maxBytes) throw Error('标注草稿过大，未覆盖旧草稿');
        validate();
        const outcome = await (this.options.write ?? atomicWrite)(file, next, { backupValue: record ?? null });
        return {
          ...describe(next),
          ...(outcome.durabilityWarning ? { durabilityWarning: outcome.durabilityWarning } : {}),
        };
      });
    queues.set(file, result);
    void result
      .finally(() => {
        if (queues.get(file) === result) queues.delete(file);
      })
      .catch(() => {});
    return result;
  }
}
