import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  forwardRef,
  type Ref,
} from 'react';
import { createRoot } from 'react-dom/client';
import { Maximize2, MessageCircle } from 'lucide-react';
import type {
  ShareManifest,
  ShareManifestNode,
  ShareMedia,
} from '../../../../../packages/shared/domain/share-manifest';
import type { CanvasNode, Viewport } from '../../../../../packages/shared/ipc/types';
import { fitViewport, zoomAtPoint, MIN_ZOOM, MAX_ZOOM } from '../../../../../packages/shared/domain/geometry';
import { CanvasCardScene } from '../CanvasCardScene';
import { canvasCurveVisible } from '../canvas-spatial';
import { useCanvasViewport } from '../use-canvas-viewport';
import { ReadonlyCard } from '../canvas-card/ReadonlyCard';
import type { ShareLocale } from '../canvas-card/parts';
import {
  wheelViewport,
  panViewport,
  edgeGeometry,
  cameraStyle,
  worldVars,
  canvasBackgroundStyle,
} from '../canvas-camera';

export interface ReadonlyCanvasProps {
  manifest: ShareManifest;
  assetUrl: (hash: string) => string;
  /** The served page of a webpage bundle; without it a webpage card shows only its title. */
  htmlUrl?: (bundle: string) => string;
  locale?: ShareLocale;
  commentCounts?: Record<string, number>;
  /** Double click on a card, or the toolbar's preview button. */
  onNodeOpen?: (node: ShareManifestNode) => void;
  /** A single click selects a card (null: the background or a group) and shows its toolbar. */
  onNodeSelect?: (node: ShareManifestNode | null) => void;
  /** The selected card's toolbar comment button; without it the toolbar is not shown. */
  onNodeComment?: (node: ShareManifestNode) => void;
  onBackgroundClick?: () => void;
  onViewportChange?: (viewport: Viewport) => void;
  /** Fit all cards before the first paint, so the page never shows a frame at the manifest viewport. */
  fitOnMount?: boolean;
}
export interface ReadonlyCanvasApi {
  fitAll(): void;
  zoomBy(factor: number, point?: { x: number; y: number }): void;
  flyTo(nodeId: string): void;
  setSelected(nodeId: string | null): void;
  setCommentCounts(counts: Record<string, number>): void;
  getViewport(): Viewport;
}

const PROJECT_ID = 'readonly-share';
const NO_IDS: string[] = [];
const NO_SET: ReadonlySet<string> = new Set();
const CLICK_SLOP = 4;
/** Two presses on the same card within this long are a double click (also a double tap on touch). */
const DOUBLE_CLICK_MS = 400;
const TOOLBAR_HEIGHT = 48,
  TOOLBAR_GAP = 8;
/** tiny, thumb, display (share previews, smallest first), then the original. */
type Tier = 0 | 1 | 2 | 3;

function asCanvasNode(n: ShareManifestNode): CanvasNode {
  return {
    id: n.id,
    kind: n.kind,
    title: n.title || '',
    x: n.x,
    y: n.y,
    width: n.w,
    height: n.h,
    parentId: n.parentId,
    text: n.text,
    noteColor: n.noteColor,
  } as CanvasNode;
}

/** The smallest preview covering the card's on-screen pixels. Unlike the desktop (local files), every tier is a network fetch here. */
function desiredTier(node: CanvasNode, zoom: number): Tier {
  const need = Math.max(node.width, node.height) * zoom * (globalThis.devicePixelRatio || 1);
  return need > 960 ? 2 : need > 320 ? 1 : 0;
}

/** The scene keeps cards mounted well beyond the viewport; only cards actually on screen earn a sharper tier. */
function onScreen(node: CanvasNode, viewport: Viewport, size: { width: number; height: number }): boolean {
  const left = node.x * viewport.zoom + viewport.x,
    top = node.y * viewport.zoom + viewport.y;
  return (
    left < size.width &&
    top < size.height &&
    left + node.width * viewport.zoom > 0 &&
    top + node.height * viewport.zoom > 0
  );
}

/** No tier upgrades until the zoom has rested this long: a zoom gesture sweeps past far more cards than it ends on. */
const TIER_SETTLE_MS = 150;

function tierHash(media: ShareMedia, tier: Tier): string {
  // A video's display tier is a playable transcode, not a still.
  const display = media.displayMime && !media.displayMime.startsWith('image/') ? undefined : media.display;
  const tiers = [media.tiny, media.thumb, display];
  const sharperOrEqual = tiers.slice(Math.min(tier, 2)).find(Boolean);
  const softer = tiers.slice(0, Math.min(tier, 2)).reverse().find(Boolean);
  if (tier < 3 && (sharperOrEqual || softer)) return (sharperOrEqual || softer)!;
  // A video card is a still: never point an <img> at the video file itself.
  return media.mime.startsWith('video/') ? (media.poster ?? '') : media.hash;
}

export const ReadonlyCanvas = forwardRef(function ReadonlyCanvas(
  {
    manifest,
    assetUrl,
    htmlUrl,
    locale,
    commentCounts,
    onNodeOpen,
    onNodeSelect,
    onNodeComment,
    onBackgroundClick,
    onViewportChange,
    fitOnMount,
  }: ReadonlyCanvasProps,
  ref: Ref<ReadonlyCanvasApi>,
) {
  const host = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 800, height: 600 });
  const [viewport, setViewport] = useState<Viewport>(() => manifest.viewport ?? { x: 0, y: 0, zoom: 1 });
  const [selected, setSelected] = useState<string | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>(commentCounts ?? {});
  // Webpage cards grow to their pages' content height, as on the desktop (src/Canvas.tsx webpageHeights).
  const [webpageHeights, setWebpageHeights] = useState<Record<string, number>>({});
  // Viewers can drag cards apart. The moves live in this page only: the share stays read-only.
  const [moved, setMoved] = useState<Record<string, { x: number; y: number }>>({});
  // Dragged cards come to the front, in the order they were last dragged.
  const [raised, setRaised] = useState<string[]>([]);
  const nodes = useMemo(() => {
    const placed = manifest.nodes.map(raw => {
      const node = asCanvasNode(raw),
        height = webpageHeights[node.id],
        position = moved[node.id];
      return { ...node, ...position, height: height > node.height ? height : node.height };
    });
    if (!raised.length) return placed;
    const rank = new Map(raised.map((id, i) => [id, i + 1]));
    return placed
      .map((node, i) => ({ node, i }))
      .sort((a, b) => (rank.get(a.node.id) ?? 0) - (rank.get(b.node.id) ?? 0) || a.i - b.i)
      .map(e => e.node);
  }, [manifest.nodes, webpageHeights, moved, raised]);
  // A group carries its members along.
  const membersOf = useMemo(() => {
    const children = new Map<string, string[]>();
    for (const n of manifest.nodes)
      if (n.parentId) children.set(n.parentId, [...(children.get(n.parentId) ?? []), n.id]);
    const collect = (id: string): string[] => [id, ...(children.get(id) ?? []).flatMap(collect)];
    return collect;
  }, [manifest.nodes]);
  const pageHeightReporters = useMemo(
    () =>
      new Map(
        manifest.nodes
          .filter(raw => raw.html)
          .map(raw => [
            raw.id,
            (height: number) =>
              setWebpageHeights(current => (current[raw.id] === height ? current : { ...current, [raw.id]: height })),
          ]),
      ),
    [manifest.nodes],
  );
  const byId = useMemo(() => new Map(nodes.map(n => [n.id, n])), [nodes]);
  const rawById = useMemo(() => new Map(manifest.nodes.map(n => [n.id, n])), [manifest.nodes]);
  // A single click on a video card toggles its inline playback, as on the desktop; the count is per card.
  const [playRequests, setPlayRequests] = useState<Record<string, number>>({});
  const requestPlay = (id: string) => setPlayRequests(current => ({ ...current, [id]: (current[id] ?? 0) + 1 }));
  // Upgrade-only: a card that has shown a sharper tier never falls back, so zooming out never refetches or flashes.
  const shownTier = useRef(new Map<string, Tier>());

  const viewportCallback = useRef(onViewportChange);
  viewportCallback.current = onViewportChange;
  const publish = useCallback((next: Viewport) => {
    setViewport(next);
    viewportCallback.current?.(next);
  }, []);
  const input = useCanvasViewport(PROJECT_ID, viewport, publish);
  const [settledZoom, setSettledZoom] = useState(viewport.zoom);
  useEffect(() => {
    if (viewport.zoom === settledZoom) return;
    const timer = setTimeout(() => setSettledZoom(viewport.zoom), TIER_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [viewport.zoom, settledZoom]);

  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const measure = () =>
      setSize(prev =>
        prev.width === el.clientWidth && prev.height === el.clientHeight
          ? prev
          : { width: el.clientWidth || 800, height: el.clientHeight || 600 },
      );
    measure();
    // A layout-effect update commits before the browser paints.
    if (fitOnMount && nodes.length && el.clientWidth && el.clientHeight) {
      const fit = fitViewport(nodes, { width: el.clientWidth, height: el.clientHeight });
      publish(fit);
      setSettledZoom(fit.zoom);
    }
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Cache the host origin so wheel and pinch never force layout mid-gesture.
  const origin = useRef({ left: 0, top: 0 });
  useLayoutEffect(() => {
    const el = host.current;
    if (!el) return;
    const update = () => {
      const r = el.getBoundingClientRect();
      origin.current = { left: r.left, top: r.top };
    };
    update();
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [size]);
  const local = (clientX: number, clientY: number) => ({
    x: clientX - origin.current.left,
    y: clientY - origin.current.top,
  });

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? el.clientHeight : 1;
      input.schedule(wheelViewport(input.latest.current, event, unit, local(event.clientX, event.clientY)));
    };
    // Safari trackpad pinch arrives as gesture events rather than ctrl+wheel.
    let gestureStart: { zoom: number; point: { x: number; y: number } } | null = null;
    const onGestureStart = (event: Event) => {
      event.preventDefault();
      const e = event as Event & { clientX: number; clientY: number };
      gestureStart = { zoom: input.latest.current.zoom, point: local(e.clientX, e.clientY) };
    };
    const onGestureChange = (event: Event) => {
      event.preventDefault();
      const e = event as Event & { scale: number };
      if (!gestureStart) return;
      const zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, gestureStart.zoom * e.scale));
      input.schedule(zoomAtPoint(input.latest.current, gestureStart.point, zoom));
    };
    const onGestureEnd = (event: Event) => {
      event.preventDefault();
      gestureStart = null;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('gesturestart', onGestureStart);
    el.addEventListener('gesturechange', onGestureChange);
    el.addEventListener('gestureend', onGestureEnd);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('gesturestart', onGestureStart);
      el.removeEventListener('gesturechange', onGestureChange);
      el.removeEventListener('gestureend', onGestureEnd);
    };
  }, [input]);

  // Pointer pan (one pointer) and pinch (two pointers); a short press without travel opens the card.
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pointerDownTarget = useRef<EventTarget | null>(null);
  const lastPress = useRef<{ id: string; at: number } | null>(null);
  const gesture = useRef<{
    start: { x: number; y: number };
    origin: Viewport;
    moved: boolean;
    pinch?: { distance: number; zoom: number };
    drag?: { ids: string[]; from: Map<string, { x: number; y: number }> };
  } | null>(null);
  const restartGesture = (moved: boolean) => {
    const points = [...pointers.current.values()];
    if (points.length === 0) {
      gesture.current = null;
      return;
    }
    if (points.length === 1) {
      gesture.current = { start: points[0], origin: input.latest.current, moved };
      return;
    }
    const [a, b] = points;
    gesture.current = {
      start: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      origin: input.latest.current,
      moved: true,
      pinch: { distance: Math.hypot(a.x - b.x, a.y - b.y) || 1, zoom: input.latest.current.zoom },
    };
  };
  const onPointerDown = (event: React.PointerEvent) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (pointers.current.size === 0) pointerDownTarget.current = event.target;
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, local(event.clientX, event.clientY));
    restartGesture(pointers.current.size > 1);
    // A mouse or pen press on a card drags it; touch keeps one-finger pan, since cards often fill a phone screen.
    const id = (event.target as Element).closest<HTMLElement>('[data-node-id]')?.dataset.nodeId;
    if (gesture.current && !gesture.current.pinch && id && event.pointerType !== 'touch') {
      const ids = membersOf(id);
      gesture.current.drag = {
        ids,
        from: new Map(
          ids.map(member => {
            const n = byId.get(member)!;
            return [member, { x: n.x, y: n.y }];
          }),
        ),
      };
    }
  };
  const onPointerMove = (event: React.PointerEvent) => {
    if (!pointers.current.has(event.pointerId)) return;
    pointers.current.set(event.pointerId, local(event.clientX, event.clientY));
    const g = gesture.current;
    if (!g) return;
    const points = [...pointers.current.values()];
    if (g.pinch && points.length >= 2) {
      const [a, b] = points;
      const center = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const zoom = Math.max(
        MIN_ZOOM,
        Math.min(MAX_ZOOM, g.pinch.zoom * (Math.hypot(a.x - b.x, a.y - b.y) / g.pinch.distance)),
      );
      input.schedule(zoomAtPoint(panViewport(g.origin, g.start, center), center, zoom));
      return;
    }
    const point = points[0];
    if (Math.hypot(point.x - g.start.x, point.y - g.start.y) >= CLICK_SLOP) g.moved = true;
    if (!g.moved) return;
    if (!g.drag) {
      input.schedule(panViewport(g.origin, g.start, point));
      return;
    }
    const dx = (point.x - g.start.x) / g.origin.zoom,
      dy = (point.y - g.start.y) / g.origin.zoom,
      drag = g.drag;
    if (raised[raised.length - 1] !== drag.ids[0])
      setRaised(current => [...current.filter(id => !drag.ids.includes(id)), ...drag.ids]);
    setMoved(current => {
      const next = { ...current };
      for (const [id, from] of drag.from) next[id] = { x: from.x + dx, y: from.y + dy };
      return next;
    });
  };
  const onPointerUp = (event: React.PointerEvent) => {
    if (!pointers.current.delete(event.pointerId)) return;
    const g = gesture.current;
    if (pointers.current.size > 0) {
      restartGesture(true);
      return;
    }
    gesture.current = null;
    if (!g || g.moved || event.type === 'pointercancel') return;
    // Pointer capture rewrites pointerup.target to the canvas host, so use the original press target.
    const id = (pointerDownTarget.current as Element | null)?.closest<HTMLElement>('[data-node-id]')?.dataset.nodeId;
    pointerDownTarget.current = null;
    const raw = id ? rawById.get(id) : undefined;
    if (raw && raw.kind !== 'group') {
      const now = performance.now(),
        last = lastPress.current;
      setSelected(raw.id);
      // The second press of a double click undoes the first one's play toggle: the preview plays it instead.
      if (raw.kind === 'video' && raw.media) requestPlay(raw.id);
      if (last && last.id === raw.id && now - last.at < DOUBLE_CLICK_MS) {
        lastPress.current = null;
        onNodeOpen?.(raw);
        return;
      }
      lastPress.current = { id: raw.id, at: now };
      onNodeSelect?.(raw);
    } else {
      lastPress.current = null;
      setSelected(null);
      onNodeSelect?.(null);
      onBackgroundClick?.();
    }
  };

  // The selected card's toolbar, in screen space above the card (below it when the card's top is off screen).
  const toolbarNode = selected && onNodeComment ? byId.get(selected) : undefined;
  const toolbarRaw = toolbarNode ? rawById.get(toolbarNode.id) : undefined;
  let toolbar = null;
  if (toolbarNode && toolbarRaw) {
    const top = toolbarNode.y * viewport.zoom + viewport.y,
      bottom = top + toolbarNode.height * viewport.zoom;
    const above = top - TOOLBAR_GAP - TOOLBAR_HEIGHT;
    const count = counts[toolbarNode.id] ?? 0,
      zh = locale !== 'en';
    toolbar = (
      <div
        className='share-node-toolbar'
        role='toolbar'
        aria-label={toolbarNode.title}
        style={{
          left: (toolbarNode.x + toolbarNode.width / 2) * viewport.zoom + viewport.x,
          top:
            above >= TOOLBAR_GAP ? above : Math.min(bottom + TOOLBAR_GAP, size.height - TOOLBAR_GAP - TOOLBAR_HEIGHT),
        }}
        onPointerDown={event => event.stopPropagation()}
        onPointerUp={event => event.stopPropagation()}
      >
        <button
          type='button'
          aria-label={zh ? '预览' : 'Preview'}
          title={zh ? '预览（双击卡片）' : 'Preview (double-click the card)'}
          onClick={() => onNodeOpen?.(toolbarRaw)}
        >
          <Maximize2 size={16} />
        </button>
        <button
          type='button'
          className='share-toolbar-comment'
          aria-label={zh ? '评论' : 'Comment'}
          title={zh ? '评论' : 'Comment'}
          onClick={() => onNodeComment!(toolbarRaw)}
        >
          <MessageCircle size={16} />
          {zh ? '评论' : 'Comment'}
          {count ? <span>{count}</span> : null}
        </button>
      </div>
    );
  }

  // A card opens on pointerup, so the click a tap synthesizes next would land on whatever just opened over it.
  const onTouchEnd = (event: React.TouchEvent) => {
    if (event.cancelable) event.preventDefault();
  };

  useImperativeHandle(
    ref,
    () => ({
      // Read the host now: a fit queued at mount runs before the first resize measurement lands in state.
      fitAll: () => {
        const el = host.current;
        input.schedule(
          fitViewport(nodes, el && el.clientWidth ? { width: el.clientWidth, height: el.clientHeight } : size),
        );
      },
      zoomBy: (factor, point = { x: size.width / 2, y: size.height / 2 }) => {
        const current = input.latest.current;
        input.schedule(zoomAtPoint(current, point, Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, current.zoom * factor))));
      },
      flyTo: id => {
        const n = byId.get(id);
        if (!n) return;
        const zoom = input.latest.current.zoom;
        input.schedule({
          zoom,
          x: size.width / 2 - (n.x + n.width / 2) * zoom,
          y: size.height / 2 - (n.y + n.height / 2) * zoom,
        });
      },
      setSelected,
      setCommentCounts: next => setCounts({ ...next }),
      getViewport: () => input.latest.current,
    }),
    [input, nodes, byId, size],
  );

  // Like the desktop canvas, curve geometry depends only on zoom; panning just re-culls.
  const edgeGeometries = useMemo(
    () =>
      manifest.edges.flatMap(edge => {
        const a = byId.get(edge.from),
          b = byId.get(edge.to);
        return a && b ? [{ id: edge.id, ...edgeGeometry({}, a, b, viewport.zoom) }] : [];
      }),
    [manifest.edges, byId, viewport.zoom],
  );

  const zooming = viewport.zoom !== settledZoom;
  const selection = useMemo(() => (selected ? [selected] : NO_IDS), [selected]);
  const identity = useMemo(
    () => [manifest, counts, assetUrl, htmlUrl, locale, selected, settledZoom, webpageHeights, moved, playRequests],
    [manifest, counts, assetUrl, htmlUrl, locale, selected, settledZoom, webpageHeights, moved, playRequests],
  );

  return (
    <div
      ref={host}
      className='canvas readonly-canvas'
      style={canvasBackgroundStyle(viewport)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onTouchEnd={onTouchEnd}
    >
      <div className='canvas-camera' style={cameraStyle(viewport)}>
        <div className='canvas-world' style={worldVars(viewport)}>
          <svg className='edges'>
            {edgeGeometries.map(g =>
              canvasCurveVisible(g.ax, g.ay, g.bx, g.by, g.dx, viewport, size) ? (
                <path key={g.id} className='edge-line' d={g.d} />
              ) : null,
            )}
          </svg>
          <CanvasCardScene
            projectId={PROJECT_ID}
            viewport={viewport}
            displayNodes={nodes}
            size={size}
            selection={selection}
            activeIds={NO_SET}
            pinned={NO_IDS}
            expandedStackIds={NO_SET}
            identity={identity}
            render={({ viewport: sceneViewport, paintedNodes, skeletonNodes, placeholders }) => (
              <>
                {paintedNodes.map(node => {
                  const raw = rawById.get(node.id)!;
                  if (placeholders.get(node.id))
                    return (
                      <div key={node.id} className='canvas-node-shell' data-node-id={node.id}>
                        <article
                          className={`node canvas-node-placeholder${node.id === selected ? ' selected' : ''}`}
                          data-node-placeholder='true'
                          aria-label={node.title}
                          style={{ left: node.x, top: node.y, width: node.width, height: node.height }}
                        >
                          <span>{node.title}</span>
                        </article>
                      </div>
                    );
                  let url: string | undefined, fallback: string | undefined, play: string | undefined;
                  if (raw.media) {
                    // A video plays its playable display transcode when it has one, otherwise the original.
                    if (raw.kind === 'video')
                      play = assetUrl(
                        raw.media.display && raw.media.displayMime?.startsWith('video/')
                          ? raw.media.display
                          : raw.media.hash,
                      );
                    const tier = Math.max(
                      zooming || !onScreen(node, sceneViewport, size) ? 0 : desiredTier(node, sceneViewport.zoom),
                      shownTier.current.get(node.id) ?? 0,
                    ) as Tier;
                    shownTier.current.set(node.id, tier);
                    const hash = tierHash(raw.media, tier);
                    url = hash ? assetUrl(hash) : undefined;
                    // The fit view fetched the tiny tier for every card, so a card re-entering the viewport starts from it.
                    const tinyHash = tier > 0 ? tierHash(raw.media, 0) : '';
                    fallback = tinyHash && tinyHash !== hash ? assetUrl(tinyHash) : undefined;
                  }
                  return (
                    <div key={node.id} className='canvas-node-shell' data-node-id={node.id}>
                      <div className='canvas-node-content'>
                        <ReadonlyCard
                          node={{
                            kind: raw.kind,
                            x: node.x,
                            y: node.y,
                            w: node.width,
                            h: node.height,
                            title: node.title,
                            text: raw.text,
                            noteColor: raw.noteColor,
                            textStyle: raw.textStyle,
                            textFormat: raw.textFormat,
                            textAppearance: raw.textAppearance,
                            collapsed: raw.collapsed,
                            pageUrl:
                              raw.html &&
                              htmlUrl &&
                              node.width * sceneViewport.zoom >= 240 &&
                              node.height * sceneViewport.zoom >= 120
                                ? htmlUrl(raw.html.bundle)
                                : undefined,
                            pagePoster: raw.html?.poster ? assetUrl(raw.html.poster) : undefined,
                            media: url || play ? { url, fallback, play } : undefined,
                          }}
                          opts={{
                            zoom: sceneViewport.zoom,
                            live: true,
                            selected: node.id === selected,
                            commentCount: counts[node.id],
                            locale,
                            onPageHeight: pageHeightReporters.get(node.id),
                            playRequest: playRequests[node.id],
                            onPreview: onNodeOpen && (() => onNodeOpen(raw)),
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
                {skeletonNodes.map(node => (
                  <article
                    key={`skeleton:${node.id}`}
                    className='node canvas-node-placeholder canvas-node-skeleton'
                    aria-hidden
                    style={{ left: node.x, top: node.y, width: node.width, height: node.height }}
                  />
                ))}
              </>
            )}
          />
        </div>
      </div>
      {toolbar}
    </div>
  );
});

export function mountReadonlyCanvas(container: Element, props: ReadonlyCanvasProps) {
  const root = createRoot(container);
  // React commits asynchronously; calls made before the canvas exists run once it does.
  let api: ReadonlyCanvasApi | null = null;
  const pending: ((api: ReadonlyCanvasApi) => void)[] = [];
  const call = (run: (api: ReadonlyCanvasApi) => void) => {
    if (api) run(api);
    else pending.push(run);
  };
  root.render(
    <ReadonlyCanvas
      {...props}
      ref={value => {
        api = value;
        if (value) for (const run of pending.splice(0)) run(value);
      }}
    />,
  );
  return {
    fitAll: () => call(a => a.fitAll()),
    zoomBy: (factor: number, point?: { x: number; y: number }) => call(a => a.zoomBy(factor, point)),
    flyTo: (id: string) => call(a => a.flyTo(id)),
    setSelected: (id: string | null) => call(a => a.setSelected(id)),
    setCommentCounts: (counts: Record<string, number>) => call(a => a.setCommentCounts(counts)),
    getViewport: () => api?.getViewport() ?? props.manifest.viewport ?? { x: 0, y: 0, zoom: 1 },
    destroy: () => root.unmount(),
  };
}
