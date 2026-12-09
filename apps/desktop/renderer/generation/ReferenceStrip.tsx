import { resolveMediaUrl } from "../../../../packages/shared/media/media-url";
import {
  Fragment,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { ArrowLeftRight, Plus, X } from "lucide-react";
import type { GenerationReference, MediaAsset, Project } from "../../../../packages/shared/ipc/types";
import { orderedReferences } from "../../../../packages/shared/domain/references";
import { resultBatchForRoot } from "../../../../packages/shared/domain/result-batch";
import { useDesktopMessage } from "../shared-ui/desktop-language";
import type { Dispatch } from "../App";
import { registerProjectDraft } from "../canvas/draft-registry";
import { HoverPreviewBody, hoverMedia, hoverPreviewPosition, type HoverMedia } from "./reference-hover-preview";
import {
  createReferencePointerSort,
  type ReferencePointerVisual,
} from "./reference-pointer-sort";
import { KindIcon } from "../canvas/ui";
import { useVideoPoster } from "../canvas/use-video-poster";
import "./reference-strip.css";

function VideoReferenceThumbnail({ asset }: { asset: MediaAsset }) {
  const poster = useVideoPoster(asset.id, asset.url);
  return poster.status === "ready" && poster.url ? (
    <img src={resolveMediaUrl(poster.url)} alt="" draggable={false} />
  ) : (
    <KindIcon kind="video" size={18} />
  );
}

interface ReferenceStripProps {
  project: Project;
  nodeId: string;
  dispatch: Dispatch;
  notify: (message: string) => void;
  disabled?: boolean;
  onPendingChange?: (pending: boolean) => void;
  onActivateReference?: (reference: GenerationReference, label: string) => void;
  onLocateReference?: (nodeId: string) => Promise<boolean>;
  onRemove?: (reference: GenerationReference) => Promise<Project | undefined>;
  frameSlots?: {
    count: 1 | 2;
    onAdd: (slot: 0 | 1) => void;
    onSwap?: () => Promise<Project | undefined>;
  };
}

function locked(project: Project, nodeId: string) {
  const byId = new Map(project.nodes.map((node) => [node.id, node]));
  let node = byId.get(nodeId);
  const visited = new Set<string>();
  if (!node) return true;
  while (node) {
    if (node.locked || visited.has(node.id)) return true;
    visited.add(node.id);
    if (!node.parentId) return false;
    node = byId.get(node.parentId);
    if (!node) return true;
  }
  return true;
}

function blocked(project: Project, nodeId: string) {
  return (
    locked(project, nodeId) ||
    project.tasks.some(
      (task) =>
        (task.nodeId === nodeId || task.resultNodeId === nodeId) &&
        (task.status === "queued" || task.status === "running"),
    )
  );
}

/** Geometry, titles and task progress are not input changes. Asset versions,
 * source kinds/text, edge roles/order and the target identity are. */
function inputIdentity(project: Project, nodeId: string) {
  const byId = new Map(project.nodes.map((node) => [node.id, node]));
  return JSON.stringify([
    project.id,
    nodeId,
    byId.get(nodeId)?.kind ?? null,
    blocked(project, nodeId),
    orderedReferences(project, nodeId).map((reference) => {
      const source = byId.get(reference.sourceNodeId);
      return [
        reference.edgeId,
        reference.sourceNodeId,
        reference.role,
        reference.sourceMemberId ?? null,
        reference.assetId ?? null,
        source?.kind ?? null,
        source?.kind === "text" ? (source.text ?? "") : null,
      ];
    }),
  ]);
}

type Intent = {
  epoch: number;
  identity: string;
  projectId: string;
  nodeId: string;
  edgeIds: string[];
  references: GenerationReference[];
  edgeId: string;
};

type FocusRequest = {
  token: object;
  projectId: string;
  nodeId: string;
  element: HTMLButtonElement;
  order: string;
};

type ReferencePreview = {
  edgeId: string;
  identity: string;
  media: HoverMedia;
  left: number;
  top: number;
  width: number;
  height: number;
};

function previewIdentity(project: Project, nodeId: string, edgeId: string) {
  const reference = orderedReferences(project, nodeId).find(
    (item) => item.edgeId === edgeId,
  );
  const source = project.nodes.find(
    (item) => item.id === reference?.sourceNodeId,
  );
  const target = project.nodes.find((item) => item.id === nodeId);
  return JSON.stringify([
    inputIdentity(project, nodeId),
    project.viewport,
    target && [target.x, target.y, target.width, target.height],
    source,
    reference?.assetId ? project.assets[reference.assetId] : null,
  ]);
}

/** Controlled by native project acknowledgements; dragging only marks a drop
 * target and never changes the shown order before a successful native write. */
export function ReferenceStrip({
  project,
  nodeId,
  dispatch,
  notify,
  disabled = false,
  onPendingChange,
  onActivateReference,
  onLocateReference,
  onRemove,
  frameSlots,
}: ReferenceStripProps) {
  const t = useDesktopMessage();
  const refs = orderedReferences(project, nodeId);
  const byId = new Map(project.nodes.map((node) => [node.id, node]));
  const identity = inputIdentity(project, nodeId);
  const scope = useRef({
    identity,
    externalIdentity: identity,
    epoch: 0,
    alive: true,
  });
  if (scope.current.identity !== identity) {
    scope.current.identity = identity;
    scope.current.externalIdentity = identity;
    scope.current.epoch++;
  }
  const latest = useRef({ project, nodeId, dispatch, notify, disabled, t });
  latest.current = { project, nodeId, dispatch, notify, disabled, t };
  const previewExternalProject = useRef(project);
  const previewRenderedProject = useRef(project);
  if (previewRenderedProject.current !== project) {
    previewRenderedProject.current = project;
    previewExternalProject.current = project;
  }
  const drag = useRef<Intent | undefined>(undefined);
  const pointerSort = useRef<
    ReturnType<typeof createReferencePointerSort<Intent>> | undefined
  >(undefined);
  const [pointerVisual, setPointerVisual] = useState<
    ReferencePointerVisual | undefined
  >(undefined);
  const request = useRef<object | undefined>(undefined);
  const strip = useRef<HTMLDivElement>(null);
  const focusRequest = useRef<FocusRequest | undefined>(undefined);
  const [pending, setPending] = useState(false);
  const [over, setOver] = useState<string | undefined>(undefined);
  const [preview, setPreview] = useState<ReferencePreview | undefined>(
    undefined,
  );
  const previewRef = useRef<ReferencePreview | undefined>(undefined);
  const descriptionId = useId();
  const previewId = useId();
  const hardDisabled = disabled || blocked(project, nodeId);
  const unavailable = hardDisabled || pending;

  const hidePreview = () => {
    previewRef.current = undefined;
    setPreview(undefined);
  };
  const showPreview = (edgeId: string, anchor: HTMLButtonElement) => {
    if (
      pending ||
      request.current ||
      drag.current ||
      pointerSort.current?.active ||
      scope.current.externalIdentity !== identity ||
      previewIdentity(previewExternalProject.current, nodeId, edgeId) !==
        previewIdentity(project, nodeId, edgeId)
    )
      return;
    const reference = refs.find((item) => item.edgeId === edgeId);
    const source = reference && byId.get(reference.sourceNodeId);
    const asset = reference?.assetId
      ? project.assets[reference.assetId]
      : undefined;
    const media = source && hoverMedia(source, asset, reference?.sourceMemberId
      ? `${source.title} · ${byId.get(reference.sourceMemberId)?.title ?? t("reference.invalidVersion")}`
      : source.title, reference?.text);
    if (!media) {
      hidePreview();
      return;
    }
    const next = {
      edgeId,
      identity: previewIdentity(project, nodeId, edgeId),
      media,
      ...hoverPreviewPosition(media, anchor.getBoundingClientRect()),
    };
    previewRef.current = next;
    setPreview(next);
  };
  const visiblePreview =
    preview &&
    !pending &&
    !drag.current &&
    !pointerSort.current?.active &&
    scope.current.externalIdentity === identity &&
    preview.identity ===
      previewIdentity(previewExternalProject.current, nodeId, preview.edgeId) &&
    preview.identity === previewIdentity(project, nodeId, preview.edgeId)
      ? preview
      : undefined;

  useEffect(() => {
    if (previewRef.current && !visiblePreview) hidePreview();
  });

  useLayoutEffect(() => {
    const remembered = focusRequest.current;
    if (!remembered) return;
    if (
      remembered.projectId !== project.id ||
      remembered.nodeId !== nodeId ||
      hardDisabled
    ) {
      focusRequest.current = undefined;
      return;
    }
    if (
      JSON.stringify(refs.map((reference) => reference.edgeId)) !==
      remembered.order
    )
      return;
    focusRequest.current = undefined;
    // Chromium can blur a focused keyed child while React moves it. Restore
    // only that same handle after its acknowledged order is rendered, and only
    // if no user focus/pointer/Tab/window transfer has relinquished ownership.
    if (
      remembered.element.isConnected &&
      (document.activeElement === document.body ||
        document.activeElement === document.documentElement)
    )
      remembered.element.focus({ preventScroll: true });
  });

  useEffect(() => {
    scope.current.alive = true;
    const relinquishFocus = () => {
      focusRequest.current = undefined;
    };
    const focusChanged = (event: FocusEvent) => {
      if (event.target !== focusRequest.current?.element) relinquishFocus();
    };
    const focusTraversal = (event: KeyboardEvent) => {
      if (event.key === "Tab") relinquishFocus();
      if (event.key === "Escape") hidePreview();
    };
    document.addEventListener("pointerdown", relinquishFocus, true);
    document.addEventListener("focusin", focusChanged, true);
    document.addEventListener("keydown", focusTraversal, true);
    window.addEventListener("blur", relinquishFocus);
    window.addEventListener("blur", hidePreview);
    window.addEventListener("resize", hidePreview);
    // Capture catches scrolls from both the reference strip and any ancestor.
    window.addEventListener("scroll", hidePreview, true);
    // Native events invalidate a drag/read immediately, even before React
    // renders a project switch (including switch-away-and-back in one tick).
    const remove = window.studio.onProject?.((next) => {
      previewExternalProject.current = next;
      const nextIdentity = inputIdentity(next, latest.current.nodeId);
      if (nextIdentity !== scope.current.externalIdentity) {
        scope.current.externalIdentity = nextIdentity;
        scope.current.epoch++;
        pointerSort.current?.cancel();
      }
      const currentPreview = previewRef.current;
      if (
        currentPreview &&
        currentPreview.identity !==
          previewIdentity(next, latest.current.nodeId, currentPreview.edgeId)
      )
        hidePreview();
    });
    return () => {
      scope.current.alive = false;
      scope.current.epoch++;
      drag.current = undefined;
      pointerSort.current?.cancel();
      relinquishFocus();
      document.removeEventListener("pointerdown", relinquishFocus, true);
      document.removeEventListener("focusin", focusChanged, true);
      document.removeEventListener("keydown", focusTraversal, true);
      window.removeEventListener("blur", relinquishFocus);
      window.removeEventListener("blur", hidePreview);
      window.removeEventListener("resize", hidePreview);
      window.removeEventListener("scroll", hidePreview, true);
      remove?.();
    };
  }, []);

  const isCurrent = (intent: Intent) =>
    scope.current.alive &&
    scope.current.epoch === intent.epoch &&
    scope.current.identity === intent.identity &&
    scope.current.externalIdentity === intent.identity &&
    !latest.current.disabled &&
    !blocked(latest.current.project, latest.current.nodeId);
  const begin = (edgeId: string): Intent | undefined => {
    if (unavailable || request.current) return;
    const intent = {
      epoch: scope.current.epoch,
      identity,
      projectId: project.id,
      nodeId,
      edgeIds: refs.map((reference) => reference.edgeId),
      references: refs.map((reference) => ({ ...reference })),
      edgeId,
    };
    return isCurrent(intent) ? intent : undefined;
  };
  const writeReferenceOrder = async (
    intent: Intent,
    edgeIds: string[],
    save: () => Promise<Project | undefined>,
    matches = (saved: Project) =>
      JSON.stringify(
        orderedReferences(saved, intent.nodeId).map(
          (reference) => reference.edgeId,
        ),
      ) === JSON.stringify(edgeIds),
  ) => {
    if (request.current) return;
    if (!isCurrent(intent)) {
      if (scope.current.alive && latest.current.project.id === intent.projectId)
        latest.current.notify(latest.current.t("reference.reorderChanged"));
      return;
    }
    const token = {};
    let acknowledged = false;
    request.current = token;
    hidePreview();
    setPending(true);
    onPendingChange?.(true);
    const release = registerProjectDraft(
      intent.projectId,
      `reference-order:${intent.nodeId}:${descriptionId}`,
      async () => request.current !== token,
    );
    try {
      const fresh = await window.studio.loadProject();
      if (
        !isCurrent(intent) ||
        inputIdentity(fresh, intent.nodeId) !== intent.identity
      ) {
        if (
          scope.current.alive &&
          latest.current.project.id === intent.projectId
        )
          latest.current.notify(
            latest.current.t("reference.reorderStale"),
          );
        return;
      }
      const focused = document.activeElement;
      if (
        focused instanceof HTMLButtonElement &&
        strip.current?.contains(focused) &&
        focused.dataset.referenceEdgeId === intent.edgeId
      )
        focusRequest.current = {
          token,
          projectId: intent.projectId,
          nodeId: intent.nodeId,
          element: focused,
          order: JSON.stringify(edgeIds),
        };
      const saved = await save();
      if (!saved || saved.id !== intent.projectId || !matches(saved)) {
        if (
          scope.current.alive &&
          latest.current.project.id === intent.projectId
        )
          latest.current.notify(latest.current.t("reference.reorderFailed"));
      } else acknowledged = true;
    } catch {
      if (scope.current.alive && latest.current.project.id === intent.projectId)
        latest.current.notify(latest.current.t("reference.reorderFailed"));
    } finally {
      if (!acknowledged && focusRequest.current?.token === token)
        focusRequest.current = undefined;
      if (request.current === token) request.current = undefined;
      release();
      if (scope.current.alive) {
        setPending(false);
        onPendingChange?.(false);
      }
    }
  };

  const reorder = (intent: Intent, edgeIds: string[]) =>
    latest.current.dispatch(
      {
        type: "reorder_references",
        nodeId: intent.nodeId,
        edgeIds,
        expectedEdgeIds: intent.edgeIds,
        expectedReferences: intent.references,
      },
      { projectId: intent.projectId },
    );
  const move = async (intent: Intent, targetId: string) => {
    const from = intent.edgeIds.indexOf(intent.edgeId);
    const to = intent.edgeIds.indexOf(targetId);
    if (from < 0 || to < 0 || from === to) return;
    const edgeIds = [...intent.edgeIds];
    edgeIds.splice(to, 0, edgeIds.splice(from, 1)[0]);
    return writeReferenceOrder(intent, edgeIds, () => reorder(intent, edgeIds));
  };

  const remove = (reference: GenerationReference) => {
    const save = () =>
      onRemove
        ? onRemove(reference)
        : dispatch(
            { type: "delete_edges", ids: [reference.edgeId] },
            { projectId: project.id },
          );
    const intent = begin(reference.edgeId);
    if (intent)
      return writeReferenceOrder(
        intent,
        intent.edgeIds.filter((id) => id !== reference.edgeId),
        save,
        (saved) => {
          const remaining = orderedReferences(saved, intent.nodeId);
          return (
            remaining.length === intent.edgeIds.length - 1 &&
            remaining.every(
              (item) =>
                item.edgeId !== reference.edgeId &&
                intent.edgeIds.includes(item.edgeId),
            )
          );
        },
      );
  };

  const activationTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const cancelActivation = () => {
    clearTimeout(activationTimer.current);
    activationTimer.current = undefined;
  };
  useEffect(() => cancelActivation, [identity]);
  const activate = (intent: Intent) => {
    if (!isCurrent(intent) || request.current) return;
    const reference = intent.references.find(
      (item) => item.edgeId === intent.edgeId,
    );
    if (reference)
      onActivateReference?.(
        reference,
        reference.sourceMemberId
          ? `${byId.get(reference.sourceNodeId)?.title ?? t("reference.expired")} · ${byId.get(reference.sourceMemberId)?.title ?? t("reference.invalidVersion")}`
          : byId.get(reference.sourceNodeId)?.title ?? t("reference.expired"),
      );
  };
  const scheduleActivation = (intent: Intent) => {
    cancelActivation();
    if (!onLocateReference) return activate(intent);
    // Leave the prompt untouched until the double-click gesture is resolved.
    activationTimer.current = setTimeout(() => activate(intent), 500);
  };
  const pointerCallbacks = useRef({ isCurrent, move, showPreview, activate: scheduleActivation });
  pointerCallbacks.current = { isCurrent, move, showPreview, activate: scheduleActivation };
  useLayoutEffect(() => {
    const controller = createReferencePointerSort<Intent>({
      valid: (intent) =>
        !request.current && pointerCallbacks.current.isCurrent(intent),
      strip: () => strip.current,
      change: (visual) => {
        setPointerVisual(visual);
        setOver(visual?.targetId);
        hidePreview();
      },
      commit: (intent, targetId) => {
        void pointerCallbacks.current.move(intent, targetId);
      },
      click: (intent, anchor, pointerType) => {
        if (pointerType !== "touch")
          pointerCallbacks.current.showPreview(intent.edgeId, anchor);
        pointerCallbacks.current.activate(intent);
      },
    });
    pointerSort.current = controller;
    return () => {
      controller.cancel();
      if (pointerSort.current === controller) pointerSort.current = undefined;
    };
  }, []);
  useLayoutEffect(() => {
    if (frameSlots) {
      pointerSort.current?.cancel();
      drag.current = undefined;
      setOver(undefined);
    } else pointerSort.current?.validate();
  }, [hardDisabled, identity, frameSlots?.count]);

  const draggedReference =
    pointerVisual && refs.find((item) => item.edgeId === pointerVisual.edgeId);
  const draggedSource =
    draggedReference && byId.get(draggedReference.sourceNodeId);
  const draggedAsset = draggedReference?.assetId
    ? project.assets[draggedReference.assetId]
    : undefined;

  if (refs.length === 0 && !frameSlots) return null;
  const frames = frameSlots
    ? [
        refs.find(
          (reference) =>
            reference.role === "first-frame" &&
            Boolean(reference.assetId && project.assets[reference.assetId]?.kind === "image"),
        ),
        ...(frameSlots.count === 2
          ? [
              refs.find(
                (reference) =>
                  reference.role === "last-frame" &&
                  Boolean(reference.assetId && project.assets[reference.assetId]?.kind === "image"),
              ),
            ]
          : []),
      ]
    : [];
  const extraReferences = frameSlots
    ? refs.filter(
        (reference) =>
          !frames.includes(reference) &&
          !(
            reference.role === "reference" &&
            byId.get(reference.sourceNodeId)?.kind === "text"
          ),
      )
    : [];
  const slots = frameSlots ? [...frames, ...extraReferences] : refs;
  const canSwap =
    frameSlots?.count === 2 &&
    !!frameSlots.onSwap &&
    extraReferences.length === 0 &&
    frames.every(Boolean);
  const swap = frameSlots?.count === 2 && (
    <button
      type="button"
      className="reference-strip-swap"
      aria-label={t("reference.swap")}
      title={t("reference.swap")}
      disabled={unavailable || !canSwap}
      onClick={() => {
        const [first, last] = frames;
        if (!canSwap || !first || !last || !frameSlots?.onSwap) return;
        const intent = begin(first.edgeId);
        const edgeIds = [last.edgeId, first.edgeId];
        if (intent)
          void writeReferenceOrder(
            intent,
            edgeIds,
            frameSlots.onSwap,
            (saved) => {
              const savedRefs = orderedReferences(saved, intent.nodeId);
              return (
                savedRefs.some(
                  (reference) =>
                    reference.edgeId === first.edgeId &&
                    reference.role === "last-frame",
                ) &&
                savedRefs.some(
                  (reference) =>
                    reference.edgeId === last.edgeId &&
                    reference.role === "first-frame",
                )
              );
            },
          );
      }}
    >
      <ArrowLeftRight size={14} />
    </button>
  );

  return (
    <div
      ref={strip}
      className="reference-strip"
      role="group"
      aria-label={frameSlots ? t("reference.frameSlots") : t("reference.order")}
      aria-busy={pending}
      data-frame-slots={frameSlots?.count}
      data-pointer-sorting={!!pointerVisual || undefined}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
      onKeyUp={(event) => event.stopPropagation()}
      onDragOver={(event) => {
        event.preventDefault();
        event.stopPropagation();
      }}
      onDrop={(event) => {
        event.preventDefault();
        event.stopPropagation();
        drag.current = undefined;
        setOver(undefined);
      }}
      onDragEnd={(event) => {
        event.stopPropagation();
        drag.current = undefined;
        setOver(undefined);
      }}
    >
      <span id={descriptionId} className="reference-strip-description">
        {frameSlots
          ? t("reference.frameHelp")
          : t("reference.sortHelp")}
        {pending ? t("reference.savingOrder") : ""}
        {onLocateReference ? t("reference.locateHelp") : ""}
      </span>
      {slots.map((reference, index) => {
        const label =
          frameSlots && index < frameSlots.count
            ? index === 0
              ? t("reference.first")
              : t("reference.last")
            : t("reference.numbered", { number: index + 1 });
        if (!reference)
          return (
            <Fragment key={`empty-${index}`}>
              {index === 1 && swap}
              <button
                type="button"
                className="reference-strip-empty"
                aria-label={t("reference.addSlot", { label })}
                title={t("reference.chooseSlot", { label: label.toLocaleLowerCase() })}
                disabled={unavailable}
                onClick={() => {
                  if (!request.current) frameSlots?.onAdd(index as 0 | 1);
                }}
              >
                <Plus size={16} />
              </button>
            </Fragment>
          );
        const source = byId.get(reference.sourceNodeId);
        const asset = reference.assetId
          ? project.assets[reference.assetId]
          : undefined;
        const imageNumber = asset?.kind === "image"
          ? slots.slice(0, index + 1).filter(item => item?.assetId && project.assets[item.assetId]?.kind === "image").length
          : undefined;
        const title = reference.sourceMemberId
          ? `${source?.title ?? t("reference.expired")} · ${byId.get(reference.sourceMemberId)?.title ?? t("reference.invalidVersion")}`
          : source?.title ?? t("reference.expired");
        return (
          <Fragment key={reference.edgeId}>
            {index === 1 && swap}
            <div className="reference-strip-item"
              onPointerEnter={event => {
                const anchor = event.currentTarget.querySelector<HTMLButtonElement>(".reference-strip-handle");
                if (anchor) showPreview(reference.edgeId, anchor);
              }}
              onPointerLeave={() => hidePreview()}
            >
              <button
                type="button"
                className="reference-strip-handle"
                data-reference-kind={source?.kind}
                data-reference-edge-id={reference.edgeId}
                data-reference-member-id={reference.sourceMemberId}
                data-drop-target={over === reference.edgeId || undefined}
                data-pointer-source={
                  pointerVisual?.edgeId === reference.edgeId || undefined
                }
                aria-label={`${label}：${title}`}
                title={onLocateReference ? t("reference.locateTitle", { title }) : reference.sourceMemberId ? t("reference.fixed", { title }) : imageNumber ? t("reference.imageNumber", { number: imageNumber, title }) : undefined}
                aria-describedby={
                  visiblePreview?.edgeId === reference.edgeId
                    ? `${descriptionId} ${previewId}`
                    : descriptionId
                }
                draggable={!frameSlots && !unavailable && refs.length > 1}
                disabled={hardDisabled}
                aria-disabled={unavailable}
                onPointerDown={(event) => {
                  event.stopPropagation();
                  cancelActivation();
                  if (frameSlots || drag.current) return;
                  const intent = begin(reference.edgeId);
                  if (
                    intent &&
                    pointerSort.current?.start(
                      event.nativeEvent,
                      event.currentTarget,
                      intent,
                    )
                  )
                    hidePreview();
                }}
                onClick={(event) => {
                  event.stopPropagation();
                  if (event.detail !== 0 && pointerSort.current?.consumeClick())
                    return;
                  if (pointerSort.current?.active) return;
                  const intent = begin(reference.edgeId);
                  if (intent) {
                    if (event.detail === 0) {
                      cancelActivation();
                      activate(intent);
                    }
                    else scheduleActivation(intent);
                  }
                }}
                onDoubleClick={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  cancelActivation();
                  if (!onLocateReference || unavailable || pointerSort.current?.active) return;
                  const current = orderedReferences(latest.current.project, nodeId)
                    .find(item => item.edgeId === reference.edgeId && item.sourceNodeId === reference.sourceNodeId);
                  const snapshot = latest.current.project;
                  const member = current?.sourceMemberId ? snapshot.nodes.find(item => item.id === current.sourceMemberId) : undefined;
                  const id = current?.sourceMemberId
                    ? member?.stackId === current.sourceNodeId ? member.id : undefined
                    : current?.sourceOutputIndex !== undefined
                      ? resultBatchForRoot(snapshot, current.sourceNodeId)?.members[current.sourceOutputIndex]?.id
                      : current?.sourceNodeId;
                  if (!id || !latest.current.project.nodes.some(item => item.id === id)) {
                    notify(t("reference.locateUnavailable"));
                    return;
                  }
                  hidePreview();
                  void onLocateReference(id);
                }}
                onPointerEnter={(event) =>
                  showPreview(reference.edgeId, event.currentTarget)
                }
                onPointerLeave={() => {
                  if (previewRef.current?.edgeId === reference.edgeId)
                    hidePreview();
                }}
                onFocus={(event) =>
                  showPreview(reference.edgeId, event.currentTarget)
                }
                onBlur={() => {
                  if (previewRef.current?.edgeId === reference.edgeId)
                    hidePreview();
                }}
                onDragStart={(event) => {
                  event.stopPropagation();
                  hidePreview();
                  // A physical pointer gesture owns this interaction. Retain the
                  // HTML path for accessibility/programmatic drag initiators,
                  // but never let it steal capture or create a second command.
                  if (frameSlots || pointerSort.current?.active) {
                    event.preventDefault();
                    return;
                  }
                  const intent = begin(reference.edgeId);
                  if (!intent) {
                    event.preventDefault();
                    return;
                  }
                  drag.current = intent;
                  event.dataTransfer.effectAllowed = "move";
                  event.dataTransfer.setData(
                    "application/x-studio-reference",
                    reference.edgeId,
                  );
                }}
                onDragOver={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  if (
                    !frameSlots &&
                    drag.current &&
                    !unavailable &&
                    isCurrent(drag.current)
                  ) {
                    event.dataTransfer.dropEffect = "move";
                    setOver(reference.edgeId);
                  }
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  const intent = drag.current;
                  drag.current = undefined;
                  setOver(undefined);
                  if (!frameSlots && intent)
                    void move(intent, reference.edgeId);
                }}
                onKeyDown={(event) => {
                  event.stopPropagation();
                  if (pointerSort.current?.active) {
                    if (
                      event.altKey &&
                      ["ArrowLeft", "ArrowRight"].includes(event.key)
                    )
                      event.preventDefault();
                    return;
                  }
                  if (
                    !event.altKey ||
                    !["ArrowLeft", "ArrowRight"].includes(event.key)
                  )
                    return;
                  event.preventDefault();
                  if (
                    frameSlots ||
                    event.repeat ||
                    event.nativeEvent.isComposing ||
                    event.nativeEvent.keyCode === 229 ||
                    event.metaKey ||
                    event.ctrlKey
                  )
                    return;
                  const target =
                    refs[index + (event.key === "ArrowLeft" ? -1 : 1)];
                  const intent = target && begin(reference.edgeId);
                  if (intent) void move(intent, target.edgeId);
                }}
              >
                {asset?.kind === "image" ? (
                  <img src={resolveMediaUrl(asset.url)} alt="" draggable={false} />
                ) : asset?.kind === "video" ? (
                  <VideoReferenceThumbnail asset={asset} />
                ) : (
                  <KindIcon kind={source?.kind ?? "image"} size={18} />
                )}
                {imageNumber !== undefined && <span className="reference-strip-number" aria-hidden="true">{imageNumber}</span>}
                {reference.sourceMemberId && <span className="reference-strip-version" aria-hidden="true">
                  {project.nodes.filter(item => item.stackId === source?.id).findIndex(item => item.id === reference.sourceMemberId) + 1}
                </span>}
              </button>
              <button
                type="button"
                className="reference-strip-remove"
                aria-label={frameSlots ? t("reference.removeSlot", { label, title }) : t("reference.removeItem", { title })}
                title={t("reference.remove")}
                disabled={unavailable}
                onClick={() => void remove(reference)}
              >
                <X size={9} />
              </button>
            </div>
          </Fragment>
        );
      })}
      {frameSlots && extraReferences.length > 0 && (
        <span role="status" className="reference-strip-overflow">
          {t("reference.unassigned")}
        </span>
      )}
      {pointerVisual &&
        draggedReference &&
        createPortal(
          <div
            className="reference-strip-drag-preview"
            data-composer-kind={byId.get(nodeId)?.kind}
            data-reference-kind={draggedSource?.kind}
            aria-hidden="true"
            style={{ left: pointerVisual.left, top: pointerVisual.top }}
          >
            {draggedAsset?.kind === "image" ? (
              <img src={resolveMediaUrl(draggedAsset.url)} alt="" draggable={false} />
            ) : draggedAsset?.kind === "video" ? (
              <VideoReferenceThumbnail asset={draggedAsset} />
            ) : (
              <KindIcon kind={draggedSource?.kind ?? "image"} size={18} />
            )}
          </div>,
          document.body,
        )}
      {visiblePreview &&
        createPortal(
          <div
            id={previewId}
            role="tooltip"
            className="reference-strip-preview"
            style={{
              left: visiblePreview.left,
              top: visiblePreview.top,
              width: visiblePreview.width,
              height: visiblePreview.height,
            }}
          >
            <HoverPreviewBody
              media={visiblePreview.media}
              onError={() => {
                // A late failure from the previous thumbnail must not hide a
                // newer source preview opened in the meantime.
                if (previewRef.current === visiblePreview) hidePreview();
              }}
            />
          </div>,
          document.body,
        )}
    </div>
  );
}
