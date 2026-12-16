import { useDesktopMessage } from "../shared-ui/desktop-language";
import type { DesktopMessageId } from "../../../../packages/shared/i18n/locales/desktop.en";
import { resolveMediaUrl } from "../../../../packages/shared/media/media-url";
import { useEffect, useRef, useState } from "react";
import { Check, ImagePlus, LoaderCircle, Plus, X } from "lucide-react";
import type { ElementRecord, Project } from "../../../../packages/shared/ipc/types";
import type { LibraryElementEntry, LibrarySnapshot } from "../../../../packages/shared/domain/library";
import { elementReferences } from "../../../../packages/shared/domain/catalog-records";
import { generationFingerprint } from "../../../../packages/shared/models/generation-ui";
import { flushProjectDrafts } from "../canvas/draft-registry";
import { ElementEditor } from "../canvas/ElementEditor";
import type { ElementCanvasPicker } from "../canvas/use-element-canvas-picker";
import { uid } from "../canvas/ui";
import "../canvas/subject-picker.css";

const entryKey = (entry: Pick<LibraryElementEntry, "sourceProjectId" | "element">) =>
  entry.sourceProjectId + ":" + entry.element.id;

export function SubjectPicker({
  project,
  selection,
  targetNodeId,
  point,
  onClose,
  onApplied,
  onSelectCanvas,
  canvasPicking = false,
}: {
  project: Project;
  selection: string[];
  targetNodeId: string;
  point: { x: number; y: number };
  onClose: () => void;
  onApplied: (project: Project) => void;
  onSelectCanvas?: ElementCanvasPicker;
  canvasPicking?: boolean;
}) {
  const t = useDesktopMessage();
  const [catalog, setCatalog] = useState<LibrarySnapshot>();
  const [selected, setSelected] = useState<LibraryElementEntry[]>([]);
  const [editing, setEditing] = useState<ElementRecord>();
  const [error, setError] = useState<{ id: DesktopMessageId } | { detail: string }>();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const dialog = useRef<HTMLElement>(null);
  useEffect(() => {
    let active = true;
    window.studio.librarySnapshot().then(
      snapshot => {
        if (active) setCatalog(snapshot);
      },
      () => {
        if (active) setError({ id: "catalog.subjectReadFailed" });
      },
    );
    return () => {
      active = false;
    };
  }, [project.id]);
  useEffect(() => {
    if (!editing && !canvasPicking) dialog.current?.focus();
  }, [editing, canvasPicking]);
  const toggle = (entry: LibraryElementEntry) => {
    if (busy) return;
    setSelected(current =>
      current.some(item => entryKey(item) === entryKey(entry))
        ? current.filter(item => entryKey(item) !== entryKey(entry))
        : [...current, structuredClone(entry)],
    );
    setError(undefined);
  };
  const apply = async () => {
    if (pending.current || selected.length === 0) return;
    pending.current = true;
    setBusy(true);
    setError(undefined);
    try {
      if (!(await flushProjectDrafts(project.id))) {
        setError({ id: "catalog.subjectDraftPending" });
        return;
      }
      const current = await window.studio.loadProject();
      if (current.id !== project.id || !current.nodes.some(node => node.id === targetNodeId)) {
        setError({ id: "catalog.subjectTargetSwitched" });
        return;
      }
      const expectedTargetFingerprint = generationFingerprint(current, targetNodeId);
      if (!expectedTargetFingerprint) {
        setError({ id: "catalog.subjectTargetChanged" });
        return;
      }
      const result = await window.studio.attachLibraryElements({
        projectId: project.id,
        targetNodeId,
        point,
        expectedTargetFingerprint,
        elements: selected.map(item => ({
          sourceProjectId: item.sourceProjectId,
          elementId: item.element.id,
          expectedElement: item.element,
        })),
      });
      onApplied(result.project);
    } catch (failure) {
      setError(failure instanceof Error ? { detail: failure.message } : { id: "catalog.subjectAttachFailed" });
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };
  const saveNew = async (element: ElementRecord) => {
    const next = await window.studio.editLibrary({
      sourceProjectId: project.id,
      change: { kind: "element", previous: null, next: element },
    });
    setCatalog(next);
    const created = next.elements.find(
      entry => entry.sourceProjectId === project.id && entry.element.id === element.id,
    );
    if (created) setSelected(items => [...items, structuredClone(created)]);
  };
  const close = () => {
    if (!busy) onClose();
  };
  return (
    <>
      <div
        className="modal-shade subject-picker-shade"
        style={canvasPicking ? { display: "none" } : undefined}
        onPointerDown={event => {
          event.stopPropagation();
          if (event.target === event.currentTarget) close();
        }}
      >
        <section
          className="subject-picker"
          role="dialog"
          aria-modal={!editing}
          aria-label={t("catalog.subjectLibrary")}
          tabIndex={-1}
          ref={dialog}
          onKeyDown={event => {
            if (event.key === "Escape" && !editing) {
              event.stopPropagation();
              close();
            }
          }}
        >
          <header>
            <h2>{t("catalog.subjectLibrary")}</h2>
            <button
              type="button"
              className="subject-picker-close"
              aria-label={t("catalog.closeSubjectLibrary")}
              disabled={busy}
              onClick={close}
            >
              <X size={17} />
            </button>
          </header>
          <nav className="subject-picker-tabs" aria-label={t("catalog.subjectSources")}>
            <button type="button" aria-current="page">
              {t("catalog.personal")}
            </button>
            <button type="button" disabled title={t("catalog.teamUnavailable")}>
              {t("catalog.team")}
            </button>
          </nav>
          {error && (
            <p className="subject-picker-error" role="alert">
              {"id" in error ? t(error.id) : error.detail}
            </p>
          )}
          <div className="subject-picker-grid">
            <button
              type="button"
              className="subject-picker-create"
              disabled={busy}
              onClick={() =>
                setEditing({
                  id: uid(),
                  name: t("catalog.newSubject"),
                  description: "",
                  assetIds: [],
                  references: [],
                })
              }
            >
              <Plus size={25} />
              <span>{t("catalog.newSubject")}</span>
            </button>
            {!catalog && !error && (
              <div className="subject-picker-loading">
                <LoaderCircle size={18} className="spin" />
                {t("catalog.loadingSubjects")}
              </div>
            )}
            {catalog?.elements.map(entry => {
              const refs = elementReferences(entry.element);
              const preview = refs.find(ref => ref.kind === "media");
              const asset = preview?.kind === "media" ? catalog.assetMap[preview.assetId] : undefined;
              const checked = selected.some(item => entryKey(item) === entryKey(entry));
              return (
                <button
                  type="button"
                  key={entryKey(entry)}
                  className="subject-picker-card"
                  aria-label={t("catalog.selectSubject", { name: entry.element.name })}
                  aria-pressed={checked}
                  disabled={busy || refs.length === 0}
                  onClick={() => toggle(entry)}
                >
                  <span className="subject-picker-preview">
                    {asset?.kind === "image" ? (
                      <img src={resolveMediaUrl(asset.url)} alt="" />
                    ) : (
                      <ImagePlus size={23} />
                    )}
                    {checked && (
                      <span className="subject-picker-check">
                        <Check size={13} />
                      </span>
                    )}
                  </span>
                  <strong>{entry.element.name}</strong>
                  <small>
                    {t("catalog.subjectReferenceCount", { count: refs.length, project: entry.sourceProjectName })}
                  </small>
                </button>
              );
            })}
          </div>
          <footer>
            <span>{t("history.selected", { count: selected.length })}</span>
            <div>
              <button type="button" onClick={close} disabled={busy}>
                {t("desktop.cancel")}
              </button>
              <button
                type="button"
                className="subject-picker-done"
                onClick={() => void apply()}
                disabled={busy || selected.length === 0}
              >
                {busy && <LoaderCircle size={13} className="spin" />}
                {t("desktop.done")}
              </button>
            </div>
          </footer>
        </section>
      </div>
      {editing && catalog && (
        <ElementEditor
          key={editing.id}
          initial={editing}
          project={project}
          selection={selection}
          assets={{ ...catalog.assetMap, ...project.assets }}
          onSave={saveNew}
          onClose={() => setEditing(undefined)}
          onUpload={() => window.studio.importMedia()}
          onSelectCanvas={onSelectCanvas}
        />
      )}
    </>
  );
}
