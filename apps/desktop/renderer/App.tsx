import { useDesktopCopy, useDesktopLanguage, useDesktopMessage } from './shared-ui/desktop-language';
import type { DesktopMessage } from '../../../packages/shared/i18n/desktop-i18n';
import { withoutWorkFiles } from '../../../packages/shared/domain/auto-layout';
import openkinoMark from '../../../assets/brand/openkino-mark.svg';
import { useNodeDeletionConfirmation } from './canvas/NodeDeletionConfirmation';
import { readWindowNavigation, saveWindowNavigation } from './canvas/window-navigation';
import { lazy, Suspense, useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { agentViewFocus, initialAgentViewFocus } from './agent-chat/agent-view-focus';
import { TopBar } from './canvas/TopBar';
import { RailBrandMenu } from './canvas/RailBrandMenu';
import { AppBrowserHeaderTabs, AppBrowserViewport, useAppBrowserState } from './canvas/AppBrowserPanel';
import { Home } from './home/Home';
import { consumePendingSkillDraft, type SkillDraft } from './home/skill-draft-consumer';
import { TabStrip } from './shell/TabStrip';
import { DeletedProjects } from './canvas/DeletedProjects';
import { ProjectActions, openProjectActions } from './canvas/ProjectActions';
import { homeProjectName, readAgentEntry, saveAgentEntry, type AgentEntryRequest } from './home/home-onboarding';
import type { SettingsPage } from './settings/SettingsModal';
import { CloudPanel, CloudTopActions } from './settings/CloudPanel';
import { PlatformAccountDropdown } from './settings/PlatformAccountDropdown';
import { PlatformCreditsModal, type CreditsTab } from './settings/PlatformCreditsModal';
import { canvasLinkScheme } from '../../../packages/shared/domain/canvas-link';
import { useRecentNodes } from './canvas/use-recent-nodes';
import { ExternalAgentEntry, copyAgentConnection } from './agent-chat/ExternalAgentConnection';
import { ExternalAgentActivity } from './agent-chat/ExternalAgentActivity';
import { CanvasStepRunActivity } from './canvas/CanvasStepRunActivity';
import type { LocalMediaDialogOperation } from './settings/LocalMediaDialog';
import { flushSync } from 'react-dom';
import { AlertTriangle, ArrowLeft, ArrowDownToLine, Check, FolderOpen, Plus, Settings2, X } from 'lucide-react';
import type {
  CanvasImportRejection,
  CanvasNode,
  Command,
  ElementRecord,
  LibraryEntry,
  MediaAsset,
  NativeAPI,
  NodeKind,
  Project,
  ProviderSettings,
  TemplateRecord,
  Viewport,
} from '../../../packages/shared/ipc/types';
import { createNode, defaultConfig, duplicateNodes } from '../../../packages/shared/domain/domain';
import { MOCK_PROVIDER_ENABLED } from '../../../packages/shared/models/mock-provider';
import { folderPath, folderProjection, isFolder, placeNewNodesIn } from '../../../packages/shared/domain/folders';
import { screenToWorld } from '../../../packages/shared/domain/geometry';
import { CanvasHtmlPreview, type WebpageOutput } from './canvas/CanvasHtmlCard';
import { EditsDrawer, QuickOpenEditShortcut } from './canvas/EditsDrawer';
import { coloredPencilCommand } from '../../../packages/shared/media/colored-pencil';
import { useImageNodeFit } from './canvas/use-image-node-fit';
import { shareUnchanged } from './canvas/project-sharing';
import { effectiveMediaNode, primaryMedia } from '../../../packages/shared/media/media-slot';
import { fitViewport } from '../../../packages/shared/domain/geometry';
import { glidePlan } from '../../../packages/shared/ipc/agent-follow';
import { useAgentCursorTarget } from './agent-chat/agent-presence/AgentPresence';
import { projectSaveError } from '../../../packages/shared/domain/project-save-error';
import { Canvas, agentFileTask } from './canvas/Canvas';
import { SCANNED_PDF_TEXT_ERROR } from '../../../packages/shared/domain/document-errors';
import { useDrawerEscape } from './canvas/use-drawer-escape';
import { AgentPanel, type AgentCreationRequest } from './agent-chat/AgentPanel';
import { DEFAULT_AGENT_WIDTH } from './agent-chat/AgentPanelResizer';
import { Drawer } from './canvas/Drawer';
import { VideoEditorWorkspace } from './editor/VideoEditorWorkspace';
import type { EditNodeCreated } from '../../../packages/shared/ipc/video-editor';
import { MediaPreview } from './media/MediaPreview';
import { SubjectPicker } from './generation/SubjectPicker';
const SettingsModal = lazy(() => import('./settings/SettingsModal').then(m => ({ default: m.SettingsModal })));
const PlatformPanel = lazy(() => import('./settings/PlatformPanel').then(m => ({ default: m.PlatformPanel })));
const LocalMediaDialog = lazy(() => import('./settings/LocalMediaDialog').then(m => ({ default: m.LocalMediaDialog })));
const ImageEditor = lazy(() => import('./editor/ImageEditor').then(m => ({ default: m.ImageEditor })));
const ProductionPlanDialog = lazy(() =>
  import('./editor/ProductionPlanDialog').then(m => ({ default: m.ProductionPlanDialog })),
);
const MediaVersions = lazy(() => import('./media/MediaVersions').then(m => ({ default: m.MediaVersions })));
const VideoEditor = lazy(() => import('./editor/VideoEditor').then(m => ({ default: m.VideoEditor })));
const AudioEditor = lazy(() => import('./editor/AudioEditor').then(m => ({ default: m.AudioEditor })));
const TemplateEditor = lazy(() => import('./generation/CatalogDialogs').then(m => ({ default: m.TemplateEditor })));
import { useElementCanvasPicker } from './canvas/use-element-canvas-picker';
import { NodeSearch } from './canvas/NodeSearch';
import { AssetsDrawer, type AssetsTab } from './canvas/AssetsDrawer';
import { ProjectTrash } from './canvas/ProjectTrash';
import { BuildInfo } from './shell/BuildInfo';
import type { HistorySelection } from '../../../packages/shared/domain/history';
import { canvasDownloadAssets, downloadNotice } from '../../../packages/shared/domain/downloads';
import { createPinCommand, nodePins } from '../../../packages/shared/domain/pins';
import { recordViewport, takePreviousViewport, type ViewBookmark } from './canvas/viewport-history';
import { derivedMediaCommand } from '../../../packages/shared/media/media-edits';
import { configuredGeneration } from './generation/generation-preferences';
import type { GenerationSetupIntent } from '../../../packages/shared/models/generation-ui';
import { duplicateOffsetNearSource, placeMediaGroup } from '../../../packages/shared/media/media-placement';
import { fittedMediaSize } from '../../../packages/shared/media/image-node-fit';
import { FOLDER_CARD } from '../../../packages/shared/domain/folders';
import type { BeginInsertion, Insertion } from './canvas/use-canvas-insertion';
import { textNodeHeight } from '../../../packages/shared/media/text-layout';
import { resultBatchProjection } from '../../../packages/shared/domain/result-batch';
import { visibleSelectionBounds } from './canvas/canvas-spatial';
import { initialReferenceRole } from '../../../packages/shared/domain/references';
import { videoFrameCount } from '../../../packages/shared/media/video-inputs';
import {
  flushProjectDrafts,
  prepareProjectDraftsForAgentWrite,
  hasProjectDrafts,
  registerProjectDraft,
} from './canvas/draft-registry';
import { IconButton, Loading, Modal, Popover, uid } from './canvas/ui';

export type Dispatch = (
  command: Command,
  expected?: Parameters<NativeAPI['dispatch']>[1],
  errorMode?: 'propagate',
) => Promise<Project | undefined>;
export type DrawerName = 'search' | 'assets' | 'templates' | 'elements' | 'trash' | 'favorites' | 'edits';

const removesDraftOwner = (command: Command): boolean =>
  ['delete_nodes', 'undo', 'redo'].includes(command.type) ||
  (command.type === 'batch' && command.commands.some(removesDraftOwner));

type AppNotice = string | DesktopMessage | { rejected: CanvasImportRejection[]; showFormats: boolean };

export function App() {
  const copy = useDesktopCopy();
  const language = useDesktopLanguage();
  const t = useDesktopMessage();
  const [project, setProject] = useState<Project>();
  const nodeDeletion = useNodeDeletionConfirmation(project);
  const { recentNodeIds, touchRecentNodes } = useRecentNodes(project);
  const [selection, setSelection] = useState<string[]>([]);
  const selectedForRecency = useRef(selection);
  selectedForRecency.current = selection;
  const selectRecentNodes = useCallback(
    (ids: string[]) => {
      touchRecentNodes(ids.filter(id => !selectedForRecency.current.includes(id)).reverse());
      setSelection(ids);
    },
    [touchRecentNodes],
  );
  const insertion = useRef<BeginInsertion | null>(null);
  const workspaceRef = useRef<HTMLElement>(null);
  const canvasPicking = useElementCanvasPicker(project);
  const [viewport, setViewport] = useState<Viewport>({
    x: 200,
    y: 160,
    zoom: 1,
  });
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;
  const viewportHistory = useRef(new Map<string, ViewBookmark[]>());
  const [, setViewportHistoryVersion] = useState(0);
  const importingMedia = useRef(false);
  const [mediaImporting, setMediaImporting] = useState(false);
  const [initialNavigation] = useState(() => readWindowNavigation(window.studio?.restoreCanvas));
  // In Codex the browser canvas sits beside Codex itself, the Agent there: OpenKino's own Agent panel and entries stay hidden.
  const browserCanvas = Boolean(globalThis.__OPENKINO_MEDIA_BASE__);
  const [agentPanelOpen, setAgentOpen] = useState(initialNavigation.agentOpen);
  const agentOpen = agentPanelOpen && !browserCanvas;
  // The shown chat's turn state, for the Agent presence outside the panel (editor halo, canvas cursor).
  const [agentRunning, setAgentRunning] = useState(false);
  const agentCursor = useAgentCursorTarget(project?.id, agentRunning);
  const [agentFocusRequest, setAgentFocusRequest] = useState(0);
  // Restoring the initial window used to mount the panel on Home before
  // showing the canvas. Keep that one warm-up, without flashing Home or
  // loading a chat adapter for subsequent switches to collapsed projects.
  const [warmingRestore, setWarmingRestore] = useState(Boolean(window.studio?.restoreCanvas));
  useEffect(() => {
    if (project?.id) setWarmingRestore(false);
  }, [project?.id]);
  const [homeOpen, setHomeOpen] = useState(initialNavigation.homeOpen);
  const [homeSection, setHomeSection] = useState(initialNavigation.homeSection);
  // The window's project tabs (ids, strip order). Showing a project's canvas opens its tab.
  const [openTabs, setOpenTabs] = useState(initialNavigation.tabs);
  useEffect(
    () => saveWindowNavigation({ homeOpen, agentOpen, homeSection, tabs: openTabs }),
    [homeOpen, agentOpen, homeSection, openTabs],
  );
  const hasTabs = openTabs.length > 0;
  const shownProjectId = homeOpen ? undefined : project?.id;
  useEffect(() => {
    if (shownProjectId) setOpenTabs(tabs => (tabs.includes(shownProjectId) ? tabs : [...tabs, shownProjectId]));
  }, [shownProjectId]);
  const [agentEntry, setAgentEntry] = useState<AgentEntryRequest>();
  const [agentCreationRequest, setAgentCreationRequest] = useState<AgentCreationRequest>();
  // The home task's model, readable by the new project's panel before newProject
  // resolves: the main process announces the new project before its IPC reply.
  const [homeTaskModel, setHomeTaskModel] = useState<import('./home/home-models').HomeAgentModel>();
  const [homeRefresh, setHomeRefresh] = useState(0);
  useEffect(() => window.studio.onToggleAgentPanel?.(() => setAgentOpen(value => !value)), []);
  // A chat started elsewhere (an outside Agent, a reply form) shows over Home too: the user needs to see it run.
  useEffect(
    () =>
      window.studio.onAgentShowChat?.(projectId => {
        if (projectRef.current?.id === projectId) {
          setHomeOpen(false);
          setAgentOpen(true);
        }
      }),
    [],
  );
  // The editor's own dock asks for the same connect dialog as the canvas dock.
  useEffect(
    () =>
      window.studio.onOpenExternalAgent?.(() =>
        document.querySelector<HTMLButtonElement>('.undo-tools .external-agent-entry')!.click(),
      ),
    [],
  );
  useEffect(
    () =>
      window.studio.onFocusAgentComposer?.(() => {
        setAgentOpen(true);
        setAgentFocusRequest(value => value + 1);
      }),
    [],
  );
  const [imageVersions, setImageVersions] = useState<{ projectId: string; nodeId: string }>();
  const [drawer, setDrawer] = useState<DrawerName | null>(null);
  const [subjectPicker, setSubjectPicker] = useState<{ projectId: string; targetNodeId: string }>();
  /** The edit node shown over the canvas, if any. */
  const [agentView, updateAgentView] = useReducer(agentViewFocus, initialAgentViewFocus);
  const { openEdit } = agentView;
  const activeView = homeOpen ? 'home' : openEdit ? 'editor' : 'canvas';
  const lastViewRef = useRef(activeView);
  useEffect(() => {
    if (lastViewRef.current === activeView) return;
    lastViewRef.current = activeView;
    void window.studio.trackEvent?.('view_switched', { view: activeView });
  }, [activeView]);
  const setOpenEdit = (nodeId: string | undefined) => {
    updateAgentView(nodeId === undefined ? { type: 'close' } : { type: 'open', nodeId });
  };
  useEffect(() => {
    if (!agentRunning) updateAgentView({ type: 'idle' });
  }, [agentRunning]);
  const [editIntent, setEditIntent] = useState<{ export?: boolean }>();
  useEffect(
    () =>
      window.studio.onEditNodeEvent?.(event => {
        if (event.projectId !== projectRef.current?.id) return;
        // open_edit is an explicit request to show the editor; on the home screen it must not resolve invisibly.
        if (event.type === 'open') {
          setHomeOpen(false);
          updateAgentView({ type: 'reveal', nodeId: event.nodeId });
        } else if (event.type === 'close') setOpenEdit(undefined);
        else if (event.type === 'exported')
          setNotice({ id: 'desktop.exportSaved', values: { version: event.version } });
      }),
    [],
  );
  // A browser tab opened beside an Agent can connect after its open_edit event went out: ask once the project is here.
  useEffect(() => {
    if (!browserCanvas || !project?.id) return;
    const projectId = project.id;
    void window.studio.mirroredEdit?.().then(edit => {
      if (edit && projectRef.current?.id === projectId) {
        setHomeOpen(false);
        setOpenEdit(edit.nodeId);
      }
    });
  }, [project?.id]);
  const [assetsInitialTab, setAssetsInitialTab] = useState<AssetsTab>('canvas');
  const [historyExpandedProject, setHistoryExpandedProject] = useState<string>();
  const historyExpanded = drawer === 'assets' && historyExpandedProject === project?.id;
  const [elementSeed, setElementSeed] = useState<{
    projectId: string;
    element: ElementRecord;
  }>();
  const [librarySeed, setLibrarySeed] = useState<{
    projectId: string;
    entry: LibraryEntry;
  }>();
  const [templateDraft, setTemplateDraft] = useState<{
    projectId: string;
    template: TemplateRecord;
  }>();
  const [settings, setSettings] = useState<ProviderSettings>();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [creditsCenterTab, setCreditsCenterTab] = useState<CreditsTab>();
  const openCreditsCenter = useCallback((tab: CreditsTab = 'topup') => setCreditsCenterTab(tab), []);
  const [settingsPage, setSettingsPage] = useState<SettingsPage>();
  const openSettings = useCallback((page?: SettingsPage) => {
    setSettingsPage(page);
    setSettingsOpen(true);
  }, []);
  const [platformOpen, setPlatformOpen] = useState(false);
  const [cloudOpen, setCloudOpen] = useState<'backup' | 'share' | undefined>();
  const drawerRef = useRef(drawer);
  drawerRef.current = drawer;
  const closeDrawerRef = useRef<() => Promise<boolean>>(async () => true);
  const [browserOpenProjects, setBrowserOpenProjects] = useState<Record<string, boolean>>({});
  const setBrowserOpen = useCallback((open: boolean) => {
    const id = projectRef.current?.id;
    if (!id) return;
    setBrowserOpenProjects(current => (current[id] === open ? current : { ...current, [id]: open }));
  }, []);
  const requestBrowserOpen = useCallback(
    async (open: boolean): Promise<boolean> => {
      if (!open) {
        setBrowserOpen(false);
        return true;
      }
      if (drawerRef.current) {
        const ok = await closeDrawerRef.current();
        if (!ok) return false;
      }
      setBrowserOpen(true);
      return true;
    },
    [setBrowserOpen],
  );
  const appBrowserEnabled = !browserCanvas && typeof window.studio.appBrowser === 'function';
  const appBrowserState = useAppBrowserState(project?.id, appBrowserEnabled);
  const prevBrowserTabCountRef = useRef<{ projectId: string; count: number }>({ projectId: '', count: 0 });
  useEffect(() => {
    const pid = project?.id ?? '';
    if (!pid || appBrowserState.projectId !== pid) return;
    const prev = prevBrowserTabCountRef.current;
    if (prev.projectId === pid && prev.count > 0 && appBrowserState.tabs.length === 0) {
      setBrowserOpenProjects(current => (current[pid] ? { ...current, [pid]: false } : current));
    }
    prevBrowserTabCountRef.current = { projectId: pid, count: appBrowserState.tabs.length };
  }, [project?.id, appBrowserState.projectId, appBrowserState.tabs.length]);
  useEffect(() => {
    if (!appBrowserEnabled) return;
    const offOpen = window.studio.onAppBrowserOpenTab?.(() => {
      setSettingsOpen(false);
      setHomeOpen(false);
      setOpenEdit(undefined);
      void requestBrowserOpen(true);
    });
    const offSettings = window.studio.onAppBrowserOpenSettings?.(() => {
      openSettings('browser');
    });
    return () => {
      offOpen?.();
      offSettings?.();
    };
  }, [appBrowserEnabled, openSettings, requestBrowserOpen]);
  const browserActive =
    appBrowserEnabled &&
    Boolean(browserOpenProjects[project?.id ?? '']) &&
    appBrowserState.tabs.length > 0 &&
    !homeOpen &&
    !openEdit &&
    !canvasPicking.active &&
    !drawer;
  const [cloudIntent, setCloudIntent] = useState<'publish-selection'>();
  // Locating is blocked while the cloud panel is open, so close it first and locate after it unmounts.
  const [cloudLocate, setCloudLocate] = useState<string>();
  useEffect(() => {
    if (cloudOpen || !cloudLocate) return;
    setCloudLocate(undefined);
    void locateNode(cloudLocate);
  }, [cloudOpen, cloudLocate]);
  useEffect(() => window.studio.onOpenPlatformAccount?.(() => setPlatformOpen(true)), []);
  const [settingsIntent, setSettingsIntent] = useState<GenerationSetupIntent>();
  const [projectMenu, setProjectMenu] = useState(false);
  const [showAllProjects, setShowAllProjects] = useState(false);
  const [projectQuery, setProjectQuery] = useState('');
  const [projectListReady, setProjectListReady] = useState(false);
  const [projectListError, setProjectListError] = useState(false);
  const projectMenuContainer = useRef<HTMLDivElement>(null);
  const projectMenuOpener = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!projectMenu) return;
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229) {
        event.stopPropagation();
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      const ownedFocus = projectMenuContainer.current?.querySelector('[role="menu"]')?.contains(document.activeElement);
      const externalFocus =
        document.activeElement instanceof HTMLElement && !ownedFocus ? document.activeElement : undefined;
      setProjectMenu(false);
      if (ownedFocus && projectMenuOpener.current?.isConnected)
        projectMenuOpener.current.focus({ preventScroll: true });
      if (externalFocus) queueMicrotask(() => externalFocus.focus({ preventScroll: true }));
    };
    const pointer = (event: PointerEvent) => {
      if (event.button !== 0 || event.isPrimary === false) event.stopPropagation();
    };
    window.addEventListener('keydown', key, true);
    window.addEventListener('pointerdown', pointer, true);
    return () => {
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('pointerdown', pointer, true);
    };
  }, [projectMenu]);
  const toggleProjectMenu = (opener: HTMLButtonElement) => {
    projectMenuOpener.current = opener;
    setProjectMenu(open => !open);
  };
  useEffect(() => {
    if (projectMenu) return;
    setShowAllProjects(false);
    setProjectQuery('');
  }, [projectMenu]);
  const [recentProjects, setRecentProjects] = useState<Awaited<ReturnType<typeof window.studio.listProjects>>>([]);
  const [notice, setNotice] = useState<AppNotice>();
  const projectDeleteLock = useRef(false);
  const deleteProject = async (id: string, source?: 'home') => {
    if (projectDeleteLock.current) return false;
    projectDeleteLock.current = true;
    try {
      if (!(await window.studio.deleteProject(id, source))) return false;
      setRecentProjects(projects => projects.filter(item => item.id !== id));
      setOpenTabs(tabs => tabs.filter(tab => tab !== id));
      if (projectRef.current?.id === id) {
        setProjectMenu(false);
        setHomeOpen(true);
      }
      setHomeRefresh(value => value + 1);
      return true;
    } catch (error) {
      notify(
        error instanceof Error
          ? error.message.replace(/^Error invoking remote method 'studio:deleteProject': (Error: )?/, '')
          : String(error),
      );
      return false;
    } finally {
      projectDeleteLock.current = false;
    }
  };
  const [fatal, setFatal] = useState('');
  const [preparingClose, setPreparingClose] = useState(false);
  const closeHandler = useRef<() => Promise<boolean>>(async () => false);
  const focusBeforeClose = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!window.studio) return;
    const removePrepare = window.studio.onBeforeClose(() => closeHandler.current());
    const removeCancel = window.studio.onCloseCancelled(() => {
      setPreparingClose(false);
      if (focusBeforeClose.current?.isConnected) focusBeforeClose.current.focus();
    });
    return () => {
      removePrepare();
      removeCancel();
    };
  }, []);
  const [edit, setEdit] = useState<{ nodeId: string; operation: string }>();
  const [productionPlan, setProductionPlan] = useState<{ projectId: string; nodeId?: string }>();
  const [videoEditId, setVideoEditId] = useState<string>();
  const [audioEditId, setAudioEditId] = useState<string>();
  const [localMedia, setLocalMedia] = useState<{
    projectId: string;
    nodeId: string;
    operation: LocalMediaDialogOperation;
  }>();
  const [generationNavigatorHost, setGenerationNavigatorHost] = useState<HTMLDivElement | null>(null);
  const [previewId, setPreviewId] = useState<{
    nodeId: string;
    assetId: string;
    queue?: { nodeId: string; assetId: string }[];
  }>();
  /** The node whose document view is open over the canvas. */
  const [documentNodeId, setDocumentNodeId] = useState<string>();
  const closeWebpagePreview = useCallback(() => setDocumentNodeId(undefined), []);
  const [webpageOutputs, setWebpageOutputs] = useState<Record<string, WebpageOutput[]>>({});
  const [nameDialog, setNameDialog] = useState<'new' | 'rename'>();
  useEffect(() => {
    if (previewId) touchRecentNodes([previewId.nodeId]);
  }, [previewId?.nodeId, previewId?.assetId, touchRecentNodes]);
  const projectRef = useRef(project);
  // The folder the canvas is inside; what the user creates there belongs to it. A folder unfolded or deleted meanwhile is the board.
  const [openFolderId, setOpenFolderId] = useState<string>();
  const viewFolderId =
    openFolderId && project?.nodes.some(node => node.id === openFolderId && isFolder(node)) ? openFolderId : undefined;
  const viewFolderRef = useRef(viewFolderId);
  viewFolderRef.current = viewFolderId;
  useEffect(() => setOpenFolderId(undefined), [project?.id]);
  const organizationOverlay = JSON.stringify([
    settingsOpen,
    platformOpen,
    Boolean(cloudOpen),
    projectMenu,
    preparingClose,
    nameDialog,
    Boolean(edit),
    Boolean(videoEditId),
    Boolean(audioEditId),
    Boolean(localMedia),
    Boolean(previewId),
    Boolean(templateDraft),
  ]);
  const organizationScope = useRef({
    projectId: project?.id,
    drawer,
    overlay: organizationOverlay,
    epoch: 0,
  });
  if (
    organizationScope.current.projectId !== project?.id ||
    organizationScope.current.drawer !== drawer ||
    organizationScope.current.overlay !== organizationOverlay
  )
    organizationScope.current = {
      projectId: project?.id,
      drawer,
      overlay: organizationOverlay,
      epoch: organizationScope.current.epoch + 1,
    };
  const organizationBusy = useRef<{ epoch: number; token: object } | undefined>(undefined);
  const organizationMounted = useRef(true);
  const organizationBlocked = useRef(false);
  organizationBlocked.current =
    canvasPicking.active ||
    preparingClose ||
    settingsOpen ||
    platformOpen ||
    Boolean(cloudOpen) ||
    projectMenu ||
    Boolean(nameDialog) ||
    Boolean(edit) ||
    Boolean(videoEditId) ||
    Boolean(audioEditId) ||
    Boolean(localMedia) ||
    Boolean(previewId) ||
    Boolean(templateDraft);
  const [locatedNode, setLocatedNode] = useState<{
    projectId: string;
    nodeId: string;
    token: number;
  }>();
  const locationToken = useRef(0);
  useEffect(() => {
    organizationMounted.current = true;
    return () => {
      organizationMounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!locatedNode) return;
    const timer = setTimeout(() => setLocatedNode(undefined), 1500);
    return () => clearTimeout(timer);
  }, [locatedNode]);
  const viewportTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // Only an explicit navigation request can move this window.
  const [agentResult, setAgentResult] = useState<{ projectId: string; nodeIds: string[] }>();
  const glideFrame = useRef(0);
  const pendingViewport = useRef<{ projectId: string; viewport: Viewport; save?: Promise<boolean> }>(undefined);
  const nativeNavigation = useRef<(p: Project, nodeId: string) => void>(() => {});
  const notify = useCallback((message: AppNotice) => setNotice(message), []);
  const receive = useCallback((incoming: Project) => {
    const previous = projectRef.current;
    if (previous?.id === incoming.id && incoming.revision < previous.revision) return;
    const p = shareUnchanged(previous, incoming);
    if (p === previous) return;
    // Native events are authoritative immediately, not after React's next
    // render. Otherwise an old async read can win a same-tick project switch.
    projectRef.current = p;
    if (previous?.id !== p.id) {
      organizationScope.current = {
        ...organizationScope.current,
        projectId: p.id,
        epoch: organizationScope.current.epoch + 1,
      };
      clearTimeout(viewportTimer.current);
      pendingViewport.current = undefined;
      setNotice(undefined);
      setSelection([]);
      setViewport(p.viewport);
      setSubjectPicker(undefined);
      setLocatedNode(undefined);
      // Editor IDs and pending actions belong to the old project. A
      // leftover openEdit would also suspend the new project's canvas.
      setAgentResult(undefined);
      updateAgentView({ type: 'projectChanged' });
      setEditIntent(undefined);
      setEdit(undefined);
      setVideoEditId(undefined);
      setAudioEditId(undefined);
      setPreviewId(undefined);
      setDocumentNodeId(undefined);
    }
    setProject(p);
  }, []);
  useEffect(() => {
    if (!window.studio) {
      setFatal('需要在桌面应用中打开。请在项目目录运行 npm run dev。');
      return;
    }
    let active = true;
    let observedEvents = 0;
    const remove = window.studio.onProject((p, navigation) => {
      observedEvents++;
      if (active) {
        receive(p);
        if (navigation && 'showCanvas' in navigation) {
          setHomeOpen(false);
          setOpenEdit(undefined);
          setProjectMenu(false);
        } else if (navigation) nativeNavigation.current(p, navigation.focusNodeId);
      }
    });
    window.studio
      .loadProject()
      .then(p => {
        if (!active || observedEvents) return;
        receive(p);
        setViewport(p.viewport);
      })
      .catch(e => {
        if (active && !observedEvents) setFatal(String(e));
      });
    window.studio
      .getSettings()
      .then(setSettings)
      .catch(e => notify(String(e)));
    const unsubscribeSettings = window.studio.onSettingsChanged?.(setSettings);
    return () => {
      active = false;
      remove();
      unsubscribeSettings?.();
    };
  }, [receive, notify]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(undefined), 6000);
    return () => clearTimeout(timer);
  }, [notice]);
  const dispatch: Dispatch = useCallback(
    async (command, expected, errorMode) => {
      try {
        const boundProjectId = project?.id;
        if (
          !boundProjectId ||
          projectRef.current?.id !== boundProjectId ||
          (expected && expected.projectId !== boundProjectId)
        )
          throw new Error('画布已切换；旧编辑未应用到其他项目。');
        if (command.type === 'dismiss_failed_slot') {
          const before = projectRef.current;
          if (
            !(await flushProjectDrafts(boundProjectId)) ||
            projectRef.current.id !== boundProjectId ||
            projectRef.current.createdAt !== before.createdAt
          )
            throw new Error('请先确认原画布及未保存的输入');
        }
        if (command.type === 'delete_nodes') {
          const snapshot = projectRef.current;
          if (!(await nodeDeletion.confirmDeletion(snapshot, command.ids))) return;
          if (projectRef.current?.id !== snapshot.id || projectRef.current.revision !== snapshot.revision)
            throw new Error('画布已变化，请重新选择要删除的节点。');
        }
        if (removesDraftOwner(command) && !(await flushProjectDrafts(boundProjectId)))
          throw new Error('还有未保存或冲突的输入，不能删除节点或切换历史。');
        const p = await window.studio.dispatch(
          viewFolderRef.current ? placeNewNodesIn(command, viewFolderRef.current) : command,
          expected ?? { projectId: boundProjectId },
        );
        if (projectRef.current?.id === p.id) {
          receive(p);
          if (command.type === 'dismiss_failed_slot') setSelection(ids => ids.filter(id => id !== command.nodeId));
        }
        return p;
      } catch (e) {
        if (errorMode === 'propagate') throw e;
        notify(projectSaveError(e));
      }
      return undefined;
    },
    [receive, notify, project?.id, nodeDeletion.confirmDeletion],
  );
  useImageNodeFit(project, dispatch);
  const persistViewport = useCallback(
    async (pending: NonNullable<typeof pendingViewport.current>) => {
      if (pending.save) return pending.save;
      pending.save = dispatch(
        { type: 'set_viewport', viewport: pending.viewport },
        { projectId: pending.projectId },
      ).then(saved => {
        if (saved && pendingViewport.current === pending) pendingViewport.current = undefined;
        if (!saved) pending.save = undefined;
        return Boolean(saved);
      });
      return pending.save;
    },
    [dispatch],
  );
  const flushViewport = async () => {
    clearTimeout(viewportTimer.current);
    const pending = pendingViewport.current;
    return !pending || (await persistViewport(pending));
  };
  const changeView = useCallback(
    (v: Viewport) => {
      const projectId = projectRef.current?.id;
      if (!projectId) return;
      cancelAnimationFrame(glideFrame.current);
      viewportRef.current = v;
      setViewport(v);
      const pending = { projectId, viewport: v };
      pendingViewport.current = pending;
      clearTimeout(viewportTimer.current);
      viewportTimer.current = setTimeout(() => {
        void persistViewport(pending);
      }, 350);
    },
    [persistViewport],
  );
  useEffect(() => () => clearTimeout(viewportTimer.current), []);
  useEffect(
    () =>
      window.studio.onCanvasPrepareEdit?.(async (projectId, annotationOperationId) => {
        if (projectRef.current?.id !== projectId) return 'unavailable';
        const result = await prepareProjectDraftsForAgentWrite(projectId, annotationOperationId);
        return projectRef.current?.id === projectId ? result : 'unavailable';
      }),
    [],
  );
  closeHandler.current = async () => {
    focusBeforeClose.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    focusBeforeClose.current?.blur();
    setPreparingClose(true);
    if (!project) return false;
    clearTimeout(viewportTimer.current);
    if (!(await flushProjectDrafts(project.id, 12000))) return false;
    return await flushViewport();
  };
  // Tab titles come from the stored list, so it is re-read when the shown project or its name changes.
  const shownProjectName = project?.name;
  useEffect(() => {
    if (!projectMenu && !homeOpen && !hasTabs) return;
    let active = true;
    setProjectListReady(false);
    setProjectListError(false);
    void window.studio
      .listProjects()
      .then(projects => {
        if (!active) return;
        setRecentProjects(projects);
        // Tabs of projects deleted elsewhere close once the list is known.
        setOpenTabs(tabs => tabs.filter(id => id === projectRef.current?.id || projects.some(item => item.id === id)));
        setProjectListReady(true);
      })
      .catch(e => {
        if (!active) return;
        setRecentProjects([]);
        setProjectListReady(true);
        setProjectListError(true);
        notify(String(e));
      });
    return () => {
      active = false;
    };
  }, [projectMenu, homeOpen, hasTabs, homeRefresh, notify, shownProjectId, shownProjectName]);
  useEffect(() => {
    if (!hasTabs) return;
    let active = true;
    const unsubscribe = window.studio?.onDesktops?.(() => {
      void window.studio.listProjects().then(projects => {
        if (active) setRecentProjects(projects);
      });
    });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [hasTabs]);
  const load = (p: Project | null, entry?: AgentEntryRequest) => {
    if (!p) return;
    clearTimeout(viewportTimer.current);
    pendingViewport.current = undefined;
    receive(p);
    setViewport(p.viewport);
    setSelection([]);
    setEdit(undefined);
    setVideoEditId(undefined);
    setProjectMenu(false);
    setHomeOpen(false);
    const handoff = entry?.projectId === p.id ? entry : undefined;
    setAgentEntry(handoff ?? readAgentEntry(p.id));
    if (handoff) setAgentOpen(true);
  };
  const switchingProject = useRef(false);
  const drawerChangeInFlight = useRef<Promise<boolean> | undefined>(undefined);
  const openingCatalog = useRef(false);
  const exportingProject = useRef(false);
  const exportingMedia = useRef<object | undefined>(undefined);
  const [mediaExporting, setMediaExporting] = useState(false);
  const changeDrawer = useCallback(
    async (next: DrawerName | null, signal?: AbortSignal): Promise<boolean> => {
      signal?.throwIfAborted();
      // Closing this read-only list must cancel an in-flight locate immediately;
      // its temporary draft barrier is released asynchronously after abort.
      if (next === null && drawer === 'favorites') {
        flushSync(() => setDrawer(null));
        return true;
      }
      if (!projectRef.current) return false;
      // A native/Agent view request can arrive while the previous drawer
      // transition is still flushing. Serialize those transitions instead of
      // reporting a transient "draft" failure to the caller.
      const previous = drawerChangeInFlight.current;
      if (previous) {
        if (!(await previous)) return false;
        signal?.throwIfAborted();
      }
      if (!projectRef.current) return false;
      const projectId = projectRef.current.id;
      const operation = (async () => {
        if (!(await flushProjectDrafts(projectId))) {
          notify('请先完成或取消当前编辑，并等待素材操作结束，再切换侧栏。');
          return false;
        }
        if (projectRef.current?.id !== projectId) return false;
        signal?.throwIfAborted();
        // A successful panel transition is also used by Agent view readback.
        flushSync(() => {
          if (next !== null) setBrowserOpen(false);
          if (next !== 'assets') setAssetsInitialTab('canvas');
          setDrawer(next);
        });
        return true;
      })();
      drawerChangeInFlight.current = operation;
      try {
        return await operation;
      } finally {
        if (drawerChangeInFlight.current === operation) drawerChangeInFlight.current = undefined;
      }
    },
    [notify, drawer, setBrowserOpen],
  );
  closeDrawerRef.current = () => changeDrawer(null);
  useDrawerEscape(Boolean(drawer) && !homeOpen && !canvasPicking.active && !preparingClose, () => changeDrawer(null));
  const switchProject = async (
    operation: () => Promise<Project | null>,
    entry?: () => AgentEntryRequest | undefined,
  ) => {
    if (switchingProject.current || !project) return false;
    switchingProject.current = true;
    try {
      if (!(await flushProjectDrafts(project.id))) throw new Error('尚有未保存或冲突的输入，请处理后再切换画布。');
      clearTimeout(viewportTimer.current);
      if (!(await flushViewport())) throw new Error('当前画布位置未能保存，请重试。');
      const next = await operation();
      if (!next) return false;
      // A captured marquee publishes its camera synchronously on animation
      // frames. Commit navigation and unmount its owner before another frame
      // can publish the outgoing camera under the incoming project ID.
      const handoff = entry?.();
      flushSync(() => load(next, handoff));
      return true;
    } catch (error) {
      notify(String(error));
      return false;
    } finally {
      switchingProject.current = false;
    }
  };
  const openHome = async () => {
    if (switchingProject.current || !project || !(await flushProjectDrafts(project.id)) || !(await flushViewport()))
      return false;
    setProjectMenu(false);
    setHomeOpen(true);
    return true;
  };
  const activateTab = (id: string) => {
    if (!project) return;
    // The shown project's tab while its editor is open goes back to the canvas, as the editor's back button does.
    if (id === project.id && !homeOpen && openEdit) setOpenEdit(undefined);
    else if (id === project.id) setHomeOpen(false);
    else void switchProject(() => window.studio.selectProject(id));
  };
  const closeTab = async (id: string) => {
    if (window.studio.confirmProjectClose && !(await window.studio.confirmProjectClose(id))) return;
    if (id === project?.id && !homeOpen && !(await openHome())) return;
    setOpenTabs(tabs => tabs.filter(tab => tab !== id));
  };
  const moveTab = (id: string, index: number) =>
    setOpenTabs(tabs => {
      const rest = tabs.filter(tab => tab !== id);
      rest.splice(Math.min(index, rest.length), 0, id);
      return rest;
    });
  const [pendingSkillDraft, setPendingSkillDraft] = useState<SkillDraft | null>(null);
  const openHomeRef = useRef(openHome);
  openHomeRef.current = openHome;
  useEffect(() => {
    let active = true;
    const receive = () => {
      void consumePendingSkillDraft(
        window.studio.takeSkillDraft,
        draft => {
          setPendingSkillDraft(draft);
          setHomeSection('home');
          if (projectRef.current) void openHomeRef.current();
          else setHomeOpen(true);
        },
        () => active,
      );
    };
    receive();
    const remove = window.studio.onSkillDraft?.(receive);
    return () => {
      active = false;
      remove?.();
    };
  }, []);
  const enterAgentTask = (text: string, submit = false) => {
    if (!projectRef.current) return;
    const request = { id: uid(), projectId: projectRef.current.id, text, submit };
    try {
      saveAgentEntry(request);
    } catch {
      notify('无法保存任务恢复副本，请保留原文。');
      return;
    }
    setAgentEntry(request);
    setAgentOpen(true);
  };
  const referenceNodesToAgent = useCallback((nodeIds: string[]) => {
    const current = projectRef.current;
    if (!current || !nodeIds.length) return;
    const valid = [...new Set(nodeIds)].filter(id => current.nodes.some(node => node.id === id));
    if (!valid.length) return;
    setAgentCreationRequest({
      id: uid(),
      projectId: current.id,
      title: '',
      prompt: '',
      submit: false,
      append: true,
      nodeIds: valid,
    });
    setAgentOpen(true);
  }, []);
  const submitHomeTask = async (
    text: string,
    model?: import('./home/home-models').HomeAgentModel,
    options?: import('../../../packages/shared/domain/home-composer').HomeTaskOptions,
  ) => {
    let request: AgentEntryRequest | undefined;
    const opened = await switchProject(
      async () => {
        setHomeTaskModel(model);
        let next = await window.studio.newProject(options?.name ?? homeProjectName(text));
        const id = uid();
        request = { id, projectId: next.id, text, submit: true, ...(model ? { model } : {}) };
        // Persist recovery before handing the user's explicit send to the Agent.
        saveAgentEntry(request);
        if (options?.paths?.length) {
          try {
            const receipt = await window.studio.importFiles({
              projectId: next.id,
              operationId: id,
              paths: options.paths,
            });
            next = await window.studio.loadProject();
            if (
              next.id !== request.projectId ||
              receipt.projectId !== next.id ||
              receipt.operationId !== id ||
              !receipt.committed ||
              receipt.nodeIds.length !== options.paths.length ||
              receipt.nodeIds.some(id => !next.nodes.some(node => node.id === id))
            )
              throw new Error('附件导入回读不匹配，请检查新项目。');
            request.nodeIds = receipt.nodeIds;
            saveAgentEntry(request);
          } catch (error) {
            // Keep the created project and recovery copy reviewable; never send
            // a message with missing attachments or repeat an uncertain import.
            request = undefined;
            load(await window.studio.loadProject());
            throw new Error('附件导入未确认，任务未发送。请检查新项目与导入回执：' + String(error));
          }
        }
        return next;
      },
      () => request,
    );
    setHomeTaskModel(undefined);
    if (!opened || !request) return false;
    setAgentEntry(request);
    setAgentOpen(true);
    return true;
  };
  const exportProject = async () => {
    if (exportingProject.current || !project) return;
    const projectId = project.id;
    exportingProject.current = true;
    try {
      if (!(await flushProjectDrafts(projectId))) throw new Error('还有未完成的编辑或素材操作，请完成后再导出项目。');
      if (projectRef.current?.id !== projectId) throw new Error('画布已切换，请重新选择要导出的项目。');
      const file = await window.studio.exportProject();
      if (file) notify(copy.projectSaved(file));
    } catch (error) {
      notify(String(error));
    } finally {
      exportingProject.current = false;
    }
  };
  const openCloudPanel = async (tab: 'backup' | 'share', intent?: 'publish-selection') => {
    if (!project || organizationBusy.current?.epoch === organizationScope.current.epoch) return;
    if (!(await flushProjectDrafts(project.id))) {
      notify('还有未完成的编辑或素材操作，请完成后再继续。');
      return;
    }
    setCloudIntent(intent);
    setCloudOpen(tab);
    setProjectMenu(false);
  };
  const create = useCallback(
    async (
      kind: NodeKind,
      x: number,
      y: number,
      sourceIds: string[] = [],
      centered = false,
      sourceMemberId?: string,
      sourceOutputIndex?: number,
      textStyle?: 'sticky',
    ) => {
      const projectId = projectRef.current?.id;
      const request = insertion.current?.(centered, kind !== 'html');
      if (!request) return;
      const n: CanvasNode = createNode(kind, x, y);
      if (kind === 'image' || kind === 'video' || kind === 'audio' || kind === 'text') n.title = copy[kind];
      // Text keeps createNode's article column; the reducer derives its height.
      if (kind === 'image' || kind === 'video') {
        n.width = kind === 'video' ? 360 : 200;
        n.height = 200;
      }
      if (kind === 'text' && textStyle === 'sticky') {
        n.textStyle = 'sticky';
        n.noteColor = 'yellow';
        n.title = '便签';
        n.width = 240;
        n.height = textNodeHeight(n);
      }
      n.y -= n.height / 2;
      if (centered) n.x -= n.width / 2;
      if (n.config && settings) n.config = configuredGeneration(kind, settings);
      else if (n.config && canvasLinkScheme === 'openkino') n.config = defaultConfig(kind, true);
      const commands: Command[] = [{ type: 'create_node', node: n }];
      if (!['group', 'playlist', 'stack'].includes(kind))
        sourceIds.forEach(source => {
          const sourceNode = projectRef.current?.nodes.find(node => node.id === source);
          const sourceKind =
            sourceMemberId && source === sourceIds[0]
              ? projectRef.current?.nodes.find(node => node.id === sourceMemberId)?.kind
              : sourceNode && projectRef.current
                ? effectiveMediaNode(projectRef.current, sourceNode).kind
                : sourceNode?.kind;
          commands.push({
            type: 'connect',
            edge: {
              id: uid(),
              source,
              target: n.id,
              ...(sourceMemberId && source === sourceIds[0] ? { sourceMemberId } : {}),
              ...(source === sourceIds[0] && sourceOutputIndex !== undefined && !sourceMemberId
                ? { sourceOutputIndex }
                : {}),
              role:
                sourceKind === 'text' ||
                (kind === 'video' &&
                  (videoFrameCount(n.config?.mode) === 0 || (sourceKind !== undefined && sourceKind !== 'image')))
                  ? 'reference'
                  : initialReferenceRole(kind, sourceIds.length),
            },
          });
        });
      const current = projectRef.current;
      if (!current || current.id !== projectId) return undefined;
      const saved = await dispatch({ type: 'batch', commands, ...(request.intent ? { insert: request.intent } : {}) });
      if (!saved || saved.id !== projectId || projectRef.current?.id !== projectId) return undefined;
      const created = saved.nodes.find(node => node.id === n.id);
      if (created && request.valid()) {
        setSelection([n.id]);
        request.reveal([created]);
      }
      return created;
    },
    [copy, dispatch, settings],
  );
  const revealInserted = useCallback((request: Insertion, saved: Project, ids: string[]) => {
    if (!request.valid() || saved.id !== projectRef.current?.id) return;
    const index = new Map(saved.nodes.map(n => [n.id, n]));
    const nodes = ids.flatMap(id => index.get(id) ?? []);
    if (!nodes.length) return;
    setSelection(nodes.map(n => n.id));
    request.reveal(nodes);
  }, []);
  const addAssets = useCallback(
    async (
      assets: MediaAsset[],
      point?: { x: number; y: number },
      mediaOrigin?: 'upload',
      request = insertion.current?.(!point),
    ) => {
      if (!assets.length || !request) return;
      const location = point ?? screenToWorld({ x: 0, y: 0 }, viewportRef.current);
      const media = assets.flatMap(asset => (asset.kind === 'model' ? [] : [{ ...asset, kind: asset.kind }]));
      if (!media.length) return;
      const prepared = media.map(asset => {
        const n = createNode(
          asset.kind === 'font' || asset.kind === 'lut' ? 'text' : asset.kind,
          location.x,
          location.y,
        );
        n.title = asset.name;
        if (asset.kind === 'font')
          n.text = `Font asset: ${asset.id}\n${asset.name}\nUse this asset ID in browser.fonts with a font-family alias.`;
        else n.assetId = asset.id;
        if (asset.kind === 'lut') n.text = `颜色 LUT：${asset.name}\n已保存为项目素材，可用于合成调色。`;
        if (n.config && settings && asset.kind !== 'font' && asset.kind !== 'lut')
          n.config = configuredGeneration(asset.kind, settings);
        const resolvedOrigin =
          mediaOrigin ?? (asset.source === 'import' && !asset.generationPrompt ? 'upload' : undefined);
        if (resolvedOrigin && (n.kind === 'image' || n.kind === 'video')) {
          n.mediaOrigin = resolvedOrigin;
          n.title = asset.name.replace(/\.[^.]+$/, '') || asset.name;
        }
        Object.assign(n, fittedMediaSize(asset));
        if (n.kind === 'text') n.height = textNodeHeight(n);
        return n;
      });
      // Pack only the incoming set. Its bounding box is positioned once by the writer.
      const nodes = placeMediaGroup(prepared, []);
      const result = await dispatch({
        type: 'batch',
        ...(request.intent ? { insert: request.intent } : {}),
        commands: nodes.map(node => ({ type: 'create_node', node })),
      });
      if (result)
        revealInserted(
          request,
          result,
          nodes.map(n => n.id),
        );
    },
    [dispatch, settings, revealInserted],
  );
  const uploadingNodes = useRef(new Set<string>());
  const importMedia = useCallback(
    async (paths?: string[], point?: { x: number; y: number }) => {
      const projectId = project?.id;
      if (!projectId || projectRef.current?.id !== projectId) return;
      if (importingMedia.current) {
        notify('素材仍在导入，请稍候再试。');
        return;
      }
      const request = insertion.current?.(!point);
      if (!request) return;
      const folder = viewFolderRef.current;
      importingMedia.current = true;
      setMediaImporting(true);
      // Own the whole renderer continuation, not only its first native IPC.
      let finish: (() => void) | undefined;
      try {
        finish = registerProjectDraft(projectId, 'canvas-import:' + uid(), async () => false);
        if (!paths) {
          const imported = await window.studio.importMedia();
          if (projectRef.current?.id === projectId && viewFolderRef.current === folder)
            await addAssets(imported, point, 'upload', request);
          return;
        }
        const mediaExtensions = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'mp4', 'mov', 'webm']);
        const mediaOnly = paths.every(file => mediaExtensions.has(file.split('.').at(-1)?.toLowerCase() ?? ''));
        if (mediaOnly) {
          const imported = await window.studio.importPaths(paths);
          if (projectRef.current?.id === projectId && viewFolderRef.current === folder)
            await addAssets(imported, point, 'upload', request);
          return;
        }
        const location = point ?? screenToWorld({ x: 0, y: 0 }, viewportRef.current);
        const result = await window.studio.importCanvasFiles({
          projectId,
          operationId: uid(),
          paths,
          x: location.x,
          y: location.y,
          parentId: folder,
          insert: request.intent,
        });
        if (result.rejected.length) notify({ rejected: result.rejected, showFormats: true });
        if (result.nodeIds.length) {
          if (projectRef.current?.id !== projectId) return;
          const saved = await window.studio.loadProject();
          if (saved.id !== projectId || projectRef.current?.id !== projectId) return;
          receive(saved);
          revealInserted(request, saved, result.nodeIds);
        }
      } catch (e) {
        if (String(e).includes(SCANNED_PDF_TEXT_ERROR) && paths?.length) {
          enterAgentTask(agentFileTask(paths), true);
          notify('已交给 Agent');
          return;
        }
        notify(
          String(e)
            .replace(/^Error: /, '')
            .replace(/^Error invoking remote method '[^']+':\s*/, '')
            .replace(/^Error:\s*/, ''),
        );
      } finally {
        finish?.();
        importingMedia.current = false;
        setMediaImporting(false);
      }
    },
    [addAssets, notify, project?.id, receive, revealInserted],
  );
  const pasteClipboardResource = useCallback(
    async (point: { x: number; y: number }, request: Insertion) => {
      const projectId = projectRef.current?.id;
      if (!projectId) return { kind: 'empty' as const };
      const finish = registerProjectDraft(projectId, 'canvas-paste-image:' + uid(), async () => false);
      try {
        const result = await window.studio.pasteClipboardResource({
          insert: request.intent,
          projectId,
          operationId: uid(),
          x: point.x,
          y: point.y,
          parentId: viewFolderRef.current,
        });
        if (result.kind === 'textTooLarge') {
          notify({ id: 'clipboard.textTooLarge' });
          return { kind: 'empty' as const };
        }
        if (result.kind === 'imported') {
          if (result.rejected.length) notify({ rejected: result.rejected, showFormats: false });
          if (result.nodeIds.length && projectRef.current?.id === projectId) {
            const saved = await window.studio.loadProject();
            if (saved.id === projectId && projectRef.current?.id === projectId) {
              receive(saved);
              revealInserted(request, saved, result.nodeIds);
            }
          }
          return result;
        }
        return { kind: result.kind };
      } finally {
        finish();
      }
    },
    [notify, receive, revealInserted],
  );
  const visibleCanvas = (includeDrawer: boolean) => {
    const workspace = workspaceRef.current?.getBoundingClientRect();
    const agentWidth = agentOpen
      ? (document.querySelector('.haha-agent')?.getBoundingClientRect().width ?? DEFAULT_AGENT_WIDTH)
      : 0;
    const width = workspace?.width || window.innerWidth - agentWidth;
    const drawerElement = document.querySelector('.drawer:not(.history-panel-backdrop)');
    // Expanded History leaves its compact drawer mounted as an inert backdrop.
    // That is where the panel will be after a successful action collapses it.
    const drawerRight = drawerElement?.classList.contains('history-panel-expanded')
      ? document.querySelector('.history-panel-backdrop')?.getBoundingClientRect().right || (workspace?.left ?? 0) + 268
      : (drawerElement?.getBoundingClientRect().right ?? 0);
    const left = includeDrawer ? Math.max(0, Math.min(width - 1, drawerRight - (workspace?.left ?? 0))) : 0;
    return { width, left };
  };
  const focus = (ids: string[], snapshot?: Project, animate = false) => {
    if (snapshot && snapshot.id !== projectRef.current?.id) return;
    const allNodes = (snapshot ?? projectRef.current)?.nodes ?? [];
    const nodes = allNodes.filter(node => ids.includes(node.id));
    setSelection(ids);
    if (!nodes.length) return;
    const bounds = nodes.map(node => {
      const stack = node.stackId ? allNodes.find(item => item.id === node.stackId) : undefined;
      const target = stack ?? node;
      const visible =
        target.kind === 'stack' && target.stackInline ? visibleSelectionBounds(target, allNodes, target.id) : target;
      return {
        x: target.x,
        y: target.y,
        width: Math.max(target.width, visible.width),
        height: Math.max(target.height, visible.height),
      };
    });
    // Search closes after locating; the other drawers stay open over the canvas.
    const visible = visibleCanvas(Boolean(drawer && drawer !== 'search'));
    const fitted = fitViewport(bounds, { width: visible.width - visible.left, height: window.innerHeight }, 160, 2);
    const to = { ...fitted, x: fitted.x + visible.left };
    if (animate)
      glideTo(to, { pullBack: false, center: { x: (visible.left + visible.width) / 2, y: window.innerHeight / 2 } });
    else changeView(to);
  };

  function glideTo(to: Viewport, options: Parameters<typeof glidePlan>[3]) {
    const plan = glidePlan(
      viewportRef.current,
      to,
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
      options,
    );
    const start = performance.now();
    cancelAnimationFrame(glideFrame.current);
    const step = (now: number) => {
      const t = plan.duration ? Math.min(1, (now - start) / plan.duration) : 1;
      if (t < 1) {
        viewportRef.current = plan.at(t);
        setViewport(viewportRef.current);
        glideFrame.current = requestAnimationFrame(step);
      } else {
        changeView(to);
      }
    };
    glideFrame.current = requestAnimationFrame(step);
  }

  useEffect(
    () =>
      window.studio?.onAgentTouched?.((projectId, nodeIds, surface) => {
        if (projectId !== projectRef.current?.id) return;
        if (surface === 'canvas' && nodeIds.length) setAgentResult({ projectId, nodeIds });
      }),
    [],
  );
  useEffect(() => () => cancelAnimationFrame(glideFrame.current), []);
  // Native navigation and authorized view commands reveal only their bound
  // project. The caller must first finish its draft barrier; no editor closes.
  const showBoundProjectCanvas = (projectId: string, signal?: AbortSignal): boolean => {
    signal?.throwIfAborted();
    if (
      !organizationMounted.current ||
      projectRef.current?.id !== projectId ||
      organizationBlocked.current ||
      organizationBusy.current?.epoch === organizationScope.current.epoch ||
      hasProjectDrafts(projectId)
    )
      return false;
    flushSync(() => setHomeOpen(false));
    return true;
  };
  // Search and Pin navigation have a single owner through flush + native read.
  nativeNavigation.current = (p, nodeId) => {
    if (
      p.id !== projectRef.current?.id ||
      p.revision < projectRef.current.revision ||
      !p.nodes.some(node => node.id === nodeId)
    )
      return;
    if (!showBoundProjectCanvas(p.id)) {
      notify({ id: 'canvas.locate.recoveredMedia' });
      return;
    }
    recordViewport(viewportHistory.current, p.id, viewportRef.current, {
      selection: [...selectedForRecency.current],
      folder: viewFolderRef.current,
      createdAt: p.createdAt,
    });
    setViewportHistoryVersion(v => v + 1);
    focus([nodeId], p);
    setLocatedNode({ projectId: p.id, nodeId, token: ++locationToken.current });
  };
  // A late response must not close a newly opened panel or select another canvas.
  const locateNode = async (
    nodeId: string,
    pinColor?: string,
    signal?: AbortSignal,
    batch?: string[],
  ): Promise<boolean> => {
    const source = project;
    if (!source || organizationBusy.current?.epoch === organizationScope.current.epoch || organizationBlocked.current)
      return false;
    const epoch = organizationScope.current.epoch;
    const valid = () =>
      organizationMounted.current &&
      !signal?.aborted &&
      !organizationBlocked.current &&
      organizationScope.current.epoch === epoch &&
      projectRef.current?.id === source.id;
    const fail = (message: DesktopMessage): false => {
      if (valid()) notify(message);
      return false;
    };
    const token = {};
    organizationBusy.current = { epoch, token };
    let finish = () => {};
    try {
      if (!(await flushProjectDrafts(source.id))) return fail({ id: 'canvas.locate.unsavedDraft' });
      if (!valid()) return false;
      finish = registerProjectDraft(source.id, 'canvas-locate:' + uid(), async () => false);
      const fresh = await new Promise<Project>((resolve, reject) => {
        const aborted = () => reject(signal?.reason);
        if (signal?.aborted) {
          aborted();
          return;
        }
        signal?.addEventListener('abort', aborted, { once: true });
        // Cancelling this read releases our UI/draft barrier; it does not attempt
        // to cancel native work or discard an already-authorized project write.
        window.studio
          .loadProject()
          .then(resolve, reject)
          .finally(() => {
            signal?.removeEventListener('abort', aborted);
          });
      });
      if (!valid()) return false;
      if (
        fresh.id !== source.id ||
        fresh.createdAt !== source.createdAt ||
        fresh.revision < (projectRef.current?.revision ?? 0) ||
        !fresh.nodes.some(node => node.id === nodeId) ||
        !projectRef.current?.nodes.some(node => node.id === nodeId)
      )
        return fail({ id: 'canvas.locate.nodeChanged' });
      if (!withoutWorkFiles(fresh).nodes.some(node => node.id === nodeId))
        return fail({ id: 'canvas.locate.workFile' });
      if (
        pinColor &&
        (!nodePins(fresh.nodes.find(node => node.id === nodeId)!).includes(pinColor) ||
          !nodePins(projectRef.current.nodes.find(node => node.id === nodeId)!).includes(pinColor))
      )
        return fail({ id: 'canvas.locate.pinChanged' });
      if (hasProjectDrafts(source.id)) return fail({ id: 'canvas.locate.newDraft' });
      // A native read returns a new object graph even when nothing changed.
      // Retain the validated current revision so a locate does not invalidate
      // every canvas/media/group memo just to move the camera. Newer native
      // revisions still replace the renderer snapshot before focusing.
      const current = projectRef.current;
      const target = fresh.revision === current.revision ? current : fresh;
      if (target !== current) receive(target);
      recordViewport(viewportHistory.current, source.id, viewportRef.current, {
        selection: [...selectedForRecency.current],
        folder: viewFolderRef.current,
        createdAt: source.createdAt,
      });
      setViewportHistoryVersion(v => v + 1);
      // Pin navigation glides so the move is visible; search keeps its instant fit.
      const folder = folderPath(target, nodeId).at(-1)?.id;
      const visible = withoutWorkFiles(target).nodes;
      const { hidden } = folderProjection(visible, folder);
      const live = new Set(visible.filter(n => !hidden.has(n.id)).map(n => n.id));
      setOpenFolderId(folder);
      focus(batch?.length ? batch.filter(id => live.has(id)) : [nodeId], target, Boolean(pinColor));
      touchRecentNodes([nodeId]);
      if (drawer === 'search') setDrawer(null);
      setLocatedNode({
        projectId: source.id,
        nodeId,
        token: ++locationToken.current,
      });
      return true;
    } catch (error) {
      if (valid()) notify(String(error).replace(/^Error: /, ''));
      return false;
    } finally {
      finish();
      if (organizationBusy.current?.token === token) organizationBusy.current = undefined;
    }
  };
  const jumpBack = useCallback(() => {
    const projectId = projectRef.current?.id;
    if (!projectId) return;
    if (hasProjectDrafts(projectId)) {
      notify({ id: 'canvas.locate.unsavedDraft' });
      return;
    }
    const previous = takePreviousViewport(viewportHistory.current, projectId);
    setViewportHistoryVersion(v => v + 1);
    if (!previous) return;
    const p = projectRef.current!;
    if (
      previous.createdAt !== p.createdAt ||
      (previous.folder && !p.nodes.some(n => n.id === previous.folder && isFolder(n)))
    ) {
      notify({ id: 'canvas.locate.nodeChanged' });
      return;
    }
    const visible = withoutWorkFiles(p).nodes;
    const { hidden } = folderProjection(visible, previous.folder);
    const live = new Set(visible.filter(n => !hidden.has(n.id)).map(n => n.id));
    setOpenFolderId(previous.folder);
    setLocatedNode(undefined);
    setSelection(previous.selection.filter(id => live.has(id)));
    changeView(previous.viewport);
  }, [changeView, notify]);
  const setNodePin = async (nodeId: string, color: string | null): Promise<boolean> => {
    const source = project;
    if (!source || organizationBusy.current?.epoch === organizationScope.current.epoch || organizationBlocked.current)
      return false;
    const epoch = organizationScope.current.epoch;
    const token = {};
    organizationBusy.current = { epoch, token };
    let finish = () => {};
    try {
      // Capture the marker CAS before awaiting draft writes: a concurrent marker
      // change must be rejected, while an unrelated title save remains allowed.
      const command = createPinCommand(source, nodeId, color);
      if (!(await flushProjectDrafts(source.id))) throw new Error('请先保存或取消当前编辑，再修改 Pin。');
      if (
        !organizationMounted.current ||
        organizationBlocked.current ||
        organizationScope.current.epoch !== epoch ||
        projectRef.current?.id !== source.id
      )
        return false;
      finish = registerProjectDraft(source.id, 'canvas-pin:' + uid(), async () => false);
      return Boolean(await dispatch(command, { projectId: source.id }));
    } catch (error) {
      if (organizationMounted.current && projectRef.current?.id === source.id)
        notify(String(error).replace(/^Error: /, ''));
      return false;
    } finally {
      finish();
      if (organizationBusy.current?.token === token) organizationBusy.current = undefined;
    }
  };
  // Own the complete renderer continuation, including the native save dialog.
  // UI dismissal revokes selection updates, never an already-authorized write.
  const historyOperation = async <T,>(operation: (source: Project, valid: () => boolean) => Promise<T>): Promise<T> => {
    const source = project;
    const epoch = organizationScope.current.epoch;
    const valid = () =>
      organizationMounted.current &&
      projectRef.current?.id === source?.id &&
      organizationScope.current.epoch === epoch &&
      !organizationBlocked.current;
    if (!source || !valid() || organizationBusy.current?.epoch === epoch)
      throw new Error('当前编辑或操作尚未完成，请稍后重试。');
    const token = {};
    organizationBusy.current = { epoch, token };
    let finish = () => {};
    try {
      if (!(await flushProjectDrafts(source.id))) throw new Error('请先保存或取消当前编辑，再使用历史记录。');
      if (!valid()) throw new Error('画布或面板已变化，未继续旧操作。');
      finish = registerProjectDraft(source.id, 'history-operation:' + uid(), async () => false);
      return await operation(source, valid);
    } finally {
      finish();
      if (organizationBusy.current?.token === token) organizationBusy.current = undefined;
    }
  };
  const applyHistory = (selections: HistorySelection[]) => {
    const requested = structuredClone(selections);
    return historyOperation(async (source, valid) => {
      const fresh = await window.studio.loadProject();
      if (!valid() || fresh.id !== source.id || fresh.revision < (projectRef.current?.revision ?? 0))
        throw new Error('画布已变化，历史结果尚未应用。请重试。');
      if (hasProjectDrafts(source.id)) throw new Error('出现新的未保存输入，请保存后再应用历史结果。');
      const placementViewport = viewportRef.current;
      const visible = visibleCanvas(true);
      const result = await window.studio.restoreHistory({
        destinationProjectId: source.id,
        destinationRevision: fresh.revision,
        point: {
          x: ((visible.left + visible.width) / 2 - placementViewport.x) / placementViewport.zoom,
          y: (window.innerHeight / 2 - placementViewport.y) / placementViewport.zoom,
        },
        selections: requested,
      });
      if (valid() && result.project.id === source.id) {
        receive(result.project);
        if (result.nodeIds.length) {
          const restored = result.project.nodes.filter(node => result.nodeIds.includes(node.id));
          const stillAtPlacement =
            viewportRef.current.x === placementViewport.x &&
            viewportRef.current.y === placementViewport.y &&
            viewportRef.current.zoom === placementViewport.zoom;
          const fullyVisible = restored.every(node => {
            const left = node.x * placementViewport.zoom + placementViewport.x;
            const top = node.y * placementViewport.zoom + placementViewport.y;
            return (
              left >= visible.left + 24 &&
              left + node.width * placementViewport.zoom <= visible.width - 24 &&
              top >= 96 &&
              top + node.height * placementViewport.zoom <= window.innerHeight - 64
            );
          });
          if (restored.length && stillAtPlacement && !fullyVisible) focus(result.nodeIds, result.project);
          else setSelection(result.nodeIds);
        }
      }
      return result;
    });
  };
  const downloadHistory = (selections: HistorySelection[]) => {
    const requested = structuredClone(selections);
    return historyOperation(async (_source, valid) => {
      const result = await window.studio.downloadHistory(requested);
      if (valid()) notify(downloadNotice(result, language?.locale));
      return result;
    });
  };
  const resumeHistory = (selection: HistorySelection) => {
    const requested = structuredClone(selection);
    return historyOperation(async () => {
      await window.studio.resumeHistoryTask(requested);
      return true;
    });
  };
  const downloadAssets = async (assetIds: string[]): Promise<void> => {
    const source = project;
    if (!source || projectRef.current?.id !== source.id || exportingMedia.current) return;
    if (!assetIds.length) return notify('选中节点没有已就绪的源文件可下载。');
    const token = {};
    exportingMedia.current = token;
    setMediaExporting(true);
    const finish = registerProjectDraft(source.id, 'canvas-download:' + uid(), async () => false);
    try {
      const result = await window.studio.exportAssets(assetIds, source.id);
      if (organizationMounted.current && projectRef.current?.id === source.id)
        notify(downloadNotice(result, language?.locale));
    } catch (error) {
      if (organizationMounted.current && projectRef.current?.id === source.id) notify(String(error));
    } finally {
      finish();
      if (exportingMedia.current === token) {
        exportingMedia.current = undefined;
        if (organizationMounted.current) setMediaExporting(false);
      }
    }
  };
  const downloadNodes = async (ids: string[]): Promise<void> => {
    if (project) await downloadAssets(canvasDownloadAssets(project, ids));
  };
  const duplicate = async (ids: string[]) => {
    const request = insertion.current?.(false);
    if (!project || !request) return;
    const projectId = project.id;
    try {
      if (!(await flushProjectDrafts(projectId))) {
        notify('输入尚未保存，请先检查草稿后复制节点。');
        return;
      }
      const current = await window.studio.loadProject();
      if (current.id !== projectId || projectRef.current?.id !== projectId) return;
      const source = ids.length === 1 ? current.nodes.find(node => node.id === ids[0]) : undefined;
      const hidden = source ? resultBatchProjection(current).hidden : new Set<string>();
      const occupied = source
        ? current.nodes.filter(node => node.kind !== 'group' && !node.stackId && !hidden.has(node.id))
        : [];
      const copy = duplicateNodes(current, ids, source ? duplicateOffsetNearSource(source, occupied) : undefined, {
        preserveInputs: true,
      });
      if (
        copy.command.type === 'batch' &&
        request.intent &&
        ids.every(id => current.nodes.find(n => n.id === id)?.parentId === viewFolderRef.current)
      )
        copy.command.insert = request.intent;
      const saved = await dispatch(copy.command, { projectId, revision: current.revision });
      if (saved) revealInserted(request, saved, copy.nodeIds);
    } catch (error) {
      notify(String(error).replace(/^Error: /, ''));
    }
  };
  const notifyEditError = (e: unknown) =>
    notify(`${copy.editFailed}
${e instanceof Error ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '') : String(e)}`);
  const createEdit = async (ids: string[]) => {
    if (!project) return;
    try {
      const created = (await window.studio.videoEditor?.({
        action: 'create_from_nodes',
        projectId: project.id,
        nodeIds: ids,
      })) as EditNodeCreated;
      setSelection([created.nodeId]);
      if (created.skipped?.length) notify(copy.skippedMedia(created.skipped.length));
    } catch (e) {
      notifyEditError(e);
    }
  };
  const createEmptyEdit = async (x: number, y: number, centered = false) => {
    const request = insertion.current?.(centered);
    if (!project || !request) return;
    try {
      const created = (await window.studio.videoEditor?.({
        action: 'create_empty',
        projectId: project.id,
        ...(request.intent ? { insert: request.intent } : {}),
        x: centered ? x - FOLDER_CARD.width / 2 : x,
        y: y - FOLDER_CARD.height / 2,
        parentId: viewFolderRef.current,
      })) as EditNodeCreated;
      if (!request.valid() || projectRef.current?.id !== project.id) return;
      const saved = await window.studio.loadProject();
      if (!request.valid() || saved.id !== project.id) return;
      revealInserted(request, saved, [created.nodeId]);
      return created.nodeId;
    } catch (e) {
      notifyEditError(e);
    }
    return undefined;
  };
  // The edit node exists before home closes, so home hands straight over to the editor without an empty-canvas frame.
  const newEdit = async () => {
    let created: EditNodeCreated | undefined;
    const switched = await switchProject(async () => {
      const next = await window.studio.newProject('');
      try {
        created = (await window.studio.videoEditor!({
          action: 'create_empty',
          projectId: next.id,
          x: 0,
          y: 0,
        })) as EditNodeCreated;
      } catch (e) {
        notifyEditError(e);
        return next;
      }
      return window.studio.selectProject(next.id);
    });
    if (!switched || !created) return;
    setSelection([created.nodeId]);
    setOpenEdit(created.nodeId);
  };
  const action = async (node: CanvasNode, operation: string, time?: number, png?: Uint8Array) => {
    touchRecentNodes([node.id]);
    if (operation === 'document-open') {
      setDocumentNodeId(node.id);
      return;
    }
    if (operation === 'document-close') {
      setDocumentNodeId(current => (current === node.id ? undefined : current));
      return;
    }
    if (operation === 'reveal-in-finder') {
      const projectId = projectRef.current?.id;
      if (!projectId || !window.studio.revealNodeInFinder) return;
      try {
        await window.studio.revealNodeInFinder({ projectId, nodeId: node.id });
      } catch (error) {
        notify(
          String(error)
            .replace(/^Error: /, '')
            .replace(/^Error invoking remote method '[^']+':\s*/, '')
            .replace(/^Error:\s*/, ''),
        );
      }
      return;
    }
    if (operation === 'open-webpage') {
      if (node.html?.source) setDocumentNodeId(node.id);
      return;
    }
    if (operation === 'production-plan') {
      const current = projectRef.current;
      if (current && (await flushProjectDrafts(current.id)))
        setProductionPlan({ projectId: current.id, nodeId: node.id });
      return;
    }
    if (operation === 'image-versions' || operation === 'media-versions') {
      if (!projectRef.current || !(await flushProjectDrafts(projectRef.current.id))) return;
      setImageVersions({ projectId: projectRef.current.id, nodeId: node.id });
      return;
    }
    if (operation === 'download-variant' && node.assetId) return downloadAssets([node.assetId]);
    if (operation === 'preview-variant' && node.assetId) {
      setPreviewId({ nodeId: node.id, assetId: node.assetId });
      return;
    }
    if (node.kind === 'stack' && operation !== 'delete') {
      const current = projectRef.current;
      const media =
        current &&
        primaryMedia(
          current,
          current.nodes.find(n => n.id === node.id),
        );
      if (!media) {
        notify('素材槽位为空，请添加候选素材');
        return;
      }
      node = media;
    }
    if (node.kind === 'image' && project) node = effectiveMediaNode(project, node);
    if (operation === 'colored-pencil' || operation === 'minimal-sketch') {
      try {
        const projectId = projectRef.current?.id;
        if (!projectId || !settings || !(await flushProjectDrafts(projectId))) return;
        const current = await window.studio.loadProject();
        if (current.id !== projectId || projectRef.current?.id !== projectId) return;
        const prepared = coloredPencilCommand(
          current,
          node.id,
          node.assetId,
          configuredGeneration('image', settings),
          operation,
        );
        const saved = await dispatch(prepared.command, { projectId, revision: current.revision });
        if (saved && projectRef.current?.id === projectId) {
          focus([prepared.nodeId], saved);
          notify(`已准备${operation === 'minimal-sketch' ? '手绘极简' : '彩铅画'}，点击生成即可转换；原图保留。`);
        }
      } catch (error) {
        notify(String(error).replace(/^Error: /, ''));
      }
      return;
    }
    if (operation === 'upload' || operation === 'replace') {
      const replacing = operation === 'replace';
      const projectId = project?.id;
      const kind = node.kind;
      if (!projectId || projectRef.current?.id !== projectId) return;
      if (uploadingNodes.current.has(node.id)) return;
      const canUpload = (snapshot: Project) => {
        const target = snapshot.nodes.find(item => item.id === node.id);
        let ancestor = target;
        while (ancestor) {
          if (ancestor.locked) return false;
          const parentId = ancestor.parentId;
          ancestor = snapshot.nodes.find(item => item.id === parentId);
        }
        return (
          snapshot.id === projectId &&
          target?.kind === kind &&
          (replacing
            ? target.mediaOrigin === 'upload' && !!node.assetId && target.assetId === node.assetId
            : !target.assetId) &&
          !snapshot.tasks.some(task => task.nodeId === node.id && ['running', 'queued'].includes(task.status))
        );
      };
      if ((kind !== 'image' && kind !== 'video') || !canUpload(projectRef.current)) {
        notify(
          replacing ? '只能替换未锁定、未在生成的上传图片或视频节点。' : '只能向未开始生成的空图片或视频节点上传素材。',
        );
        return;
      }
      uploadingNodes.current.add(node.id);
      const finish = registerProjectDraft(projectId, 'node-upload:' + node.id, async () => false);
      try {
        const assets = await window.studio.importMedia(kind);
        if (!assets.length) return;
        if (assets.length !== 1 || assets[0].kind !== kind)
          throw new Error(`请选择一个${kind === 'image' ? '图片' : '视频'}文件。`);
        const fresh = await window.studio.loadProject();
        if (projectRef.current?.id !== projectId || !canUpload(fresh))
          throw new Error('画布或目标节点已变更，上传素材未替换现有内容。');
        const target = fresh.nodes.find(item => item.id === node.id)!;
        const asset = assets[0];
        const width = asset.width && asset.height ? (target.height * asset.width) / asset.height : target.width;
        const saved = await dispatch(
          {
            type: 'patch_node',
            id: target.id,
            patch: {
              assetId: asset.id,
              width,
              x: target.x + (target.width - width) / 2,
            },
          },
          { projectId, revision: fresh.revision },
        );
        if (saved && !replacing && projectRef.current?.id === projectId) setSelection([]);
      } catch (error) {
        notify(String(error));
      } finally {
        uploadingNodes.current.delete(node.id);
        finish();
      }
      return;
    }
    if (operation === 'copy-image') {
      if (!node.assetId || node.kind !== 'image' || !project) return notify({ id: 'clipboard.imageNotReady' });
      try {
        await window.studio.copyImage(node.assetId, project.id);
        notify({ id: 'clipboard.imageCopied' });
      } catch (error) {
        notify({ id: 'clipboard.imageCopyFailed', values: { error: String(error) } });
      }
      return;
    }
    if (operation === 'duplicate') return duplicate([node.id]);
    if (operation === 'favorite-image') {
      if (node.kind !== 'image' || !node.assetId || project?.assets[node.assetId]?.kind !== 'image') return;
      await dispatch({ type: 'patch_node', id: node.id, patch: { favoriteImage: !node.favoriteImage } });
      return;
    }
    if (operation === 'favorite-audio') {
      if (node.kind !== 'audio' || !node.assetId || project?.assets[node.assetId]?.kind !== 'audio') return;
      await dispatch({ type: 'patch_node', id: node.id, patch: { favoriteAudio: !node.favoriteAudio } });
      return;
    }
    if (operation === 'favorite-text') {
      if (node.kind !== 'text' || !node.text?.trim()) return;
      await dispatch({ type: 'patch_node', id: node.id, patch: { favoriteText: !node.favoriteText } });
      return;
    }
    if (operation === 'favorite-video') {
      if (node.kind === 'video' && node.assetId)
        await dispatch({ type: 'patch_node', id: node.id, patch: { favoriteVideo: !node.favoriteVideo } });
      return;
    }
    if (operation === 'delete') {
      await dispatch({ type: 'delete_nodes', ids: [node.id] });
      return;
    }
    if (operation === 'create-edit') return createEdit([node.id]);
    if (operation === 'open-edit') {
      setOpenEdit(node.id);
      return;
    }
    // "已用在" jumps to the edit node on the canvas; opening the editor stays a deliberate double-click there.
    if (operation.startsWith('locate-edit:')) {
      void locateNode(operation.slice('locate-edit:'.length));
      return;
    }
    if (operation === 'export-edit') {
      setEditIntent({ export: true });
      setOpenEdit(node.id);
      return;
    }
    if (operation === 'preview') {
      if (node.assetId) setPreviewId({ nodeId: node.id, assetId: node.assetId });
      return;
    }
    if (['library', 'element'].includes(operation) && node.assetId && project) {
      if (openingCatalog.current) return;
      openingCatalog.current = true;
      try {
        if (operation === 'library') setAssetsInitialTab('folders');
        if (!(await changeDrawer(operation === 'library' ? 'assets' : 'elements'))) return;
        const fresh = await window.studio.loadProject();
        const current = fresh.nodes.find(item => item.id === node.id);
        const currentMedia = current ? effectiveMediaNode(fresh, current) : undefined;
        if (
          fresh.id !== project.id ||
          projectRef.current?.id !== project.id ||
          !current ||
          currentMedia?.assetId !== node.assetId
        ) {
          notify({ id: 'catalog.sourceChanged' });
          return;
        }
        if (operation === 'library')
          setLibrarySeed({
            projectId: fresh.id,
            entry: {
              id: uid(),
              name: current.title || fresh.assets[node.assetId].name,
              assetId: node.assetId,
            },
          });
        else
          setElementSeed({
            projectId: fresh.id,
            element: {
              id: uid(),
              name: current.title,
              description: current.prompt ?? '',
              assetIds: [node.assetId],
            },
          });
      } catch (error) {
        notify(String(error));
      } finally {
        openingCatalog.current = false;
      }
      return;
    }
    if (operation === 'download' && node.assetId) {
      return downloadNodes([node.id]);
    }
    if (['reframe_video', 'person_cutout_video', 'denoise'].includes(operation) && node.assetId && project) {
      if (!(await flushProjectDrafts(project.id))) return;
      setLocalMedia({ projectId: project.id, nodeId: node.id, operation: operation as LocalMediaDialogOperation });
      return;
    }
    if (operation === 'trim-audio' && node.kind === 'audio' && node.assetId) {
      setAudioEditId(node.id);
      return;
    }
    if (operation === 'transcribe') {
      const projectId = projectRef.current?.id;
      if (!projectId || !node.assetId) return;
      try {
        if (!(await flushProjectDrafts(projectId)) || projectRef.current?.id !== projectId) return;
        const result = await window.studio.canvasTranscription({
          projectId,
          nodeId: node.id,
          assetId: node.assetId,
          operationId: uid(),
        });
        if (projectRef.current?.id === projectId) {
          setSelection(current =>
            current.length === 1 && (current[0] === node.id || current[0] === node.stackId) ? [result.nodeId] : current,
          );
        }
      } catch (error) {
        notifyEditError(error);
      }
      return;
    }
    if (operation === 'trim' && node.assetId) {
      setVideoEditId(node.id);
      return;
    }
    if (['frame', 'frame-current', 'frame-last', 'extract-audio'].includes(operation) && node.assetId && project) {
      const finish = registerProjectDraft(project.id, 'canvas-frame:' + uid(), async () => false);
      try {
        const source = {
          projectId: project.id,
          nodeId: node.id,
          assetId: node.assetId,
        };
        if (operation === 'extract-audio') notify('正在本地提取音频…');
        const position = operation === 'frame-last' ? (project.assets[node.assetId]?.duration ?? 0) : (time ?? 0);
        const result =
          operation === 'extract-audio'
            ? await window.studio.extractAudio({
                assetId: node.assetId,
                projectId: project.id,
              })
            : operation === 'frame-current'
              ? await window.studio.captureVisibleFrame({
                  assetId: node.assetId,
                  projectId: project.id,
                  time: position,
                  png: png!,
                })
              : await window.studio.captureFrame(node.assetId, position, project.id);
        const fresh = await window.studio.loadProject();
        const saved = await dispatch(
          derivedMediaCommand(
            fresh,
            source,
            result,
            operation === 'extract-audio'
              ? '音轨'
              : operation === 'frame-last'
                ? '尾帧'
                : operation === 'frame'
                  ? '首帧'
                  : '当前帧',
          ),
          { projectId: fresh.id, revision: fresh.revision },
        );
        if (saved)
          notify(
            operation === 'extract-audio'
              ? '已提取 WAV 音频并创建关联节点，原视频保留。'
              : '已创建关联图片节点，原视频保留。',
          );
      } catch (e) {
        notify(String(e));
      } finally {
        finish();
      }
      return;
    }
    if (
      node.assetId &&
      [
        'crop',
        'resize',
        'transform',
        'convert',
        'split',
        ...(MOCK_PROVIDER_ENABLED ? ['redraw', 'erase', 'relight', 'angle', 'annotate'] : []),
        'enhance',
        'cutout',
        'doodle',
      ].includes(operation)
    )
      setEdit({ nodeId: node.id, operation });
    else notify('先导入或生成素材，再使用此工具。');
  };
  if (fatal)
    return (
      <div className='fatal'>
        <AlertTriangle />
        <h2>{copy.workspaceFailed}</h2>
        <p>{fatal}</p>
      </div>
    );
  if (!project) return <Loading text={copy.workspaceLoading} />;
  let noticeText = typeof notice === 'string' ? notice : copy.importingMedia;
  if (typeof notice === 'object') {
    if ('id' in notice) {
      noticeText = t(notice.id, notice.values);
    } else {
      const entries = notice.rejected.map(({ name, reason }) =>
        t('canvasImport.rejectedFile', { name, reason: t(`canvasImport.reason.${reason}`) }),
      );
      const files = new Intl.ListFormat(language?.locale ?? 'en', { type: 'unit' }).format(entries);
      noticeText = t(notice.showFormats ? 'canvasImport.rejectedWithFormats' : 'canvasImport.rejected', { files });
    }
  }
  const editNode = project.nodes.find(n => n.id === edit?.nodeId);
  const preview = previewId ? project.assets[previewId.assetId] : undefined;
  const previewNode = previewId ? project.nodes.find(node => node.id === previewId.nodeId) : undefined;
  // What the user has open over the canvas (editor, media preview or text
  // document): the Agent shows it and reads it from canvas_view state.
  const viewingNode =
    (openEdit && project.nodes.find(node => node.id === openEdit && node.edit)) ||
    (preview && previewNode) ||
    (documentNodeId ? project.nodes.find(node => node.id === documentNodeId) : undefined);
  const webpagePreview =
    !homeOpen && !canvasPicking.active && viewingNode?.id === documentNodeId && viewingNode?.html?.source
      ? viewingNode
      : undefined;
  const rememberWebpageOutput = (nodeId: string, output: WebpageOutput) => {
    const key = JSON.stringify([project.id, nodeId]);
    setWebpageOutputs(current => ({
      ...current,
      [key]: [...(current[key] ?? []).filter(item => item.kind !== output.kind), output],
    }));
  };
  const canvasEdits = project.nodes.filter(node => node.edit);
  // An empty edit at the window's centre, opened straight away (rail drawer and ⌘E with no edit yet).
  const createCenteredEdit = () => {
    const point = screenToWorld({ x: window.innerWidth / 2, y: window.innerHeight / 2 }, viewportRef.current);
    void createEmptyEdit(point.x, point.y, true).then(id => id && setOpenEdit(id));
  };
  return (
    <div
      className='app'
      onKeyDownCapture={event => {
        if (preparingClose) {
          event.preventDefault();
          event.stopPropagation();
        }
      }}
    >
      {nodeDeletion.dialog}
      {!browserCanvas && (
        <TabStrip
          homeActive={homeOpen}
          tabs={openTabs.map(id => {
            const name = id === project.id ? project.name : (recentProjects.find(item => item.id === id)?.name ?? '…');
            return { id, name, active: !homeOpen && id === project.id, busy: agentRunning && id === project.id };
          })}
          onHome={() => void openHome()}
          onActivate={activateTab}
          onClose={id => void closeTab(id)}
          onMove={moveTab}
          onNew={() => void switchProject(() => window.studio.newProject(''))}
          account={
            canvasLinkScheme === 'openkino' ? (
              <PlatformAccountDropdown projectId={project.id} onOpenCredits={() => openCreditsCenter('topup')} />
            ) : (
              <button
                type='button'
                className='shell-tab-account'
                onClick={() => {
                  setPlatformOpen(true);
                }}
              >
                平台模型
              </button>
            )
          }
        />
      )}
      {homeOpen && (
        <Home
          projectId={project.id}
          settings={settings}
          section={homeSection}
          onSection={setHomeSection}
          pendingSkillDraft={pendingSkillDraft}
          onSkillDraftConsumed={() => setPendingSkillDraft(null)}
          onSettings={openSettings}
          onCredits={() => openCreditsCenter('topup')}
          onAccount={
            browserCanvas
              ? () => {
                  setPlatformOpen(true);
                }
              : undefined
          }
          onModelSetup={() => {
            setHomeOpen(false);
            setAgentOpen(true);
          }}
          projects={
            !projectListReady || recentProjects.some(item => item.id === project.id)
              ? recentProjects
              : [
                  { id: project.id, name: project.name, updatedAt: project.updatedAt, nodeCount: project.nodes.length },
                  ...recentProjects,
                ]
          }
          ready={projectListReady}
          error={projectListError}
          onRefresh={() => setHomeRefresh(n => n + 1)}
          onSubmit={submitHomeTask}
          onNew={() => switchProject(() => window.studio.newProject(''))}
          onNewEdit={window.studio.platformFeatures.videoEditor ? newEdit : undefined}
          onOpen={id =>
            id === project.id
              ? Promise.resolve(setHomeOpen(false))
              : switchProject(() => window.studio.selectProject(id))
          }
          onDelete={id => deleteProject(id, 'home')}
        />
      )}
      {preparingClose && (
        <div
          className='closing-shade'
          role='dialog'
          aria-modal='true'
          aria-label='正在保存并退出'
          tabIndex={-1}
          ref={element => element?.focus()}
        >
          <Loading text='正在保存输入并等待本地媒体处理结束…' />
        </div>
      )}
      <main
        ref={workspaceRef}
        onPointerDownCapture={event => {
          const target = event.target as HTMLElement;
          // Search rows move when touched; record only after successful location
          // so pointerdown cannot move a result out from under its pending click.
          if (target.closest('.node-search')) return;
          const member = target.closest<HTMLElement>('[data-stack-member]')?.dataset.stackMember;
          const id = member ?? target.closest<HTMLElement>('[data-node-id]')?.dataset.nodeId;
          if (id) touchRecentNodes([id]);
        }}
        className={'workspace ' + (agentOpen && !canvasPicking.active ? 'with-agent' : '')}
        style={{ display: homeOpen ? 'none' : undefined }}
        inert={homeOpen}
      >
        <TopBar
          canvas={{
            name: project.name,
            open: projectMenu,
            onToggle: toggleProjectMenu,
            onHome: () => void openHome(),
            menuRef: projectMenuContainer,
            onCopyConnection: () => void copyAgentConnection(notify, language?.locale),
            inactive: canvasPicking.active || historyExpanded,
            hidden: canvasPicking.active,
            browserActive,
            onReturnToCanvas: () => setBrowserOpen(false),
          }}
          afterChip={
            appBrowserEnabled && !openEdit && !canvasPicking.active && !historyExpanded ? (
              <AppBrowserHeaderTabs
                state={appBrowserState}
                browserOpen={browserActive}
                onBrowserOpenChange={requestBrowserOpen}
              />
            ) : undefined
          }
        >
          {projectMenu && (
            <div id='titlebar-project-menu' style={{ display: 'contents' }}>
              <Popover
                label={copy.projectDesktop}
                className={'project-popover' + (showAllProjects ? ' all-projects' : '')}
                onClose={() => setProjectMenu(false)}
              >
                {showAllProjects ? (
                  <>
                    <button onClick={() => setShowAllProjects(false)}>
                      <ArrowLeft />
                      {copy.backToProjectMenu}
                    </button>
                    <input
                      autoFocus
                      className='project-search'
                      type='search'
                      aria-label={copy.searchCanvases}
                      placeholder={copy.allCanvases}
                      value={projectQuery}
                      onChange={event => setProjectQuery(event.target.value)}
                    />
                    <small>
                      {projectListError
                        ? copy.canvasLoadFailed
                        : projectListReady
                          ? copy.canvasCount(recentProjects.length)
                          : copy.canvasLoading}
                    </small>
                    <div className='project-results'>
                      {projectListReady &&
                        !projectListError &&
                        recentProjects
                          .filter(item =>
                            item.name.toLocaleLowerCase().includes(projectQuery.trim().toLocaleLowerCase()),
                          )
                          .map(item => (
                            <div key={item.id} className='project-list-item' onContextMenu={openProjectActions}>
                              <button
                                disabled={item.id === project.id}
                                aria-label={copy.openCanvas(item.name)}
                                onClick={() => void switchProject(() => window.studio.selectProject(item.id))}
                              >
                                <span className='project-result-name'>{item.name}</span>
                                <span className='project-result-meta'>
                                  {item.id === project.id ? copy.current : copy.nodeCount(item.nodeCount)}
                                </span>
                              </button>
                              <ProjectActions id={item.id} name={item.name} onDelete={deleteProject} />
                            </div>
                          ))}
                      <DeletedProjects onRefresh={() => setHomeRefresh(n => n + 1)} />
                      {projectListReady &&
                        !projectListError &&
                        !recentProjects.some(item =>
                          item.name.toLocaleLowerCase().includes(projectQuery.trim().toLocaleLowerCase()),
                        ) && <p>{copy.noCanvasMatch}</p>}
                    </div>
                  </>
                ) : (
                  <>
                    <small>{copy.project}</small>
                    {recentProjects.slice(0, 5).map(p => (
                      <div key={p.id} className='project-list-item' onContextMenu={openProjectActions}>
                        <button
                          aria-current={p.id === project.id ? 'true' : undefined}
                          onClick={() => void switchProject(() => window.studio.selectProject(p.id))}
                        >
                          <span>{p.name}</span>
                          {p.id === project.id && <Check size={14} />}
                        </button>
                        <ProjectActions id={p.id} name={p.name} onDelete={deleteProject} />
                      </div>
                    ))}
                    {projectListError && <p role='alert'>{copy.canvasLoadFailed}</p>}
                    <button onClick={() => setShowAllProjects(true)}>
                      <FolderOpen />
                      {copy.openOtherProjects}
                    </button>
                    <button
                      onClick={() => {
                        setNameDialog('new');
                        setProjectMenu(false);
                      }}
                    >
                      <Plus />
                      {copy.newProject}
                    </button>
                    <details className='project-more-actions'>
                      <summary>{copy.moreProjectActions}</summary>
                      <button
                        onClick={() => {
                          void switchProject(() => window.studio.openProject());
                        }}
                      >
                        <FolderOpen />
                        {copy.openLocalProject}
                      </button>
                      <button
                        onClick={() => {
                          setNameDialog('rename');
                          setProjectMenu(false);
                        }}
                      >
                        {copy.renameProject}
                      </button>
                      <button
                        onClick={() => {
                          void exportProject();
                          setProjectMenu(false);
                        }}
                      >
                        <ArrowDownToLine />
                        {copy.exportProject}
                      </button>
                      <div className='divider' />
                      <button
                        onClick={() => {
                          setSettingsOpen(true);
                          setProjectMenu(false);
                        }}
                      >
                        <Settings2 />
                        {copy.settings}
                      </button>
                      <BuildInfo />
                    </details>
                    <CanvasStepRunActivity projectId={project.id} />
                  </>
                )}
              </Popover>
            </div>
          )}
        </TopBar>
        <div
          className='top-actions'
          inert={canvasPicking.active || historyExpanded}
          style={{ visibility: canvasPicking.active ? 'hidden' : undefined }}
        >
          {!browserActive && !openEdit && !canvasPicking.active && !historyExpanded && (
            <div key={project.id} className='generation-navigator-host' ref={setGenerationNavigatorHost} />
          )}
          <div className='top-actions-capsule' data-canvas-overlay='block'>
            <CloudTopActions
              project={project}
              panelOpen={Boolean(cloudOpen)}
              onOpen={tab => {
                void openCloudPanel(tab);
              }}
            />
            {browserCanvas &&
              (canvasLinkScheme === 'openkino' ? (
                <PlatformAccountDropdown projectId={project.id} onOpenCredits={() => openCreditsCenter('topup')} />
              ) : (
                <button
                  onClick={() => {
                    setPlatformOpen(true);
                  }}
                >
                  平台模型
                </button>
              ))}
          </div>
        </div>
        {!browserCanvas && !openEdit && !canvasPicking.active && !historyExpanded && (
          <RailBrandMenu
            onHome={() => void openHome()}
            onAllProjects={() => {
              setShowAllProjects(true);
              setProjectMenu(true);
            }}
            onNewProject={() => {
              setProjectMenu(false);
              setNameDialog('new');
            }}
            onRenameProject={() => {
              setProjectMenu(false);
              setNameDialog('rename');
            }}
            onExportProject={() => {
              setProjectMenu(false);
              void exportProject();
            }}
            onDeleteProject={() => {
              setProjectMenu(false);
              void deleteProject(project.id, 'home');
            }}
          />
        )}
        {appBrowserEnabled && (
          <AppBrowserViewport
            key={`browser-${project.id}`}
            state={appBrowserState}
            open={browserActive}
            visible={!homeOpen && !openEdit && !canvasPicking.active}
            agentOpen={agentOpen && !canvasPicking.active}
            onOpenBrowserAccounts={() => openSettings('browser')}
            onLocateDownloadNode={nodeId => {
              setBrowserOpen(false);
              void locateNode(nodeId);
            }}
          />
        )}
        <ExternalAgentActivity key={project.id} projectId={project.id} onLocate={locateNode}>
          <Canvas
            insertion={insertion}
            agentResult={agentResult?.projectId === project.id ? agentResult.nodeIds : undefined}
            onReadAgentResult={() => setAgentResult(current => (current === agentResult ? undefined : current))}
            key={project.id}
            agentEditingNodeId={agentRunning ? agentView.editingNodeId : undefined}
            project={project}
            selection={selection}
            setSelection={selectRecentNodes}
            viewport={viewport}
            onViewport={changeView}
            onJumpBack={(viewportHistory.current.get(project.id)?.length ?? 0) > 0 ? jumpBack : undefined}
            dispatch={dispatch}
            openFolderId={viewFolderId}
            onOpenFolder={setOpenFolderId}
            onCreate={create}
            onShareSelection={() => {
              void openCloudPanel('share', 'publish-selection');
            }}
            musicEnabled={canvasLinkScheme === 'openkino'}
            onImport={importMedia}
            onPasteResource={pasteClipboardResource}
            onAction={action}
            onWebpageOutput={rememberWebpageOutput}
            viewedResult={previewId}
            viewingNodeId={viewingNode?.id}
            navigatorHost={
              !browserActive && !openEdit && !canvasPicking.active && !historyExpanded ? generationNavigatorHost : null
            }
            agentEntryInToolbar
            onPlayFavoriteSequence={(node, videos) => {
              if (node.assetId)
                setPreviewId({
                  nodeId: node.id,
                  assetId: node.assetId,
                  queue: videos.filter(n => n.assetId).map(n => ({ nodeId: n.id, assetId: n.assetId! })),
                });
            }}
            onDrawer={changeDrawer}
            drawer={canvasPicking.active ? null : drawer}
            onAgent={() => setAgentOpen(!agentOpen)}
            onAgentTask={enterAgentTask}
            onReferenceToAgent={referenceNodesToAgent}
            agentOpen={agentOpen && !canvasPicking.active}
            agentCursor={agentCursor}
            notify={notify}
            onCreateEdit={window.studio.platformFeatures.videoEditor ? ids => void createEdit(ids) : undefined}
            onCreateEmptyEdit={
              window.studio.platformFeatures.videoEditor
                ? (x, y, centered) => void createEmptyEdit(x, y, centered)
                : undefined
            }
            onAddSubject={targetNodeId => setSubjectPicker({ projectId: project.id, targetNodeId })}
            onOpenSettings={() => openSettings()}
            onSettings={intent => {
              setSettingsIntent(intent);
              openSettings(intent?.model.startsWith('openkino/') ? 'account' : 'models');
            }}
            onCreateTemplate={template => setTemplateDraft({ projectId: project.id, template })}
            onDownload={downloadNodes}
            downloading={mediaExporting}
            referencePicker={canvasPicking.picker}
            displayed={!homeOpen}
            onShowBoundProject={homeOpen ? showBoundProjectCanvas : undefined}
            suspended={
              Boolean(openEdit) ||
              browserActive ||
              Boolean(webpagePreview) ||
              nodeDeletion.pending ||
              historyExpanded ||
              productionPlan?.projectId === project.id ||
              (Boolean(subjectPicker?.projectId === project.id) && !canvasPicking.active) ||
              (edit?.operation === 'crop' && Boolean(editNode?.assetId))
            }
            imageEditing={edit?.operation === 'crop' && Boolean(editNode?.assetId)}
            onPin={setNodePin}
            onLocate={locateNode}
            highlightedNodeId={locatedNode?.projectId === project.id ? locatedNode.nodeId : undefined}
            highlightToken={locatedNode?.token}
          />
        </ExternalAgentActivity>
        <NodeSearch
          key={'search:' + project.id}
          open={drawer === 'search'}
          project={withoutWorkFiles(project)}
          recentNodeIds={recentNodeIds}
          onAnnotationCommit={async (command, projectId) => Boolean(await dispatch(command, { projectId }))}
          onLocate={locateNode}
          onClose={() => changeDrawer(null)}
          disabled={canvasPicking.active || preparingClose}
        />
        {drawer === 'assets' && (
          <AssetsDrawer
            key={'assets:' + project.id}
            project={project}
            initialTab={assetsInitialTab}
            librarySeed={librarySeed?.projectId === project.id ? librarySeed.entry : undefined}
            onLibrarySeedUsed={() => setLibrarySeed(undefined)}
            onClose={() => changeDrawer(null)}
            onApplyHistory={applyHistory}
            onDownloadHistory={downloadHistory}
            onResumeHistory={resumeHistory}
            onRetryHistory={selected =>
              historyOperation(async () => {
                await window.studio.retryTask(structuredClone(selected));
                return true;
              })
            }
            onExpandedChange={expanded => setHistoryExpandedProject(expanded ? project.id : undefined)}
            onFocusSource={(sourceProjectId, nodeId, signal) =>
              sourceProjectId === project.id ? locateNode(nodeId, undefined, signal) : Promise.resolve(false)
            }
            onUseAssets={assets => addAssets(assets)}
            onImportMedia={() => importMedia()}
            notify={notify}
            disabled={canvasPicking.active || preparingClose}
          />
        )}
        {drawer === 'trash' && (
          <ProjectTrash key={project.id} project={project} dispatch={dispatch} onClose={() => changeDrawer(null)} />
        )}
        {drawer === 'edits' && !openEdit && (
          <EditsDrawer
            key={project.id}
            edits={canvasEdits}
            assets={project.assets}
            projectId={project.id}
            onOpen={setOpenEdit}
            onLocate={id => focus([id], undefined, true)}
            onCreate={createCenteredEdit}
            onClose={() => void changeDrawer(null)}
          />
        )}
        {drawer &&
          drawer !== 'search' &&
          drawer !== 'assets' &&
          drawer !== 'trash' &&
          drawer !== 'favorites' &&
          drawer !== 'edits' && (
            <Drawer
              key={project.id + drawer}
              name={drawer}
              project={project}
              selection={selection}
              elementSeed={elementSeed?.projectId === project.id ? elementSeed.element : undefined}
              onElementSeedUsed={() => setElementSeed(undefined)}
              onClose={() => void changeDrawer(null)}
              point={{
                x: (360 - viewport.x) / viewport.zoom,
                y: (180 - viewport.y) / viewport.zoom,
              }}
              onFocus={focus}
              notify={notify}
              canvasPicking={canvasPicking.active}
              onSelectCanvas={canvasPicking.pick}
            />
          )}
        {openEdit && project.nodes.some(node => node.id === openEdit && node.edit) && (
          <VideoEditorWorkspace
            projectId={project.id}
            projectName={project.name}
            node={project.nodes.find(node => node.id === openEdit)!}
            hidden={homeOpen}
            agentOpen={agentOpen}
            agentRunning={agentRunning}
            onClose={() => setOpenEdit(undefined)}
            intent={editIntent}
            onIntentDone={() => setEditIntent(undefined)}
          />
        )}
        {webpagePreview && (
          <CanvasHtmlPreview
            key={JSON.stringify([project.id, webpagePreview.id])}
            project={project}
            node={webpagePreview}
            outputs={(webpageOutputs[JSON.stringify([project.id, webpagePreview.id])] ?? []).filter(output =>
              output.kind === 'image'
                ? project.assets[output.assetId]
                : project.nodes.some(node => node.id === output.editNodeId && node.edit),
            )}
            onOutput={rememberWebpageOutput}
            notify={notify}
            onClose={closeWebpagePreview}
          />
        )}
        {preview && (
          <MediaPreview
            startMaximized={preview.kind === 'image' || preview.kind === 'video'}
            key={previewId?.queue ? 'favorite-sequence' : preview.id}
            episodes={
              previewId?.queue
                ? {
                    currentId: previewId.nodeId,
                    items: previewId.queue.flatMap(item => {
                      const node = project.nodes.find(n => n.id === item.nodeId);
                      const asset = project.assets[item.assetId];
                      return node && asset?.kind === 'video'
                        ? [{ id: item.nodeId, title: node.title, duration: asset.duration, asset }]
                        : [];
                    }),
                    onSelect: id =>
                      setPreviewId(current => {
                        const item = current?.queue?.find(item => item.nodeId === id);
                        return item && project.assets[item.assetId]?.kind === 'video'
                          ? { ...item, queue: current!.queue }
                          : current;
                      }),
                  }
                : undefined
            }
            onEnded={
              previewId?.queue
                ? () => {
                    setPreviewId(current => {
                      if (!current?.queue) return current;
                      const index = current.queue.findIndex(item => item.nodeId === current.nodeId);
                      const next = current.queue
                        .slice(index + 1)
                        .find(
                          item =>
                            project.assets[item.assetId]?.kind === 'video' &&
                            project.nodes.some(n => n.id === item.nodeId),
                        );
                      return next ? { ...next, queue: current.queue } : current;
                    });
                  }
                : undefined
            }
            asset={preview}
            node={previewNode}
            task={project.tasks.find(task => task.resultAssetIds.includes(preview.id))}
            onClose={viaEscape => {
              setPreviewId(undefined);
              if (viaEscape) setSelection([]);
            }}
            onDownload={assetId => void downloadAssets([assetId])}
            onRevealInFinder={assetId =>
              void window.studio.revealAssetInFinder({ projectId: project.id, assetId }).catch(notifyEditError)
            }
            downloading={mediaExporting}
          />
        )}
        <div className='corner-tools'>
          {!openEdit && (
            <QuickOpenEditShortcut
              edits={canvasEdits}
              projectId={project.id}
              onOpen={setOpenEdit}
              onCreate={createCenteredEdit}
            />
          )}
          <div
            className='undo-tools'
            role='group'
            aria-label={copy.canvasShortcuts}
            inert={canvasPicking.active || historyExpanded}
            style={{ visibility: canvasPicking.active ? 'hidden' : undefined }}
          >
            {!browserCanvas && (
              <>
                {browserActive ? (
                  <button
                    type='button'
                    className='icon-button browser-dock-settings'
                    aria-label={language?.locale === 'zh-CN' ? '浏览器设置与登录态' : 'Browser settings & logins'}
                    title={language?.locale === 'zh-CN' ? '浏览器设置与登录态' : 'Browser settings & logins'}
                    onClick={() => openSettings('browser')}
                  >
                    <Settings2 size={16} aria-hidden='true' />
                  </button>
                ) : (
                  <ExternalAgentEntry onOpen={() => openSettings('agent')} />
                )}
                <i className='corner-tools-divider' aria-hidden='true' />
                {/* LibTV-style launcher: the OpenKino mark, named while the panel is closed */}
                <button
                  type='button'
                  className='agent-launcher'
                  data-open={agentOpen || undefined}
                  aria-label={agentOpen ? copy.agentCollapseShortcut : copy.agentOpen}
                  title={agentOpen ? copy.agentCollapseShortcut : copy.agentOpen}
                  aria-expanded={agentOpen}
                  data-testid='agent-open'
                  onClick={() => setAgentOpen(!agentOpen)}
                >
                  <img src={openkinoMark} alt='' aria-hidden='true' />
                  {!agentOpen && <span>{copy.agentLauncher}</span>}
                </button>
              </>
            )}
          </div>
        </div>
      </main>
      <div
        className='agent-host'
        inert={canvasPicking.active || historyExpanded}
        style={{
          display: !homeOpen && agentOpen && !canvasPicking.active ? 'contents' : 'none',
        }}
      >
        <AgentPanel
          key={project.id}
          focusRequest={agentFocusRequest}
          warmWhileHidden={homeOpen || agentOpen || warmingRestore}
          visible={!homeOpen && agentOpen && !canvasPicking.active && !historyExpanded}
          entryRequest={agentEntry?.projectId === project.id ? agentEntry : undefined}
          creationRequest={agentCreationRequest?.projectId === project.id ? agentCreationRequest : undefined}
          onCreationPrepared={id => setAgentCreationRequest(current => (current?.id === id ? undefined : current))}
          homeModel={homeTaskModel}
          viewingName={viewingNode?.title}
          project={project}
          settings={settings}
          selection={viewingNode ? [viewingNode.id, ...selection.filter(id => id !== viewingNode.id)] : selection}
          onLocate={nodeId => {
            void locateNode(nodeId);
          }}
          onCollapse={() => setAgentOpen(false)}
          onPlatformSignIn={() => {
            setPlatformOpen(true);
          }}
          onRunningChange={setAgentRunning}
        />
      </div>
      {(notice || mediaImporting) && (
        <div role='status' className='toast'>
          <span className='toast-message'>{noticeText}</span>
          <IconButton label={copy.dismissNotice} onClick={() => setNotice(undefined)}>
            <X size={14} />
          </IconButton>
        </div>
      )}
      {subjectPicker?.projectId === project.id &&
        project.nodes.some(node => node.id === subjectPicker.targetNodeId) && (
          <SubjectPicker
            key={project.id + ':' + subjectPicker.targetNodeId}
            project={project}
            selection={selection}
            targetNodeId={subjectPicker.targetNodeId}
            point={{
              x: (project.nodes.find(node => node.id === subjectPicker.targetNodeId)?.x ?? 0) - 320,
              y: project.nodes.find(node => node.id === subjectPicker.targetNodeId)?.y ?? 0,
            }}
            onClose={() => setSubjectPicker(undefined)}
            onSelectCanvas={canvasPicking.pick}
            canvasPicking={canvasPicking.active}
            onApplied={next => {
              if (projectRef.current?.id !== next.id) return;
              receive(next);
              setSubjectPicker(undefined);
              notify({ id: 'catalog.subjectAttached' });
            }}
          />
        )}
      <Suspense fallback={null}>
        {settingsOpen && (
          <SettingsModal
            project={project}
            initial={settings}
            intent={settingsIntent}
            initialPage={settingsPage}
            onClose={() => {
              setSettingsOpen(false);
              setSettingsIntent(undefined);
              setSettingsPage(undefined);
            }}
            onOpenCredits={tab => {
              setSettingsOpen(false);
              setSettingsIntent(undefined);
              setSettingsPage(undefined);
              openCreditsCenter(tab ?? 'topup');
            }}
            onSaved={setSettings}
            notify={notify}
          />
        )}
        {cloudOpen && (
          <CloudPanel
            project={project}
            selectedNodeIds={selection}
            initialTab={cloudOpen}
            initialConfirm={cloudIntent}
            onClose={() => setCloudOpen(undefined)}
            onOpenProject={async id => {
              await switchProject(() => window.studio.selectProject(id));
              setCloudOpen(undefined);
            }}
            onLogin={() => {
              setPlatformOpen(true);
            }}
            onLocateNode={nodeId => {
              setCloudLocate(nodeId);
              setCloudOpen(undefined);
            }}
          />
        )}
        {creditsCenterTab && (
          <PlatformCreditsModal initialTab={creditsCenterTab} onClose={() => setCreditsCenterTab(undefined)} />
        )}
        {platformOpen && <PlatformPanel projectId={project.id} onClose={() => setPlatformOpen(false)} />}
        {templateDraft && templateDraft.projectId === project.id && (
          <TemplateEditor
            initial={templateDraft.template}
            projectId={project.id}
            assets={project.assets}
            onClose={() => setTemplateDraft(undefined)}
            onSave={async template => {
              if (projectRef.current?.id !== templateDraft.projectId) throw new Error('画布已切换，请重新选择模板内容');
              await window.studio.editLibrary({
                sourceProjectId: templateDraft.projectId,
                change: { kind: 'template', previous: null, next: template },
              });
              notify({ id: 'catalog.templateSaved' });
              setDrawer('templates');
            }}
          />
        )}
        {nameDialog && (
          <NameModal
            initial={nameDialog === 'rename' ? project.name : copy.untitledProject}
            title={nameDialog === 'new' ? copy.newProject : copy.renameProject}
            onClose={() => setNameDialog(undefined)}
            onSave={async name => {
              if (nameDialog === 'new') {
                try {
                  await switchProject(() => window.studio.newProject(name));
                } catch (e) {
                  notify(String(e));
                }
              } else await dispatch({ type: 'rename_project', name });
              setNameDialog(undefined);
            }}
          />
        )}
        {productionPlan?.projectId === project.id && (
          <ProductionPlanDialog
            key={project.id}
            project={project}
            selectedNodeIds={selection}
            initialNodeId={productionPlan.nodeId}
            dispatch={dispatch}
            onClose={() => setProductionPlan(undefined)}
            onLocate={id => {
              void locateNode(id);
            }}
            onOpenCut={id => {
              void flushProjectDrafts(project.id).then(saved => {
                if (saved && projectRef.current?.id === project.id) {
                  setProductionPlan(undefined);
                  setOpenEdit(id);
                }
              });
            }}
          />
        )}
        {edit && editNode?.assetId && (
          <ImageEditor
            key={project.id + editNode.id + editNode.assetId + edit.operation}
            project={project}
            node={editNode}
            operation={edit.operation}
            canvasElement={workspaceRef.current}
            onViewport={changeView}
            onCreated={ids => {
              const current = projectRef.current;
              if (
                current?.id === project.id &&
                current.nodes.some(item => item.id === editNode.id && item.assetId === editNode.assetId)
              ) {
                setSelection(ids);
                focus(ids, current);
              }
            }}
            onClose={() => {
              setEdit(undefined);
              requestAnimationFrame(() =>
                workspaceRef.current?.querySelector<HTMLElement>('.canvas')?.focus({ preventScroll: true }),
              );
            }}
            dispatch={dispatch}
            notify={notify}
          />
        )}
        {imageVersions?.projectId === project.id && project.nodes.some(n => n.id === imageVersions.nodeId) && (
          <Modal
            title={
              project.nodes.find(n => n.id === imageVersions.nodeId)!.kind === 'image'
                ? t('mediaVersions.imageTitle')
                : t('nodeAction.mediaVersions')
            }
            wide
            onClose={() => setImageVersions(undefined)}
          >
            <MediaVersions
              key={imageVersions.nodeId}
              project={project}
              node={project.nodes.find(n => n.id === imageVersions.nodeId)!}
              draft=''
              dispatch={dispatch}
              notify={notify}
              defaultOpen
            />
          </Modal>
        )}
        {localMedia &&
          localMedia.projectId === project.id &&
          project.nodes.some(n => n.id === localMedia.nodeId && n.assetId) && (
            <LocalMediaDialog
              project={project}
              nodeId={localMedia.nodeId}
              operation={localMedia.operation}
              onClose={() => setLocalMedia(undefined)}
              onSaved={notify}
            />
          )}
        {videoEditId && project.nodes.find(n => n.id === videoEditId)?.assetId && (
          <VideoEditor
            key={project.id + videoEditId + project.nodes.find(n => n.id === videoEditId)!.assetId}
            project={project}
            node={project.nodes.find(n => n.id === videoEditId)!}
            onClose={() => setVideoEditId(undefined)}
            dispatch={dispatch}
            notify={notify}
          />
        )}
        {audioEditId && project.nodes.find(n => n.id === audioEditId)?.assetId && (
          <AudioEditor
            key={project.id + audioEditId + project.nodes.find(n => n.id === audioEditId)!.assetId}
            project={project}
            node={project.nodes.find(n => n.id === audioEditId)!}
            onClose={() => setAudioEditId(undefined)}
            dispatch={dispatch}
            notify={notify}
          />
        )}
      </Suspense>
    </div>
  );
}

function NameModal({
  initial,
  title,
  onClose,
  onSave,
}: {
  initial: string;
  title: string;
  onClose: () => void;
  onSave: (value: string) => void;
}) {
  const copy = useDesktopCopy();
  const [value, setValue] = useState(initial);
  return (
    <Modal title={title} onClose={onClose}>
      <form
        className='form'
        onSubmit={e => {
          e.preventDefault();
          if (value.trim()) onSave(value.trim());
        }}
      >
        <input
          autoFocus
          aria-label={copy.projectName}
          value={value}
          maxLength={120}
          onChange={e => setValue(e.target.value)}
        />
        <button className='primary' disabled={!value.trim()}>
          {copy.done}
        </button>
      </form>
    </Modal>
  );
}
