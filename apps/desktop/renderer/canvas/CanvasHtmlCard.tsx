import { Film, FolderOpen, ImagePlus, LoaderCircle } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  MEASURE_CANVAS_HTML,
  animationCardHeight,
  canvasHtmlContent,
  webpageCardHeight,
} from "../../../../packages/shared/domain/canvas-html";
import type { CanvasNode, Project } from "../../../../packages/shared/ipc/types";
import { PreviewCloseButton } from "./PreviewCloseButton";
import { IconButton, Popover } from "./ui";
import { Select } from "../shared-ui/Select";
import "./canvas-html.css";

// Last snapshot seen per webpage node, so a card that is parked (off-screen or at placeholder zoom)
// keeps its picture without a live page.
const knownSnapshots = new Map<string, { content: string; url: string }>();

export function CanvasHtmlCard({
  projectId,
  node,
  live = true,
  onHeight,
  onPreviewClose,
}: {
  projectId: string;
  node: CanvasNode;
  /** false: show the last snapshot only and keep no live page. */
  live?: boolean;
  onHeight?: (height: number, content: string, width: number) => void;
  onPreviewClose?: () => void;
}) {
  const mount = useRef<HTMLDivElement>(null);
  const [error, setError] = useState<string>();
  const [snapshotUrl, setSnapshotUrl] = useState<string>();
  const [ready, setReady] = useState(false);
  const html = node.html!;
  const sourceKey = useMemo(() => canvasHtmlContent(html), [html]);
  const nodeId = node.id;
  const nodeWidth = useRef(node.width);
  nodeWidth.current = node.width;
  const frame = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ width: number; height: number }>();
  const stage = html.animation;
  const fitsStage = Boolean(stage);
  useLayoutEffect(() => {
    if (!fitsStage || !live) return;
    const element = frame.current!;
    const measure = () => setBox({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [fitsStage, live]);

  const remember = (url: string | undefined) => {
    if (url) knownSnapshots.set(nodeId, { content: sourceKey, url });
    setSnapshotUrl(url);
  };
  const parked = knownSnapshots.get(nodeId);
  const parkedUrl = parked?.content === sourceKey ? parked.url : undefined;

  const onHeightRef = useRef(onHeight);
  onHeightRef.current = onHeight;
  const onPreviewCloseRef = useRef(onPreviewClose);
  onPreviewCloseRef.current = onPreviewClose;
  const hasPreviewClose = Boolean(onPreviewClose);

  useEffect(() => {
    if (!live) return;
    const container = mount.current!;
    const api = window.studio;
    let active = true;
    let id: string | undefined;
    let view: Electron.WebviewTag | undefined;
    let observer: ResizeObserver | undefined;
    const removeEscape = hasPreviewClose
      ? api.onCanvasHtmlPreviewEscape(closed => {
          if (id === closed) onPreviewCloseRef.current?.();
        })
      : undefined;
    const failed = (reason: unknown) => {
      if (active) setError(reason instanceof Error ? reason.message : String(reason));
    };
    setError(undefined);
    setSnapshotUrl(parkedUrl);
    setReady(false);
    void api.prepareCanvasHtmlCard({ projectId, nodeId, preview: hasPreviewClose }).then(card => {
      if (!active) return api.releaseCanvasHtmlCard(card.id);
      id = card.id;
      if (card.snapshotUrl) remember(card.snapshotUrl);
      const guest = (view = document.createElement("webview"));
      guest.setAttribute("partition", card.partition);
      guest.setAttribute("aria-label", "网页正文");
      guest.tabIndex = hasPreviewClose ? 0 : -1;
      guest.addEventListener("did-fail-load", event => {
        if (event.isMainFrame && event.errorCode !== -3) failed(event.errorDescription);
      });
      const measure = () => {
        const width = nodeWidth.current;
        if (html.animation) {
          onHeightRef.current?.(animationCardHeight(width, html.animation), sourceKey, width);
          void api.snapshotCanvasHtmlCard({ projectId, nodeId, guestId: guest.getWebContentsId() }).then(snapshot => {
            if (active) {
              remember(snapshot.url);
              setReady(true);
            }
          }, failed);
          return;
        }
        void guest.executeJavaScript(MEASURE_CANVAS_HTML).then((height: number) => {
          if (!active || !Number.isFinite(height)) return;
          onHeightRef.current?.(webpageCardHeight(height), sourceKey, width);
          void api.snapshotCanvasHtmlCard({ projectId, nodeId, guestId: guest.getWebContentsId() }).then(snapshot => {
            if (active) {
              remember(snapshot.url);
              setReady(true);
            }
          }, failed);
        }, failed);
      };
      {
        guest.addEventListener("did-stop-loading", () => {
          measure();
          if (!onHeightRef.current || observer) return;
          let width = container.clientWidth;
          observer = new ResizeObserver(() => {
            if (width === container.clientWidth) return;
            width = container.clientWidth;
            measure();
          });
          observer.observe(container);
        });
      }
      guest.src = card.url;
      container.append(guest);
    }, failed);
    return () => {
      active = false;
      removeEscape?.();
      observer?.disconnect();
      if (view?.isConnected) view.remove();
      if (id) void api.releaseCanvasHtmlCard(id);
    };
  }, [projectId, nodeId, sourceKey, live, hasPreviewClose]);

  if (!live)
    return (
      <div className="webpage-card-content">
        {parkedUrl && <img className="webpage-card-snapshot" src={parkedUrl} alt="" aria-hidden="true" />}
      </div>
    );
  // An animated page lays out in its declared render viewport; card and preview both scale the whole frame to fit.
  const scale = stage && box ? Math.min(box.width / stage.width, box.height / stage.height) : undefined;
  return (
    <div className="webpage-card-content" ref={frame}>
      <div
        className="webpage-card-viewport"
        data-interactive={Boolean(onPreviewClose) || undefined}
        data-ready={ready || undefined}
        ref={mount}
        data-stage={stage ? "" : undefined}
        style={
          stage
            ? { width: stage.width, height: stage.height, transform: `translate(-50%, -50%) scale(${scale ?? 0})` }
            : undefined
        }
      />
      {snapshotUrl && <img className="webpage-card-snapshot" src={snapshotUrl} alt="" aria-hidden="true" />}
      {error && (
        <div className="text-content" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}

export type WebpageOutput = { kind: "image"; assetId: string } | { kind: "video"; assetId: string; editNodeId: string };

type WebpageOutputActionsProps = {
  project: Project;
  node: CanvasNode;
  notify: (message: string) => void;
  onOutput?: (nodeId: string, output: WebpageOutput) => void;
  capture: () => Promise<{ assetId: string }>;
};

export function WebpageOutputActions({ project, node, notify, onOutput, capture }: WebpageOutputActionsProps) {
  const videoPanelId = useId();
  const [videoOpen, setVideoOpen] = useState(false);
  const [targetId, setTargetId] = useState("");
  const [pending, setPending] = useState<"image" | "video">();
  const animation = node.html!.animation;
  const edits = animation && videoOpen ? project.nodes.filter(candidate => candidate.edit) : [];
  const target = edits.find(edit => edit.id === targetId) ?? edits[0];
  const convert = async (destination: { kind: "image" } | { kind: "video"; edit: CanvasNode }) => {
    setPending(destination.kind);
    try {
      if (destination.kind === "image") {
        const { assetId } = await capture();
        onOutput?.(node.id, { kind: "image", assetId });
        notify("当前画面已转成图片，放在网页节点旁。");
      } else {
        const { assetId, editNodeId } = await window.studio.renderCanvasHtmlVideo({
          projectId: project.id,
          nodeId: node.id,
          editNodeId: destination.edit.id,
        });
        onOutput?.(node.id, { kind: "video", assetId, editNodeId });
        setVideoOpen(false);
        notify(`视频已存入「${destination.edit.title}」素材库，未加入时间线。`);
      }
    } catch (error) {
      notify(error instanceof Error ? error.message : String(error));
    } finally {
      setPending(undefined);
    }
  };
  return (
    <>
      <IconButton
        label={pending === "image" ? "正在转图" : "转成图片"}
        disabled={Boolean(pending)}
        onClick={() => void convert({ kind: "image" })}
      >
        {pending === "image" ? <LoaderCircle size={14} className="spin" /> : <ImagePlus size={14} />}
      </IconButton>
      {animation && (
        <div className="relative">
          <IconButton
            label={pending === "video" ? "正在生成视频" : "转成视频"}
            disabled={Boolean(pending)}
            data-popover-anchor
            aria-expanded={videoOpen}
            aria-controls={videoOpen ? videoPanelId : undefined}
            onClick={() => setVideoOpen(open => !open)}
          >
            {pending === "video" ? <LoaderCircle size={14} className="spin" /> : <Film size={14} />}
          </IconButton>
          {videoOpen && (
            <Popover label="视频输出" className="webpage-video-output" onClose={() => setVideoOpen(false)}>
              <div id={videoPanelId}>
                {target ? (
                  <>
                    <div className="webpage-video-target">
                      {edits.length > 1 ? (
                        <label>
                          存入剪辑素材库
                          <Select
                            size="sm"
                            value={target.id}
                            disabled={Boolean(pending)}
                            onChange={setTargetId}
                            options={edits.map(edit => ({ value: edit.id, label: edit.title }))}
                          />
                        </label>
                      ) : (
                        <span>存入「{target.title}」的素材库</span>
                      )}
                      <button
                        type="button"
                        disabled={Boolean(pending)}
                        onClick={() => void convert({ kind: "video", edit: target })}
                      >
                        {pending === "video" ? "正在生成…" : "生成 MP4"}
                      </button>
                    </div>
                    <div className="webpage-video-details">
                      {animation.durationSeconds} 秒 · {animation.width} × {animation.height} · {animation.fps} fps
                    </div>
                  </>
                ) : (
                  <div className="webpage-video-details">先在画布创建一个剪辑。生成的 MP4 会存入该剪辑的素材库。</div>
                )}
              </div>
            </Popover>
          )}
        </div>
      )}
    </>
  );
}

export function CanvasHtmlPreview({
  project,
  node,
  outputs,
  onOutput,
  notify,
  onClose,
}: {
  project: Project;
  node: CanvasNode;
  outputs: readonly WebpageOutput[];
  onOutput: WebpageOutputActionsProps["onOutput"];
  notify: WebpageOutputActionsProps["notify"];
  onClose: () => void;
}) {
  const preview = useRef<HTMLElement>(null);
  const [finderOpen, setFinderOpen] = useState(false);
  const reveal = (output: WebpageOutput) => {
    setFinderOpen(false);
    void window.studio
      .revealAssetInFinder({
        projectId: project.id,
        assetId: output.assetId,
        ...(output.kind === "video" ? { editNodeId: output.editNodeId } : {}),
      })
      .catch(error => notify(error instanceof Error ? error.message : String(error)));
  };
  useEffect(() => {
    const previous = document.activeElement;
    preview.current!.focus({ preventScroll: true });
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected && document.activeElement === document.body)
        previous.focus({ preventScroll: true });
    };
  }, []);

  return (
    <section
      className="text-document-editor webpage-preview"
      role="dialog"
      aria-label={node.title}
      ref={preview}
      tabIndex={-1}
      onKeyDown={event => {
        if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }}
    >
      <header>
        <span>{node.title}</span>
        <div className="webpage-preview-actions">
          {outputs.length > 0 && (
            <div className="relative">
              <button
                type="button"
                className="preview-close"
                aria-label={window.studio.platformFeatures.macChrome ? "在 Finder 中显示" : "在文件资源管理器中显示"}
                title={window.studio.platformFeatures.macChrome ? "在 Finder 中显示" : "在文件资源管理器中显示"}
                data-popover-anchor
                aria-expanded={outputs.length > 1 ? finderOpen : undefined}
                onClick={() => {
                  if (outputs.length === 1) reveal(outputs[0]);
                  else setFinderOpen(open => !open);
                }}
              >
                <FolderOpen size={18} aria-hidden="true" />
              </button>
              {finderOpen && (
                <Popover
                  label={window.studio.platformFeatures.macChrome ? "在 Finder 中显示" : "在文件资源管理器中显示"}
                  className="webpage-finder-menu"
                  onClose={() => setFinderOpen(false)}
                >
                  {outputs.map(output => (
                    <button key={output.kind} type="button" role="menuitem" onClick={() => reveal(output)}>
                      {output.kind === "image" ? "图片 (PNG)" : "视频 (MP4)"}
                    </button>
                  ))}
                </Popover>
              )}
            </div>
          )}
          <PreviewCloseButton label="关闭网页预览" onClick={onClose} />
        </div>
      </header>
      <div
        className="node-toolbar text-node-toolbar webpage-preview-toolbar"
        role="toolbar"
        aria-label="网页节点工具栏"
      >
        <WebpageOutputActions
          project={project}
          node={node}
          notify={notify}
          onOutput={onOutput}
          capture={() => {
            const guest = preview.current!.querySelector<Electron.WebviewTag>("webview");
            if (!guest) throw new Error("网页正文尚未载入");
            return window.studio.captureCanvasHtmlCard({
              projectId: project.id,
              nodeId: node.id,
              guestId: guest.getWebContentsId(),
            });
          }}
        />
      </div>
      <CanvasHtmlCard projectId={project.id} node={node} onPreviewClose={onClose} />
    </section>
  );
}
