import { useRef, useState } from "react";

/** Height of `.native-drag-strip` in styles.css, the tallest drag strip; the
 * titlebar and workbench variants are shorter. Canvas overlays must start below it. */
export const WINDOW_DRAG_STRIP_HEIGHT = 45;

export function WindowDragStrip() {
  const pointer = useRef<number | null>(null);
  const [dragging, setDragging] = useState(false);
  // Windows/Linux use the native OS titlebar, so rendering a hidden macOS drag strip would show grab cursors over empty chrome.
  if (!window.studio.platformFeatures.macChrome) return null;
  const send = (action: "start" | "move" | "end" | "toggle-maximize", x = 0, y = 0) => {
    void window.studio.dragWindow(action, x, y).catch(() => {
      pointer.current = null;
      setDragging(false);
    });
  };
  const end = () => {
    if (pointer.current !== null) send("end");
    pointer.current = null;
    setDragging(false);
  };
  return (
    <div
      className="native-drag-strip"
      data-dragging={dragging || undefined}
      title="拖动窗口 · 双击放大或还原"
      onPointerDown={event => {
        if (event.button !== 0) return;
        event.preventDefault();
        event.stopPropagation();
        pointer.current = event.pointerId;
        setDragging(true);
        event.currentTarget.setPointerCapture(event.pointerId);
        send("start", event.screenX, event.screenY);
      }}
      onPointerMove={event => {
        if (pointer.current === event.pointerId) send("move", event.screenX, event.screenY);
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onDoubleClick={() => send("toggle-maximize")}
    />
  );
}
