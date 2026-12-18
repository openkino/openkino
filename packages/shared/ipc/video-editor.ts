import { intentSchema } from './insert-intent';
import { z } from 'zod';

const bounds = z
  .object({
    x: z.number().int().min(0),
    y: z.number().int().min(0),
    width: z.number().int().min(1),
    height: z.number().int().min(1),
  })
  .strict();

/** Frame shapes offered in the editor's top bar. */
/**
 * The editor exports every timeline at 30 fps without retiming a timeline
 * stored at another rate (a 24 fps timeline exported 25% short), and it creates
 * new timelines at 30. Edit projects therefore always use this clock.
 */
export const EDITOR_TIMELINE_FPS = 30;
export const editRatios = ['16:9', '9:16', '1:1', '4:3', '3:4'] as const;
export type EditRatio = (typeof editRatios)[number];

export const videoEditorRequestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('status') }).strict(),
  z.object({ action: z.literal('warm') }).strict(),
  z.object({ action: z.literal('media_previews'), projectId: z.string().min(1), nodeId: z.string().min(1) }).strict(),
  z.object({ action: z.literal('open'), projectId: z.string().min(1), nodeId: z.string().min(1), bounds }).strict(),
  z.object({ action: z.literal('resize'), bounds }).strict(),
  /** A OpenKino dialog over the canvas: the native view would cover it, so it steps aside. */
  z.object({ action: z.literal('cover'), covered: z.boolean() }).strict(),
  z.object({ action: z.literal('hide') }).strict(),
  /** Whether the host Agent panel is open, so the editor header can light its Agent toggle. */
  z.object({ action: z.literal('agent_panel'), open: z.boolean() }).strict(),
  /** Whether an Agent turn is running, so the editor page draws the same OpenKino window halo over its view. */
  z.object({ action: z.literal('agent_running'), running: z.boolean() }).strict(),
  z
    .object({
      action: z.literal('create_from_nodes'),
      projectId: z.string().min(1),
      nodeIds: z.array(z.string().min(1)).min(1).max(500),
      order: z.enum(['input', 'spatial']).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('create_empty'),
      insert: intentSchema.optional(),
      projectId: z.string().min(1),
      x: z.number().finite(),
      y: z.number().finite(),
      parentId: z.string().min(1).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('add_media'),
      projectId: z.string().min(1),
      editNodeId: z.string().min(1),
      nodeIds: z.array(z.string().min(1)).min(1).max(500),
    })
    .strict(),
  // Native desktop only. Never creates a render or switches projects.
  z
    .object({
      action: z.enum(['inspect_export', 'resume_export']),
      projectId: z.string().min(1).max(200),
      nodeId: z.string().min(1).max(200),
      exportId: z.string().min(1).max(200),
      base: z.string().regex(/^[a-f0-9]{16}$/),
    })
    .strict(),
  z.object({ action: z.literal('export'), projectId: z.string().min(1), nodeId: z.string().min(1) }).strict(),
  z.object({ action: z.literal('format'), projectId: z.string().min(1), nodeId: z.string().min(1) }).strict(),
  z
    .object({
      action: z.literal('set_ratio'),
      projectId: z.string().min(1),
      nodeId: z.string().min(1),
      ratio: z.enum(editRatios),
    })
    .strict(),
]);
export type VideoEditorRequest = z.infer<typeof videoEditorRequestSchema>;

export type VideoEditorStatus =
  | { state: 'starting'; progress?: { stage: string; done: number; total: number } }
  | { state: 'restarting' }
  | { state: 'ready'; projectId: string; conflict?: { message: string } }
  | { state: 'failed'; error: string };

export type EditNodeCreated = { nodeId: string; title: string; placed?: number; skipped?: string[] };
export type EditMediaAdded = { added: string[]; alreadyPresent: string[]; skipped: string[] };
export type EditMediaPreview = { assetId: string; src: string };

/** Main process to window: an Agent opened/closed an edit node, or an export landed on one. */
export type EditNodeEvent =
  | { type: 'media_changed'; projectId: string; nodeId: string }
  | { type: 'open'; projectId: string; nodeId: string }
  | { type: 'close'; projectId: string; nodeId?: string }
  | { type: 'exported'; projectId: string; nodeId: string; outputNodeId: string; title: string; version: number };
