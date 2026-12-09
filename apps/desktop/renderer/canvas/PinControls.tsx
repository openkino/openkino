import { resolveMediaUrl } from "../../../../packages/shared/media/media-url";
import { useEffect, useId, useRef, useState } from "react";
import type {
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  RefObject,
} from "react";
import { Check, Tag, X } from "lucide-react";
import type { CanvasNode, Project } from "../../../../packages/shared/ipc/types";
import { PIN_COLORS, nodePins, pinColorMessage, pinGroups } from "../../../../packages/shared/domain/pins";
import type { DesktopMessageId } from "../../../../packages/shared/i18n/locales/desktop.en";
import { KindIcon, nodeKindMessages } from "./canvas-card/parts";
import { useDesktopMessage } from "../shared-ui/desktop-language";
import "./pin-controls.css";

type Result = Promise<boolean | void>;
interface PinButtonProps {
  node: CanvasNode;
  /** Pass this even when the parent also keys the component by project/node. */
  projectId?: string;
  onChange: (color: string | null) => Result;
  disabled?: boolean;
  iconOnly?: boolean;
}
interface PinBarProps {
  project: Project;
  onLocate: (nodeId: string, color?: string, signal?: AbortSignal) => Result;
  disabled?: boolean;
}
type Scope = { identity: string; epoch: number; alive: boolean };
function usePinScope(identity: string) {
  const scope = useRef<Scope>({ identity, epoch: 0, alive: true });
  if (scope.current.identity !== identity)
    scope.current = {
      identity,
      epoch: scope.current.epoch + 1,
      alive: scope.current.alive,
    };
  useEffect(() => {
    scope.current.alive = true;
    return () => {
      scope.current.alive = false;
      scope.current.epoch++;
    };
  }, []);
  return scope;
}
const currentScope = (scope: RefObject<Scope>, epoch: number) =>
  scope.current.alive && scope.current.epoch === epoch;
const ime = (event: ReactKeyboardEvent) =>
  event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229;
function navigateMenu(event: ReactKeyboardEvent<HTMLElement>) {
  if (ime(event)) {
    event.preventDefault();
    event.stopPropagation();
    return;
  }
  if (event.repeat && ["Enter", " "].includes(event.key)) {
    event.preventDefault();
    event.stopPropagation();
    return;
  }
  const keys = [
    "ArrowDown",
    "ArrowRight",
    "ArrowUp",
    "ArrowLeft",
    "Home",
    "End",
  ];
  if (!keys.includes(event.key)) return;
  const items = [
    ...event.currentTarget.querySelectorAll<HTMLButtonElement>(
      '[role="menuitem"],[role="menuitemcheckbox"]',
    ),
  ].filter((button) => !button.disabled);
  if (!items.length) return;
  event.preventDefault();
  event.stopPropagation();
  const position = items.indexOf(document.activeElement as HTMLButtonElement);
  const index =
    event.key === "Home"
      ? 0
      : event.key === "End"
        ? items.length - 1
        : (position +
            (event.key === "ArrowUp" || event.key === "ArrowLeft" ? -1 : 1) +
            items.length) %
          items.length;
  items[index].focus();
}
function useDismiss(
  open: boolean,
  container: RefObject<HTMLDivElement | null>,
  dismiss: (focus?: boolean) => void,
) {
  const latest = useRef(dismiss);
  latest.current = dismiss;
  useEffect(() => {
    if (!open) return;
    const pointer = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !container.current?.contains(event.target)
      )
        latest.current();
    };
    const key = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      latest.current(true);
    };
    document.addEventListener("pointerdown", pointer, true);
    document.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("pointerdown", pointer, true);
      document.removeEventListener("keydown", key, true);
    };
  }, [open, container]);
}
const dotStyle = (color: string): CSSProperties => ({ backgroundColor: color });
const PIN_BAR_MIN_ROOM = 72;
const PIN_ROW_HEIGHT = 48;
const PIN_LIST_HEIGHT = 288;

/** A controlled multi-color menu. Only authoritative node props change checks;
 * native rejection never optimistically claims a pin was saved. */
export function PinButton({
  node,
  projectId = "",
  onChange,
  disabled = false,
  iconOnly = false,
}: PinButtonProps) {
  const t = useDesktopMessage();
  const identity = JSON.stringify([projectId, node.id]);
  const scope = usePinScope(identity),
    latest = useRef({ node, onChange, disabled });
  latest.current = { node, onChange, disabled };
  const container = useRef<HTMLDivElement>(null),
    trigger = useRef<HTMLButtonElement>(null),
    menu = useRef<HTMLDivElement>(null);
  const menuId = useId(),
    menuEpoch = useRef(0),
    request = useRef<object | undefined>(undefined);
  const [open, setOpen] = useState(false),
    [owner, setOwner] = useState(identity),
    [pending, setPending] = useState(false),
    [error, setError] = useState<DesktopMessageId>();
  const shown = open && owner === identity && !disabled;
  const colors = nodePins(node);
  const customColors = colors.filter(
    (color) => !PIN_COLORS.some((entry) => entry.color === color),
  );
  const choices = [
    ...PIN_COLORS.map((entry) => ({
      color: entry.color as string,
      label: t(`pin.color.${entry.id}`),
    })),
    ...customColors.map((color) => ({ color, label: color })),
  ];
  const close = (focus = false) => {
    menuEpoch.current++;
    setOpen(false);
    setError(undefined);
    if (focus) trigger.current?.focus();
  };
  useDismiss(shown, container, close);
  useEffect(() => {
    request.current = undefined;
    menuEpoch.current++;
    setOpen(false);
    setOwner(identity);
    setPending(false);
    setError(undefined);
  }, [identity]);
  useEffect(() => {
    if (disabled) close();
  }, [disabled]);
  useEffect(() => {
    if (shown)
      menu.current
        ?.querySelector<HTMLButtonElement>('[role="menuitemcheckbox"]')
        ?.focus();
  }, [shown]);
  const change = async (color: string | null) => {
    if (
      request.current ||
      !shown ||
      latest.current.disabled ||
      latest.current.node.locked
    )
      return;
    if (color !== null && !choices.some((choice) => choice.color === color))
      return;
    const token = {},
      epoch = scope.current.epoch,
      menuVersion = menuEpoch.current;
    request.current = token;
    setPending(true);
    setError(undefined);
    try {
      const result = await latest.current.onChange(color);
      if (!currentScope(scope, epoch) || menuEpoch.current !== menuVersion)
        return;
      if (result === false) setError("pin.notSaved");
    } catch {
      if (currentScope(scope, epoch) && menuEpoch.current === menuVersion)
        setError("pin.saveFailed");
    } finally {
      if (request.current === token) request.current = undefined;
      if (currentScope(scope, epoch)) setPending(false);
    }
  };
  return (
    <div
      className="pin-control"
      ref={container}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <button
        ref={trigger}
        className={
          "pin-action pin-control-trigger" + (colors.length ? " pinned" : "")
        }
        aria-label={t("pin.action")}
        title={t("pin.action")}
        aria-haspopup="menu"
        aria-expanded={shown}
        aria-controls={shown ? menuId : undefined}
        disabled={disabled || Boolean(node.locked) || pending}
        onKeyDown={(event) => {
          if (ime(event) || event.repeat) {
            event.preventDefault();
            return;
          }
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setOwner(identity);
            setOpen(true);
          }
        }}
        onClick={() => {
          if (
            request.current ||
            latest.current.disabled ||
            latest.current.node.locked
          )
            return;
          menuEpoch.current++;
          setError(undefined);
          setOwner(identity);
          setOpen((value) => !value);
        }}
      >
        {iconOnly ? (
          <Tag size={14} aria-hidden="true" />
        ) : (
          <>
            <span className="pin-trigger-colors" aria-hidden="true">
              {colors.length ? (
                colors
                  .slice(0, 3)
                  .map((color) => <i key={color} style={dotStyle(color)} />)
              ) : (
                <i />
              )}
            </span>
            {t("pin.action")}
          </>
        )}
      </button>
      {shown && (
        <div
          ref={menu}
          id={menuId}
          className="popover pin-color-menu"
          role="menu"
          aria-label={t("pin.colors")}
          aria-busy={pending}
          onKeyDown={navigateMenu}
        >
          <small>{t("pin.action")}</small>
          {choices.map(({ color, label }) => (
            <button
              key={color}
              type="button"
              role="menuitemcheckbox"
              aria-label={t("pin.choose", { color: label })}
              aria-checked={colors.includes(color)}
              disabled={pending || Boolean(node.locked)}
              onClick={() => void change(color)}
            >
              <i
                className="pin-color-dot"
                style={dotStyle(color)}
                aria-hidden="true"
              />
              <span>{label}</span>
              {colors.includes(color) && <Check size={14} aria-hidden="true" />}
            </button>
          ))}
          <div className="divider" />
          <button
            type="button"
            role="menuitemcheckbox"
            aria-label={t("pin.clear")}
            aria-checked={colors.length === 0}
            disabled={pending || Boolean(node.locked)}
            onClick={() => void change(null)}
          >
            <X size={14} aria-hidden="true" />
            <span>{t("pin.none")}</span>
            {colors.length === 0 && <Check size={14} aria-hidden="true" />}
          </button>
          {pending && <p role="status">{t("pin.saving")}</p>}
          {error && (
            <p className="pin-controls-error" role="alert">
              {t(error)}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

/** Project-local navigation only. A node remains one candidate per color even
 * if it has several pins; locked nodes are still valid navigation targets. */
export function PinBar({ project, onLocate, disabled = false }: PinBarProps) {
  const t = useDesktopMessage();
  const pinNodeName = (node: CanvasNode) => node.title?.trim() || t(nodeKindMessages[node.kind]);
  const paletteLabel = (color: string) => {
    const label = pinColorMessage(color);
    return t(label.id, label.values);
  };
  const scope = usePinScope(project.id),
    latest = useRef({ project, onLocate, disabled });
  latest.current = { project, onLocate, disabled };
  const container = useRef<HTMLDivElement>(null),
    summaryMeasure = useRef<HTMLDivElement>(null),
    menu = useRef<HTMLDivElement>(null),
    list = useRef<HTMLDivElement>(null),
    menuId = useId();
  const [scrollTop, setScrollTop] = useState(0),
    [activeNodeId, setActiveNodeId] = useState<string>();
  const focusRow = useRef(false);
  const controller = useRef<AbortController | undefined>(undefined);
  const restoreFocus = useRef<{ color: string; epoch: number } | undefined>(
    undefined,
  );
  const menuEpoch = useRef(0),
    request = useRef<object | undefined>(undefined);
  const [hint, setHint] = useState<{ color: string; left: number }>();
  const [open, setOpen] = useState<{
      projectId: string;
      color: string;
    }>(),
    [pending, setPending] = useState(false),
    [error, setError] = useState<DesktopMessageId>();
  const groups = pinGroups(project.nodes),
    visible = open?.projectId === project.id && !disabled ? open : undefined;
  const byId = new Map(project.nodes.map((node) => [node.id, node]));
  const [namesFit, setNamesFit] = useState(true);
  const [room, setRoom] = useState<number>();
  const summaryKey = JSON.stringify(
    groups.map((item) => [
      item.color,
      item.nodeIds,
      item.nodeIds.length === 1 ? pinNodeName(byId.get(item.nodeIds[0])!) : "",
    ]),
  );
  useEffect(() => {
    const probe = summaryMeasure.current;
    const parent = container.current?.parentElement;
    if (!probe || !parent) return;
    // The bar is centered in the header row between the project title on the left and the top actions on the right.
    const workspace = container.current!.closest(".workspace")!;
    const title = workspace.querySelector(".canvas-titlebar .project-chip");
    const actions = workspace.querySelector(".top-actions");
    const measure = () => {
      const box = parent.getBoundingClientRect();
      const center = box.left + box.width / 2;
      const left = title?.getBoundingClientRect().right ?? box.left;
      const right = actions?.getBoundingClientRect().left ?? box.right;
      const available = Math.min(520, Math.max(0, 2 * (Math.min(center - left, right - center) - 12)));
      setRoom(box.width === 0 ? undefined : available);
      // A hidden/unlaid-out canvas must not permanently force compact mode.
      setNamesFit(
        parent.clientWidth === 0 ||
          probe.getBoundingClientRect().width <= available,
      );
    };
    measure();
    const observer =
      typeof ResizeObserver === "undefined"
        ? undefined
        : new ResizeObserver(measure);
    observer?.observe(parent);
    observer?.observe(probe);
    if (title) observer?.observe(title);
    if (actions) observer?.observe(actions);
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [project.id, summaryKey]);
  const showNames = groups.length <= 4 && namesFit;
  const group = groups.find((item) => item.color === visible?.color);
  const nodeIds = group?.nodeIds ?? [];
  const groupSummary = (color: string, count: number) => `${paletteLabel(color)} · ${t("pin.count", { count })}`;
  const hoveredGroup = groups.find(item => item.color === hint?.color);
  const hoveredName = hoveredGroup?.nodeIds.length === 1
    ? pinNodeName(byId.get(hoveredGroup.nodeIds[0])!)
    : hoveredGroup && groupSummary(hoveredGroup.color, hoveredGroup.nodeIds.length);
  const activeIndex = Math.max(0, nodeIds.indexOf(activeNodeId ?? ""));
  const effectiveScroll = Math.min(
    Math.max(0, scrollTop),
    Math.max(0, nodeIds.length * PIN_ROW_HEIGHT - PIN_LIST_HEIGHT),
  );
  const windowStart = Math.max(
    0,
    Math.floor(effectiveScroll / PIN_ROW_HEIGHT) - 1,
  );
  const windowEnd = Math.min(
    nodeIds.length,
    Math.ceil((effectiveScroll + PIN_LIST_HEIGHT) / PIN_ROW_HEIGHT) + 2,
  );
  // The focused item remains mounted even when the user scrolls it offscreen.
  const renderedIndices = [
    ...new Set([
      ...Array.from(
        { length: Math.max(0, windowEnd - windowStart) },
        (_, offset) => windowStart + offset,
      ),
      ...(nodeIds.length ? [activeIndex] : []),
    ]),
  ].sort((a, b) => a - b);
  const close = (focus = false) => {
    controller.current?.abort();
    menuEpoch.current++;
    setOpen(undefined);
    setError(undefined);
    restoreFocus.current =
      focus && visible
        ? { color: visible.color, epoch: scope.current.epoch }
        : undefined;
  };
  useDismiss(Boolean(visible), container, close);
  useEffect(() => {
    controller.current?.abort();
    controller.current = undefined;
    restoreFocus.current = undefined;
    request.current = undefined;
    menuEpoch.current++;
    setOpen(undefined);
    setPending(false);
    setError(undefined);
  }, [project.id]);
  useEffect(() => () => controller.current?.abort(), []);
  useEffect(() => {
    const restore = restoreFocus.current;
    if (pending || !restore) return;
    restoreFocus.current = undefined;
    if (!currentScope(scope, restore.epoch) || disabled) return;
    const focused = document.activeElement;
    if (
      focused &&
      focused !== document.body &&
      !container.current?.contains(focused)
    )
      return;
    [
      ...(container.current?.querySelectorAll<HTMLButtonElement>(
        "[data-pin-color]",
      ) ?? []),
    ]
      .find((button) => button.dataset.pinColor === restore.color)
      ?.focus();
  }, [pending, visible, project.id, disabled]);
  useEffect(() => {
    if (disabled) close();
  }, [disabled]);
  useEffect(() => {
    if (!visible) return;
    focusRow.current = true;
    setActiveNodeId(nodeIds[0]);
    setScrollTop(0);
    if (list.current) list.current.scrollTop = 0;
  }, [visible?.projectId, visible?.color]);
  useEffect(() => {
    if (!visible) return;
    if (activeNodeId && !nodeIds.includes(activeNodeId))
      setActiveNodeId(nodeIds[0]);
    if (focusRow.current && nodeIds.length) {
      focusRow.current = false;
      [
        ...(menu.current?.querySelectorAll<HTMLButtonElement>(
          "[data-pin-node-id]",
        ) ?? []),
      ]
        .find((button) => button.dataset.pinNodeId === nodeIds[activeIndex])
        ?.focus();
    }
  }, [
    visible?.projectId,
    visible?.color,
    activeNodeId,
    nodeIds.join("\0"),
    windowStart,
    windowEnd,
  ]);
  const navigateNodes = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (ime(event)) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.repeat && ["Enter", " "].includes(event.key)) {
      event.preventDefault();
      return;
    }
    const keys = [
      "ArrowDown",
      "ArrowRight",
      "ArrowUp",
      "ArrowLeft",
      "Home",
      "End",
    ];
    if (!keys.includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (pending || !nodeIds.length) return;
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? nodeIds.length - 1
          : Math.max(
              0,
              Math.min(
                nodeIds.length - 1,
                activeIndex +
                  (event.key === "ArrowUp" || event.key === "ArrowLeft"
                    ? -1
                    : 1),
              ),
            );
    focusRow.current = true;
    setActiveNodeId(nodeIds[next]);
    const top = next * PIN_ROW_HEIGHT,
      height = list.current?.clientHeight || PIN_LIST_HEIGHT;
    const previous = list.current?.scrollTop ?? scrollTop;
    const nextScroll =
      top < previous
        ? top
        : top + PIN_ROW_HEIGHT > previous + height
          ? top + PIN_ROW_HEIGHT - height
          : previous;
    if (list.current) list.current.scrollTop = nextScroll;
    setScrollTop(nextScroll);
  };
  const locate = async (nodeId: string, color = visible?.color) => {
    if (request.current || !color || latest.current.disabled) return;
    const valid = () =>
      latest.current.project.id === project.id &&
      latest.current.project.nodes.some(
        (node) => node.id === nodeId && nodePins(node).includes(color),
      );
    if (!valid()) {
      setError("pin.targetChanged");
      return;
    }
    const token = {},
      epoch = scope.current.epoch,
      menuVersion = menuEpoch.current;
    const abort = new AbortController();
    controller.current = abort;
    request.current = token;
    setPending(true);
    setError(undefined);
    try {
      const result = await latest.current.onLocate(nodeId, color, abort.signal);
      if (!currentScope(scope, epoch) || menuEpoch.current !== menuVersion)
        return;
      if (result === false || !valid()) {
        setError("pin.locateUnavailable");
        return;
      }
      close();
      restoreFocus.current = { color, epoch };
    } catch {
      if (currentScope(scope, epoch) && menuEpoch.current === menuVersion)
        setError("pin.locateFailed");
    } finally {
      if (request.current === token) request.current = undefined;
      if (controller.current === abort) controller.current = undefined;
      if (currentScope(scope, epoch)) setPending(false);
    }
  };
  // Native title tooltips wait about a second; this one appears on hover.
  const showHint = (target: HTMLElement, color: string) => {
    const bar = container.current?.getBoundingClientRect();
    const rect = target.getBoundingClientRect();
    if (bar) setHint({ color, left: rect.left - bar.left + rect.width / 2 });
  };
  if (!groups.length && !visible && !pending && !error) return null;
  return (
    <div
      className="pin-bar canvas-overlay"
      ref={container}
      // Too little room between title and actions: hide instead of squeezing into a sliver. Stays mounted so resizing can bring it back.
      style={room === undefined ? undefined : room < PIN_BAR_MIN_ROOM ? { maxWidth: room, visibility: "hidden" } : { maxWidth: room }}
      aria-label={t("pin.navigation")}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      <div
        className="pin-bar-colors"
        role="toolbar"
        aria-label={t("pin.navigateByColor")}
      >
        {groups.map((item) => {
          const single =
            item.nodeIds.length === 1 ? byId.get(item.nodeIds[0]) : undefined;
          const name = single ? pinNodeName(single) : undefined;
          return (
            <button
              key={item.color}
              data-pin-color={item.color}
              type="button"
              className={
                "pin-bar-color" +
                (visible?.color === item.color ? " active" : "")
              }
              aria-label={
                single
                  ? t("pin.locate", { name })
                  : `${t("pin.group", { color: paletteLabel(item.color) })} · ${t("pin.count", { count: item.nodeIds.length })}`
              }
              data-hint={name ?? groupSummary(item.color, item.nodeIds.length)}
              onPointerEnter={(event) => showHint(event.currentTarget, item.color)}
              onPointerLeave={() => setHint(undefined)}
              aria-haspopup={single ? undefined : "menu"}
              aria-expanded={single ? undefined : visible?.color === item.color}
              aria-controls={visible?.color === item.color ? menuId : undefined}
              disabled={disabled || pending}
              onKeyDown={(event) => {
                if (ime(event) || event.repeat) event.preventDefault();
              }}
              onClick={() => {
                setHint(undefined);
                if (request.current || latest.current.disabled) return;
                if (single) {
                  close();
                  void locate(single.id, item.color);
                  return;
                }
                menuEpoch.current++;
                setError(undefined);
                setOpen(
                  visible?.color === item.color
                    ? undefined
                    : {
                        projectId: project.id,
                        color: item.color,
                      },
                );
              }}
            >
              <i
                className="pin-color-dot"
                style={dotStyle(item.color)}
                aria-hidden="true"
              />
              {single && showNames ? (
                <span className="pin-bar-name">{name}</span>
              ) : (
                <span className="pin-bar-count">{item.nodeIds.length}</span>
              )}
            </button>
          );
        })}
      </div>
      {hint && hoveredName && !disabled && !pending && !visible && (
        <div className="pin-bar-hint" role="tooltip" style={{ left: hint.left }}>{hoveredName}</div>
      )}
      {/* Always measure the expanded form so compact mode can recover on resize. */}
      <div
        className="pin-bar-colors pin-bar-measure"
        ref={summaryMeasure}
        aria-hidden="true"
      >
        {groups.map((item) => {
          const single =
            item.nodeIds.length === 1 ? byId.get(item.nodeIds[0]) : undefined;
          return (
            <span className="pin-bar-color" key={item.color}>
              <i className="pin-color-dot" />
              <span className={single ? "pin-bar-name" : "pin-bar-count"}>
                {single ? pinNodeName(single) : item.nodeIds.length}
              </span>
            </span>
          );
        })}
      </div>
      {!visible && pending && <p role="status">{t("pin.locating")}</p>}
      {!visible && error && (
        <p className="pin-controls-error" role="alert">
          {t(error)}
        </p>
      )}
      {visible && (
        <div
          className="popover pin-node-menu"
          ref={menu}
          role="menu"
          id={menuId}
          aria-label={t("pin.group", { color: paletteLabel(visible.color) })}
          aria-busy={pending}
          onKeyDown={navigateNodes}
        >
          <small>
            {groupSummary(visible.color, nodeIds.length)}
          </small>
          <div
            className="pin-node-list"
            ref={list}
            style={{
              height: Math.min(
                nodeIds.length * PIN_ROW_HEIGHT,
                PIN_LIST_HEIGHT,
              ),
            }}
            onScroll={(event) => setScrollTop(event.currentTarget.scrollTop)}
          >
            <div
              className="pin-node-list-space"
              style={{ height: nodeIds.length * PIN_ROW_HEIGHT }}
            >
              {renderedIndices.map((index) => {
                const nodeId = nodeIds[index];
                const node = byId.get(nodeId);
                if (!node) return null;
                const asset = node.assetId
                  ? project.assets[node.assetId]
                  : undefined;
                return (
                  <button
                    key={node.id}
                    data-pin-node-id={node.id}
                    type="button"
                    role="menuitem"
                    aria-label={t("pin.locate", { name: pinNodeName(node) })}
                    aria-posinset={index + 1}
                    aria-setsize={nodeIds.length}
                    tabIndex={index === activeIndex ? 0 : -1}
                    style={{
                      top: index * PIN_ROW_HEIGHT,
                      height: PIN_ROW_HEIGHT,
                    }}
                    disabled={pending}
                    onFocus={() => setActiveNodeId(node.id)}
                    onClick={() => void locate(node.id)}
                  >
                    <span className="pin-node-thumbnail" aria-hidden="true">
                      {asset?.kind === "image" ? (
                        <img
                          src={resolveMediaUrl(asset.url)}
                          alt=""
                          draggable={false}
                          loading="lazy"
                          onError={(event) => {
                            event.currentTarget.style.visibility = "hidden";
                          }}
                        />
                      ) : asset?.kind === "video" ? (
                        <video
                          src={resolveMediaUrl(asset.url)}
                          muted
                          playsInline
                          preload="metadata"
                          tabIndex={-1}
                        />
                      ) : (
                        <KindIcon kind={node.kind} size={18} />
                      )}
                    </span>
                    <span className="pin-node-name">{pinNodeName(node)}</span>
                  </button>
                );
              })}
            </div>
          </div>
          {!group?.nodeIds.length && <p>{t("pin.empty")}</p>}
          {pending && <p role="status">{t("pin.locating")}</p>}
          {error && (
            <p className="pin-controls-error" role="alert">
              {t(error)}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
