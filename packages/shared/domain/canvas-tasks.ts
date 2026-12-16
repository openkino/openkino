import { z } from 'zod';
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/);
export const canvasTasksSchema = z
  .object({
    action: z.enum(['get', 'list', 'cancel', 'recover']).default('get'),
    taskId: id.optional(),
    taskIds: z.array(id).min(1).max(50).optional(),
    waitMs: z
      .number()
      .int()
      .min(0)
      .max(10000)
      .default(0)
      .describe(
        'Get only: wait 0–10000 milliseconds (maximum 10000; default 0) for task changes. Poll the same task IDs again after a bounded wait.',
      ),
    offset: z.number().int().min(0).optional(),
    limit: z.number().int().min(1).max(50).optional(),
    status: z.enum(['queued', 'running', 'succeeded', 'failed', 'cancelled', 'interrupted']).optional(),
    operationId: id.optional(),
    expectedTaskVersion: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
  })
  .strict()
  .superRefine((r, c) => {
    const reject = (message: string) => c.addIssue({ code: 'custom', message });
    if (r.action === 'list') {
      if (r.taskId || r.taskIds || r.operationId || r.expectedTaskVersion || r.waitMs)
        reject('list 仅接受 offset/limit/status');
    } else {
      if (r.offset !== undefined || r.limit !== undefined || r.status !== undefined) reject('分页/状态筛选仅用于 list');
      if (r.action === 'get') {
        if (Boolean(r.taskId) === Boolean(r.taskIds) || r.operationId || r.expectedTaskVersion)
          reject('get 必须提供 taskId 或 taskIds 中一项');
        if (r.taskIds && new Set(r.taskIds).size !== r.taskIds.length) reject('taskIds 不能重复');
      } else if (!r.taskId || !r.operationId || !r.expectedTaskVersion || r.taskIds || r.waitMs)
        reject('cancel/recover 需要 taskId/operationId/expectedTaskVersion');
    }
  });
