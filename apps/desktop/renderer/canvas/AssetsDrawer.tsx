import { useEffect, useMemo, useRef, useState } from "react";
import {
  Copy,
  Eye,
  Folder,
  FolderPlus,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import type {
  LibraryEntry,
  MediaAsset,
  Project,
} from "../../../../packages/shared/ipc/types";
import type {
  CatalogMutation,
  LibrarySnapshot,
} from "../../../../packages/shared/domain/library";
import type {
  HistoryPage,
  HistoryQuery,
  HistorySelection,
} from "../../../../packages/shared/domain/history";
import { downloadNotice } from "../../../../packages/shared/domain/downloads";
import { resolveMediaUrl } from "../../../../packages/shared/media/media-url";
import { MOCK_PROVIDER_ENABLED } from "../../../../packages/shared/models/mock-provider";
import {
  useDesktopLanguage,
  useDesktopMessage,
} from "../shared-ui/desktop-language";
import {
  CatalogRecordDialog,
  MediaLibraryPreview,
} from "../generation/CatalogDialogs";
import {
  HistoryPanel,
  type HistoryApplyResult,
  type HistoryDownloadResult,
} from "./HistoryPanel";
import { IconButton, KindIcon, uid } from "./ui";
import {
  catalogEntries,
  catalogMediaKind,
  folderTrail,
  type FolderScope,
} from "./catalog-ui";
import { registerProjectDraft } from "./draft-registry";
import "./catalog-editor.css";
import "./history-panel.css";

export type AssetsTab = "canvas" | "all" | "folders";

export interface AssetsDrawerProps {
  project: Project;
  initialTab?: AssetsTab;
  librarySeed?: LibraryEntry;
  onLibrarySeedUsed: () => void;
  onClose: () => Promise<boolean | void> | boolean | void;
  onApplyHistory: (selections: HistorySelection[]) => Promise<HistoryApplyResult>;
  onDownloadHistory: (
    selections: HistorySelection[],
  ) => Promise<HistoryDownloadResult>;
  onResumeHistory: (selection: HistorySelection) => Promise<boolean | void>;
  onRetryHistory?: (selection: HistorySelection) => Promise<boolean>;
  onFocusSource?: (
    sourceProjectId: string,
    nodeId: string,
    signal?: AbortSignal,
  ) => Promise<boolean | void>;
  onExpandedChange?: (expanded: boolean) => void;
  onUseAssets: (assets: MediaAsset[]) => Promise<void>;
  onImportMedia: () => void;
  notify: (message: string) => void;
  disabled?: boolean;
  query?: (query: HistoryQuery) => Promise<HistoryPage>;
}

/** A render source's images and audio belong to that code, not to the user's media. */
function projectAssets(project: Project): MediaAsset[] {
  const source = new Set(
    Object.values(project.assets).flatMap((asset) =>
      Object.values(asset.renderSource?.assets ?? {}),
    ),
  );
  return Object.values(project.assets).filter((asset) => !source.has(asset.id));
}

export function AssetsDrawer({
  project,
  initialTab = "canvas",
  librarySeed,
  onLibrarySeedUsed,
  onClose,
  onApplyHistory,
  onDownloadHistory,
  onResumeHistory,
  onRetryHistory,
  onFocusSource,
  onExpandedChange,
  onUseAssets,
  onImportMedia,
  notify,
  disabled = false,
  query,
}: AssetsDrawerProps) {
  const t = useDesktopMessage();
  const locale = useDesktopLanguage()?.locale ?? "en";
  const [tab, setTab] = useState<AssetsTab>(initialTab);
  const [folderQuery, setFolderQuery] = useState("");
  const [folderFilter, setFolderFilter] = useState("all");
  const [catalog, setCatalog] = useState<LibrarySnapshot>();
  const [catalogError, setCatalogError] = useState("");
  const [catalogRefresh, setCatalogRefresh] = useState(0);
  const [using, setUsing] = useState(false);
  const [scope, setScope] = useState<FolderScope>();
  const [recordDialog, setRecordDialog] = useState<CatalogMutation>();
  const [preview, setPreview] = useState<{
    asset: MediaAsset;
    title: string;
    saved: boolean;
  }>();

  const pending = useRef(false);
  const alive = useRef(true);
  const catalogRequest = useRef(0);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(
    () =>
      registerProjectDraft(
        project.id,
        "catalog-operation",
        async () => !pending.current,
      ),
    [project.id],
  );

  useEffect(() => {
    if (!librarySeed) return;
    setTab("folders");
    setRecordDialog({
      sourceProjectId: project.id,
      change: { kind: "entry", previous: null, next: librarySeed },
    });
    onLibrarySeedUsed();
  }, [librarySeed, project.id, onLibrarySeedUsed]);

  const catalogKey = JSON.stringify([
    project.id,
    project.name,
    project.library,
    project.libraryEntries,
    project.libraryFolders,
  ]);

  const needsCatalog = tab === "folders" || Boolean(recordDialog);
  useEffect(() => {
    if (!needsCatalog) return;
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
  }, [catalogKey, catalogRefresh, needsCatalog]);

  useEffect(() => {
    if (tab !== "folders") return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        recordDialog ||
        preview ||
        disabled ||
        using
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      void onClose();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [tab, recordDialog, preview, disabled, using, onClose]);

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
      setCatalogRefresh((value) => value + 1);
    }
  };

  const useAsset = async (asset: MediaAsset, saved: boolean) => {
    const imported = saved
      ? await window.studio.importLibraryAssets([asset.id], project.id)
      : [asset];
    if (alive.current) await onUseAssets(imported);
  };

  const downloadAsset = async (asset: MediaAsset, saved: boolean) => {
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
          t("catalog.uploadPartial", {
            count: saved,
            total: imported.length,
            detail: String(error),
          }),
        );
      }
    });

  const localImportedAssets = useMemo(() => {
    const taskAssetIds = new Set(
      project.tasks.flatMap((task) => task.resultAssetIds),
    );
    return projectAssets(project)
      .filter((asset) => !taskAssetIds.has(asset.id))
      .sort((a, b) => (b.createdAt ?? "").localeCompare(a.createdAt ?? ""));
  }, [project]);

  const savedEntries = catalog
    ? catalogEntries(catalog, scope, folderQuery, folderFilter)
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

  const renderTopTabs = (tabsDisabled = false) => (
    <div
      className="assets-top-tabs"
      role="tablist"
      aria-label={t("assets.tabs")}
    >
      {(
        [
          ["canvas", t("assets.tab.canvas")],
          ["all", t("assets.tab.all")],
          ["folders", t("assets.tab.folders")],
        ] as const
      ).map(([key, label]) => (
        <button
          key={key}
          type="button"
          role="tab"
          aria-selected={tab === key}
          className={tab === key ? "active" : ""}
          disabled={tabsDisabled || disabled || using}
          onClick={() => setTab(key)}
        >
          {label}
        </button>
      ))}
    </div>
  );

  const renderCanvasExtras = ({
    scope: currentScope,
    kind,
    search,
    disabled: panelDisabled,
  }: {
    scope: HistoryQuery["scope"];
    kind: "all" | "text" | "image" | "video" | "audio";
    search: string;
    expanded: boolean;
    listView: boolean;
    disabled: boolean;
  }) => {
    if (currentScope !== "current") return null;
    const term = search.trim().toLowerCase();
    const matchingLocal = localImportedAssets.filter((asset) => {
      if (term && !asset.name.toLowerCase().includes(term)) return false;
      if (kind === "all") return true;
      return asset.kind === kind;
    });
    return {
      hasItems: matchingLocal.length > 0,
      content: (
        <>
          <button
            type="button"
            className="import-card assets-import-btn"
            disabled={using || disabled || panelDisabled}
            onClick={onImportMedia}
          >
            <Upload size={15} />
            {t("catalog.importCanvas")}
          </button>
          {matchingLocal.length > 0 && (
            <section
              className="history-date-group assets-local-section"
              aria-label={t("assets.localImports")}
            >
              <h3>
                {t("assets.localImports")} · {matchingLocal.length}
              </h3>
              <div className="history-date-grid">
                {matchingLocal.map((asset) => (
                  <article key={asset.id} className="history-result-card">
                    <button
                      type="button"
                      className="history-result-preview"
                      disabled={using || disabled}
                      title={asset.name}
                      aria-label={t("catalog.previewNamed", { name: asset.name })}
                      onClick={() =>
                        setPreview({ asset, title: asset.name, saved: false })
                      }
                    >
                      <span className="history-result-thumbnail">
                        <LocalAssetThumb asset={asset} />
                        <span className="assets-local-badge">
                          {asset.source === "mock"
                            ? MOCK_PROVIDER_ENABLED
                              ? "Mock"
                              : t("catalog.pastMedia")
                            : t(catalogMediaKind[asset.kind])}
                        </span>
                      </span>
                      <span className="history-list-prompt" title={asset.name}>
                        {asset.name}
                      </span>
                    </button>
                  </article>
                ))}
              </div>
            </section>
          )}
        </>
      ),
    };
  };

  return (
    <>
      {tab === "folders" ? (
        <aside
          className="drawer history-panel assets-drawer"
          aria-label={t("history.panel")}
          onPointerDown={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
        >
          <header>
            <div className="history-heading-title">
              <IconButton
                label={t("catalog.closeDrawer")}
                disabled={disabled || using}
                onClick={() => void onClose()}
              >
                <X size={16} />
              </IconButton>
              <strong>{t("history.panel")}</strong>
            </div>
          </header>
          {renderTopTabs()}
          <div
            className="history-kind-tabs"
            role="group"
            aria-label={t("history.kinds")}
          >
            {(
              [
                ["all", t("catalog.all")],
                ["image", t("desktop.image")],
                ["video", t("desktop.video")],
                ["audio", t("desktop.audio")],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={folderFilter === key}
                className={folderFilter === key ? "active" : ""}
                disabled={disabled || using}
                onClick={() => setFolderFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>
          <label className="history-search">
            <Search size={13} />
            <input
              aria-label={t("catalog.search")}
              placeholder={t("catalog.searchHint")}
              value={folderQuery}
              disabled={disabled || using}
              onChange={(event) => setFolderQuery(event.target.value)}
            />
            <IconButton
              label={t("assets.reloadFolders")}
              disabled={disabled || using}
              onClick={() => setCatalogRefresh((value) => value + 1)}
            >
              <RefreshCw size={11} />
            </IconButton>
          </label>
          <div className="assets-folders-scroll">
            {catalogError && (
              <div role="alert" className="drawer-empty">
                {catalogError}
                <button
                  type="button"
                  className="secondary"
                  onClick={() => setCatalogRefresh((value) => value + 1)}
                >
                  {t("catalog.reloadLibrary")}
                </button>
              </div>
            )}
            {!catalog && !catalogError && (
              <div role="status" className="drawer-empty">
                {t("catalog.loadingLibrary")}
              </div>
            )}
            {catalog && (
              <>
                <div className="catalog-tools">
                  <button
                    type="button"
                    className="secondary"
                    disabled={using || disabled}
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
                  <button type="button" onClick={() => setScope(undefined)}>
                    {t("catalog.rootSaved")}
                  </button>
                  {trail.map((folder) => (
                    <button
                      type="button"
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
                  {scope && !trail.length && (
                    <span>{t("catalog.folderRemoved")}</span>
                  )}
                </div>
                {folders.map(
                  ({ folder, sourceProjectId, sourceProjectName }) => (
                    <div
                      className="catalog-folder-row"
                      key={sourceProjectId + folder.id}
                    >
                      <button
                        type="button"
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
                <button
                  type="button"
                  className="import-card"
                  disabled={using || disabled}
                  onClick={() => void uploadToLibrary()}
                >
                  <Upload size={16} />
                  {t("catalog.uploadLibrary")}
                </button>
                {savedEntries.length > 0 && (
                  <div className="asset-grid">
                    {savedEntries.map(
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
                            type="button"
                            className="asset-tile"
                            disabled={using || disabled}
                            title={sourceProjectName}
                            onClick={() =>
                              void useSaved(() => useAsset(asset, true))
                            }
                          >
                            <FolderAssetPreview asset={asset} />
                            <span>{entry.name}</span>
                            <small>
                              {asset.source === "mock"
                                ? MOCK_PROVIDER_ENABLED
                                  ? "MOCK"
                                  : t("catalog.pastMedia")
                                : t(catalogMediaKind[asset.kind])}
                            </small>
                          </button>
                          <div className="catalog-card-actions">
                            <IconButton
                              label={t("catalog.previewNamed", {
                                name: entry.name,
                              })}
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
                              label={t("catalog.editEntry", {
                                name: entry.name,
                              })}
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
                              label={t("catalog.copyEntry", {
                                name: entry.name,
                              })}
                              onClick={() =>
                                setRecordDialog({
                                  sourceProjectId,
                                  change: {
                                    kind: "entry",
                                    previous: null,
                                    next: {
                                      ...entry,
                                      id: uid(),
                                      name: t("catalog.copyName", {
                                        name: entry.name,
                                      }),
                                    },
                                  },
                                })
                              }
                            >
                              <Copy size={13} />
                            </IconButton>
                            <IconButton
                              label={t("catalog.deleteEntry", {
                                name: entry.name,
                              })}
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
                    )}
                  </div>
                )}
                {!savedEntries.length && !folders.length && (
                  <div className="drawer-empty">{t("assets.foldersEmpty")}</div>
                )}
              </>
            )}
          </div>
        </aside>
      ) : (
        <HistoryPanel
          project={project}
          title={t("history.panel")}
          scope={tab === "canvas" ? "current" : "all"}
          onScopeChange={(next) =>
            setTab(next === "current" ? "canvas" : "all")
          }
          topTabs={renderTopTabs()}
          renderExtraTop={renderCanvasExtras}
          modalOpen={Boolean(preview || recordDialog)}
          onClose={onClose}
          onApply={onApplyHistory}
          onDownload={onDownloadHistory}
          onResume={onResumeHistory}
          onRetry={onRetryHistory}
          onFocusSource={onFocusSource}
          onExpandedChange={onExpandedChange}
          disabled={disabled}
          query={query}
        />
      )}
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
          onDownload={() => downloadAsset(preview.asset, preview.saved)}
          onClose={() => setPreview(undefined)}
        />
      )}
    </>
  );
}

function LocalAssetThumb({ asset }: { asset: MediaAsset }) {
  if (asset.kind === "image") {
    return (
      <img
        src={resolveMediaUrl(asset.url)}
        alt={asset.name}
        draggable={false}
        loading="lazy"
      />
    );
  }
  if (asset.kind === "video") {
    return (
      <video
        src={resolveMediaUrl(asset.url)}
        muted
        playsInline
        preload="metadata"
        tabIndex={-1}
      />
    );
  }
  return (
    <span className="history-audio-placeholder">
      <KindIcon kind="audio" size={26} />
    </span>
  );
}

function FolderAssetPreview({ asset }: { asset: MediaAsset }) {
  if (asset.kind === "image") {
    return (
      <img
        src={resolveMediaUrl(asset.url)}
        draggable={false}
        alt={asset.name}
      />
    );
  }
  if (asset.kind === "video") {
    return <video src={resolveMediaUrl(asset.url)} muted preload="metadata" />;
  }
  return (
    <div className="audio-tile">
      <KindIcon kind="audio" size={30} />
    </div>
  );
}
