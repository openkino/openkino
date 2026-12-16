import { useEffect, useRef, useState } from "react";
import type { Project } from "../../../../packages/shared/ipc/types";
import type { LocalMediaEdit } from "../../../../packages/shared/media/local-media";
import { canvasNodeSnapshot } from "../../../../packages/shared/domain/canvas-node-snapshot";
import { Modal } from "../canvas/ui";
import { useDesktopMessage } from "../shared-ui/desktop-language";
import { Select } from "../shared-ui/Select";
import type { DesktopMessage } from "../../../../packages/shared/i18n/desktop-i18n";
import type { DesktopMessageId } from "../../../../packages/shared/i18n/locales/desktop.en";

export type LocalMediaDialogOperation = Exclude<LocalMediaEdit["operation"], "loudness">;
const operationTitles = {
  reframe_video: "localMedia.reframe",
  person_cutout_video: "localMedia.cutout",
  interpolate_video_local: "localMedia.interpolate",
  denoise: "localMedia.denoise",
} as const satisfies Record<LocalMediaDialogOperation, DesktopMessageId>;

export function LocalMediaDialog({
  project,
  nodeId,
  operation,
  onClose,
  onSaved,
}: {
  project: Project;
  nodeId: string;
  operation: LocalMediaDialogOperation;
  onClose: () => void;
  onSaved: (message: DesktopMessage) => void;
}) {
  const t = useDesktopMessage();
  const node = project.nodes.find(n => n.id === nodeId)!;
  const [aspectRatio, setAspect] = useState<"9:16" | "1:1" | "4:5">("9:16");
  const [background, setBackground] = useState<"transparent" | "green">("transparent");
  const [busy, setBusy] = useState(false),
    [message, setMessage] = useState<string | DesktopMessage>();
  const [available, setAvailable] = useState(operation !== "interpolate_video_local");
  useEffect(() => {
    if (operation !== "interpolate_video_local") return;
    let alive = true;
    void window.studio
      .localMediaCapabilities()
      .then(info => {
        if (alive) {
          setAvailable(info.interpolation.supported);
          if (!info.interpolation.supported)
            setMessage(info.interpolation.reason ?? { id: "localMedia.interpolationUnavailable" });
        }
      })
      .catch(error => {
        if (alive) setMessage(String(error));
      });
    return () => {
      alive = false;
    };
  }, [operation]);
  const operationId = useRef(crypto.randomUUID()),
    started = useRef(false);
  const saved = (processing: unknown) => {
    const info = processing as
      { engine?: string; warning?: string; analysis?: { detectedFrames?: number } } | undefined;
    const observation =
      info?.analysis?.detectedFrames === 0 ? (operation === "person_cutout_video" ? "noPerson" : "centered") : "none";
    const denoiseFallback = operation === "denoise" && info?.engine === "afftdn";
    onSaved({
      id: "localMedia.saved",
      values: {
        engine: info?.engine ?? "",
        hasEngine: info?.engine ? "yes" : "no",
        denoiseFallback: denoiseFallback ? "yes" : "no",
        warning: info?.warning && !denoiseFallback ? ` ${info.warning}` : "",
        observation,
      },
    });
    onClose();
  };
  const title = t(operationTitles[operation]);
  return (
    <Modal
      title={title}
      onClose={() => {
        if (!busy) onClose();
      }}
    >
      <form
        className="video-upscale-form"
        onKeyDown={e => e.stopPropagation()}
        onSubmit={async e => {
          e.preventDefault();
          if (started.current || !available) return;
          started.current = true;
          setBusy(true);
          setMessage({ id: "localMedia.processing" });
          const edit: LocalMediaEdit =
            operation === "reframe_video"
              ? { operation, aspectRatio }
              : operation === "person_cutout_video"
                ? { operation, background }
                : { operation };
          try {
            const digest = await crypto.subtle.digest(
              "SHA-256",
              new TextEncoder().encode(JSON.stringify(canvasNodeSnapshot(project, node))),
            );
            const expectedVersion = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2, "0")).join("");
            const result = await window.studio.localMediaEdit({
              projectId: project.id,
              nodeId,
              assetId: node.assetId!,
              expectedVersion,
              operationId: operationId.current,
              edit,
            });
            if (result.state === "completed") {
              saved(result.localProcessing);
            } else
              setMessage({
                id: "localMedia.checkResult",
                values: { detail: result.message ?? result.state, operationId: operationId.current },
              });
          } catch (error) {
            setMessage({
              id: "localMedia.checkResult",
              values: { detail: String(error), operationId: operationId.current },
            });
          } finally {
            setBusy(false);
          }
        }}
      >
        <p>{t("localMedia.explanation")}</p>
        {operation === "reframe_video" && (
          <>
            <label>
              {t("localMedia.ratio")}{" "}
              <Select
                aria-label={t("localMedia.ratioField")}
                value={aspectRatio}
                disabled={busy}
                onChange={v => setAspect(v as typeof aspectRatio)}
                options={["9:16", "1:1", "4:5"].map(r => ({ value: r, label: r }))}
              />
            </label>
            <p>{t("localMedia.reframeHint")}</p>
          </>
        )}
        {operation === "person_cutout_video" && (
          <>
            <label>
              {t("localMedia.background")}{" "}
              <Select
                aria-label={t("localMedia.backgroundField")}
                value={background}
                disabled={busy}
                onChange={v => setBackground(v as typeof background)}
                options={[
                  { value: "transparent", label: t("localMedia.transparent") },
                  { value: "green", label: t("localMedia.green") },
                ]}
              />
            </label>
            <p>{t("localMedia.cutoutHint")}</p>
          </>
        )}
        {operation === "denoise" && <p>{t("localMedia.denoiseHint")}</p>}
        {operation === "interpolate_video_local" && <p>{t("localMedia.interpolateHint")}</p>}
        {message && <p role="status">{typeof message === "string" ? message : t(message.id, message.values)}</p>}
        {!busy && started.current && (
          <button
            type="button"
            onClick={() => {
              void window.studio
                .localMediaStatus({ projectId: project.id, operationId: operationId.current })
                .then(result => {
                  if (result.state === "completed") {
                    saved(result.localProcessing);
                  } else
                    setMessage({
                      id: result.message ? "localMedia.receiptDetail" : "localMedia.receiptPending",
                      values: { state: result.state, detail: result.message, operationId: operationId.current },
                    });
                })
                .catch(error => setMessage(String(error)));
            }}
          >
            {t("localMedia.checkReceipt")}
          </button>
        )}
        <div className="modal-actions">
          {busy ? (
            <button
              type="button"
              onClick={() => {
                void window.studio
                  .cancelLocalMedia({ projectId: project.id, operationId: operationId.current })
                  .then(() => setMessage({ id: "localMedia.cancelling" }))
                  .catch(e => setMessage(String(e)));
              }}
            >
              {t("localMedia.cancel")}
            </button>
          ) : (
            <button type="button" onClick={onClose}>
              {t("desktop.close")}
            </button>
          )}
          <button className="primary" type="submit" disabled={busy || started.current || !available}>
            {t(busy ? "localMedia.running" : "localMedia.start")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
