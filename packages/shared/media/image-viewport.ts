import { z } from 'zod';

const coordinate = z.number().finite().min(-1_000_000).max(1_000_000);
const point = z.object({ x: coordinate, y: coordinate }).strict();
/** Zoom is source pixels per backing-pixel scale, never a fit multiplier. */
export const imageViewportCommandSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('get_state') }).strict(),
  z.object({ action: z.literal('fit') }).strict(),
  z
    .object({ action: z.literal('set_zoom'), zoom: z.number().finite().min(0.05).max(16), anchor: point.optional() })
    .strict(),
  z.object({ action: z.literal('pan'), dx: coordinate, dy: coordinate }).strict(),
  z.object({ action: z.literal('locate'), x: coordinate, y: coordinate }).strict(),
  z.object({ action: z.literal('set_pan_mode'), enabled: z.boolean() }).strict(),
]);
export type ImageViewportCommand = z.infer<typeof imageViewportCommandSchema>;
export interface ImageViewportState {
  width: number;
  height: number;
  stage: { width: number; height: number };
  dpr: number;
  mode: 'fit' | 'absolute';
  zoom: number;
  center: { x: number; y: number };
  revision: number;
  panMode: boolean;
  cssScale: number;
  visibleRect: { x: number; y: number; width: number; height: number };
}
export interface ImageViewportMetrics {
  width: number;
  height: number;
  stage: { width: number; height: number };
  dpr: number;
}
// Source dimensions match editable v2 layers and native media's pixel budget;
// a legal panorama can exceed the separate resize-output edge limit.
const metricsSchema = z
  .object({
    width: z.number().int().min(1).max(100000),
    height: z.number().int().min(1).max(100000),
    stage: z
      .object({ width: z.number().finite().min(1).max(100000), height: z.number().finite().min(1).max(100000) })
      .strict(),
    dpr: z.number().finite().min(0.1).max(16),
  })
  .strict()
  .refine(metrics => metrics.width * metrics.height <= 100_000_000, { message: '图片总像素超过 1 亿' });
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

function resolve(state: Omit<ImageViewportState, 'cssScale' | 'visibleRect'>): ImageViewportState {
  const fit = Math.max(
    0.000001,
    Math.min(Math.max(1, state.stage.width - 32) / state.width, Math.max(1, state.stage.height - 32) / state.height),
  );
  const cssScale = state.mode === 'fit' ? fit : state.zoom / state.dpr;
  const extentX = Math.min(state.width, state.stage.width / cssScale),
    extentY = Math.min(state.height, state.stage.height / cssScale);
  const center = {
    x: clamp(state.center.x, extentX / 2, state.width - extentX / 2),
    y: clamp(state.center.y, extentY / 2, state.height - extentY / 2),
  };
  return {
    ...state,
    center,
    zoom: cssScale * state.dpr,
    cssScale,
    visibleRect: {
      x: Math.max(0, center.x - extentX / 2),
      y: Math.max(0, center.y - extentY / 2),
      width: extentX,
      height: extentY,
    },
  };
}

export function createImageViewport(input: ImageViewportMetrics): ImageViewportState {
  const metrics = metricsSchema.parse(input);
  return resolve({
    ...metrics,
    mode: 'fit',
    zoom: 1,
    center: { x: metrics.width / 2, y: metrics.height / 2 },
    revision: 0,
    panMode: false,
  });
}
export function resizeImageViewport(state: ImageViewportState, input: ImageViewportMetrics): ImageViewportState {
  const metrics = metricsSchema.parse(input);
  if (metrics.width !== state.width || metrics.height !== state.height)
    return { ...createImageViewport(metrics), revision: state.revision + 1 };
  if (
    metrics.stage.width === state.stage.width &&
    metrics.stage.height === state.stage.height &&
    metrics.dpr === state.dpr
  )
    return state;
  return resolve({ ...state, ...metrics, revision: state.revision + 1 });
}
/** Stage coordinates are CSS pixels. Source coordinates are oriented image pixels. */
export function imageViewportSourcePoint(state: ImageViewportState, p: { x: number; y: number }) {
  return {
    x: state.center.x + (p.x - state.stage.width / 2) / state.cssScale,
    y: state.center.y + (p.y - state.stage.height / 2) / state.cssScale,
  };
}
export function imageViewportStagePoint(state: ImageViewportState, p: { x: number; y: number }) {
  return {
    x: state.stage.width / 2 + (p.x - state.center.x) * state.cssScale,
    y: state.stage.height / 2 + (p.y - state.center.y) * state.cssScale,
  };
}
export function applyImageViewportCommand(state: ImageViewportState, input: ImageViewportCommand): ImageViewportState {
  const command = imageViewportCommandSchema.parse(input);
  if (command.action === 'get_state') return state;
  if (command.action === 'fit')
    return resolve({
      ...state,
      mode: 'fit',
      center: { x: state.width / 2, y: state.height / 2 },
      revision: state.revision + 1,
    });
  if (command.action === 'set_pan_mode') return { ...state, panMode: command.enabled, revision: state.revision + 1 };
  if (command.action === 'pan')
    return resolve({
      ...state,
      center: { x: state.center.x + command.dx, y: state.center.y + command.dy },
      revision: state.revision + 1,
    });
  if (command.action === 'locate')
    return resolve({ ...state, center: { x: command.x, y: command.y }, revision: state.revision + 1 });
  const anchor = command.anchor ?? { x: state.stage.width / 2, y: state.stage.height / 2 };
  const source = imageViewportSourcePoint(state, anchor),
    scale = command.zoom / state.dpr;
  return resolve({
    ...state,
    mode: 'absolute',
    zoom: command.zoom,
    center: {
      x: source.x - (anchor.x - state.stage.width / 2) / scale,
      y: source.y - (anchor.y - state.stage.height / 2) / scale,
    },
    revision: state.revision + 1,
  });
}
