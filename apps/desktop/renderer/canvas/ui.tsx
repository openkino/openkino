import { useDesktopCopy } from "../shared-ui/desktop-language";
import { WebpageIcon } from "./WebpageIcon";
import { useEffect, useRef, useState, useId, type ButtonHTMLAttributes, type ReactNode } from "react";
import { createPortal } from "react-dom";
import "../shared-ui/ui-tooltip.css";
import {
  X,
  LoaderCircle,
  Image,
  SquarePlay,
  AlignLeft,
  AudioLines,
  Clapperboard,
  Group,
  Layers,
  Box,
  Info,
} from "lucide-react";
import type { NodeKind } from "../../../../packages/shared/ipc/types";

// Dialogs focus their first button on open; only focus that follows keyboard
// input should raise a tooltip (the same modality rule as :focus-visible).
let keyboardModality = false;
if (typeof document !== "undefined") {
  document.addEventListener(
    "keydown",
    event => {
      if (!event.metaKey && !event.ctrlKey && !event.altKey) keyboardModality = true;
    },
    true,
  );
  document.addEventListener(
    "pointerdown",
    () => {
      keyboardModality = false;
    },
    true,
  );
}

export function IconButton({
  label,
  children,
  active,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  children: ReactNode;
  active?: boolean;
}) {
  const tooltipId = useId();
  const [anchor, setAnchor] = useState<DOMRect>();
  const tooltip = props.title ?? label;
  return (
    <>
      <button
        {...props}
        className={"icon-button " + (active ? "active " : "") + (props.className ?? "")}
        title={props.disabled ? props.title : undefined}
        aria-describedby={anchor && tooltip ? tooltipId : props["aria-describedby"]}
        onMouseEnter={event => {
          setAnchor(event.currentTarget.getBoundingClientRect());
          props.onMouseEnter?.(event);
        }}
        onMouseLeave={event => {
          setAnchor(undefined);
          props.onMouseLeave?.(event);
        }}
        onFocus={event => {
          if (keyboardModality) setAnchor(event.currentTarget.getBoundingClientRect());
          props.onFocus?.(event);
        }}
        onBlur={event => {
          setAnchor(undefined);
          props.onBlur?.(event);
        }}
        onPointerDown={event => {
          setAnchor(undefined);
          props.onPointerDown?.(event);
        }}
        onKeyDown={event => {
          if (event.key === "Escape") setAnchor(undefined);
          props.onKeyDown?.(event);
        }}
        aria-label={label}
        aria-pressed={props["aria-pressed"] ?? active}
      >
        {children}
      </button>
      {anchor &&
        tooltip &&
        createPortal(
          <span
            id={tooltipId}
            role="tooltip"
            className="canvas-tool-tooltip"
            style={{
              left: Math.max(8, Math.min(anchor.left + anchor.width / 2 - 130, window.innerWidth - 268)),
              ...(anchor.top > 90 ? { bottom: window.innerHeight - anchor.top + 8 } : { top: anchor.bottom + 8 }),
            }}
          >
            {tooltip}
          </span>,
          document.body,
        )}
    </>
  );
}
export function HintTooltip({
  label,
  children,
  className = "",
  buttonClassName = "",
}: {
  label: string;
  children: ReactNode;
  className?: string;
  buttonClassName?: string;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [anchor, setAnchor] = useState<DOMRect>();
  const show = () => setAnchor(trigger.current?.getBoundingClientRect());
  useEffect(() => {
    if (!anchor) return;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setAnchor(undefined);
    };
    const dismissOnViewportChange = () => setAnchor(undefined);
    document.addEventListener("keydown", dismiss, true);
    window.addEventListener("scroll", dismissOnViewportChange, true);
    window.addEventListener("resize", dismissOnViewportChange);
    return () => {
      document.removeEventListener("keydown", dismiss, true);
      window.removeEventListener("scroll", dismissOnViewportChange, true);
      window.removeEventListener("resize", dismissOnViewportChange);
    };
  }, [anchor]);
  return (
    <span className={className}>
      <button
        ref={trigger}
        type="button"
        className={buttonClassName}
        aria-label={label}
        aria-describedby={anchor ? id : undefined}
        onFocus={show}
        onBlur={() => setAnchor(undefined)}
        onMouseEnter={show}
        onMouseLeave={() => {
          if (document.activeElement !== trigger.current) setAnchor(undefined);
        }}
        onKeyDown={event => {
          if (event.key === "Escape") setAnchor(undefined);
        }}
        onClick={show}
      >
        <Info size={14} />
      </button>
      {anchor &&
        createPortal(
          <div
            id={id}
            role="tooltip"
            className="canvas-hint-tooltip"
            style={{
              left: Math.max(12, Math.min(anchor.left, window.innerWidth - 332)),
              ...(anchor.top > window.innerHeight / 2
                ? { bottom: window.innerHeight - anchor.top + 8 }
                : { top: anchor.bottom + 8 }),
            }}
          >
            {children}
          </div>,
          document.body,
        )}
    </span>
  );
}
export const kindLabels: Record<NodeKind, string> = {
  image: "图片",
  video: "视频",
  text: "文本",
  html: "网页",
  audio: "音频",
  playlist: "播放列表",
  group: "分组",
  stack: "堆叠",
};
export const kindIcons = {
  image: Image,
  video: SquarePlay,
  text: AlignLeft,
  html: WebpageIcon,
  audio: AudioLines,
  playlist: Clapperboard,
  group: Group,
  stack: Layers,
  model: Box,
};
export function KindIcon({ kind, size = 14 }: { kind: NodeKind | "model"; size?: number }) {
  const Icon = kindIcons[kind];
  return <Icon size={size} />;
}
export function Modal({
  title,
  onClose,
  children,
  wide,
  closeDisabled,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
  closeDisabled?: boolean;
}) {
  const copy = useDesktopCopy();
  const dialog = useRef<HTMLElement>(null);
  useEffect(() => {
    const previous = document.activeElement;
    // Preserve autofocus in a child editor, otherwise move keyboard input off
    // the toolbar/canvas and into this dialog.
    if (!dialog.current?.contains(document.activeElement)) dialog.current?.focus();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus();
    };
  }, []);
  return (
    <div
      className="modal-shade"
      onPointerDown={e => {
        if (!closeDisabled && e.target === e.currentTarget) onClose();
      }}
    >
      <section
        ref={dialog}
        tabIndex={-1}
        className={"modal " + (wide ? "wide" : "")}
        role="dialog"
        aria-label={title}
        aria-modal="true"
        onKeyDown={event => {
          if (event.key !== "Escape") return;
          event.stopPropagation();
          if (closeDisabled || event.defaultPrevented || event.nativeEvent.isComposing || event.keyCode === 229) return;
          event.preventDefault();
          onClose();
        }}
      >
        <header>
          <h2>{title}</h2>
          <IconButton
            label={copy.close}
            disabled={closeDisabled}
            onClick={() => {
              if (!closeDisabled) onClose();
            }}
          >
            <X size={18} />
          </IconButton>
        </header>
        {children}
      </section>
    </div>
  );
}
// The single anchored menu/popover shell: Escape, outside press and focus return.
// Triggers and nested portalled menus carry data-popover-anchor to stay inside the popover.
export function Popover({
  label,
  className,
  role = "menu",
  onClose,
  children,
}: {
  label: string;
  className?: string;
  role?: "menu" | "dialog";
  onClose: () => void;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const previous = document.activeElement;
    const onPress = (event: PointerEvent) => {
      if ((event.button !== undefined && event.button !== 0) || (event.isPrimary === false && event.pointerId > 1))
        return;
      const target = event.target as Element;
      if (!root.current?.contains(target) && !target.closest("[data-popover-anchor]")) close.current();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
      event.stopPropagation();
      close.current();
    };
    window.addEventListener("pointerdown", onPress, true);
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("pointerdown", onPress, true);
      window.removeEventListener("keydown", onKey, true);
      if (document.activeElement === document.body && previous instanceof HTMLElement && previous.isConnected)
        previous.focus();
    };
  }, []);
  return (
    <div ref={root} role={role} aria-label={label} className={"popover " + (className ?? "")}>
      {children}
    </div>
  );
}
export function Loading({ text }: { text: string }) {
  return (
    <div className="loading">
      <LoaderCircle size={20} className="spin" />
      <span>{text}</span>
    </div>
  );
}
export const uid = () => crypto.randomUUID();
export const seconds = (n: number) => (Number.isFinite(n) ? n.toFixed(1) + "s" : "0.0s");
export function isEditing(target: EventTarget | null) {
  return (
    target instanceof Element &&
    Boolean(target.closest('input,textarea,select,[contenteditable="true"],[role="dialog"]'))
  );
}
