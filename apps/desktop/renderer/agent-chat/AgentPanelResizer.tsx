import { useLayoutEffect, useRef, useState } from "react";

const storageKey = "studio-agent-panel-width";
export const DEFAULT_AGENT_WIDTH = 480;
export function clampAgentWidth(width: number, viewport: number, minimumWorkspaceWidth = 320) {
  const max = Math.max(240, Math.min(900, viewport - minimumWorkspaceWidth));
  return Math.round(
    Math.min(
      max,
      Math.max(Math.min(320, max), Number.isFinite(width) ? width : DEFAULT_AGENT_WIDTH),
    ),
  );
}

export function AgentPanelResizer({ minimumWorkspaceWidth = 320 }: { minimumWorkspaceWidth?: number } = {}) {
  // The user's chosen width, kept unclamped so a window that starts narrow
  // (or is shrunk temporarily) grows the panel back once there is room.
  const preferred = useRef<number | null>(null);
  if (preferred.current === null) {
    let saved = DEFAULT_AGENT_WIDTH;
    try {
      saved = Number(localStorage.getItem(storageKey)) || DEFAULT_AGENT_WIDTH;
    } catch {
      /* Storage can be unavailable. */
    }
    preferred.current = saved;
  }
  const [width, setWidth] = useState(() =>
    clampAgentWidth(preferred.current ?? DEFAULT_AGENT_WIDTH, window.innerWidth, minimumWorkspaceWidth),
  );
  const handle = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; width: number; latest: number; moved: boolean } | null>(null);
  const [dragging, setDragging] = useState(false);
  const commit = (next: number) => {
    const value = clampAgentWidth(next, window.innerWidth, minimumWorkspaceWidth);
    preferred.current = value;
    setWidth(value);
    try {
      localStorage.setItem(storageKey, String(value));
    } catch {
      /* Resizing still works without persistence. */
    }
  };
  useLayoutEffect(() => {
    const panel = handle.current?.parentElement;
    if (!panel) return;
    panel.style.width = `${width}px`;
    document.documentElement.style.setProperty("--agent-panel-width", `${width}px`);
  }, [width]);
  useLayoutEffect(() => {
    const resize = () =>
      setWidth(
        clampAgentWidth(preferred.current ?? DEFAULT_AGENT_WIDTH, window.innerWidth, minimumWorkspaceWidth),
      );
    resize();
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, [minimumWorkspaceWidth]);
  useLayoutEffect(() => {
    if (!dragging) return;
    const previousCursor = document.body.style.cursor;
    const previousSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    return () => {
      document.body.style.cursor = previousCursor;
      document.body.style.userSelect = previousSelect;
    };
  }, [dragging]);
  return (
    <div
      ref={handle}
      className={`agent-panel-resizer${dragging ? " dragging" : ""}`}
      role="separator"
      aria-label="调整 Agent 侧栏宽度"
      aria-orientation="vertical"
      aria-valuemin={clampAgentWidth(0, window.innerWidth, minimumWorkspaceWidth)}
      aria-valuemax={clampAgentWidth(10000, window.innerWidth, minimumWorkspaceWidth)}
      aria-valuenow={width}
      tabIndex={0}
      title="拖动调整宽度，双击恢复默认"
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        drag.current = { x: e.clientX, width, latest: width, moved: false };
        e.currentTarget.setPointerCapture(e.pointerId);
        setDragging(true);
      }}
      onPointerMove={(e) => {
        if (!drag.current) return;
        e.preventDefault();
        e.stopPropagation();
        const next = clampAgentWidth(
          drag.current.width + drag.current.x - e.clientX,
          window.innerWidth,
          minimumWorkspaceWidth,
        );
        drag.current.latest = next;
        if (e.clientX !== drag.current.x) drag.current.moved = true;
        if (!drag.current.moved) return;
        // Native drag helpers can release capture without delivering pointerup
        // to this element. Keep the visible width and saved width in sync.
        commit(next);
      }}
      onPointerUp={(e) => {
        if (!drag.current) return;
        // A plain click must not persist a width clamped by a narrow window.
        if (drag.current.moved || e.clientX !== drag.current.x)
          commit(drag.current.width + drag.current.x - e.clientX);
        drag.current = null;
        setDragging(false);
        if (e.currentTarget.hasPointerCapture(e.pointerId))
          e.currentTarget.releasePointerCapture(e.pointerId);
      }}
      onLostPointerCapture={() => {
        if (drag.current?.moved) commit(drag.current.latest);
        drag.current = null;
        setDragging(false);
      }}
      onPointerCancel={() => {
        if (drag.current?.moved) commit(drag.current.latest);
        drag.current = null;
        setDragging(false);
      }}
      onDoubleClick={(e) => {
        e.stopPropagation();
        // Reset the preference itself; a narrow window must not save a clamped width as the default.
        preferred.current = DEFAULT_AGENT_WIDTH;
        setWidth(clampAgentWidth(DEFAULT_AGENT_WIDTH, window.innerWidth, minimumWorkspaceWidth));
        try {
          localStorage.removeItem(storageKey);
        } catch {
          /* Resizing still works without persistence. */
        }
      }}
      onKeyDown={(e) => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
        e.preventDefault();
        e.stopPropagation();
        commit(
          e.key === "Home"
            ? 320
            : e.key === "End"
              ? 900
              : width +
                (e.key === "ArrowLeft" ? 1 : -1) * (e.shiftKey ? 50 : 20),
        );
      }}
    />
  );
}
