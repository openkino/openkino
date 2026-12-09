import { useDesktopMessage } from "../shared-ui/desktop-language";
import type { DesktopMessageId } from "../../../../packages/shared/i18n/locales/desktop.en";
import { resolveMediaUrl } from "../../../../packages/shared/media/media-url";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  ImagePlus,
  LoaderCircle,
  Plus,
  Trash2,
  Type,
  Upload,
  X,
} from "lucide-react";
import type {
  ElementRecord,
  ElementReference,
  MediaAsset,
  Project,
} from "../../../../packages/shared/ipc/types";
import { elementReferences } from "../../../../packages/shared/domain/catalog-records";
import { registerProjectDraft } from "./draft-registry";
import { IconButton, KindIcon, uid } from "./ui";
import { ElementCanvasPickPreparationError, type ElementCanvasPicker } from "./use-element-canvas-picker";
import {
  addElementText,
  appendElementCanvas,
  appendElementMedia,
  createElementDraft,
  editElementText,
  elementCanvasCandidates,
  elementDraftIsDirty,
  ElementEditorSession,
  ELEMENT_EDITOR_LIMITS,
  ElementSaveError,
  moveElementReference,
  prepareElementSave,
  removeElementReference,
} from "./element-editor-state";

export interface ElementEditorProps {
  initial: ElementRecord;
  project: Project;
  selection: string[];
  assets: Record<string, MediaAsset>;
  onSave: (element: ElementRecord) => Promise<void>;
  onClose: () => void;
  onUpload: () => Promise<MediaAsset[]>;
  onSelectCanvas?: ElementCanvasPicker;
}

function ReferencePreview({
  reference,
  assets,
}: {
  reference: ElementReference;
  assets: Record<string, MediaAsset>;
}) {
  const t = useDesktopMessage();
  const [failed, setFailed] = useState(false);
  if (reference.kind === "text")
    return (
      <div className="catalog-text-preview">
        <strong>{reference.title || t("catalog.textReference")}</strong>
        <pre>{reference.text || t("catalog.emptyText")}</pre>
      </div>
    );
  const asset = assets[reference.assetId];
  if (!asset || failed)
    return (
      <p className="catalog-error" role="alert">
        {t("catalog.referencePreviewFailed")}
      </p>
    );
  return (
    <div className="catalog-media-preview">
      {asset.kind === "image" ? (
        <img src={resolveMediaUrl(asset.url)} alt={asset.name} onError={() => setFailed(true)} />
      ) : asset.kind === "video" ? (
        <video
          src={resolveMediaUrl(asset.url)}
          controls
          preload="metadata"
          onError={() => setFailed(true)}
        />
      ) : (
        <audio
          src={resolveMediaUrl(asset.url)}
          controls
          preload="metadata"
          onError={() => setFailed(true)}
        />
      )}
      <small>{asset.name}</small>
    </div>
  );
}

export function ElementEditor({
  initial,
  project,
  selection,
  assets,
  onSave,
  onClose,
  onUpload,
  onSelectCanvas,
}: ElementEditorProps) {
  const t = useDesktopMessage();
  const [source] = useState(() => ({
    initial: createElementDraft(initial),
    projectId: project.id,
    elementId: initial.id,
  }));
  const [session] = useState(
    () => new ElementEditorSession(source.projectId, source.elementId),
  );
  const current = session.observe(project.id, initial.id);
  const [draft, setDraft] = useState(() => createElementDraft(initial));
  const draftRef = useRef(draft);
  const saved = useRef(source.initial);
  const discarded = useRef(false);
  const [uploaded, setUploaded] = useState<Record<string, MediaAsset>>({});
  const allAssets = { ...assets, ...project.assets, ...uploaded };
  const [busy, setBusy] = useState<"upload" | "save" | "pick" | null>(null);
  const pickerController = useRef<AbortController | undefined>(undefined);
  const [error, setError] = useState<{ id: DesktopMessageId } | { detail: string }>();
  const [confirmClose, setConfirmClose] = useState(false);
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [preview, setPreview] = useState<ElementReference>();
  const dialog = useRef<HTMLElement>(null);
  const unregister = useRef<() => void>(() => {});
  const dirty = elementDraftIsDirty(saved.current, draft);
  const refs = elementReferences(draft);
  const candidates = elementCanvasCandidates(project);
  const disabled = Boolean(busy) || !current;
  useEffect(() => {
    session.mount();
    const previous = document.activeElement;
    dialog.current?.focus();
    unregister.current = registerProjectDraft(
      source.projectId,
      "element-editor:" + source.elementId,
      async () =>
        discarded.current ||
        (!session.pending &&
          !elementDraftIsDirty(saved.current, draftRef.current)),
    );
    return () => {
      pickerController.current?.abort();
      session.dispose();
      unregister.current();
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus();
    };
  }, [session, source]);
  useEffect(() => {
    if (!current) pickerController.current?.abort();
  }, [current]);
  const wasPicking = useRef(false);
  useEffect(() => {
    if (wasPicking.current && busy !== "pick") dialog.current?.focus();
    wasPicking.current = busy === "pick";
  }, [busy]);
  const change = (transform: (record: ElementRecord) => ElementRecord) => {
    if (disabled || session.pending) return;
    try {
      const next = transform(draftRef.current);
      draftRef.current = next;
      setDraft(next);
      setError(undefined);
    } catch {
      setError({ id: "catalog.referenceChangeFailed" });
    }
  };
  const close = () => {
    if (busy === "save") {
      setError({ id: "catalog.elementSavePending" });
      return;
    }
    if (dirty || session.pending || !current) {
      setConfirmClose(true);
      return;
    }
    discarded.current = true;
    unregister.current();
    session.dispose();
    onClose();
  };
  const discard = () => {
    if (busy === "save") return;
    discarded.current = true;
    pickerController.current?.abort();
    session.dispose();
    unregister.current();
    onClose();
  };
  const pickCanvas = async () => {
    if (!onSelectCanvas || disabled) return;
    const token = session.begin();
    if (!token) return;
    const controller = new AbortController();
    pickerController.current = controller;
    setBusy("pick");
    setError(undefined);
    try {
      const result = await onSelectCanvas({
        projectId: source.projectId,
        elementId: source.elementId,
        initialSelection: [...selection],
        signal: controller.signal,
      });
      if (!session.accepts(token) || controller.signal.aborted || !result)
        return;
      if (result.project.id !== source.projectId) {
        setError({ id: "catalog.canvasSwitched" });
        return;
      }
      const next = appendElementCanvas(
        draftRef.current,
        result.project,
        result.nodeIds,
        uid,
      );
      // The authoritative read can precede the project event in React. Cache
      // only selected native-owned media for preview; do not import/copy files.
      const selectedNodes = new Map(
        result.project.nodes.map((node) => [node.id, node]),
      );
      const selectedAssets = Object.fromEntries(
        result.nodeIds.flatMap((id) => {
          const assetId = selectedNodes.get(id)?.assetId;
          return assetId && result.project.assets[assetId]
            ? [[assetId, result.project.assets[assetId]]]
            : [];
        }),
      );
      setUploaded((old) => ({ ...old, ...selectedAssets }));
      draftRef.current = next;
      setDraft(next);
      setPicking(false);
    } catch (failure) {
      if (session.accepts(token) && !controller.signal.aborted)
        setError(
          failure instanceof ElementCanvasPickPreparationError
            ? { id: "catalog.pickPrepareFailed" }
            : failure instanceof Error
              ? { detail: failure.message }
            : { id: "catalog.canvasPickFailed" },
        );
    } finally {
      session.finish(token);
      if (pickerController.current === controller)
        pickerController.current = undefined;
      if (session.mounted) setBusy(null);
    }
  };
  const upload = async () => {
    const token = session.begin();
    if (!token) return;
    setBusy("upload");
    setError(undefined);
    try {
      const result = await onUpload();
      if (!session.accepts(token)) return;
      const next = appendElementMedia(draftRef.current, result, uid);
      setUploaded((old) => ({
        ...old,
        ...Object.fromEntries(result.map((asset) => [asset.id, asset])),
      }));
      draftRef.current = next;
      setDraft(next);
    } catch {
      if (session.accepts(token))
        setError(
          { id: "catalog.elementUploadFailed" },
        );
    } finally {
      session.finish(token);
      // A stale edit must not accept assets, but its still-open window can be dismissed.
      if (session.mounted) setBusy(null);
    }
  };
  const finish = async () => {
    if (!current || session.pending) return;
    let next: ElementRecord;
    try {
      next = prepareElementSave(draftRef.current, allAssets);
    } catch (error) {
      setError(error instanceof ElementSaveError
        ? { id: error.messageId }
        : { detail: String(error) });
      return;
    }
    const token = session.begin();
    if (!token) return;
    setBusy("save");
    setError(undefined);
    try {
      await onSave(next);
      if (!session.accepts(token)) return;
      saved.current = next;
      draftRef.current = next;
      setDraft(next);
      discarded.current = true;
      unregister.current();
      session.finish(token);
      session.dispose();
      onClose();
    } catch {
      if (session.accepts(token))
        setError({ id: "catalog.elementSaveFailed" });
    } finally {
      session.finish(token);
      if (session.mounted) setBusy(null);
    }
  };
  const openPicker = () => {
    if (disabled) return;
    if (onSelectCanvas) {
      void pickCanvas();
      return;
    }
    const valid = new Set(candidates.map((node) => node.id));
    setPicked([...new Set(selection.filter((id) => valid.has(id)))]);
    setPicking(true);
    setError(undefined);
  };
  const confirmPicker = () => {
    if (disabled) return;
    try {
      const next = appendElementCanvas(draftRef.current, project, picked, uid);
      draftRef.current = next;
      setDraft(next);
      setPicking(false);
      setError(undefined);
    } catch {
      setError({ id: "catalog.canvasSelectionChanged" });
    }
  };
  const trapKeys = (event: KeyboardEvent<HTMLElement>) => {
    event.stopPropagation();
    if (event.key === "Escape") {
      event.preventDefault();
      if (event.nativeEvent.isComposing) return;
      if (preview) setPreview(undefined);
      else if (confirmClose) setConfirmClose(false);
      else if (picking) setPicking(false);
      else close();
    }
    if (event.key !== "Tab") return;
    const items = [
      ...event.currentTarget.querySelectorAll<HTMLElement>(
        'button:not(:disabled),input:not(:disabled),textarea:not(:disabled),video[controls],audio[controls],[tabindex="0"]',
      ),
    ].filter((item) => item.getClientRects().length > 0);
    const first = items[0],
      last = items.at(-1),
      focused = document.activeElement;
    if (!first) {
      event.preventDefault();
      dialog.current?.focus();
    } else if (
      event.shiftKey &&
      (focused === first ||
        focused === dialog.current ||
        !event.currentTarget.contains(focused))
    ) {
      event.preventDefault();
      last?.focus();
    } else if (
      !event.shiftKey &&
      (focused === last ||
        focused === dialog.current ||
        !event.currentTarget.contains(focused))
    ) {
      event.preventDefault();
      first.focus();
    }
  };
  // Keep this component and its dirty-draft registration mounted. The real
  // canvas temporarily owns interaction; a hidden role=dialog would block it.
  if (busy === "pick") return null;
  return (
    <div
      className="modal-shade catalog-editor-shade"
      onPointerDown={(event) => {
        event.stopPropagation();
        if (event.target === event.currentTarget) close();
      }}
    >
      <section
        className="modal catalog-editor"
        role="dialog"
        aria-modal="true"
        aria-label={t("catalog.edit.element")}
        tabIndex={-1}
        ref={dialog}
        onKeyDown={trapKeys}
      >
        <header>
          <h2>{preview ? t("catalog.previewReference") : picking ? t("catalog.chooseCanvas") : t("catalog.edit.element")}</h2>
          <IconButton
            label={t("catalog.closeElement")}
            onClick={close}
            disabled={busy === "save"}
          >
            <X size={18} />
          </IconButton>
        </header>
        {!current && (
          <p className="catalog-error" role="alert">
            {t("catalog.elementSwitched")}
          </p>
        )}
        {error && (
          <p className="catalog-error" role="alert">
            {"id" in error ? t(error.id) : error.detail}
          </p>
        )}
        {confirmClose ? (
          <div className="catalog-confirm">
            <h3>{t("catalog.discardElementPrompt")}</h3>
            <p>
              {t("catalog.discardElementChanges")}
              {" "}{busy === "upload" && <>{t("catalog.discardPendingUpload")}{" "}</>}
              {t("catalog.discardKeepsSources")}
            </p>
            <div className="catalog-actions">
              <button onClick={() => setConfirmClose(false)}>{t("catalog.keepEditing")}</button>
              <button
                className="primary"
                onClick={discard}
                disabled={busy === "save"}
              >
                {t("catalog.discardElement")}
              </button>
            </div>
          </div>
        ) : preview ? (
          <div className="catalog-preview-panel">
            <ReferencePreview
              key={preview.id}
              reference={preview}
              assets={allAssets}
            />
            <button onClick={() => setPreview(undefined)}>
              <ArrowLeft size={14} /> {t("catalog.backToEditing")}
            </button>
          </div>
        ) : picking ? (
          <>
            <div className="catalog-picker">
              <p className="muted">
                {t("catalog.pickHelp")}
              </p>
              {onSelectCanvas && (
                <button
                  className="catalog-add"
                  onClick={() => void pickCanvas()}
                  disabled={disabled}
                >
                  <ImagePlus size={15} /> {t("catalog.pickOnCanvas")}
                </button>
              )}
              {candidates.length ? (
                candidates.map((node) => (
                  <div className="catalog-candidate" key={node.id}>
                    <label>
                      <input
                        type="checkbox"
                        checked={picked.includes(node.id)}
                        disabled={disabled}
                        onChange={(event) =>
                          setPicked((old) =>
                            event.target.checked
                              ? [...old, node.id]
                              : old.filter((id) => id !== node.id),
                          )
                        }
                      />
                      <KindIcon kind={node.kind} />
                      <span>{node.title || t("catalog.unnamedNode")}</span>
                    </label>
                    <button
                      onClick={() =>
                        setPreview(
                          node.kind === "text"
                            ? {
                                id: node.id,
                                kind: "text",
                                title: node.title,
                                text: node.text ?? "",
                              }
                            : {
                                id: node.id,
                                kind: "media",
                                assetId: node.assetId!,
                              },
                        )
                      }
                    >
                      {t("catalog.preview")}
                    </button>
                  </div>
                ))
              ) : (
                <p className="catalog-empty">{t("catalog.noCandidates")}</p>
              )}
            </div>
            <footer>
              <button onClick={() => setPicking(false)}>{t("catalog.cancelSelection")}</button>
              <button
                className="primary"
                disabled={disabled || !picked.length}
                onClick={confirmPicker}
              >
                {t("catalog.addReferences", { count: picked.length })}
              </button>
            </footer>
          </>
        ) : (
          <>
            <div className="catalog-editor-body">
              <label className="catalog-field">
                {t("catalog.elementName")}
                <input
                  aria-label={t("catalog.elementName")}
                  placeholder={t("catalog.elementNameExample")}
                  maxLength={ELEMENT_EDITOR_LIMITS.name}
                  value={draft.name}
                  disabled={disabled}
                  onChange={(event) =>
                    change((old) => ({ ...old, name: event.target.value }))
                  }
                />
              </label>
              <label className="catalog-field">
                {t("catalog.description")}
                <textarea
                  aria-label={t("catalog.elementDescription")}
                  placeholder={t("catalog.elementDescriptionHint")}
                  maxLength={ELEMENT_EDITOR_LIMITS.description}
                  rows={3}
                  value={draft.description}
                  disabled={disabled}
                  onChange={(event) =>
                    change((old) => ({
                      ...old,
                      description: event.target.value,
                    }))
                  }
                />
              </label>
              <div className="catalog-reference-heading">
                <h3>
                  {t("catalog.references")} <span>{refs.length}</span>
                </h3>
                <small>{t("catalog.referenceOrder")}</small>
              </div>
              <div className="catalog-add-actions">
                <button onClick={openPicker} disabled={disabled}>
                  <ImagePlus size={15} /> {t("catalog.chooseCanvas")}
                </button>
                <button onClick={() => void upload()} disabled={disabled}>
                  {busy === "upload" ? (
                    <LoaderCircle size={15} className="spin" />
                  ) : (
                    <Upload size={15} />
                  )}{" "}
                  {t("catalog.upload")}
                </button>
                <button
                  onClick={() => change((old) => addElementText(old, uid, t("catalog.textReference")))}
                  disabled={disabled}
                >
                  <Plus size={15} /> {t("desktop.text")}
                </button>
              </div>
              <div className="catalog-references">
                {!refs.length && (
                  <div className="catalog-empty">
                    {t("catalog.referencesHint")}
                    <br />
                    {t("catalog.laterReferences")}
                  </div>
                )}
                {refs.map((reference, index) => {
                  const asset =
                    reference.kind === "media"
                      ? allAssets[reference.assetId]
                      : undefined;
                  return (
                    <article className="catalog-reference" key={reference.id}>
                      <div className="catalog-reference-line">
                        <span className="catalog-order">{index + 1}</span>
                        {reference.kind === "text" ? (
                          <Type size={16} />
                        ) : (
                          <KindIcon kind={asset?.kind === "font" || asset?.kind === "lut" ? "text" : asset?.kind ?? "image"} />
                        )}
                        <button
                          className="catalog-reference-name"
                          onClick={() => setPreview(reference)}
                        >
                          {reference.kind === "text"
                            ? reference.title || t("catalog.textReference")
                            : (asset?.name ?? t("catalog.missingMedia"))}
                        </button>
                        <IconButton
                          label={t("catalog.moveRefUp", { index: index + 1 })}
                          disabled={disabled || index === 0}
                          onClick={() =>
                            change((old) =>
                              moveElementReference(old, reference.id, -1),
                            )
                          }
                        >
                          <ArrowUp size={14} />
                        </IconButton>
                        <IconButton
                          label={t("catalog.moveRefDown", { index: index + 1 })}
                          disabled={disabled || index === refs.length - 1}
                          onClick={() =>
                            change((old) =>
                              moveElementReference(old, reference.id, 1),
                            )
                          }
                        >
                          <ArrowDown size={14} />
                        </IconButton>
                        <IconButton
                          label={t("catalog.removeRef", { index: index + 1 })}
                          disabled={disabled}
                          onClick={() =>
                            change((old) =>
                              removeElementReference(old, reference.id),
                            )
                          }
                        >
                          <Trash2 size={14} />
                        </IconButton>
                      </div>
                      {reference.kind === "text" && (
                        <div className="catalog-text-fields">
                          <input
                            aria-label={t("catalog.refTitle", { index: index + 1 })}
                            value={reference.title}
                            maxLength={ELEMENT_EDITOR_LIMITS.title}
                            disabled={disabled}
                            onChange={(event) =>
                              change((old) =>
                                editElementText(old, reference.id, {
                                  title: event.target.value,
                                }),
                              )
                            }
                          />
                          <textarea
                            aria-label={t("catalog.refBody", { index: index + 1 })}
                            value={reference.text}
                            rows={3}
                            maxLength={ELEMENT_EDITOR_LIMITS.text}
                            disabled={disabled}
                            placeholder={t("catalog.referenceDescription")}
                            onChange={(event) =>
                              change((old) =>
                                editElementText(old, reference.id, {
                                  text: event.target.value,
                                }),
                              )
                            }
                          />
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
              <p className="muted catalog-compatibility">
                {t("catalog.elementCompatibility")}
              </p>
            </div>
            <footer>
              <span className="muted">
                {dirty ? t("catalog.unsaved") : t("catalog.finishElementHint")}
              </span>
              <button onClick={close} disabled={busy === "save"}>
                {t("desktop.cancel")}
              </button>
              <button
                className="primary"
                disabled={disabled || !draft.name.trim()}
                onClick={() => void finish()}
              >
                {busy === "save" ? (
                  <LoaderCircle size={15} className="spin" />
                ) : (
                  <Check size={15} />
                )}{" "}
                {t("desktop.done")}
              </button>
            </footer>
          </>
        )}
      </section>
    </div>
  );
}
