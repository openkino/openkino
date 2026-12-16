import { resolveMediaUrl } from '../../../../packages/shared/media/media-url';
import type { CSSProperties } from 'react';
import type { CanvasEdge, CanvasNode, MediaAsset, Viewport } from '../../../../packages/shared/ipc/types';
import { MAX_ZOOM, MIN_ZOOM, zoomAtPoint, type Point } from '../../../../packages/shared/domain/geometry';

export function canvasBackgroundStyle(viewport: Viewport): CSSProperties {
  return {
    backgroundImage: viewport.zoom < 0.25 ? 'none' : undefined,
    backgroundSize: `${20 * viewport.zoom}px ${20 * viewport.zoom}px`,
    backgroundPosition: `${viewport.x}px ${viewport.y}px`,
    '--canvas-dot-radius': `${0.7 * viewport.zoom}px`,
  } as CSSProperties;
}

export function cameraStyle(viewport: Viewport): CSSProperties {
  return { transform: `translate3d(${viewport.x}px,${viewport.y}px,0) scale(${viewport.zoom})` };
}

export function worldVars(viewport: Viewport): CSSProperties {
  return {
    '--canvas-node-zoom': viewport.zoom,
    '--canvas-node-port-scale': Math.min(2, 1 / viewport.zoom),
    '--canvas-batch-control-scale': Math.min(5, 1 / Math.max(0.05, viewport.zoom)),
    '--canvas-title-scale': Math.min(2, 1 / viewport.zoom),
    '--canvas-title-inset': `${Math.min(8, 4 / viewport.zoom)}px`,
    '--canvas-title-gap': `${Math.min(16, 8 / viewport.zoom)}px`,
    '--canvas-output-spacing': `${28 / Math.max(viewport.zoom, 0.5)}px`,
    zoom: 1,
  } as CSSProperties;
}

/** Scale trackpad pinch deltas finely (0.01) while keeping discrete Windows/Linux mouse wheel notches (~100-120px) at ~22% per tick. */
export function wheelZoomFactor(deltaY: number, unit: number, deltaMode = 0): number {
  const scaled = deltaY * unit;
  const gain = deltaMode === 0 && Math.abs(scaled) < 40 ? 0.01 : 0.002;
  return Math.exp(-scaled * gain);
}

export function wheelViewport(
  current: Viewport,
  event: Pick<WheelEvent, 'deltaX' | 'deltaY'> & { ctrlKey?: boolean; metaKey?: boolean; deltaMode?: number },
  unit: number,
  point: Point,
): Viewport {
  if (event.ctrlKey || event.metaKey) {
    const nextZoom = Math.max(
      MIN_ZOOM,
      Math.min(MAX_ZOOM, current.zoom * wheelZoomFactor(event.deltaY, unit, event.deltaMode)),
    );
    return zoomAtPoint(current, point, nextZoom);
  }
  return { ...current, x: current.x - event.deltaX * unit, y: current.y - event.deltaY * unit };
}

export function panViewport(viewport: Viewport, start: Point, point: Point): Viewport {
  return { ...viewport, x: viewport.x + point.x - start.x, y: viewport.y + point.y - start.y };
}

export function edgeGeometry(
  edge: Pick<CanvasEdge, 'sourceOutputIndex'>,
  source: Pick<CanvasNode, 'kind' | 'x' | 'y' | 'width' | 'height' | 'config'>,
  target: Pick<CanvasNode, 'x' | 'y' | 'width' | 'height'>,
  zoom: number,
) {
  const outputCount = source.kind === 'image' ? Math.max(1, source.config?.count ?? 1) : 1;
  const outputOffset =
    edge.sourceOutputIndex !== undefined && outputCount > 1
      ? ((edge.sourceOutputIndex - (outputCount - 1) / 2) * 28) / Math.max(zoom, 0.5)
      : 0;
  const ax =
    source.x +
    source.width +
    (edge.sourceOutputIndex !== undefined && outputCount > 1 ? 12 + 28 / Math.max(zoom, 0.5) : 0);
  const ay = source.y + source.height / 2 + outputOffset;
  const bx = target.x;
  const by = target.y + target.height / 2;
  const dx = Math.max(60, Math.abs(bx - ax) * 0.45);
  const d = `M${ax},${ay} C${ax + dx},${ay} ${bx - dx},${by} ${bx},${by}`;
  return { ax, ay, bx, by, dx, d };
}

const isMacPlatform = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform);
const plainKey = (event: KeyboardEvent) => !event.metaKey && !event.ctrlKey && !event.altKey;
const commandDigit = (event: KeyboardEvent, digit: string) =>
  (isMacPlatform ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey) &&
  !event.altKey &&
  !event.shiftKey &&
  event.code === `Digit${digit}`;
export const isFitKey = (event: KeyboardEvent) =>
  commandDigit(event, '1') || (plainKey(event) && (event.key === '1' || (event.shiftKey && event.code === 'Digit1')));
export const isActualSizeKey = (event: KeyboardEvent) =>
  commandDigit(event, '2') || (plainKey(event) && (event.key === '0' || (event.shiftKey && event.code === 'Digit0')));
export const zoomStepFor = (event: KeyboardEvent) =>
  !plainKey(event) ? 0 : ['=', '+'].includes(event.key) ? 1.25 : ['-', '_'].includes(event.key) ? 0.8 : 0;

export type CanvasImageEdge = 512 | 1024 | 'original';

/** Smallest local derivative covering the card's on-screen device pixels. */
export function canvasImageEdge(node: Pick<CanvasNode, 'width' | 'height'>, zoom: number): CanvasImageEdge {
  const needed = Math.max(node.width, node.height) * zoom * (globalThis.devicePixelRatio || 1);
  return needed <= 512 ? 512 : needed <= 1024 ? 1024 : 'original';
}

export function canvasImageSrc(
  asset: MediaAsset,
  edge: CanvasImageEdge | undefined,
  resolve: (id: string, edge: 512 | 1024) => string,
): string {
  return edge !== undefined && edge !== 'original' && asset.url.startsWith('studio-media://asset/')
    ? resolve(asset.id, edge)
    : resolveMediaUrl(asset.url);
}

export function stableCardZoom(props: {
  liveViewportZoom?: boolean;
  zoom: number;
  node: Pick<CanvasNode, 'kind' | 'width' | 'height'>;
}): number {
  return props.liveViewportZoom &&
    (props.zoom < 0.4 ||
      (props.node.kind === 'audio' && (props.node.width * props.zoom < 160 || props.node.height * props.zoom < 100)))
    ? 0.2
    : 1;
}
