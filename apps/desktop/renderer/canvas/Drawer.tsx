import { useDesktopLanguage, useDesktopMessage } from "../shared-ui/desktop-language";
import { resolveMediaUrl } from "../../../../packages/shared/media/media-url";
import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  Check,
  Copy,
  Eye,
  Folder,
  FolderPlus,
  Pencil,
  Trash2,
  Plus,
  Search,
  Upload,
  X,
} from "lucide-react";
import type {
  ElementRecord,
  LibraryEntry,
  MediaAsset,
  Project,
} from "../../../../packages/shared/ipc/types";
import { MOCK_PROVIDER_ENABLED } from "../../../../packages/shared/models/mock-provider";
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
  MediaLibraryPreview,
  TemplateDiagram,
  TemplateEditor,
} from "../generation/CatalogDialogs";
import { ElementEditor } from "./ElementEditor";
import type { ElementCanvasPicker } from "./use-element-canvas-picker";
import "./catalog-editor.css";
import { catalogEntries, catalogMediaKind, folderTrail, type FolderScope } from "./catalog-ui";
import { elementReferences } from "../../../../packages/shared/domain/catalog-records";
import { registerProjectDraft } from "./draft-registry";
import { downloadNotice } from "../../../../packages/shared/domain/downloads";

/** A render source's images and audio belong to that code, not to the user's media. */
function projectAssets(project: Project) {
  const source = new Set(Object.values(project.assets).flatMap(asset => Object.values(asset.renderSource?.assets ?? {})));
  return Object.values(project.assets).filter(asset => !source.has(asset.id));
}

export function Drawer({
  name,
  project,
  selection,
  elementSeed,
  onElementSeedUsed,
  librarySeed,
  onLibrarySeedUsed,
  onClose,
  point,
  onFocus,
  onUse,
  onImport,
  notify,
  canvasPicking = false,
  onSelectCanvas,
}: {
  name: Exclude<DrawerName, "search" | "history" | "trash" | "favorites" | "edits">;
  project: Project;
  selection: string[];
  elementSeed?: ElementRecord;
  onElementSeedUsed: () => void;
  librarySeed?: LibraryEntry;
  onLibrarySeedUsed: () => void;
  onClose: () => void;
  point: LibraryPoint;
  onFocus: (ids: string[], project?: Project) => void;
  onUse: (assets: MediaAsset[]) => Promise<void>;
  onImport: () => void;
  notify: (message: string) => void;
  canvasPicking?: boolean;
  onSelectCanvas?: ElementCanvasPicker;
}) {
  const t = useDesktopMessage();
  const locale = useDesktopLanguage()?.locale ?? "en";
  const [query, setQuery] = useState(""),
    [filter, setFilter] = useState("all");
  const [assetScope, setAssetScope] = useState<"saved" | "project">("saved");
  const [catalog, setCatalog] = useState<LibrarySnapshot>();
  const [catalogError, setCatalogError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [using, setUsing] = useState(false);
  const [scope, setScope] = useState<FolderScope>();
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
  const [preview, setPreview] = useState<{
    asset: MediaAsset;
    title: string;
    saved: boolean;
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
  useEffect(() => {
    if (name === "library" && librarySeed) {
      setRecordDialog({
        sourceProjectId: project.id,
        change: { kind: "entry", previous: null, next: librarySeed },
      });
      onLibrarySeedUsed();
    }
  }, [librarySeed, name, project.id, onLibrarySeedUsed]);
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
    project.library,
    project.libraryEntries,
    project.libraryFolders,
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
    if (!["library", "elements", "templates"].includes(name)) return;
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
  const useAsset = async (asset: MediaAsset, saved: boolean) => {
    const imported = saved
      ? await window.studio.importLibraryAssets([asset.id], project.id)
      : [asset];
    if (alive.current) await onUse(imported);
  };
  const download = async (asset: MediaAsset, saved: boolean) => {
    if (saved) await window.studio.importLibraryAssets([asset.id], project.id);
    if (!alive.current) return;
    const result = await window.studio.exportAssets([asset.id], project.id);
    if (alive.current) notify(downloadNotice(result, locale));
  };
  const uploadToLibrary = () =>
    useSaved(async () => {
      const sourceProjectId = scope?.sourceProjectId ?? project.id;
      const folderId = scope?.folderId;
      const imported = await window.studio.importMedia();
      if (!alive.current) return;
      let saved = 0;
      try {
        for (const asset of imported) {
          await editRecord({
            sourceProjectId,
            change: {
              kind: "entry",
              previous: null,
              next: {
                id: uid(),
                assetId: asset.id,
                name: asset.name,
                ...(folderId ? { folderId } : {}),
              },
            },
          });
          saved++;
        }
        if (imported.length)
          notify(t("catalog.uploaded", { count: saved }));
      } catch (error) {
        throw new Error(
          t("catalog.uploadPartial", { count: saved, total: imported.length, detail: String(error) }),
        );
      }
    });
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
  const assets = (
    name === "library" && assetScope === "saved"
      ? (catalog?.assets ?? []).map((entry) => entry.asset)
      : projectAssets(project)
  ).filter(
    (a) =>
      a.name.toLowerCase().includes(query.toLowerCase()) &&
      (filter === "all" || a.kind === filter),
  );
  const savedEntries = catalog
    ? catalogEntries(catalog, scope, query, filter)
    : [];
  const folders = (catalog?.folders ?? []).filter((row) =>
    scope
      ? row.sourceProjectId === scope.sourceProjectId &&
        row.folder.parentId === scope.folderId
      : !row.folder.parentId,
  );
  let trail: ReturnType<typeof folderTrail> = [];
  try {
    trail =
      scope && catalog
        ? folderTrail(
            catalog.folders
              .filter((row) => row.sourceProjectId === scope.sourceProjectId)
              .map((row) => row.folder),
            scope.folderId,
          )
        : [];
  } catch {
    /* A removed folder leaves a visible return-to-root affordance. */
  }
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
        {name === "library" && (
          <div className="filter-tabs">
            {[
              ["all", t("catalog.all")],
              ["image", t("desktop.image")],
              ["video", t("desktop.video")],
              ["audio", t("desktop.audio")],
            ].map(([key, label]) => (
              <button
                className={filter === key ? "active" : ""}
                key={key}
                onClick={() => setFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>
        )}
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
            ["library", "elements", "templates"].includes(name) && (
              <div role="status" className="drawer-empty">
                {t("catalog.loadingLibrary")}
              </div>
            )}
          {name === "library" && (
            <>
              <div
                className="asset-scope-tabs"
                role="group"
                aria-label={t("catalog.mediaScope")}
              >
                <button
                  className={assetScope === "saved" ? "chosen" : ""}
                  onClick={() => setAssetScope("saved")}
                >
                  {t("catalog.allSaved")}
                </button>
                <button
                  className={assetScope === "project" ? "chosen" : ""}
                  onClick={() => setAssetScope("project")}
                >
                  {t("catalog.projectMedia")}
                </button>
              </div>
              {assetScope === "saved" && (
                <>
                  <div className="catalog-tools">
                    <button
                      className="secondary"
                      disabled={using || !catalog}
                      onClick={() =>
                        setRecordDialog({
                          sourceProjectId: scope?.sourceProjectId ?? project.id,
                          change: {
                            kind: "folder",
                            previous: null,
                            next: {
                              id: uid(),
                              name: t("catalog.create.folder"),
                              ...(scope ? { parentId: scope.folderId } : {}),
                            },
                          },
                        })
                      }
                    >
                      <FolderPlus size={13} /> {t("catalog.create.folder")}
                    </button>
                  </div>
                  <div className="catalog-breadcrumb">
                    <button onClick={() => setScope(undefined)}>
                      {t("catalog.rootSaved")}
                    </button>
                    {trail.map((folder) => (
                      <button
                        key={folder.id}
                        onClick={() =>
                          setScope({
                            sourceProjectId: scope!.sourceProjectId,
                            folderId: folder.id,
                          })
                        }
                      >
                        {" "}
                        / {folder.name}
                      </button>
                    ))}
                    {scope && !trail.length && <span>{t("catalog.folderRemoved")}</span>}
                  </div>
                  {folders.map(
                    ({ folder, sourceProjectId, sourceProjectName }) => (
                      <div
                        className="catalog-folder-row"
                        key={sourceProjectId + folder.id}
                      >
                        <button
                          onClick={() =>
                            setScope({ sourceProjectId, folderId: folder.id })
                          }
                        >
                          <Folder size={17} />
                          <span>
                            {folder.name}
                            <small>{sourceProjectName}</small>
                          </span>
                        </button>
                        <IconButton
                          label={t("catalog.editFolder", { name: folder.name })}
                          onClick={() =>
                            setRecordDialog({
                              sourceProjectId,
                              change: {
                                kind: "folder",
                                previous: folder,
                                next: folder,
                              },
                            })
                          }
                        >
                          <Pencil size={12} />
                        </IconButton>
                        <IconButton
                          label={t("catalog.deleteFolder", { name: folder.name })}
                          onClick={() =>
                            setRecordDialog({
                              sourceProjectId,
                              change: {
                                kind: "folder",
                                previous: folder,
                                next: null,
                              },
                            })
                          }
                        >
                          <Trash2 size={12} />
                        </IconButton>
                      </div>
                    ),
                  )}
                </>
              )}
              <button
                className="import-card"
                disabled={using}
                onClick={() =>
                  assetScope === "saved" ? void uploadToLibrary() : onImport()
                }
              >
                <Upload size={18} />
                {assetScope === "saved"
                  ? t("catalog.uploadLibrary")
                  : t("catalog.importCanvas")}
              </button>
              <div className="asset-grid">
                {assetScope === "saved"
                  ? savedEntries.map(
                      ({
                        entry,
                        asset,
                        sourceProjectId,
                        sourceProjectName,
                      }) => (
                        <div
                          className="catalog-asset-card"
                          key={sourceProjectId + ":" + entry.id}
                        >
                          <button
                            className="asset-tile"
                            disabled={using}
                            title={sourceProjectName}
                            onClick={() =>
                              void useSaved(() => useAsset(asset, true))
                            }
                          >
                            <AssetPreview asset={asset} />
                            <span>{entry.name}</span>
                            <small>
                              {asset.source === "mock" ? MOCK_PROVIDER_ENABLED ? "MOCK" : t("catalog.pastMedia") : t(catalogMediaKind[asset.kind])}
                            </small>
                          </button>
                          <div className="catalog-card-actions">
                            <IconButton
                              label={t("catalog.previewNamed", { name: entry.name })}
                              onClick={() =>
                                setPreview({
                                  asset,
                                  title: entry.name,
                                  saved: true,
                                })
                              }
                            >
                              <Eye size={13} />
                            </IconButton>
                            <IconButton
                              label={t("catalog.editEntry", { name: entry.name })}
                              onClick={() =>
                                setRecordDialog({
                                  sourceProjectId,
                                  change: {
                                    kind: "entry",
                                    previous: entry,
                                    next: entry,
                                  },
                                })
                              }
                            >
                              <Pencil size={13} />
                            </IconButton>
                            <IconButton
                              label={t("catalog.copyEntry", { name: entry.name })}
                              onClick={() =>
                                setRecordDialog({
                                  sourceProjectId,
                                  change: {
                                    kind: "entry",
                                    previous: null,
                                    next: {
                                      ...entry,
                                      id: uid(),
                                      name: t("catalog.copyName", { name: entry.name }),
                                    },
                                  },
                                })
                              }
                            >
                              <Copy size={13} />
                            </IconButton>
                            <IconButton
                              label={t("catalog.deleteEntry", { name: entry.name })}
                              onClick={() =>
                                setRecordDialog({
                                  sourceProjectId,
                                  change: {
                                    kind: "entry",
                                    previous: entry,
                                    next: null,
                                  },
                                })
                              }
                            >
                              <Trash2 size={13} />
                            </IconButton>
                          </div>
                        </div>
                      ),
                    )
                  : assets.map((asset) => (
                      <button
                        className="asset-tile"
                        key={asset.id}
                        disabled={using}
                        title={asset.name}
                        onClick={() =>
                          setPreview({ asset, title: asset.name, saved: false })
                        }
                      >
                        <AssetPreview asset={asset} />
                        <span>{asset.name}</span>
                        <small>
                          {asset.source === "mock" ? MOCK_PROVIDER_ENABLED ? "MOCK" : t("catalog.pastMedia") : t(catalogMediaKind[asset.kind])}
                        </small>
                      </button>
                    ))}
              </div>
              {!(assetScope === "saved"
                ? savedEntries.length
                : assets.length) &&
                (assetScope === "project" || catalog) && (
                  <div className="drawer-empty">
                    {t("catalog.saveToLibraryHint")}
                  </div>
                )}
            </>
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
      {preview && (
        <MediaLibraryPreview
          projectId={project.id}
          asset={preview.asset}
          title={preview.title}
          onApply={() => useAsset(preview.asset, preview.saved)}
          onDownload={() => download(preview.asset, preview.saved)}
          onClose={() => setPreview(undefined)}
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
