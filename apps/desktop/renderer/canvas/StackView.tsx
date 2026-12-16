import { resolveMediaUrl } from "../../../../packages/shared/media/media-url";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  memo,
  type ComponentProps,
  type CSSProperties,
  type MouseEventHandler,
  type PointerEventHandler,
  type ReactNode,
} from "react";
import { useCommittedCallbacks } from "./use-committed-callbacks";
import { Download, Image, SquarePlay, Trash2 } from "lucide-react";
import type { CanvasNode, GenerationTask, MediaAsset } from "../../../../packages/shared/ipc/types";
import "./stack.css";
import { favoriteSummary } from "../../../../packages/shared/domain/favorite-title";
import { latestTaskForMediaNode } from "../../../../packages/shared/domain/slot-tasks";
import { GenerationProgress } from "../generation/GenerationProgress";
import { INLINE_STACK_GAP } from "./canvas-spatial";
import { readyStackMember } from "../../../../packages/shared/media/media-slot";
import { PromptGenerationStatus } from "../generation/PromptGenerationStatus";
import { useDesktopMessage } from "../shared-ui/desktop-language";

type Members = readonly CanvasNode[];
type Assets = Readonly<Record<string, MediaAsset>>;

type ToolbarPlacement = "base" | "right" | "left" | "below" | "clamped";
type ToolbarLayout = {
  element: HTMLElement;
  key: string;
  width: number;
  height: number;
  naturalWidth: number;
  offsetX: number;
  offsetY: number;
  shiftX: number;
  shiftY: number;
  compactWidth?: number;
  placement: ToolbarPlacement;
  dirty: boolean;
};

function StackMedia({ member, assets }: { member?: CanvasNode; assets: Assets }) {
  const asset = member?.assetId ? assets[member.assetId] : undefined;
  if (asset?.kind === "image") return <img src={resolveMediaUrl(asset.url)} alt="" draggable={false} />;
  if (asset?.kind === "video")
    return (
      <video
        key={asset.id + asset.url}
        src={resolveMediaUrl(asset.url)}
        muted
        playsInline
        preload="metadata"
        draggable={false}
      />
    );
  const Icon = member?.kind === "video" ? SquarePlay : Image;
  return <Icon className="stack-empty-icon" size={18} aria-hidden="true" />;
}

function StackCardContent({
  node,
  members,
  assets,
  tasks = [],
  zoom = 1,
  viewportX = 0,
  viewportY = 0,
  viewportWidth = 0,
  viewportHeight = 0,
  selected,
  onPointerDown,
  onOpen,
  onContextMenu,
  expanded = false,
  onPrimary,
  onDownload,
  onPreview,
  onDelete,
  onCancelTask,
  selectedMemberIds = [],
  onSelectMember,
  onUnstack,
  renderMedia,
  renderTools,
  onConnect,
  onConnectMember,
  onInputConnect,
  onSelectInput,
  onDerive,
  onDeriveMember,
  onResize,
  isUnread,
  onView,
}: {
  node: CanvasNode;
  members: Members;
  assets: Assets;
  tasks?: readonly GenerationTask[];
  zoom?: number;
  viewportX?: number;
  viewportY?: number;
  viewportWidth?: number;
  viewportHeight?: number;
  selected: boolean;
  onPointerDown: PointerEventHandler<HTMLDivElement>;
  onOpen(): void;
  onContextMenu?: MouseEventHandler<HTMLDivElement>;
  expanded?: boolean;
  onPrimary?(member: CanvasNode): void;
  onDownload?(member: CanvasNode): void;
  onPreview?(member: CanvasNode): void;
  onDelete?(member: CanvasNode): void;
  onCancelTask?(task: GenerationTask): void;
  selectedMemberIds?: readonly string[];
  onSelectMember?(member: CanvasNode): void;
  onUnstack?(): void;
  renderMedia?(member: CanvasNode): ReactNode;
  renderTools?(member: CanvasNode): ReactNode;
  onConnect?: PointerEventHandler<HTMLButtonElement>;
  onConnectMember?: (event: Parameters<PointerEventHandler<HTMLButtonElement>>[0], member: CanvasNode) => void;
  onInputConnect?: PointerEventHandler<HTMLButtonElement>;
  onSelectInput?(): void;
  onDerive?(): void;
  onDeriveMember?(member: CanvasNode): void;
  onResize?: PointerEventHandler<HTMLDivElement>;
  isUnread?(member: CanvasNode): boolean;
  onView?(member: CanvasNode): void;
}) {
  const t = useDesktopMessage();
  const press = useRef<{
    pointerId: number;
    x: number;
    y: number;
    moved: boolean;
    plain: boolean;
  } | null>(null);
  const cancelled = useRef(false);
  const inlineRef = useRef<HTMLDivElement>(null);
  const relocatedToolbar = useRef<ToolbarLayout | undefined>(undefined);
  const updateToolbarLayout = useRef<(() => void) | undefined>(undefined);
  const selectedMemberKey = selectedMemberIds.join("|");
  const hasTools = Boolean(renderTools);
  useLayoutEffect(() => {
    const root = inlineRef.current;
    const toolbar =
      node.stackInline && expanded && zoom < 0.5
        ? root?.querySelector<HTMLElement>(".inline-stack-image.member-selected .inline-stack-tools")
        : undefined;
    const row = root?.querySelector<HTMLElement>(".inline-stack-row");
    const canvas = root?.closest<HTMLElement>('[data-testid="canvas"]');
    const previous = relocatedToolbar.current;
    let previousCleared = false;
    const clearPrevious = (force = false) => {
      if (!previous || previousCleared || (!force && previous.element === toolbar)) return;
      for (const name of ["shift-x", "shift-y", "available-width"])
        previous.element.style.removeProperty(`--stack-toolbar-${name}`);
      delete previous.element.dataset.viewportCompact;
      previousCleared = true;
    };
    if (!toolbar || !row || !canvas) {
      clearPrevious(true);
      relocatedToolbar.current = undefined;
      updateToolbarLayout.current = undefined;
      return;
    }
    let pendingFrame: number | undefined;
    let disposed = false;
    const key = [
      zoom,
      node.width,
      node.height,
      node.stackPrimaryId,
      members.length,
      ...members.map(member => `${member.id}:${member.width}:${member.height}:${readyStackMember({ assets }, member)}`),
    ].join("|");
    const layout = previous?.element === toolbar ? previous : undefined;
    const update = () => {
      if (disposed) return;
      // Read all geometry before touching styles. Panning only needs grid/frame
      // rectangles; the toolbar's dimensions and offset inside the grid are stable.
      const grid = row.getBoundingClientRect();
      const frame = canvas.getBoundingClientRect();
      const composer = canvas.querySelector<HTMLElement>(".node-composer")?.getBoundingClientRect();
      let state = relocatedToolbar.current?.element === toolbar ? relocatedToolbar.current : layout;
      if (!state || state.key !== key || state.dirty) {
        const rect = toolbar.getBoundingClientRect();
        state = {
          element: toolbar,
          key,
          width: rect.width,
          height: rect.height,
          naturalWidth: state?.compactWidth === undefined ? rect.width : state.naturalWidth,
          offsetX: rect.left - grid.left - (state?.shiftX ?? 0) * zoom,
          offsetY: rect.top - grid.top - (state?.shiftY ?? 0) * zoom,
          shiftX: state?.shiftX ?? 0,
          shiftY: state?.shiftY ?? 0,
          compactWidth: state?.compactWidth,
          placement: state?.placement ?? "base",
          dirty: false,
        };
      }
      const safe = { left: frame.left + 64, top: frame.top + 56, right: frame.right - 12, bottom: frame.bottom - 12 };
      const compactWidth =
        state.naturalWidth > safe.right - safe.left ? Math.max(1, safe.right - safe.left - 2) : undefined;
      const compactChanged = compactWidth !== state.compactWidth;
      const base = { left: grid.left + state.offsetX, top: grid.top + state.offsetY };
      const width = state.width,
        height = state.height;
      const coversComposer = (x: number, y: number) =>
        Boolean(
          composer &&
          x < composer.right &&
          x + width > composer.left &&
          y < composer.bottom &&
          y + height > composer.top,
        );
      const fits = (x: number, y: number, margin = 0) =>
        x >= safe.left + margin &&
        y >= safe.top + margin &&
        x + width <= safe.right - margin &&
        y + height <= safe.bottom - margin;
      const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
      const sideY = clamp(grid.top, safe.top, safe.bottom - height);
      const sides = (
        [
          { x: grid.right + 12, placement: "right" },
          { x: grid.left - width - 12, placement: "left" },
        ] as const
      )
        .filter(side => {
          const margin = state.placement === side.placement || state.placement === "base" ? 0 : 8;
          return (
            fits(side.x, sideY) &&
            side.x >= safe.left + margin &&
            side.x + width <= safe.right - margin &&
            !coversComposer(side.x, sideY)
          );
        })
        .sort((a, b) =>
          a.placement === state.placement
            ? -1
            : b.placement === state.placement
              ? 1
              : Math.abs(a.x - base.left) - Math.abs(b.x - base.left),
        );
      let targetX = base.left,
        targetY = base.top;
      let placement: ToolbarPlacement = "base";
      if (!(fits(base.left, base.top, state.placement === "base" ? 0 : 8) && !coversComposer(base.left, base.top))) {
        if (sides.length) {
          targetX = sides[0].x;
          targetY = sideY;
          placement = sides[0].placement;
        } else {
          const belowX = clamp(base.left, safe.left, safe.right - width);
          const belowGrid = grid.bottom + 12;
          const belowY = coversComposer(belowX, belowGrid) && composer ? composer.bottom + 12 : belowGrid;
          if (fits(belowX, belowY) && !coversComposer(belowX, belowY)) {
            targetX = belowX;
            targetY = belowY;
            placement = "below";
          } else {
            // When no collision-free side exists, keep every action on screen.
            targetX = clamp(base.left, safe.left, safe.right - width);
            targetY = clamp(base.top, safe.top, safe.bottom - height);
            placement = "clamped";
          }
        }
      }
      // Write phase. A compact-width change is measured next frame, never by a
      // synchronous read after a write. ResizeObserver also invalidates async tools.
      clearPrevious();
      const set = (name: string, value: string) => {
        if (toolbar.style.getPropertyValue(name) !== value) toolbar.style.setProperty(name, value);
      };
      if (compactChanged) {
        if (compactWidth === undefined) {
          delete toolbar.dataset.viewportCompact;
          toolbar.style.removeProperty("--stack-toolbar-available-width");
        } else {
          toolbar.dataset.viewportCompact = "true";
          set("--stack-toolbar-available-width", `${compactWidth}px`);
        }
      }
      state.shiftX = (targetX - base.left) / zoom;
      state.shiftY = (targetY - base.top) / zoom;
      set("--stack-toolbar-shift-x", `${state.shiftX}px`);
      set("--stack-toolbar-shift-y", `${state.shiftY}px`);
      state.placement = placement;
      state.compactWidth = compactWidth;
      state.dirty = compactChanged;
      relocatedToolbar.current = state;
      if (compactChanged) schedule();
    };
    const schedule = () => {
      if (pendingFrame !== undefined) return;
      pendingFrame = requestAnimationFrame(() => {
        pendingFrame = undefined;
        update();
      });
    };
    updateToolbarLayout.current = () => {
      const state = relocatedToolbar.current;
      if (state?.element === toolbar) state.dirty = true;
      schedule();
    };
    update();
    return () => {
      disposed = true;
      updateToolbarLayout.current = undefined;
      if (pendingFrame !== undefined) cancelAnimationFrame(pendingFrame);
    };
  }, [
    node.stackInline,
    node.x,
    node.y,
    node.width,
    node.height,
    node.stackPrimaryId,
    expanded,
    zoom,
    viewportX,
    viewportY,
    viewportWidth,
    viewportHeight,
    selectedMemberKey,
    members,
    assets,
    hasTools,
  ]);
  useEffect(() => {
    const toolbar = relocatedToolbar.current?.element;
    if (!toolbar || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => updateToolbarLayout.current?.());
    observer.observe(toolbar);
    return () => observer.disconnect();
  }, [node.stackInline, expanded, zoom < 0.5, selectedMemberKey, hasTools]);
  {
    const uiScale = Math.min(2, 1 / Math.max(0.05, zoom));
    const videoStack = members.length > 0 && members.every(member => member.kind === "video");
    const requestedPrimary = members.find(m => m.id === node.stackPrimaryId) ?? members.at(-1);
    const primary =
      requestedPrimary && readyStackMember({ assets }, requestedPrimary)
        ? requestedPrimary
        : ([...members].reverse().find(member => readyStackMember({ assets }, member)) ?? requestedPrimary);
    const ordered = primary ? [primary, ...members.filter(m => m.id !== primary.id)] : [];
    const memberIds = new Set(members.map(member => member.id));
    const runningCount = tasks.filter(
      task =>
        (task.status === "queued" || task.status === "running") &&
        (memberIds.has(task.nodeId) || Boolean(task.resultNodeId && memberIds.has(task.resultNodeId))),
    ).length;
    return (
      <div
        ref={inlineRef}
        className={`inline-result-stack${selected ? " selected" : ""}${expanded ? " expanded" : ""}`}
        data-node-id={node.id}
        tabIndex={0}
        data-stack-overview={(expanded && zoom < 0.5) || undefined}
        style={
          {
            left: node.x,
            top: node.y,
            width: node.width,
            height: node.height,
            "--stack-ui-scale": uiScale,
            "--stack-popover-scale": 1 / Math.max(0.05, zoom),
            "--inline-stack-gap": `${INLINE_STACK_GAP}px`,
          } as CSSProperties
        }
        onPointerDown={onPointerDown}
        onContextMenu={onContextMenu}
      >
        <div className="inline-stack-heading">
          {node.title} · {t(videoStack ? "stackUi.videos" : "stackUi.images", { count: members.length })}
          {runningCount > 0 && (
            <span className="inline-stack-running"> · {t("generation.card.activeTasks", { count: runningCount })}</span>
          )}
        </div>
        {!members.length && (
          <div
            className="slot-empty"
            style={selected ? { outline: "2px solid var(--ok-primary)", outlineOffset: 2 } : undefined}
          >
            <span>{t("stackUi.empty")}</span>
            {onDelete && (
              <button
                aria-label={t("stackUi.deleteEmpty")}
                onPointerDown={e => e.stopPropagation()}
                onClick={e => {
                  e.stopPropagation();
                  onDelete(node);
                }}
              >
                {t("stackUi.deleteEmpty")}
              </button>
            )}
          </div>
        )}
        {onConnect && (
          <button
            className="slot-connect"
            aria-label={t("canvasPort.output")}
            title={t("canvasPort.outputHelp")}
            onPointerDown={e => {
              e.stopPropagation();
              onConnect(e);
            }}
            onClick={e => {
              e.stopPropagation();
              if (e.detail === 0) onDerive?.();
            }}
          >
            +
          </button>
        )}
        {onInputConnect && (
          <button
            className="slot-derive"
            aria-label={t("canvasPort.input")}
            title={t("canvasPort.inputHelp")}
            onPointerDown={e => {
              e.stopPropagation();
              onInputConnect(e);
            }}
            onClick={e => {
              e.stopPropagation();
              if (e.detail === 0) onSelectInput?.();
            }}
          >
            +
          </button>
        )}
        <div className="inline-stack-row">
          {(expanded ? ordered : ordered.slice(0, 1)).map((member, index) => (
            <div
              key={member.id}
              data-unread-result={isUnread?.(member) || undefined}
              onClickCapture={() => onView?.(expanded ? member : node)}
              onPlayCapture={() => onView?.(member)}
              className={`inline-stack-image${!expanded && members.length > 1 ? " layered" : ""}${expanded && selectedMemberIds.includes(member.id) ? " member-selected" : ""}${expanded && ((node.height * member.width) / member.height) * zoom < (videoStack ? 200 : 180) ? " compact-actions" : ""}`}
              onPointerDown={e => {
                if (expanded && e.button === 2) {
                  // Let contextmenu bubble with the actual card as its target.
                  // Outer stack pointer capture would retarget it to the container.
                  e.stopPropagation();
                  return;
                }
                if (!expanded || e.button !== 0) return;
                // Do not let the outer stack capture this pointer: capture retargets
                // the eventual click to the stack and defeats individual selection.
                e.stopPropagation();
                if ((e.target as Element).closest("button,input,textarea,[contenteditable],summary")) return;
                e.preventDefault();
                e.currentTarget.focus({ preventScroll: true });
                onSelectMember?.(member);
              }}
              onFocus={e => {
                if (expanded && e.target === e.currentTarget) onSelectMember?.(member);
              }}
              tabIndex={expanded ? 0 : undefined}
              aria-label={expanded ? t("stackUi.memberKeyboard", { title: member.title }) : undefined}
              onClick={e => {
                if (expanded && !(e.target as Element).closest("button,input,textarea,[contenteditable],summary"))
                  e.currentTarget.focus({ preventScroll: true });
              }}
              onKeyDown={e => {
                if (!expanded || e.target !== e.currentTarget || !["Delete", "Backspace"].includes(e.key)) return;
                // Never let a member deletion bubble into the whole-stack shortcut.
                e.stopPropagation();
                e.preventDefault();
                if (
                  e.repeat ||
                  e.nativeEvent.isComposing ||
                  e.metaKey ||
                  e.ctrlKey ||
                  e.altKey ||
                  e.shiftKey ||
                  document.querySelector('[role="dialog"]')
                )
                  return;
                onDelete?.(member);
              }}
              data-stack-member={member.id}
              style={
                {
                  width: (node.height * member.width) / member.height,
                  height: node.height,
                  "--stack-toolbar-row-offset": `${expanded && zoom < 0.5 && index >= 4 ? Math.floor(index / 4) * (node.height + INLINE_STACK_GAP) + 8 : 0}px`,
                  "--stack-controls-width": `${Math.max(0, ((node.height * member.width) / member.height - 16) / uiScale)}px`,
                } as CSSProperties
              }
            >
              <div
                className="inline-stack-media"
                onDoubleClick={e => {
                  e.stopPropagation();
                  onPreview?.(member);
                }}
              >
                {renderMedia?.(member) ?? <StackMedia member={member} assets={assets} />}
                <PromptGenerationStatus node={member} />
              </div>
              {!member.assetId &&
                (() => {
                  const task = latestTaskForMediaNode({ tasks }, member.id);
                  const label =
                    task && task.status !== "succeeded"
                      ? t(
                          task.status === "failed" || task.status === "interrupted"
                            ? `stackUi.${task.status}`
                            : `history.status.${task.status}`,
                        )
                      : undefined;
                  return (
                    label && (
                      <span className="inline-stack-task-state" title={task?.error}>
                        {label}
                        {task && ["queued", "running"].includes(task.status) && <GenerationProgress {...task} />}
                      </span>
                    )
                  );
                })()}
              {renderTools && (
                <div
                  className="inline-stack-tools"
                  onPointerDown={e => e.stopPropagation()}
                  onClick={e => e.stopPropagation()}
                  onDoubleClick={e => e.stopPropagation()}
                >
                  {renderTools(member)}
                </div>
              )}
              {expanded && member.assetId && assets[member.assetId] && onConnectMember && (
                <button
                  type="button"
                  className="inline-stack-member-connect"
                  data-stack-member-connect={member.id}
                  aria-label={t("stackUi.fixedVersion", { title: member.title })}
                  title={t("stackUi.fixedHelp")}
                  onPointerDown={e => {
                    e.stopPropagation();
                    onConnectMember(e, member);
                  }}
                  onClick={e => {
                    e.stopPropagation();
                    if (e.detail === 0) onDeriveMember?.(member);
                  }}
                >
                  +
                </button>
              )}
              <div
                className="inline-stack-actions"
                onPointerDown={e => e.stopPropagation()}
                onClick={e => e.stopPropagation()}
                onKeyDown={e => e.stopPropagation()}
              >
                {expanded && readyStackMember({ assets }, member) && (
                  <button
                    type="button"
                    aria-label={t("desktop.download")}
                    title={t("desktop.download")}
                    onClick={() => onDownload?.(member)}
                  >
                    <Download size={14} aria-hidden="true" />
                  </button>
                )}
                {expanded &&
                  onCancelTask &&
                  (() => {
                    const task = latestTaskForMediaNode({ tasks }, member.id);
                    return task && (task.status === "queued" || task.status === "running") ? (
                      <button
                        type="button"
                        data-task-id={task.id}
                        aria-label={t("stackUi.stopNamed", { title: member.title })}
                        title={t("stackUi.stopHelp")}
                        onClick={() => onCancelTask(task)}
                      >
                        {t("stackUi.stop")}
                      </button>
                    ) : null;
                  })()}
                {index === 0 ? (
                  members.length > 1 && (
                    <button onClick={onOpen} aria-expanded={expanded}>
                      {expanded ? t("desktop.collapse") : t("stackUi.versions", { count: members.length })}
                    </button>
                  )
                ) : (
                  <button
                    disabled={!readyStackMember({ assets }, member)}
                    title={readyStackMember({ assets }, member) ? undefined : t("stackUi.mediaUnavailable")}
                    onClick={() => onPrimary?.(member)}
                  >
                    {t(videoStack ? "stackUi.setPrimaryVideo" : "batch.setPrimary")}
                  </button>
                )}
                {expanded && onDelete && (
                  <button
                    aria-label={t("stackUi.deleteNamed", { title: member.title })}
                    title={t("stackUi.deleteHelp")}
                    onClick={() => onDelete(member)}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
        {selected && !expanded && onResize && (
          <div className="resize-handle" aria-label={t("stackUi.resize")} onPointerDown={onResize} />
        )}
      </div>
    );
  }
}

const MemoStackCard = memo(StackCardContent);
export function StackCard(props: ComponentProps<typeof StackCardContent>) {
  const stable = useCommittedCallbacks(props);
  // Only a selected member has a screen-pinned toolbar. Other cards move with
  // the world layer and need no per-pan React/layout work.
  if (!props.members.some(member => props.selectedMemberIds?.includes(member.id))) {
    stable.viewportX = 0;
    stable.viewportY = 0;
  }
  return <MemoStackCard {...stable} />;
}
