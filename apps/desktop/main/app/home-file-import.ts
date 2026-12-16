import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { importCanvasFiles, importFilesSchema } from '../canvas/canvas-import-files';
import type { ProjectStore } from '../canvas/storage';

export const homeFileImportSchema = z
  .object({
    projectId: z.string().min(1).max(200),
    operationId: z.string().uuid(),
    paths: importFilesSchema.shape.paths,
  })
  .strict();

/** Same atomic import/validated shared commands as canvas_import_files. */
export function homeFileImporter(store: ProjectStore, requireProject: (id: string) => void) {
  const receipts = new Map<string, { payload: string; result: ReturnType<typeof importCanvasFiles> }>();
  return (input: unknown) => {
    const request = homeFileImportSchema.parse(input);
    requireProject(request.projectId);
    const key = request.projectId + ':' + request.operationId;
    const payload = JSON.stringify(request.paths);
    const previous = receipts.get(key);
    if (previous) {
      if (previous.payload !== payload) throw new Error('附件导入标识冲突，请检查原操作。');
      return previous.result;
    }
    if (receipts.size >= 1000) throw new Error('本次运行的导入回执已达上限。');
    const navigation = store.navigationToken;
    const result = importCanvasFiles(
      store,
      request.projectId,
      importFilesSchema.parse({ operationId: request.operationId, paths: request.paths }),
      randomUUID(),
      () => {
        requireProject(request.projectId);
        if (store.navigationToken !== navigation) throw new Error('项目已切换，附件导入已停止。');
      },
    );
    // Keep uncertain failures too; never duplicate a possibly committed import.
    receipts.set(key, { payload, result });
    return result;
  };
}
