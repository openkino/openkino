import { useDesktopCopy } from "../shared-ui/desktop-language";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Film, X } from "lucide-react";
import type { CanvasNode } from "../../../../packages/shared/ipc/types";
import type { VideoEditorStatus } from "../../../../packages/shared/ipc/video-editor";
import "./multitrack-editor.css";

function viewBounds(element: HTMLElement) {
  const rect = element.getBoundingClientRect();
  return {
    x: Math.round(rect.left),
    y: Math.round(rect.top),
    width: Math.max(1, Math.round(rect.width)),
    height: Math.max(1, Math.round(rect.height)),
  };
}

const message = (error: unknown) =>
  (error instanceof Error ? error.message : String(error)).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    "",
  );

/** Holds the place of the native editor view for one edit node; the page itself runs in its own process and draws the only top bar (aspect, export, Agent toggle, close). */
type WorkspaceProps = {
  projectId: string;
  /** The canvas name the editor header shows beside the mark (the desktop host sends it from the main process). */
  projectName: string;
  node: CanvasNode;
  hidden: boolean;
  /** The host Agent panel state, mirrored onto the editor header's Agent toggle. */
  agentOpen: boolean;
  /** A running Agent turn: the editor page draws the window halo over its view (the host's is underneath it). */
  agentRunning: boolean;
  onClose: () => void;
  /** What to do once the editor is ready: open export, or select a source node's clips. */
  intent?: { export?: boolean };
  onIntentDone?: () => void;
};

export function VideoEditorWorkspace(props: WorkspaceProps) {
  if (globalThis.__OPENKINO_MEDIA_BASE__) {
    if (props.hidden) return null;
    return (
      <div className="multitrack-editor-web" role="dialog" aria-label="剪辑台">
        <p>剪辑台暂不支持在浏览器标签页中打开，请在 OpenKino 桌面端打开剪辑。</p>
        <button type="button" aria-label="关闭" onClick={props.onClose}>
          <X size={16} />
        </button>
      </div>
    );
  }
  return <NativeEditorWorkspace {...props} />;
}

function NativeEditorWorkspace({
  projectId,
  node,
  hidden,
  agentOpen,
  agentRunning,
  onClose,
  intent,
  onIntentDone,
}: WorkspaceProps) {
  const copy = useDesktopCopy();
  const host = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState<VideoEditorStatus>({ state: "starting" });
  const [showLoader, setShowLoader] = useState(false);
  const [notice, setNotice] = useState<{ conflict?: string }>({});

  // Grace period avoids flashing the loading spinner when the prewarmed editor opens via SPA switch (~300-450ms).
  useEffect(() => {
    if (status.state !== "starting" && status.state !== "restarting") {
      setShowLoader(false);
      return;
    }
    const timer = window.setTimeout(() => setShowLoader(true), 500);
    return () => window.clearTimeout(timer);
  }, [status.state]);

  useEffect(
    () =>
      window.studio.onVideoEditorStatus?.(next =>
        setStatus(current => (next.state === "ready" && current.state === "ready" ? { ...current, ...next } : next)),
      ),
    [],
  );

  const open = (element: HTMLElement) => {
    setStatus({ state: "starting" });
    void window.studio
      .videoEditor?.({ action: "open", projectId, nodeId: node.id, bounds: viewBounds(element) })
      .then(result => {
        const ready = result as VideoEditorStatus;
        if (ready?.state !== "ready") return;
        setStatus(ready);
        setNotice({ conflict: ready.conflict?.message });
      })
      .catch(error => setStatus({ state: "failed", error: message(error) }));
  };

  useLayoutEffect(() => {
    const element = host.current;
    if (!element || hidden) return;
    open(element);
    const observer = new ResizeObserver(() => {
      void window.studio.videoEditor?.({ action: "resize", bounds: viewBounds(element) });
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      void window.studio.videoEditor?.({ action: "hide" });
    };
    // Reopen only when the node or visibility changes, not on every project revision.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, node.id, hidden]);

  // The native view paints above the page: any dialog over the canvas would sit under it.
  useEffect(() => {
    const element = host.current;
    if (!element || hidden || status.state !== "ready") return;
    let covered = false;
    const check = () => {
      const area = element.getBoundingClientRect();
      const next = [
        ...document.querySelectorAll<HTMLElement>(
          '[aria-modal="true"], [role="dialog"], [role="alertdialog"], [role="menu"], dialog[open], [data-video-approval]',
        ),
      ].some(dialog => {
        if (element.contains(dialog) || dialog.closest('[hidden], [aria-hidden="true"]')) return false;
        // The payment card lives in a shadow root and only paints once the canvas is visible.
        if (dialog.dataset.videoApproval !== undefined) return true;
        const box = dialog.getBoundingClientRect();
        return (
          box.width > 0 &&
          box.height > 0 &&
          box.left < area.right &&
          box.right > area.left &&
          box.top < area.bottom &&
          box.bottom > area.top
        );
      });
      if (next === covered) return;
      covered = next;
      element.toggleAttribute("data-covered", covered);
      void window.studio.videoEditor?.({ action: "cover", covered });
    };
    const observer = new MutationObserver(check);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-modal", "aria-hidden", "role", "hidden", "open", "style", "class"],
    });
    check();
    return () => {
      observer.disconnect();
      element.removeAttribute("data-covered");
      if (covered) void window.studio.videoEditor?.({ action: "cover", covered: false });
    };
  }, [hidden, status.state]);

  // The view follows the host's new size.
  useLayoutEffect(() => {
    const element = host.current;
    if (element && status.state === "ready")
      void window.studio.videoEditor?.({ action: "resize", bounds: viewBounds(element) });
  }, [notice, status.state]);

  useEffect(() => {
    if (status.state === "ready") void window.studio.videoEditor?.({ action: "agent_panel", open: agentOpen });
  }, [agentOpen, status.state]);

  useEffect(() => {
    if (status.state === "ready") void window.studio.videoEditor?.({ action: "agent_running", running: agentRunning });
  }, [agentRunning, status.state]);

  useEffect(() => window.studio.onVideoEditorBack?.(onClose), [onClose]);

  useEffect(() => {
    if (hidden) return;
    const onKey = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        event.isComposing ||
        event.repeat ||
        host.current?.hasAttribute("data-covered")
      )
        return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hidden, onClose]);

  useEffect(() => {
    if (status.state !== "ready") return;
    if (!intent) return;
    if (intent.export) void window.studio.videoEditor?.({ action: "export", projectId, nodeId: node.id });
    onIntentDone?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status.state, projectId, node.id]);

  return (
    <section className="video-editor-workspace" aria-label={copy.editorLabel(node.title)}>
      {notice.conflict && (
        <div className="video-editor-notice" role="alert">
          <span>{notice.conflict}</span>
          <button type="button" onClick={() => setNotice({})}>
            {copy.keepTimeline}
          </button>
        </div>
      )}
      <div className="video-editor-host" ref={host}>
        {status.state !== "ready" && (
          <button type="button" className="video-editor-close" aria-label={copy.closeEditor} onClick={onClose}>
            <X size={18} />
          </button>
        )}
        {status.state === "failed" ? (
          <div className="video-editor-state" role="alert">
            <p>
              {copy.editorFailed}: {status.error}
            </p>
            <button type="button" onClick={() => host.current && open(host.current)}>
              {copy.retry}
            </button>
          </div>
        ) : (
          status.state !== "ready" &&
          showLoader && (
            <div className="video-editor-state" role="status" aria-live="polite">
              <div className="video-editor-loader" aria-hidden="true">
                <span className="video-editor-loader-glow" />
                <span className="video-editor-loader-ring" />
                <span className="video-editor-loader-core">
                  <Film size={20} strokeWidth={1.65} />
                </span>
              </div>
              <p className="video-editor-loader-label">
                {status.state === "restarting"
                  ? copy.editorRestarting
                  : status.state === "starting" && status.progress
                    ? `${copy.editorStarting} ${Math.round((status.progress.done / status.progress.total) * 100)}%`
                    : copy.editorStarting}
              </p>
            </div>
          )
        )}
      </div>
    </section>
  );
}
