import {
  memo,
  startTransition,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { CanvasNode, Viewport } from "../../../../packages/shared/ipc/types";
import {
  CANVAS_REVEAL_BATCH,
  nextCanvasReveal,
  retainCanvasActivity,
  type CanvasActivityRetentionState,
} from "./canvas-activity";
import { canvasPaintOrder, isNodePlaceholder, visibleCanvasNodes } from "./canvas-spatial";
import { canvasImageEdge } from "./canvas-camera";

export interface CanvasCardSceneState {
  viewport: Viewport;
  /** Zoom after the camera has rested; image derivatives follow it, never a moving gesture. */
  imageZoom: number;
  paintedNodes: readonly CanvasNode[];
  skeletonNodes: readonly CanvasNode[];
  visibleIds: ReadonlySet<string>;
  webpagePreviewIds: ReadonlySet<string>;
  placeholders: ReadonlyMap<string, boolean>;
}

export interface CanvasCardSceneProps {
  projectId: string;
  viewport: Viewport;
  displayNodes: readonly CanvasNode[];
  size: { width: number; height: number };
  selection: readonly string[];
  activeIds: ReadonlySet<string>;
  pinned: readonly string[];
  expandedStackIds: ReadonlySet<string>;
  /** Every nonviewport dependency used by render; callbacks must use committed action proxies. */
  identity: readonly unknown[];
  /** Reference picking and other screen-positioned content need every exact viewport. */
  preciseViewport?: boolean;
  render: (state: CanvasCardSceneState) => ReactNode;
}

function sameArray(left: readonly unknown[], right: readonly unknown[]) {
  return (
    left === right || (left.length === right.length && left.every((value, index) => Object.is(value, right[index])))
  );
}

function sameSet(left: ReadonlySet<string>, right: ReadonlySet<string>) {
  return left === right || (left.size === right.size && [...left].every(id => right.has(id)));
}

function sameMap(left: ReadonlyMap<string, boolean>, right: ReadonlyMap<string, boolean>) {
  return left === right || (left.size === right.size && [...left].every(([id, value]) => right.get(id) === value));
}

function sameViewport(left: Viewport, right: Viewport) {
  return left === right || (left.x === right.x && left.y === right.y && left.zoom === right.zoom);
}

interface PaintProps {
  state: CanvasCardSceneState;
  identity: readonly unknown[];
  semantics: readonly number[];
  preciseViewport: boolean;
  render: CanvasCardSceneProps["render"];
}

const Paint = memo(
  function Paint({ state, render }: PaintProps) {
    return render(state);
  },
  (previous, next) =>
    sameArray(previous.identity, next.identity) &&
    previous.state.paintedNodes === next.state.paintedNodes &&
    previous.state.skeletonNodes === next.state.skeletonNodes &&
    previous.state.visibleIds === next.state.visibleIds &&
    previous.state.webpagePreviewIds === next.state.webpagePreviewIds &&
    previous.state.placeholders === next.state.placeholders &&
    sameArray(previous.semantics, next.semantics) &&
    previous.preciseViewport === next.preciseViewport &&
    (!next.preciseViewport || sameViewport(previous.state.viewport, next.state.viewport)),
);

/** Only changes that affect card JSX invalidate Paint; world transforms remain live in the host. */
function cardSemantics(node: CanvasNode, viewport: Viewport, imageZoom: number, size: CanvasCardSceneProps["size"]) {
  const zoom = viewport.zoom;
  const overview = zoom < 0.4 || (node.kind === "audio" && (node.width * zoom < 160 || node.height * zoom < 100));
  const readablePlaylist =
    node.kind === "playlist" && zoom >= 0.4 && node.width * zoom >= 240 && node.height * zoom >= 120;
  const textPreview = node.kind === "text" && cardIntersectsViewport(node, viewport, size);
  // Offscreen retained cards stay at 512 (Canvas render); only visible ones follow the settled zoom.
  const imageEdge = node.kind === "image" ? canvasImageEdge(node, imageZoom) : undefined;
  return (
    Number(overview) |
    (Number(readablePlaylist) << 1) |
    (Number(textPreview) << 2) |
    ((imageEdge === 512 ? 1 : imageEdge === 1024 ? 2 : imageEdge === "original" ? 3 : 0) << 3)
  );
}

export function cardIntersectsViewport(
  node: CanvasNode,
  viewport: Viewport,
  size: CanvasCardSceneProps["size"],
  margin = 0,
) {
  const { x, y, zoom } = viewport;
  return (
    node.x * zoom + x < size.width + margin &&
    (node.x + node.width) * zoom + x > -margin &&
    node.y * zoom + y < size.height + margin &&
    (node.y + node.height) * zoom + y > -margin
  );
}

/** Switch image derivatives and release edge-retained webpages once the camera rests. */
function useSettledViewport({ x, y, zoom }: Viewport) {
  const pose = useMemo(() => ({ x, y, zoom }), [x, y, zoom]);
  const [settled, setSettled] = useState(pose);
  useEffect(() => {
    if (settled === pose) return;
    const timer = setTimeout(() => setSettled(pose), 180);
    return () => clearTimeout(timer);
  }, [pose, settled]);
  return { zoom: settled.zoom, moving: settled !== pose };
}

const RetainedScene = memo(
  function RetainedScene(props: CanvasCardSceneProps) {
    const { viewport, size, selection, activeIds, pinned, expandedStackIds } = props;
    const { zoom: imageZoom, moving } = useSettledViewport(viewport);
    const nodes = useMemo(() => [...props.displayNodes], [props.displayNodes]);
    const paintOrder = useMemo(() => canvasPaintOrder(nodes, nodes), [nodes]);
    const availableIds = useMemo(() => new Set(nodes.filter(node => !node.stackId).map(node => node.id)), [nodes]);
    const [tick, setTick] = useState(0);
    const scheduledFrame = useRef<number | undefined>(undefined);
    useLayoutEffect(
      () => () => {
        if (scheduledFrame.current !== undefined) cancelAnimationFrame(scheduledFrame.current);
        scheduledFrame.current = undefined;
      },
      [],
    );
    const committed = useRef<{
      retention: CanvasActivityRetentionState;
      visibleIds: ReadonlySet<string>;
      webpagePreviewIds: ReadonlySet<string>;
      paintedNodes: readonly CanvasNode[];
      placeholders: ReadonlyMap<string, boolean>;
      candidateIds: ReadonlySet<string>;
      forcedIds: ReadonlySet<string>;
      skeletonNodes: readonly CanvasNode[];
      tick: number;
    }>({
      retention: { ids: [], recentlyVisibleIds: [] },
      visibleIds: new Set(),
      webpagePreviewIds: new Set(),
      paintedNodes: [],
      placeholders: new Map(),
      candidateIds: new Set(),
      forcedIds: new Set(),
      skeletonNodes: [],
      tick: -1,
    });
    const previous = committed.current;
    // Reveal ticks do not move the camera or change the model. Reuse spatial
    // filtering and distance ordering across the entire reveal sequence.
    const candidateIds = useMemo(() => {
      const centerX = (size.width / 2 - viewport.x) / viewport.zoom;
      const centerY = (size.height / 2 - viewport.y) / viewport.zoom;
      const distance = (node: CanvasNode) =>
        (node.x + node.width / 2 - centerX) ** 2 + (node.y + node.height / 2 - centerY) ** 2;
      const candidates = visibleCanvasNodes(
        nodes,
        viewport,
        size,
        [...selection],
        200,
        pinned,
        expandedStackIds,
        committed.current.candidateIds,
      ).sort((a, b) => Number(b.kind === "group") - Number(a.kind === "group") || distance(a) - distance(b));
      return new Set(candidates.map(node => node.id));
    }, [nodes, viewport.x, viewport.y, viewport.zoom, size.width, size.height, selection, pinned, expandedStackIds]);
    const forcedIds = new Set([...selection, ...activeIds, ...pinned, ...expandedStackIds]);
    // Repeated/abandoned renders preview the same batch. Unrelated commits must
    // not release another batch before the scheduled animation frame commits.
    const advance =
      tick !== previous.tick ||
      !sameSet(candidateIds, previous.candidateIds) ||
      !sameSet(forcedIds, previous.forcedIds);
    const retained = new Set(previous.retention.ids);
    const retainedImages = new Set(
      nodes
        .filter(node => node.kind === "image" && retained.has(node.id) && previous.placeholders.get(node.id) === false)
        .map(node => node.id),
    );
    const { revealed: visibleIds, pending } = nextCanvasReveal(
      previous.visibleIds,
      [...candidateIds],
      forcedIds,
      advance ? CANVAS_REVEAL_BATCH : 0,
      retainedImages,
    );
    const pendingIds = new Set(pending);
    const nextSkeletonNodes = paintOrder.filter(node => pendingIds.has(node.id));
    const skeletonNodes = sameArray(previous.skeletonNodes, nextSkeletonNodes)
      ? previous.skeletonNodes
      : nextSkeletonNodes;
    const retention = retainCanvasActivity(previous.retention, [...visibleIds], availableIds);
    const nextPaintedNodes = useMemo(() => {
      const retainedIds = new Set(retention.ids);
      return paintOrder.filter(node => retainedIds.has(node.id));
    }, [paintOrder, retention.ids]);
    const paintedNodes = sameArray(previous.paintedNodes, nextPaintedNodes) ? previous.paintedNodes : nextPaintedNodes;
    const nextPlaceholders = new Map(
      paintedNodes.map(node => [
        node.id,
        previous.placeholders.get(node.id) === false
          ? false
          : !visibleIds.has(node.id)
            ? true
            : isNodePlaceholder(node, viewport.zoom, activeIds.has(node.id)),
      ]),
    );
    const placeholders = sameMap(previous.placeholders, nextPlaceholders) ? previous.placeholders : nextPlaceholders;
    // A guest that was already visible can cross the display edge during a gesture.
    // Keep it near that edge until the gesture settles, without starting offscreen guests.
    const nextWebpagePreviewIds = new Set(
      paintedNodes
        .filter(
          node =>
            node.kind === "html" &&
            visibleIds.has(node.id) &&
            !placeholders.get(node.id) &&
            cardIntersectsViewport(node, viewport, size, moving && previous.webpagePreviewIds.has(node.id) ? 200 : 0),
        )
        .map(node => node.id),
    );
    const webpagePreviewIds = sameSet(previous.webpagePreviewIds, nextWebpagePreviewIds)
      ? previous.webpagePreviewIds
      : nextWebpagePreviewIds;
    useLayoutEffect(() => {
      committed.current = {
        retention,
        visibleIds,
        paintedNodes,
        placeholders,
        webpagePreviewIds,
        candidateIds,
        forcedIds,
        skeletonNodes,
        tick,
      };
      if (pending.length === 0) {
        if (scheduledFrame.current !== undefined) cancelAnimationFrame(scheduledFrame.current);
        scheduledFrame.current = undefined;
      } else if (scheduledFrame.current === undefined) {
        scheduledFrame.current = requestAnimationFrame(() => {
          scheduledFrame.current = undefined;
          startTransition(() => setTick(value => value + 1));
        });
      }
    });
    const state = { viewport, imageZoom, paintedNodes, skeletonNodes, visibleIds, webpagePreviewIds, placeholders };
    return (
      <Paint
        state={state}
        identity={props.identity}
        render={props.render}
        semantics={paintedNodes.map(node =>
          visibleIds.has(node.id) ? cardSemantics(node, viewport, imageZoom, size) : 0,
        )}
        preciseViewport={Boolean(props.preciseViewport || nodes.some(node => node.kind === "stack"))}
      />
    );
  },
  (previous, next) =>
    previous.projectId === next.projectId &&
    sameViewport(previous.viewport, next.viewport) &&
    previous.size.width === next.size.width &&
    previous.size.height === next.size.height &&
    sameArray(previous.displayNodes, next.displayNodes) &&
    sameArray(previous.selection, next.selection) &&
    sameSet(previous.activeIds, next.activeIds) &&
    sameArray(previous.pinned, next.pinned) &&
    sameSet(previous.expandedStackIds, next.expandedStackIds) &&
    sameArray(previous.identity, next.identity) &&
    previous.preciseViewport === next.preciseViewport,
);

/** A cheap urgent render; only this bridge and its card subtree rerender when deferred visibility catches up. */
export function CanvasCardScene(props: CanvasCardSceneProps) {
  const source = useMemo(
    () => ({ projectId: props.projectId, viewport: props.viewport }),
    [props.projectId, props.viewport],
  );
  const deferred = useDeferredValue(source);
  // A project's first render must never visit nodes through the prior project's view.
  const viewport = deferred.projectId === props.projectId ? deferred.viewport : props.viewport;
  return <RetainedScene key={props.projectId} {...props} viewport={viewport} />;
}
