import { resolveMediaUrl } from "../../../../packages/shared/media/media-url";
import { useEffect, useState } from "react";
import type { Project } from "../../../../packages/shared/ipc/types";
import type {
  NativeIndexResult,
  NativeIndexStatus,
  SimilarImagesResult,
} from "../../../../packages/shared/media/native-vision";
import { Modal } from "./ui";
import { useDesktopMessage } from "../shared-ui/desktop-language";
import type { DesktopMessage } from "../../../../packages/shared/i18n/desktop-i18n";
import "./node-annotation.css";

export function NativeIndexDialog({
  project,
  nodeId,
  onClose,
  onLocate,
}: {
  project: Project;
  nodeId?: string;
  onClose: () => void;
  onLocate: (id: string) => void;
}) {
  const t = useDesktopMessage();
  const [status, setStatus] = useState<NativeIndexStatus>(),
    [error, setError] = useState<string | DesktopMessage>(""),
    [pending, setPending] = useState(false),
    [similar, setSimilar] = useState<SimilarImagesResult>();
  const node = project.nodes.find(n => n.id === nodeId);
  const staleSimilar =
    !!similar &&
    (similar.sourceNodeId !== nodeId ||
      similar.sourceAssetId !== node?.assetId ||
      similar.items.some(item => project.nodes.find(n => n.id === item.id)?.assetId !== item.assetId));
  const [statusError, setStatusError] = useState<string | DesktopMessage>();
  useEffect(() => {
    let alive = true;
    const refresh = () =>
      void window.studio.nativeIndex?.({ projectId: project.id, action: "status" }).then(
        result => {
          if (!alive) return;
          if (result.ok) {
            setStatus(result.value);
            setStatusError(undefined);
          } else setStatusError({ id: result.error });
        },
        error => {
          if (alive) setStatusError(String(error));
        },
      );
    refresh();
    const timer = setInterval(refresh, 1500);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [project.id]);

  const run = async <T,>(request: () => Promise<NativeIndexResult<T>> | undefined, receive: (value: T) => void) => {
    setPending(true);
    setError("");
    try {
      const result = await request();
      if (result?.ok) receive(result.value);
      else if (result) setError({ id: result.error });
    } catch (error) {
      setError(String(error));
    } finally {
      setPending(false);
    }
  };
  const control = (action: "start" | "pause" | "resume" | "stop") =>
    run(() => window.studio.nativeIndex?.({ projectId: project.id, action }), setStatus);
  const find = (sourceId: string) =>
    run(() => window.studio.findSimilarImages?.({ projectId: project.id, nodeId: sourceId, limit: 20 }), setSimilar);
  const statusLine =
    status &&
    [
      t(`nativeIndex.state.${status.state}`),
      t("nativeIndex.counts", { indexed: status.indexedAssets, total: status.totalAssets }),
      status.indexedVideos !== undefined &&
        t("nativeIndex.mediaCounts", { images: status.indexedImages, videos: status.indexedVideos }),
      status.working && t("nativeIndex.working"),
      status.waitingForProduction && t("nativeIndex.waitForProduction"),
      status.waitingForResources && t(`nativeIndex.wait.${status.waitingForResources}`),
      t("nativeIndex.sessionCounts", { analyzed: status.analyzed, reused: status.reused, failures: status.failures }),
    ]
      .filter(Boolean)
      .join(" · ");
  const message = error || statusError || status?.error;
  const displayedError = typeof message === "string" ? message : message && t(message.id, message.values);
  return (
    <Modal title={t("nativeIndex.title")} onClose={onClose} wide>
      <div className="node-annotation-form">
        <div className="node-annotation-fields">
          <p>{t("nativeIndex.description")}</p>
          <small>{t("nativeIndex.sampling")}</small>
          {statusLine && <p role="status">{statusLine}</p>}
          {status && !status.available && <p>{t("nativeIndex.unavailable")}</p>}
          {!!status?.truncatedAssets && <p>{t("nativeIndex.truncated", { count: status.truncatedAssets })}</p>}
          {displayedError && <p role="alert">{displayedError}</p>}
          <footer>
            <button
              disabled={pending || !status?.available || status.state === "enabled"}
              onClick={() => void control(status?.state === "paused" ? "resume" : "start")}
            >
              {status?.state === "paused" ? t("nativeIndex.resume") : t("nativeIndex.start")}
            </button>
            <button disabled={pending || status?.state !== "enabled"} onClick={() => void control("pause")}>
              {t("nativeIndex.pause")}
            </button>
            <button
              disabled={pending || !status || !["enabled", "paused"].includes(status.state)}
              onClick={() => void control("stop")}
            >
              {t("nativeIndex.stop")}
            </button>
          </footer>
          <hr style={{ width: "100%", margin: 0, border: 0, borderTop: "1px solid var(--ok-n750)" }} />
          <p>{t("nativeIndex.activeNode", { title: node?.title || t("nativeIndex.noNode") })}</p>
          <button
            disabled={pending || node?.kind !== "image" || !status?.available}
            onClick={() => {
              if (nodeId) void find(nodeId);
            }}
          >
            {t("nativeIndex.findSimilar")}
          </button>
          {staleSimilar && <p role="status">{t("nativeIndex.stale")}</p>}
          {similar && !staleSimilar && (
            <>
              <small>{t("nativeIndex.coverage", { indexed: similar.indexedAssets, total: similar.totalAssets })}</small>
              <div style={{ maxHeight: 260, overflowY: "auto" }} aria-label={t("nativeIndex.results")}>
                {similar.items.length ? (
                  similar.items.map(item => (
                    <button
                      type="button"
                      className="native-similar-result"
                      key={item.id}
                      onClick={() => onLocate(item.id)}
                    >
                      {project.assets[item.assetId] && (
                        <img
                          src={resolveMediaUrl(project.assets[item.assetId].url)}
                          alt=""
                          width={56}
                          height={40}
                          style={{ objectFit: "contain" }}
                        />
                      )}
                      <span>{item.title || t("nativeIndex.untitled")}</span>
                    </button>
                  ))
                ) : (
                  <p>{t("nativeIndex.empty")}</p>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </Modal>
  );
}
