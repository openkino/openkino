import { z } from 'zod';
export const exportFileNameSchema = z
  .string()
  .min(1)
  .max(160)
  .refine(
    value => value === value.trim() && !value.startsWith('.') && !/[\\/\x00-\x1f\x7f]/.test(value),
    '只接受普通文件名，不能包含路径或隐藏文件名',
  );
export interface ExportDirectorySummary {
  id: string;
  projectId: string;
  ownerLabel: string;
  path: string;
  expiresAt: string;
  windowId?: number;
}
