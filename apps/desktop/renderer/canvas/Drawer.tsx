import { useDesktopMessage } from "../shared-ui/desktop-language";
import { resolveMediaUrl } from "../../../../packages/shared/media/media-url";
import { useEffect, useRef, useState } from "react";
import {
  Copy,
  Pencil,
  Trash2,
  Plus,
  Search,
  X,
} from "lucide-react";
import type {
  ElementRecord,
  MediaAsset,
  Project,
} from "../../../../packages/shared/ipc/types";
import type {
  CatalogMutation,
  LibraryPoint,
  LibrarySnapshot,
  LibraryTemplateEntry,
} from "../../../../packages/shared/domain/library";
import type { DrawerName } from "../App";
import { IconButton, KindIcon, uid } from "./ui";
import {
  CatalogRecordDialog,
  TemplateDiagram,
  TemplateEditor,
} from "../generation/CatalogDialogs";
import { ElementEditor } from "./ElementEditor";
import type { ElementCanvasPicker } from "./use-element-canvas-picker";
import "./catalog-editor.css";
import { elementReferences } from "../../../../packages/shared/domain/catalog-records";
import { registerProjectDraft } from "./draft-registry";

export function Drawer({
  name,
  project,
  selection,
  elementSeed,
  onElementSeedUsed,
  onClose,
  point,
  onFocus,
  notify,
  canvasPicking = false,
  onSelectCanvas,
}: {
  name: Exclude<DrawerName, "search" | "assets" | "trash" | "favorites" | "edits">;
  project: Project;
  selection: string[];
  elementSeed?: ElementRecord;
  onElementSeedUsed: () => void;
  onClose: () => void;
  point: LibraryPoint;
  onFocus: (ids: string[], project?: Project) => void;
  notify: (message: string) => void;
  canvasPicking?: boolean;
  onSelectCanvas?: ElementCanvasPicker;
}) {
  const t = useDesktopMessage();
  const [query, setQuery] = useState("");
  const [catalog, setCatalog] = useState<LibrarySnapshot>();
  const [catalogError, setCatalogError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [using, setUsing] = useState(false);
  const [recordDialog, setRecordDialog] = useState<CatalogMutation>();
  const [elementEdit, setElementEdit] = useState<{
    sourceProjectId: string;
    previous: ElementRecord | null;
    initial: ElementRecord;
  }>();
  const [templateEdit, setTemplateEdit] = useState<{
    row: LibraryTemplateEntry;
    editable: boolean;
  }>();
  useEffect(() => {
    if (name === "elements" && elementSeed) {
      setElementEdit({
        sourceProjectId: project.id,
        previous: null,
        initial: elementSeed,
      });
      onElementSeedUsed();
    }
  }, [elementSeed, name, project.id, onElementSeedUsed]);
  const pending = useRef(false),
    alive = useRef(true);
  const catalogRequest = useRef(0);
  useEffect(
    () =>
      registerProjectDraft(
        project.id,
        "catalog-operation",
        async () => !pending.current,
      ),
    [project.id],
  );
  const catalogKey = JSON.stringify([
    project.id,
    project.name,
    project.elements,
    project.templates,
  ]);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  useEffect(() => {
    if (!["elements", "templates"].includes(name)) return;
    let stale = false;
    const request = ++catalogRequest.current;
    setCatalogError("");
    void window.studio.librarySnapshot().then(
      (snapshot) => {
        if (!stale && request === catalogRequest.current) setCatalog(snapshot);
      },
      (error) => {
        if (!stale && request === catalogRequest.current)
          setCatalogError(String(error));
      },
    );
    return () => {
      stale = true;
    };
  }, [catalogKey, refresh, name]);
  const useSaved = async (operation: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true;
    setUsing(true);
    try {
      await operation();
    } catch (error) {
      if (alive.current) notify(String(error));
    } finally {
      pending.current = false;
      if (alive.current) setUsing(false);
    }
  };
  const editRecord = async (input: CatalogMutation) => {
    const next = await window.studio.editLibrary(input);
    if (alive.current) {
      ++catalogRequest.current;
      setCatalog(next);
      setCatalogError("");
      setRefresh((value) => value + 1);
    }
  };
  const applyTemplate = async (row: LibraryTemplateEntry) => {
    const result = await window.studio.useLibraryTemplate(
      row.sourceProjectId,
      row.template.id,
      project.id,
      point,
    );
    if (alive.current) {
      onFocus(result.nodeIds, result.project);
      notify(t("catalog.templateAdded"));
    }
  };
  const matching = (value: string) =>
    value.toLowerCase().includes(query.toLowerCase());
  const elements = (catalog?.elements ?? []).filter((row) =>
    matching(
      `${row.element.name} ${row.element.description} ${row.sourceProjectName}`,
    ),
  );
  const templates = (catalog?.templates ?? []).filter((row) =>
    matching(
      `${row.template.name} ${row.template.description ?? ""} ${row.sourceProjectName}`,
    ),
  );
  return (
    <>
      <aside
        className="drawer"
        inert={canvasPicking}
        style={{ display: canvasPicking ? "none" : undefined }}
      >
        <header>
          <strong>{t(`catalog.drawer.${name}`)}</strong>
          <IconButton label={t("catalog.closeDrawer")} onClick={onClose} disabled={using}>
            <X size={17} />
          </IconButton>
        </header>
        <div className="drawer-search">
          <Search size={15} />
          <input
            aria-label={t("catalog.search")}
            placeholder={t("catalog.searchHint")}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoFocus
          />
        </div>
        <div className="drawer-scroll">
          {catalogError && (
            <div role="alert" className="drawer-empty">
              {catalogError}
              <button
                className="secondary"
                onClick={() => setRefresh((value) => value + 1)}
              >
                {t("catalog.reloadLibrary")}
              </button>
            </div>
          )}
          {!catalog &&
            !catalogError &&
            ["elements", "templates"].includes(name) && (
              <div role="status" className="drawer-empty">
                {t("catalog.loadingLibrary")}
              </div>
            )}
          {name === "elements" && catalog && (
            <button
              className="import-card"
              disabled={using}
              onClick={() =>
                setElementEdit({
                  sourceProjectId: project.id,
                  previous: null,
                  initial: {
                    id: uid(),
                    name: t("catalog.create.element"),
                    description: "",
                    assetIds: [],
                    references: [],
                  },
                })
              }
            >
              <Plus size={17} />
              {t("catalog.createElement")}
            </button>
          )}
          {name === "elements" &&
            catalog &&
            (elements.length ? (
              elements.map(
                ({ element, sourceProjectId, sourceProjectName }) => (
                  <div
                    className="element-card"
                    key={`${sourceProjectId}:${element.id}`}
                  >
                    <div className="element-images">
                      {element.assetIds.map(
                        (id) =>
                          catalog.assetMap[id] && (
                            <AssetPreview
                              key={id}
                              asset={catalog.assetMap[id]}
                            />
                          ),
                      )}
                    </div>
                    <button
                      className="text-button"
                      onClick={() =>
                        setElementEdit({
                          sourceProjectId,
                          previous: element,
                          initial: element,
                        })
                      }
                    >
                      <strong>{element.name}</strong>
                      <Pencil size={12} />
                    </button>
                    <p>{element.description || t("catalog.subjectHint")}</p>
                    <p>{t("catalog.fromProject", { name: sourceProjectName })}</p>
                    <p>{t("catalog.orderedReferences", { count: elementReferences(element).length })}</p>
                    <div className="catalog-card-actions">
                      <IconButton
                        label={t("catalog.editElement", { name: element.name })}
                        onClick={() =>
                          setElementEdit({
                            sourceProjectId,
                            previous: element,
                            initial: element,
                          })
                        }
                      >
                        <Pencil size={13} />
                      </IconButton>
                      <IconButton
                        label={t("catalog.copyElement", { name: element.name })}
                        onClick={() =>
                          setElementEdit({
                            sourceProjectId,
                            previous: null,
                            initial: {
                              ...structuredClone(element),
                              id: uid(),
                              name: t("catalog.copyName", { name: element.name }),
                            },
                          })
                        }
                      >
                        <Copy size={13} />
                      </IconButton>
                      <IconButton
                        label={t("catalog.deleteElement", { name: element.name })}
                        onClick={() =>
                          setRecordDialog({
                            sourceProjectId,
                            change: {
                              kind: "element",
                              previous: element,
                              next: null,
                            },
                          })
                        }
                      >
                        <Trash2 size={13} />
                      </IconButton>
                    </div>
                    <button
                      className="secondary"
                      disabled={using || !elementReferences(element).length}
                      onClick={() =>
                        void useSaved(async () => {
                          const result = await window.studio.useLibraryElement(
                            sourceProjectId,
                            element.id,
                            project.id,
                            point,
                          );
                          if (alive.current) {
                            onFocus(result.nodeIds, result.project);
                            notify(t("catalog.subjectAdded"));
                          }
                        })
                      }
                    >
                      {t("catalog.addReferencesToCanvas")}
                    </button>
                  </div>
                ),
              )
            ) : (
              <div className="drawer-empty">
                {t("catalog.emptyElements")}
              </div>
            ))}
          {name === "templates" &&
            catalog &&
            (templates.length ? (
              templates.map(
                ({ template, sourceProjectId, sourceProjectName }) => (
                  <div
                    className="template-card"
                    key={`${sourceProjectId}:${template.id}`}
                  >
                    <button
                      className="template-diagram-button"
                      aria-label={t("catalog.previewTemplateNamed", { name: template.name })}
                      onClick={() =>
                        setTemplateEdit({
                          row: { template, sourceProjectId, sourceProjectName },
                          editable: false,
                        })
                      }
                    >
                      <TemplateDiagram
                        template={template}
                        assets={catalog.assetMap}
                      />
                    </button>
                    <strong>{template.name}</strong>
                    <p>
                      {t("catalog.templateStructure", { nodes: template.nodes.length, edges: template.edges.length })}
                    </p>
                    <p>{t("catalog.fromProject", { name: sourceProjectName })}</p>
                    <p>{template.description}</p>
                    <div className="catalog-card-actions">
                      <IconButton
                        label={t("catalog.editTemplate", { name: template.name })}
                        onClick={() =>
                          setTemplateEdit({
                            row: {
                              template,
                              sourceProjectId,
                              sourceProjectName,
                            },
                            editable: true,
                          })
                        }
                      >
                        <Pencil size={13} />
                      </IconButton>
                      <IconButton
                        label={t("catalog.deleteTemplate", { name: template.name })}
                        onClick={() =>
                          setRecordDialog({
                            sourceProjectId,
                            change: {
                              kind: "template",
                              previous: template,
                              next: null,
                            },
                          })
                        }
                      >
                        <Trash2 size={13} />
                      </IconButton>
                    </div>
                    <button
                      className="secondary"
                      disabled={using}
                      onClick={() =>
                        void useSaved(() =>
                          applyTemplate({
                            template,
                            sourceProjectId,
                            sourceProjectName,
                          }),
                        )
                      }
                    >
                      {t("catalog.addToCanvas")}
                    </button>
                  </div>
                ),
              )
            ) : (
              <div className="drawer-empty">
                {t("catalog.emptyTemplates")}
              </div>
            ))}
        </div>
      </aside>
      {recordDialog && catalog && (
        <CatalogRecordDialog
          input={recordDialog}
          catalog={catalog}
          projectId={project.id}
          onSave={editRecord}
          onClose={() => setRecordDialog(undefined)}
        />
      )}
      {elementEdit && catalog && (
        <ElementEditor
          key={elementEdit.initial.id}
          initial={elementEdit.initial}
          project={project}
          selection={selection}
          assets={{ ...catalog.assetMap, ...project.assets }}
          onUpload={() => window.studio.importMedia()}
          onSelectCanvas={onSelectCanvas}
          onSave={(element) =>
            editRecord({
              sourceProjectId: elementEdit.sourceProjectId,
              change: {
                kind: "element",
                previous: elementEdit.previous,
                next: element,
              },
            })
          }
          onClose={() => setElementEdit(undefined)}
        />
      )}
      {templateEdit && catalog && (
        <TemplateEditor
          key={templateEdit.row.template.id + String(templateEdit.editable)}
          initial={templateEdit.row.template}
          projectId={project.id}
          assets={catalog.assetMap}
          editable={templateEdit.editable}
          onSave={(template) =>
            editRecord({
              sourceProjectId: templateEdit.row.sourceProjectId,
              change: {
                kind: "template",
                previous: templateEdit.row.template,
                next: template,
              },
            })
          }
          onApply={() => applyTemplate(templateEdit.row)}
          onClose={() => setTemplateEdit(undefined)}
        />
      )}
    </>
  );
}
function AssetPreview({ asset }: { asset: MediaAsset }) {
  return asset.kind === "image" ? (
    <img src={resolveMediaUrl(asset.url)} draggable={false} alt={asset.name} />
  ) : asset.kind === "video" ? (
    <video src={resolveMediaUrl(asset.url)} muted preload="metadata" />
  ) : (
    <div className="audio-tile">
      <KindIcon kind="audio" size={30} />
    </div>
  );
}
