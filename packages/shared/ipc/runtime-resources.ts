import { z } from 'zod';
import catalog from '../runtime-resources.json';
export const RUNTIME_RESOURCES = catalog;
export type RuntimeResourceId = keyof typeof catalog;
export const runtimeResourceIdSchema = z.enum(['upscale', 'denoise', 'claude', 'codex', 'antigravity', 'ytdlp']);
export const runtimeResourceCommandSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('status') }).strict(),
  z.object({ action: z.literal('download'), id: runtimeResourceIdSchema }).strict(),
  z.object({ action: z.literal('cancel'), id: runtimeResourceIdSchema }).strict(),
]);
export type RuntimeResourceCommand = z.infer<typeof runtimeResourceCommandSchema>;
export interface RuntimeResourceStatus {
  id: RuntimeResourceId;
  label: string;
  version: string;
  license: string;
  state: 'missing' | 'downloading' | 'verifying' | 'ready' | 'cancelled' | 'error';
  downloadedBytes: number;
  totalBytes: number;
  installedBytes: number;
  error?: string;
}
