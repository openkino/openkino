import { z } from 'zod';

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/);
const point = z.object({ x: z.number().finite(), y: z.number().finite() }).strict();
export const imageViewportSnapshotSchema = z
  .object({
    editorId: id,
    source: z.object({ projectId: id, nodeId: id, assetId: id, sourceVersion: z.string().optional() }).strict(),
    width: z.number().int().min(1).max(100000),
    height: z.number().int().min(1).max(100000),
    stage: z.object({ width: z.number().positive().finite(), height: z.number().positive().finite() }).strict(),
    dpr: z.number().positive().finite(),
    mode: z.enum(['fit', 'absolute']),
    zoom: z.number().positive().finite(),
    center: point,
    revision: z.number().int().nonnegative(),
    panMode: z.boolean(),
    cssScale: z.number().positive().finite(),
    visibleRect: z
      .object({
        x: z.number().nonnegative().finite(),
        y: z.number().nonnegative().finite(),
        width: z.number().nonnegative().finite(),
        height: z.number().nonnegative().finite(),
      })
      .strict(),
    busy: z.boolean(),
    busyReason: z.string().optional(),
  })
  .superRefine((state, context) => {
    if (state.width * state.height > 100_000_000)
      context.addIssue({ code: 'custom', message: '图片尺寸超过100M像素限制' });
    if (
      Math.abs(state.cssScale - state.zoom / state.dpr) > 1e-8 ||
      state.visibleRect.x + state.visibleRect.width > state.width + 1e-6 ||
      state.visibleRect.y + state.visibleRect.height > state.height + 1e-6
    )
      context.addIssue({ code: 'custom', message: '图片视口倍率或可见原图范围无效' });
  });
export type ImageViewportSnapshot = z.infer<typeof imageViewportSnapshotSchema>;
export class ImageViewportError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}
