import { useRef, useState } from "react";
import type { Project } from "../../../../packages/shared/ipc/types";
import type {
  AnnotationImportCommand,
  AnnotationImportReceipt,
} from "../../../../packages/shared/media/annotation-import-operation";
import { flushProjectDrafts } from "../canvas/draft-registry";
import { previewAnnotationImport, type AnnotationImportRow } from "../../../../packages/shared/media/annotation-import";
import { Modal } from "../canvas/ui";
import { useDesktopMessage } from "../shared-ui/desktop-language";
import "../canvas/node-annotation.css";
export function AnnotationImportDialog({
  project,
  disabled = false,
  onClose,
}: {
  project: Project;
  disabled?: boolean;
  onClose: () => void;
}) {
  const t = useDesktopMessage();
  const fileInput = useRef<HTMLInputElement>(null);
  const [fileName, setFileName] = useState("");
  const key = `annotation-import-pending:${project.id}`;
  const [operationId, setOperationId] = useState<string | undefined>(() => {
    try {
      return localStorage.getItem(key) ?? undefined;
    } catch {
      return undefined;
    }
  });
  const [rows, setRows] = useState<AnnotationImportRow[]>([]),
    [error, setError] = useState(""),
    [pending, setPending] = useState(false),
    [applied, setApplied] = useState(0);
  const ready = rows.filter(r => r.command),
    batch = ready.slice(0, 50);
  const accept = (receipt: AnnotationImportReceipt) => {
    if (receipt.state === "completed") {
      localStorage.removeItem(key);
      const ids = new Set(receipt.nodeIds);
      setRows(rows => rows.filter(r => !ids.has(r.nodeId)));
      setApplied(n => n + ids.size);
      setOperationId(undefined);
      setError("");
    } else if (receipt.state === "not_found" || receipt.state === "failed") {
      localStorage.removeItem(key);
      setOperationId(undefined);
      setError(receipt.message ?? t("annotation.batchFailed"));
    } else setError(receipt.message ?? t("annotation.batchPending"));
  };
  const recover = async () => {
    if (!operationId || pending || disabled) return;
    setPending(true);
    setError("");
    try {
      if (!window.studio.annotationImportReceipt) throw new Error(t("annotation.receiptUnsupported"));
      accept(await window.studio.annotationImportReceipt({ projectId: project.id, operationId }));
    } catch (cause) {
      setError(String(cause));
    } finally {
      setPending(false);
    }
  };
  const submit = async () => {
    if (pending || disabled || operationId || !batch.length) return;
    setPending(true);
    setError("");
    try {
      if (!window.studio.importAnnotations) throw new Error(t("annotation.importUnsupported"));
      if (!(await flushProjectDrafts(project.id))) throw new Error(t("annotation.draftConflict"));
      const id = crypto.randomUUID();
      localStorage.setItem(key, id);
      setOperationId(id);
      accept(
        await window.studio.importAnnotations({
          projectId: project.id,
          operationId: id,
          commands: batch.map(r => r.command as AnnotationImportCommand),
        }),
      );
    } catch (cause) {
      setError(t("annotation.recoverError", { error: String(cause) }));
    } finally {
      setPending(false);
    }
  };
  return (
    <Modal
      title={t("annotation.importTitle")}
      onClose={() => {
        if (!pending) onClose();
      }}
      wide
    >
      <div className="node-annotation-form">
        <div className="node-annotation-fields">
          <p>{t("annotation.importHelp")}</p>
          <div className="annotation-import-file">
            <button
              type="button"
              disabled={pending || disabled || !!operationId}
              onClick={() => fileInput.current!.click()}
            >
              {t("annotation.chooseFile")}
            </button>
            <span>{fileName || t("annotation.noFile")}</span>
          </div>
          <input
            ref={fileInput}
            hidden
            type="file"
            accept="application/json,.json"
            aria-label={t("annotation.chooseFile")}
            disabled={pending || disabled || !!operationId}
            onChange={async e => {
              setError("");
              setRows([]);
              setApplied(0);
              try {
                const file = e.target.files?.[0];
                setFileName(file?.name ?? "");
                if (!file) return;
                if (file.size > 2 * 1024 * 1024) throw new Error(t("annotation.fileTooLarge"));
                setRows(previewAnnotationImport(JSON.parse(await file.text()), project));
              } catch (cause) {
                setError(String(cause));
              }
            }}
          />
          <p>
            {t("annotation.importSummary", { ready: ready.length, conflicts: rows.length - ready.length, applied })}
          </p>
          <div className="annotation-import-rows">
            {rows.map((r, i) => (
              <div key={r.nodeId + ":" + i}>
                <strong>{t(`annotation.import.${r.status}`)}</strong> · {r.title} · {t(`annotation.${r.usageStatus}`)}
                <small>{t("annotation.rowNode", { id: r.nodeId })}</small>
                <small>{t("annotation.rowAsset", { id: r.assetId ?? t("annotation.noAsset") })}</small>
              </div>
            ))}
          </div>
          {error && <p role="alert">{error}</p>}
          {operationId && (
            <p>
              {t("annotation.batchId", { id: operationId })}{" "}
              <button disabled={pending || disabled} onClick={() => void recover()}>
                {t("annotation.recover")}
              </button>
            </p>
          )}
        </div>
        <footer>
          <button disabled={pending} onClick={onClose}>
            {t("desktop.close")}
          </button>
          <button disabled={pending || disabled || !!operationId || !batch.length} onClick={() => void submit()}>
            {t("annotation.importBatch", { count: batch.length })}
          </button>
        </footer>
      </div>
    </Modal>
  );
}
