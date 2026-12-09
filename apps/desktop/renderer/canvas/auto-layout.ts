import ELK from "elkjs/lib/elk-api.js";
import ElkWorker from "elkjs/lib/elk-worker.min.js?worker";
import { createAutoLayout } from "../../../../packages/shared/domain/auto-layout";
import type { Project } from "../../../../packages/shared/ipc/types";

/** ELK runs off the renderer thread and only receives local project data. */
export function calculateAutoLayout(project: Project, expandedStackIds: ReadonlySet<string> = new Set(), expandedResultBatchId?: string, aspectRatio = 1.6) {
  return new Promise<Awaited<ReturnType<typeof createAutoLayout>>>(
    (resolve, reject) => {
      const worker = new ElkWorker();
      const elk = new ELK({ workerFactory: () => worker });
      const finish = () => {
        clearTimeout(timer);
        worker.terminate();
      };
      const timer = setTimeout(() => {
        finish();
        reject(new Error("画布布局计算超时，未修改画布"));
      }, 30000);
      worker.onerror = () => {
        finish();
        reject(new Error("画布布局计算失败，未修改画布"));
      };
      createAutoLayout(project, elk, expandedStackIds, expandedResultBatchId, aspectRatio).then(
        (plan) => {
          finish();
          resolve(plan);
        },
        (error) => {
          finish();
          reject(error);
        },
      );
    },
  );
}
