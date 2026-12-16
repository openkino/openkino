import { z } from 'zod';
import type { DesktopMessage } from '../i18n/desktop-i18n';

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/);
export const nativeIndexRequestSchema = z
  .object({
    projectId: id,
    action: z.enum(['status', 'start', 'pause', 'resume', 'stop']),
  })
  .strict();
export const similarImagesRequestSchema = z
  .object({ projectId: id, nodeId: id, limit: z.number().int().min(1).max(50).default(20) })
  .strict();
export type NativeIndexMessageId = Extract<DesktopMessage['id'], `nativeIndex.${string}`>;

export type NativeIndexResult<T> = { ok: true; value: T } | { ok: false; error: NativeIndexMessageId };

export interface NativeIndexStatus {
  projectId: string;
  available: boolean;
  state: 'off' | 'enabled' | 'paused' | 'stopped';
  working: boolean;
  waitingForProduction: boolean;
  indexedAssets: number;
  totalAssets: number;
  analyzed: number;
  reused: number;
  failures: number;
  error?: string | DesktopMessage;
  generation: number;
  truncatedAssets: number;
  waitingForResources?: 'lowPower' | 'thermal';
  indexedImages?: number;
  indexedVideos?: number;
}
export interface SimilarImagesResult {
  projectId: string;
  indexedAssets: number;
  totalAssets: number;
  complete: boolean;
  sourceNodeId: string;
  sourceAssetId: string;
  items: { id: string; title: string; assetId: string; distance: number; deepLink: string }[];
  note: string;
}
