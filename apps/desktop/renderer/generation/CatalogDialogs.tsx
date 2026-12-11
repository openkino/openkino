import { useDesktopMessage } from "../shared-ui/desktop-language";
import { Select } from "../shared-ui/Select";
import { resolveMediaUrl } from "../../../../packages/shared/media/media-url";
import { useEffect, useRef, useState } from "react";
import { ArrowDownToLine } from "lucide-react";
import type { CatalogMutation, LibrarySnapshot } from "../../../../packages/shared/domain/library";
import type { MediaAsset, TemplateRecord } from "../../../../packages/shared/ipc/types";
import { MOCK_PROVIDER_ENABLED } from "../../../../packages/shared/models/mock-provider";
import { Modal, KindIcon } from "../canvas/ui";
import { catalogDialogMutation, catalogMediaKind, templatePreviewBounds } from "../canvas/catalog-ui";
import { registerProjectDraft } from "../canvas/draft-registry";
import "../canvas/catalog-dialogs.css";

export function useCatalogModal<T extends HTMLElement = HTMLDivElement>(
  projectId: string,
  id: string,
  dirty: boolean,
  busy: boolean,
  onClose: () => void,
) {
  const t = useDesktopMessage();
  const root = useRef<T>(null),
    current = useRef({ dirty, busy, onClose });
  current.current = { dirty, busy, onClose };
  const [confirmClose, setConfirmClose] = useState(false);
  const close = () => {
    if (current.current.busy) return;
    if (current.current.dirty) setConfirmClose(true);
    else current.current.onClose();
  };
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(
    () =>
      registerProjectDraft(
        projectId,
        id,
        async () => !current.current.dirty && !current.current.busy,
      ),
    [projectId, id],
  );
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    root.current
      ?.querySelector<HTMLElement>("input,button,textarea,select")
      ?.focus();
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        if (event.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        closeRef.current();
      }
      if (event.key !== "Tab") return;
      const controls = [
        ...(root.current
          ?.closest('[role="dialog"]')
          ?.querySelectorAll<HTMLElement>(
            'button:not(:disabled),input:not(:disabled),textarea:not(:disabled),select:not(:disabled),video[controls],audio[controls],[tabindex="0"]',
          ) ?? []),
      ].filter((control) => control.getClientRects().length > 0);
      const first = controls[0],
        last = controls.at(-1);
      if (!first) return;
      if (
        event.shiftKey &&
        (document.activeElement === first ||
          !root.current
            ?.closest('[role="dialog"]')
            ?.contains(document.activeElement))
      ) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("keydown", key, true);
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  const guard = confirmClose ? (
    <div role="alert" className="catalog-discard">
      <span>{t("catalog.discardPrompt")}</span>
      <button
        type="button"
        className="secondary"
        onClick={() => setConfirmClose(false)}
      >
        {t("catalog.keepEditing")}
      </button>
      <button
        type="button"
        className="secondary"
        disabled={busy}
        onClick={onClose}
      >
        {t("catalog.discard")}
      </button>
    </div>
  ) : null;
  return { root, close, guard };
}

export function CatalogRecordDialog({
  input,
  catalog,
  projectId,
  onSave,
  onClose,
}: {
  input: CatalogMutation;
  catalog: LibrarySnapshot;
  projectId: string;
  onSave: (input: CatalogMutation) => Promise<void>;
  onClose: () => void;
}) {
  const t = useDesktopMessage();
  const change = input.change;
  const [name, setName] = useState(change.next?.name ?? "");
  const initialParent =
    change.kind === "entry"
      ? change.next?.folderId
      : change.kind === "folder"
        ? change.next?.parentId
        : undefined;
  const [parent, setParent] = useState(initialParent ?? ""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const pending = useRef(false),
    alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const { root, close, guard } = useCatalogModal<HTMLFormElement>(
    projectId,
    "catalog-record-dialog",
    Boolean(change.next) &&
      (name !== change.next?.name || parent !== (initialParent ?? "")),
    busy,
    onClose,
  );
  const action = change.next ? change.previous ? "edit" : "create" : "delete";
  return (
    <Modal
      title={t(`catalog.${action}.${change.kind}`)}
      onClose={close}
    >
      <form
        ref={root}
        className="form catalog-form"
        onSubmit={async (event) => {
          event.preventDefault();
          if (pending.current) return;
          pending.current = true;
          setBusy(true);
          setError("");
          try {
            await onSave(
              catalogDialogMutation(input, name, parent || undefined),
            );
            if (alive.current) onClose();
          } catch (failure) {
            if (alive.current) setError(String(failure));
          } finally {
            pending.current = false;
            if (alive.current) setBusy(false);
          }
        }}
      >
        {change.next ? (
          <>
            <label>
              {t("catalog.name")}
              <input
                value={name}
                maxLength={change.kind === "entry" ? 1000 : 512}
                onChange={(event) => setName(event.target.value)}
                disabled={busy}
                required
              />
            </label>
            <label>
              {t("catalog.folderField")}
              <Select
                value={parent}
                onChange={setParent}
                disabled={busy}
                options={[
                  { value: "", label: t("catalog.root") },
                  ...catalog.folders
                    .filter(
                      (row) =>
                        row.sourceProjectId === input.sourceProjectId &&
                        !(
                          change.kind === "folder" &&
                          row.folder.id === change.next?.id
                        ),
                    )
                    .map(({ folder }) => ({
                      value: folder.id,
                      label: folder.name,
                    })),
                ]}
              />
            </label>
          </>
        ) : (
          <p className="muted">
            {t("catalog.deletePrompt", { name: change.previous?.name })}
            {change.kind === "folder"
              ? t("catalog.removeFolderNotice")
              : t("catalog.removeEntryNotice")} {" "}
            {t("catalog.keepSource")}
          </p>
        )}
        {error && (
          <p role="alert" className="error-text">
            {error}
          </p>
        )}
        {guard}
        <div className="catalog-actions">
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={close}
          >
            {t("desktop.cancel")}
          </button>
          <button type="submit" className="primary" disabled={busy}>
            {busy ? t("catalog.saving") : change.next ? t("catalog.save") : t("catalog.confirmDelete")}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function MediaLibraryPreview({
  projectId,
  asset,
  title,
  onApply,
  onDownload,
  onClose,
}: {
  projectId: string;
  asset: MediaAsset;
  title: string;
  onApply: () => Promise<void>;
  onDownload: () => Promise<void>;
  onClose: () => void;
}) {
  const t = useDesktopMessage();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState<string | { id: "catalog.mediaFailed" }>("");
  const pending = useRef(false),
    alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const run = async (operation: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await operation();
    } catch (failure) {
      if (alive.current) setError(String(failure));
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  };
  const { root, close } = useCatalogModal(
    projectId,
    asset.id,
    false,
    busy,
    onClose,
  );
  const previewFailed = () =>
    setError({ id: "catalog.mediaFailed" });
  return (
    <Modal title={title} onClose={close} wide>
      <div ref={root} className="form">
        <div className="catalog-media-preview">
          {asset.kind === "image" ? (
            <img src={resolveMediaUrl(asset.url)} alt={title} onError={previewFailed} />
          ) : asset.kind === "video" ? (
            <video
              src={resolveMediaUrl(asset.url)}
              controls
              playsInline
              preload="metadata"
              onError={previewFailed}
            />
          ) : (
            <audio
              src={resolveMediaUrl(asset.url)}
              controls
              preload="metadata"
              onError={previewFailed}
            />
          )}
        </div>
        <p className="muted">
          {asset.width && asset.height
            ? `${asset.width} × ${asset.height}`
            : t(catalogMediaKind[asset.kind])}
          {asset.duration ? ` · ${t("catalog.duration", { seconds: asset.duration.toFixed(2) })}` : ""}
          {asset.source === "mock" ? MOCK_PROVIDER_ENABLED ? ` · MOCK · ${t("catalog.mockMedia")}` : ` · ${t("catalog.pastMedia")}` : ""}
        </p>
        {error && (
          <p role="alert" className="error-text">
            {typeof error === "string" ? error : t(error.id)}
          </p>
        )}
        <div className="catalog-actions">
          <button
            className="secondary"
            disabled={busy}
            onClick={() => void run(onDownload)}
          >
            <ArrowDownToLine size={14} />
            {t("desktop.download")}
          </button>
          <button
            className="primary"
            disabled={busy}
            onClick={() => void run(onApply)}
          >
            {t("catalog.apply")}
          </button>
        </div>
      </div>
    </Modal>
  );
}

export function TemplateDiagram({
  template,
  assets,
}: {
  template: TemplateRecord;
  assets: Record<string, MediaAsset>;
}) {
  const t = useDesktopMessage();
  const bounds = templatePreviewBounds(template),
    byId = new Map(template.nodes.map((node) => [node.id, node]));
  return (
    <svg
      className="catalog-template-preview"
      role="img"
      aria-label={t("catalog.templateDiagram", { name: template.name, nodes: template.nodes.length, edges: template.edges.length })}
      viewBox={`${bounds.x} ${bounds.y} ${bounds.width} ${bounds.height}`}
    >
      {template.edges.map((edge) => {
        const a = byId.get(edge.source),
          b = byId.get(edge.target);
        return a && b ? (
          <line
            key={edge.id}
            x1={a.x + a.width}
            y1={a.y + a.height / 2}
            x2={b.x}
            y2={b.y + b.height / 2}
            stroke="#949494"
            strokeWidth={Math.max(1, bounds.width / 500)}
          />
        ) : null;
      })}
      {[...template.nodes]
        .sort((a, b) => Number(b.kind === "group") - Number(a.kind === "group"))
        .map((node) => (
          <g key={node.id}>
            <rect
              x={node.x}
              y={node.y}
              width={node.width}
              height={node.height}
              rx={8}
              fill={node.kind === "group" ? "#191919" : "#313131"}
              fillOpacity={node.kind === "group" ? 0.55 : 1}
              stroke="#737373"
              strokeWidth={Math.max(1, bounds.width / 800)}
            />
            {node.assetId && assets[node.assetId]?.kind === "image" ? (
              <image
                href={resolveMediaUrl(assets[node.assetId].url)}
                x={node.x}
                y={node.y}
                width={node.width}
                height={node.height}
                preserveAspectRatio="xMidYMid meet"
              />
            ) : (
              <text x={node.x + 10} y={node.y + 22} fill="#ddd" fontSize={14}>
                {node.title.slice(0, 30)}
              </text>
            )}
          </g>
        ))}
    </svg>
  );
}

export function TemplateEditor({
  initial,
  projectId,
  assets,
  editable = true,
  onSave,
  onApply,
  onClose,
}: {
  initial: TemplateRecord;
  projectId: string;
  assets: Record<string, MediaAsset>;
  editable?: boolean;
  onSave?: (template: TemplateRecord) => Promise<void>;
  onApply?: () => Promise<void>;
  onClose: () => void;
}) {
  const t = useDesktopMessage();
  const [name, setName] = useState(initial.name),
    [description, setDescription] = useState(initial.description ?? ""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const pending = useRef(false),
    alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const dirty =
    name !== initial.name || description !== (initial.description ?? "");
  const { root, close, guard } = useCatalogModal(
    projectId,
    "template-editor:" + initial.id,
    dirty,
    busy,
    onClose,
  );
  const run = async (operation: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError("");
    try {
      await operation();
      if (alive.current) onClose();
    } catch (failure) {
      if (alive.current) setError(String(failure));
    } finally {
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  };
  return (
    <Modal title={editable ? t("catalog.saveTemplate") : t("catalog.previewTemplate")} onClose={close} wide>
      <div ref={root} className="form catalog-form">
        <TemplateDiagram template={initial} assets={assets} />
        {editable ? (
          <>
            <label>
              {t("catalog.templateName")}
              <input
                value={name}
                maxLength={512}
                disabled={busy}
                onChange={(event) => setName(event.target.value)}
              />
            </label>
            <label>
              {t("catalog.description")}
              <textarea
                value={description}
                maxLength={100000}
                rows={3}
                disabled={busy}
                onChange={(event) => setDescription(event.target.value)}
              />
            </label>
          </>
        ) : (
          <>
            <h3>{initial.name}</h3>
            <p className="muted">{initial.description || t("catalog.noDescription")}</p>
          </>
        )}
        <p className="muted">
          {t("catalog.templateStructure", { nodes: initial.nodes.length, edges: initial.edges.length })}.{" "}
          {t("catalog.templateApplyHint")}
        </p>
        <div className="catalog-node-list">
          {initial.nodes.slice(0, 100).map((node) => (
            <span key={node.id}>
              <KindIcon kind={node.kind} />
              {node.title}
            </span>
          ))}
        </div>
        {error && (
          <p role="alert" className="error-text">
            {error}
          </p>
        )}
        {guard}
        <div className="catalog-actions">
          <button className="secondary" disabled={busy} onClick={close}>
            {t("desktop.cancel")}
          </button>
          {onApply && (
            <button
              className="primary"
              disabled={busy || dirty}
              onClick={() => void run(onApply)}
            >
              {t("catalog.apply")}
            </button>
          )}
          {editable && onSave && (
            <button
              className="primary"
              disabled={busy || !name.trim()}
              onClick={() =>
                void run(() =>
                  onSave({
                    ...structuredClone(initial),
                    name: name.trim(),
                    description,
                  }),
                )
              }
            >
              {t("catalog.saveTemplate")}
            </button>
          )}
        </div>
      </div>
    </Modal>
  );
}
