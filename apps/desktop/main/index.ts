import type { HomeFilePreview } from '../../../packages/shared/ipc/types';
import { createElectronFilmHost } from './editor/film-host-electron';
import { resolvedFilmLibraryUrl } from './editor/film-host';
import { validFeedbackScreenshots, writeFeedbackBundle } from './app/feedback-bundle';
import { openkinoCloud } from '../../../packages/shared/ipc/openkino-cloud';
import { resolveDefaultAgentSelection } from '../../../packages/shared/ipc/agent-source-options';
import { hostMessage, setHostLocale } from './app/host-message';
import {
  canvasHtmlScheme,
  createCanvasHtmlCards,
  measureCanvasHtmlCard,
  saveCanvasWebpageImage,
} from './canvas/canvas-html';
import { appViewMenuRoles } from './app/app-menu-roles';
import { startAppUpdates, type AppUpdates } from './app/app-update-runtime';
import {
  CanvasEditPreparations,
  CanvasEditPreparationError,
  assertCanvasEditPrepared,
} from './canvas/canvas-edit-preparation';
import { withoutGltfCompanions } from './canvas/model-assets';
import { configureAppFonts, appFonts, runFontCommand } from './media/app-fonts';
import { DesktopPower } from './app/desktop-power';
import { fontCommandSchema } from '../../../packages/shared/ipc/font-command';
import { installedMagpieIcon } from './app/magpie-icon';
import { homeFileImporter } from './app/home-file-import';
import {
  app,
  BrowserWindow,
  Menu,
  Notification,
  clipboard,
  dialog,
  ipcMain,
  nativeImage,
  nativeTheme,
  net,
  ClipboardItem,
  protocol,
  safeStorage,
  screen,
  session as electronSession,
  webContents,
  shell,
} from 'electron';
import path from 'node:path';
import { bundledSkillFiles, syncSkills, userSkillRoots } from './agent/skill-install';
import { writeControlFile } from './agent/control-file';
import {
  installExternalAgentLauncher,
  externalAgentInstructions,
  connectLocalAgents,
  checkLocalAgents,
  pruneLocalAgents,
} from './agent/external-agent-setup';
import { executeLauncher } from './app/script-launcher';
import {
  externalAgentClients,
  isEventWaiterBinding,
  type ExternalAgentClient,
  type ExternalAgentStatus,
} from '../../../packages/shared/ipc/external-agent';
import {
  checkGenerationPreflight,
  generationNotSubmittedError,
  generationNeedsNativeConfirmation,
  videoGenerationCancelledError,
} from '../../../packages/shared/models/generation-submission';
import { promises as fs, mkdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { desktopDistribution, desktopDataRoot, windowAppName } from './platform/desktop-distribution';
import { appBuildInfo } from './app/app-build-info';
import { DesktopRegistry } from './app/desktops';
import { desktopLabel, type DesktopSnapshot } from '../../../packages/shared/ipc/desktops';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { placeMediaGroup } from '../../../packages/shared/media/media-placement';
import sharp from 'sharp';
import { doodleAlignInputSchema } from '../../../packages/shared/media/image-doodle';
import { desktopEnhanceCommitSchema, desktopEnhanceStatusSchema } from '../../../packages/shared/media/image-upscale';
import { ImageAnnotationSaves } from './canvas/image-annotation-saves';
import {
  annotationSaveSourceSchema,
  annotationSaveCommitSchema,
  annotationSaveStatusSchema,
} from '../../../packages/shared/media/image-annotation-save';
import { AsyncLocalStorage } from 'node:async_hooks';
import { deleteProjectFromUI, projectDeletionBlocker } from './canvas/project-deletion';
import { showProjectDeletionConfirmation } from './canvas/project-deletion-dialog';
import { WindowDragController } from './app/window-drag';
import { attachWindowBounds, initialWindowBounds } from './app/window-bounds';
import { CanvasAgentTools, type CanvasInsertionHint } from './agent/canvas-agent-tools';
import { ChatStore as PersistentAgentChatStore } from './agent/chat-store';
import { ChatWindows } from './agent/chat-windows';
import { ProjectTurn, routeTurnTools } from './agent/project-turn';
import { ProjectActivityCenter } from './agent/project-activity';
import { AgentIpcHub, createAgentChatService } from './agent/ipc-hub';
import { TurnWebhookSettings, createTurnWebhookNotifier } from './agent/turn-webhook';
import { ExternalApprovalSettings } from './agent/external-approvals';
import { AgentReplyForms } from './agent/reply-forms';
import { replyFormExtensions } from '../../../packages/shared/ipc/agent-reply-form';
import { mediaPickerExtensions } from '../../../packages/shared/media/media-picker';
import { signInClaude } from './agent/claude-sign-in';
import { signInCodex } from './agent/codex-sign-in';
import { embeddedAgentNetworkEnvironment } from './agent/agent-network';
import { configureCliNetworkEnvironment } from './app/discover-executable';
import { signInAntigravity } from './agent/antigravity-sign-in';
import { AcpRuntime } from './agent/acp-runtime';
import { buildTurnContext } from './agent/turn-context';
import type { AgentRuntime } from './agent/runtime';
import type { AgentSource } from '../../../packages/shared/ipc/agent-chat-contract';
import { CanvasQueryError, parseCanvasQuery } from '../../../packages/shared/domain/canvas-query';
import {
  deriveProjectNameFromFile,
  deriveProjectNameFromPrompt,
} from '../../../packages/shared/domain/project-auto-name';
import { isPairedClient } from './agent/paired-clients';
import { createDesktopControl } from './agent/desktop-control';
import { ToolRecoveryError } from '../../../packages/shared/ipc/agent-tool-errors';
import { createCanvasLocalView } from './canvas/canvas-local-view';
import { installIpcMirror } from './app/ipc-mirror';
import {
  askWebDialog,
  attachWebSession,
  desktopBrowserChannel,
  projectViews,
  unpackWebZip,
  webSavePath,
} from './canvas/canvas-web-session';
import { showVideoApproval } from './generation/video-approval';
import { externalEditApprovalOptions, ExternalEditApprovals } from './agent/external-edit-approval';
import { AgentResultAuthority } from './agent/agent-result-authority';
import { mcpRequester, startLocalMcpBridge } from './agent/canvas-agent-mcp';
import { createChatConfirmations } from './agent/chat-confirmations';
import { createConnectorService, type ConnectorService } from './agent/connectors';
import { createCloudConnectorService, type CloudConnectorService } from './platform/cloud-connectors';
import type { ConnectorToolsHost } from './agent/connector-agent-tools';
import {
  CONNECTORS,
  cloudConnectorIds,
  isCloudConnectorId,
  unifiedConnectorIds,
} from '../../../packages/shared/ipc/connectors';
import { CANVAS_TEXT_MAX_BYTES } from '../../../packages/shared/domain/canvas-text-limit';
import { videoPaymentApproval, type PaymentApproval } from '../../../packages/shared/ipc/payment-approval';
import type { CanvasVideoPlan } from '../../../packages/shared/domain/canvas-generation-plan';
import { defaultCanvasGrant, type CanvasAgentGrant } from '../../../packages/shared/domain/canvas-agent';
import { localTextStatus } from './generation/local-text';
import { safeUserCommand, verifyTextGeneration, verifyTextSelection } from './app/renderer-commands';
import { assertMockProviderAvailable } from '../../../packages/shared/models/mock-provider';
import type { CanvasToolSession } from '../../../packages/shared/domain/canvas-tool-runtime';
import { assertCanvasAddToGroupCommand, assertCanvasUnstackCommand } from './canvas/canvas-node-lifecycle';
import { CanvasViewBridge } from './canvas/canvas-view-bridge';
import brand from '../../../packages/shared/brand.json';
import {
  parseCanvasLink,
  parseSkillLink,
  canvasLinkScheme,
  setCanvasLinkScheme,
  hasCanvasLinkScheme,
} from '../../../packages/shared/domain/canvas-link';
import { createSkillDraftInbox } from './agent/skill-draft-inbox';
import { isPlatformReturnLink } from '../../../packages/shared/ipc/platform-return-link';
import { CanvasLinkQueue } from './canvas/canvas-link-queue';
import { configuredGeneration } from '../../../packages/shared/models/generation-ui';
import { openDesktopLanguage } from './app/desktop-language';
import { NativeIndexError } from './media/native-vision-index';
import {
  DESKTOP_LANGUAGE_CHANGED,
  desktopLanguageCommand,
  type DesktopLocale,
} from '../../../packages/shared/ipc/desktop-language';
import { desktopCopy } from '../../../packages/shared/i18n/desktop-copy';
import { desktopMessage } from '../../../packages/shared/i18n/desktop-i18n';
import { ProjectStore } from './canvas/storage';
import { headlessIdleDeadline } from './app/headless-idle';
import { AnnotationImportOperations } from './generation/annotation-import-operations';
import {
  nativeIndexRequestSchema,
  similarImagesRequestSchema,
  type NativeIndexResult,
} from '../../../packages/shared/media/native-vision';
import { AnnotationAnalysisExecutor } from './generation/annotation-analysis-executor';
import { createClaudeAnnotationProvider } from './generation/annotation-claude-provider';
import { installPortableProject } from './canvas/portable-project';
import { ProjectTransfer } from './canvas/project-transfer';
import { CanvasMediaService } from './canvas/canvas-media-service';
import { configureYtDlpResource, downloadUrlMedia } from './media/yt-dlp-downloader';
import { AgentUsageService } from './agent/agent-usage';
import { codexVersion, resolveCodexExecutable } from './agent/codex-executable';
import { resolveClaudeExecutable } from './agent/claude-launch';
import { configureAntigravityResource, resolveAntigravityExecutable } from './agent/antigravity-executable';
import { ExportDirectories } from './app/export-directories';
import { canvasNodeVersion, canvasNodeAncestors } from './canvas/canvas-node-version';
import { localAsrModels } from './media/local-asr-model';
import { RuntimeResources } from './app/runtime-resources';
import { configureImageUpscaleResources } from './media/image-upscale';
import { CanvasTranscriptions } from './canvas/canvas-transcription';
import { desktopLocalMediaSchema } from '../../../packages/shared/media/local-media';
import { localVTAvailability } from './media/local-vt-video';
import {
  createAnnotationAnalysisHost,
  startAnnotationAnalysisWithApproval,
} from './generation/annotation-analysis-host';
import { localNodeRuntime } from './app/local-node-runtime';
import {
  bundledMediaBinDirectories,
  importAsset,
  cleanupIncompleteAssetImports,
  inspectPendingAssetPublications,
  describePendingAsset,
  discardPublishedAsset,
  mediaResponse,
  mediaKindOf,
  probe,
  editImageAsset,
  captureVideoFrame,
  runMedia,
  h264EncoderArgs,
} from './media/media';
import { SettingsStore, GenerationService } from './generation/providers';
import { NonVideoAuthorization } from './generation/generation-authorization';
import {
  NON_VIDEO_AUTHORIZATION_TITLE,
  NON_VIDEO_AUTHORIZATION_DETAIL,
} from '../../../packages/shared/models/generation-authorization';
import { approveVideoGeneration } from './generation/video-generation-approval';
import { LocalCipher } from './app/local-cipher';
import { PlatformService } from './platform/platform';
import {
  PLATFORM_DOCS_URL_EN,
  PLATFORM_DOCS_URL_ZH,
  PLATFORM_PRICING_URL,
  platformCommandSchema,
} from '../../../packages/shared/ipc/platform';
import { GenerationNotifications } from './generation/generation-notifications';
import { assertPromptProviderSupport } from '../../../packages/shared/media/prompt-document';
import { createRuntimeInfo } from './app/runtime-info';
import { DesktopTelemetry } from './app/telemetry';
import { clearTempCacheDirs, readStorageSummary, runDesktopDiagnostics } from './app/desktop-diagnostics';
import { FilmEditorView } from './editor/film-editor-view';
import { createAppBrowser, failClosedDialogOptions, type AppBrowser } from './agent/app-browser';
import { createAppBrowserAgent, type AppBrowserAgent } from './agent/app-browser-agent';
import { driverOf as appBrowserDriverOf } from './agent/app-browser-drive';
import {
  clearSessionCookiesForSite,
  parseCookieFile,
  readSessionCookies,
  setSessionCookies,
} from './agent/app-browser-cookies';
import { ownLoopbackOrigins } from './app/own-loopback';
import { appBrowserRequestSchema } from '../../../packages/shared/ipc/app-browser';
import { screenToWorld } from '../../../packages/shared/domain/geometry';
import {
  cookieMatchesTargetSite,
  detectBrowserImportSources,
  normalizeCookieImportTargetUrl,
} from './agent/browser-cookie-import';
import type { EmbeddedBrowserCredentials } from './agent/agent-browser';
import { recoverPublishedExports } from './editor/timeline-export';
import { recoverTimelineCommits } from './editor/timeline-commit';
import { EditNodes } from './editor/edit-nodes';
import type { VideoEditorToolHost } from './editor/video-editor-tool';
import { isEditNode } from '../../../packages/shared/domain/edit-node';
import { mediaVersionIds } from '../../../packages/shared/media/media-versions';
import { classifyCanvasImportPaths, importCanvasFiles, importFilesSchema } from './canvas/canvas-import-files';
import {
  canvasNodesClipboardType,
  readClipboardResource,
  stageClipboardFiles,
  writeClipboardResource,
} from './app/clipboard-resources';
import { videoEditorRequestSchema } from '../../../packages/shared/ipc/video-editor';
import { transcribeForEditor } from './editor/video-editor-asr';
import { trimVideoAsset, extractVideoAudio } from './editor/video-edit';
import { trimAudioAsset } from './editor/audio-edit';
import { persistVisibleFrame } from './canvas/visible-frame';
import {
  CLOSE_CANCELLED_BY_USER,
  CloseCoordinator,
  closeError,
  createCloseErrorReporter,
} from './app/close-coordinator';
import { NativeOperations } from './app/native-operations';
import { LibraryService } from './canvas/library';
import { HistoryService } from './canvas/history';
import { DesktopDownloads, historyDownloadResult, publicDownload } from './app/downloads';
import type { HistorySelection } from '../../../packages/shared/domain/history';
import { HISTORY_PAGE_LIMIT } from '../../../packages/shared/domain/history';
import { ShotWorkflow } from './canvas/shot-workflow';
import { VideoPosterService, videoPosterResponse } from './media/video-posters';
import { VideoPlaybackRenditions } from './media/video-playback';
import { CanvasImagePreviews } from './canvas/canvas-image-previews';
import { ClaudeConnectionStore } from './agent/claude-connection';
import { applyCommand, createNode } from '../../../packages/shared/domain/domain';
import { createGenerationCopy } from '../../../packages/shared/models/generate-new-node';
import { activeTasksForMediaNode } from '../../../packages/shared/domain/slot-tasks';
import { activePaidTaskCount, activePaidTaskNotice } from '../../../packages/shared/domain/active-paid-tasks';
import { localCliMediaStatus } from './media/local-cli-media';
import { generationFingerprint } from '../../../packages/shared/models/generation-ui';
import { copyImageToClipboard } from './canvas/copy-image';
import { CloudSync } from './platform/cloud-sync';
import { CloudAutoSync } from './platform/cloud-auto-sync';
import { ShareService } from './canvas/canvas-share';
import { CloudCommands } from './platform/cloud-commands';
import type {
  TextDraftRequest,
  BrowserBatchImportInput,
  BrowserImportInput,
  BrowserImportScanInput,
  Command,
  MediaAsset,
  Project,
} from '../../../packages/shared/ipc/types';
import { platformFeatures } from '../../../packages/shared/ipc/platform-features';

// The launching terminal or harness may close stdout/stderr while the app keeps running; a log line must not
// become an uncaught main-process exception (a modal alert that blocks the main thread).
for (const stream of [process.stdout, process.stderr])
  stream.on('error', (error: NodeJS.ErrnoException) => {
    if (error.code !== 'EPIPE') throw error;
  });
const appMetadata = JSON.parse(readFileSync(path.join(app.getAppPath(), 'package.json'), 'utf8'));
if (!app.isPackaged) process.chdir(app.getAppPath());
const distribution = desktopDistribution(appMetadata);
// Only the released app owns the plain openkino / openkino-NN MCP names; acceptance and staging packages keep the build flag.
const publicOpenkinoRelease = distribution.openkino && distribution.registerProtocolClient;
const titleAppName = windowAppName(distribution.appName, process.execPath, app.isPackaged);
app.setName(distribution.credentialIdentity);
// Keep native OS chrome (Windows 11 DWM titlebar, context menus, dialogs) aligned with OpenKino's dark UI.
nativeTheme.themeSource = 'dark';
if (process.platform === 'win32') app.setAppUserModelId('app.openkino.desktop');
setCanvasLinkScheme(distribution.linkScheme);
const runtimeInfo = createRuntimeInfo({
  appVersion: app.getVersion(),
  isPackaged: app.isPackaged,
  usesCustomDataDirectory: distribution.independent || Boolean(process.env.STUDIO_DATA_DIR),
  usesDevServer: Boolean(process.env.VITE_DEV_SERVER_URL),
  startedAt: new Date().toISOString(),
});
const dataRoot = desktopDataRoot(
  distribution,
  app.getPath('appData'),
  process.env.STUDIO_DATA_DIR || appMetadata.canvasStudioAcceptanceDataDirectory,
);
// The film editor's Studio: started on first use by the edit tools or the editor view.
const filmHost = createElectronFilmHost(dataRoot);
const runtimeResources = new RuntimeResources({
  dataRoot,
  fetch: (input, init) => net.fetch(input instanceof URL ? input.href : input, init),
});
// Prefer the user's CLI; the panel offers the optional download only when both installations are absent.
const codexExecutable = () => resolveCodexExecutable(runtimeResources);
const claudeExecutable = () => resolveClaudeExecutable(runtimeResources);
configureAntigravityResource(runtimeResources, dataRoot);
configureYtDlpResource(signal => runtimeResources.ensure('ytdlp', signal));
process.env.OPENKINO_NATIVE_FONT_HOME = path.join(dataRoot, 'pop-storage', 'font-home');
/** The node a window has open over its canvas (preview, text document or edit), or undefined when its canvas is not mounted on that project. */
let viewedCanvasNode: ((owner: BrowserWindow, projectId: string) => Promise<string | undefined>) | undefined;
// UI acceptance uses an isolated data root and never steals the user's window.
const hiddenAcceptance =
  !app.isPackaged && Boolean(process.env.STUDIO_DATA_DIR) && process.env.STUDIO_HIDDEN_ACCEPTANCE === '1';
const headlessStartup = process.argv.includes('--headless');
mkdirSync(path.join(dataRoot, 'electron'), { recursive: true });
app.setPath('userData', path.join(dataRoot, 'electron'));
const ownsInstance = app.requestSingleInstanceLock();
if (!ownsInstance) app.quit();
protocol.registerSchemesAsPrivileged([
  { scheme: canvasHtmlScheme, privileges: { secure: true, standard: true, stream: true } },
  {
    scheme: 'studio-media',
    privileges: {
      secure: true,
      standard: true,
      supportFetchAPI: true,
      stream: true,
      corsEnabled: true,
    },
  },
]);
let webpageCards: ReturnType<typeof createCanvasHtmlCards> | undefined;
let primaryWindow: BrowserWindow | undefined;
let openCanvasLink: ((value: string, signal?: AbortSignal, owner?: BrowserWindow) => Promise<number>) | undefined;
let canvasLinksReady = false;
const skillDraftInbox = createSkillDraftInbox();
// Startup notices can precede the settings read; after it, use the live language service.
let locale: () => DesktopLocale = () => 'en';
setHostLocale(() => locale());

function showUnknownSkill() {
  void app.whenReady().then(() => {
    const currentLocale = locale();
    return dialog.showMessageBox({
      type: 'info',
      title: desktopMessage(currentLocale, 'native.skillUnavailable.title'),
      message: desktopMessage(currentLocale, 'native.skillUnavailable.message'),
      buttons: [desktopMessage(currentLocale, 'native.gotIt')],
    });
  });
}

// argv precedes any open-url events. Seed once so startup replay cannot replace
// a newer click or reinsert a draft already consumed by the renderer.
for (const value of ownsInstance ? process.argv : []) {
  const skill = parseSkillLink(value);
  if (skill && skillDraftInbox.offer(skill.skillId) === 'unknown') showUnknownSkill();
}
const pendingCanvasLinks: string[] = [];
let focusPlatformReturn: (() => void) | undefined;
let pendingPlatformReturn = false;
const canvasLinkQueue = new CanvasLinkQueue((value, signal) => openCanvasLink!(value, signal));

function receiveCanvasLink(value: string) {
  if (brand.protocolScheme === 'openkino' && isPlatformReturnLink(value)) {
    if (!canvasLinksReady) pendingPlatformReturn = true;
    else focusPlatformReturn?.();
    return;
  }
  const skill = parseSkillLink(value);
  if (skill) {
    if (skillDraftInbox.offer(skill.skillId) === 'unknown') {
      showUnknownSkill();
      return;
    }
    const win = getWindow();
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.show();
      win.moveTop();
      if (process.platform === 'darwin') app.focus({ steal: true });
      win.focus();
      if (canvasLinksReady) win.webContents.send('studio:skill-draft');
    }
    return;
  }
  if (!hasCanvasLinkScheme(value)) return;
  if (!canvasLinksReady) {
    pendingCanvasLinks.splice(0, pendingCanvasLinks.length, value);
    return;
  }
  void canvasLinkQueue.interactive(value).catch(error => {
    dialog.showErrorBox(
      desktopMessage(locale(), 'native.canvasLinkFailed'),
      error instanceof Error ? error.message : String(error),
    );
  });
}

const pendingProjectFiles: string[] = [];

function receiveProjectFile(file: string) {
  if (!file.toLowerCase().endsWith('.canvas.json')) return;
  if (!canvasLinksReady) {
    pendingProjectFiles.push(file);
    return;
  }
  void showStudioWindow()
    .then(win => switchMainProject(win, validate => installPortableProject(file, store, { validate })))
    .catch(error => {
      if (hiddenAcceptance) console.error(error);
      else dialog.showErrorBox(distribution.appName, String(error));
    });
}

app.on('open-file', (event, file) => {
  event.preventDefault();
  receiveProjectFile(file);
});
app.on('open-url', (event, value) => {
  event.preventDefault();
  receiveCanvasLink(value);
});
const windowContext = new AsyncLocalStorage<BrowserWindow>();
// Ephemeral selection metadata, never a grant. Scoped to the live project window.
const directorContexts = new Map<
  number,
  {
    projectId: string;
    context: Pick<import('../../../packages/shared/domain/canvas-agent').CanvasAgentContext, 'selectedNodeIds'>;
  }
>();
installIpcMirror();
const windows = new Map<BrowserWindow, { currentId: string; desktopId: string }>();

function registerProjectWindow(win: BrowserWindow, currentId: string, desktopId: string) {
  const selection = { currentId, desktopId };
  windows.set(win, selection);
  win.once('closed', store.runtimes.attachWindow(selection));
}

/** Hidden stand-ins for browser tabs of the canvas (see canvas-web-session.ts); never shown, never the "last window". */
const webShadows = new Set<BrowserWindow>();
/** Edit node a desktop window has open or was asked to open, by desktop and project; a browser tab of that canvas reads it on load. */
const editIntent = new Map<string, string>();
const editIntentKey = (selection: { desktopId: string; currentId: string }) =>
  `${selection.desktopId}|${selection.currentId}`;
/** Where a canvas tab's "save as" writes before the tab downloads the file (outside the data root). */
const webDownloadDirectory = path.join(app.getPath('temp'), 'OpenKino web downloads');
const webUploadOwners = new WeakMap<BrowserWindow, (path: string) => boolean>();
const desktopWindows = () => [...windows].filter(([win]) => !webShadows.has(win) && !win.isDestroyed());
const openingProjects = new Map<string, number>();
const desktops = new DesktopRegistry(dataRoot);

function desktopSnapshot(target: BrowserWindow, projects = store.desktopSummaries()): DesktopSnapshot {
  const bindings = externalControl?.snapshot().bindings ?? [];
  return {
    currentId: windows.get(target)?.desktopId ?? '',
    desktops: desktops
      .all()
      .map(desktop => {
        const live = desktopWindows().find(([, selection]) => selection.desktopId === desktop.id);
        const projectId = live?.[1].currentId ?? desktop.projectId;
        const project = projects.find(project => project.id === projectId);
        return {
          ...desktop,
          projectId,
          projectName: project?.name ?? '项目不可用',
          windowId: live?.[0].id,
          agentCount: bindings.filter(
            binding =>
              binding.windowId === live?.[0].id && binding.projectId === projectId && !isEventWaiterBinding(binding),
          ).length,
          taskCount: project?.taskCount ?? 0,
        };
      })
      .filter(desktop => desktop.windowId !== undefined),
  };
}

const externalEditApprovals = new ExternalEditApprovals(() => queueMicrotask(publishDesktops));

function publishDesktops() {
  const projects = store.desktopSummaries();
  // Snapshot prunes invalid bindings and retains their existing recovery reasons.
  // Navigation/window lifetime events already publish here; no connection polling.
  const connections = externalControl?.snapshot().bindings ?? [];
  for (const [target, selection] of windows)
    if (!target.isDestroyed()) {
      const _desktop = desktops.get(selection.desktopId);
      const project = projects.find(project => project.id === selection.currentId);
      if (!webShadows.has(target))
        target.setTitle(`${project?.name ?? desktopMessage(locale(), 'native.canvasWindow')} — ${titleAppName}`);
      target.webContents.send('studio:desktops', desktopSnapshot(target, projects));
      target.webContents.send('studio:external-agent-connections', {
        state: externalStatus.state,
        bindings: connections,
        currentWindowId: target.id,
        pendingApprovals: externalEditApprovals.snapshot(),
      });
    }
}

// Generation confirmations block submission; surface the sheet when the
// window is minimized or behind other apps so it is not silently waiting.
function confirmGeneration(options: Electron.MessageBoxOptions) {
  const win = getWindow();
  if (!webShadows.has(win)) {
    if (win.isMinimized()) win.restore();
    if (!win.isFocused()) app.dock?.bounce('informational');
  }
  return nativeOperations.confirm(() => showWindowMessageBox(win, options));
}

/** With no OpenKino window to show, ask in the Agent client's own UI (MCP elicitation), or in its chat via desktop_confirm. */
const chatConfirmations = createChatConfirmations();

/** What an external Agent gets when it connects: the whole document grew linearly into its
 * context (1.9 MB at 5000 nodes, 11-13 stress); nodes are read by canvas_get_context/canvas_query. */
function projectSummary(project: Project) {
  const nodeKinds: Record<string, number> = {};
  for (const node of project.nodes) nodeKinds[node.kind] = (nodeKinds[node.kind] ?? 0) + 1;
  return {
    id: project.id,
    name: project.name,
    revision: project.revision,
    updatedAt: project.updatedAt,
    nodeCount: project.nodes.length,
    nodeKinds,
    edgeCount: project.edges.length,
    read: 'canvas_get_context (paged nodes, models) or canvas_query',
  };
}

async function confirmInClient(message: string, detail: string, label: string, signal: AbortSignal): Promise<boolean> {
  return chatConfirmations.confirmInClient(message, detail, label, signal, mcpRequester.getStore()?.elicit);
}

/** Paid requests are summarized without per-attempt ids (a video plan's planId is new on every
 * submit), so the retry after desktop_confirm matches the approved code. */
function confirmPaymentInClient(input: PaymentApproval | CanvasVideoPlan, signal: AbortSignal) {
  const card = 'items' in input ? input : videoPaymentApproval(input);
  const lines = card.items.map(
    item =>
      `${item.title} · ${item.model} · ${item.parameters}${item.credits === undefined ? '' : ` · ${item.credits} 积分`}`,
  );
  const total = card.totalCredits === undefined ? '' : `\n合计 ${card.totalCredits} 积分`;
  return confirmInClient(
    card.heading,
    `${lines.join('\n')}${total}${card.unpricedCount ? `\n另有 ${card.unpricedCount} 项由供应商计费` : ''}`,
    '确认付费生成',
    signal,
  );
}

/** A canvas tool's approval request as the Agent panel's permission card. */
const panelPermission = (request: {
  title: string;
  description?: string;
  detail?: string;
  paid?: { credits?: number };
}) => ({
  toolName: '',
  title: request.title,
  ...(request.description ? { description: request.description } : { target: request.detail }),
  // Marks a card that spends credits, so outside Agents never answer it as a free permission.
  ...(request.paid ? { paid: request.paid } : {}),
});

/** The chat each window's Agent panel visibly shows now (agent:shown / agent:hidden, page reload or crash, window close). */
const chatWindows = new ChatWindows<BrowserWindow>();
/** Where a notice about a chat takes the user: a window showing it, otherwise a window on its project, where the chat list holds it. */
const chatWindow = (chatId: string, projectId: string) =>
  chatWindows.showing(chatId)[0] ??
  [...windows.keys()].find(win => !win.isDestroyed() && windows.get(win)!.currentId === projectId);

/** Brings a window forward, as clicking one of the app's notifications does; it may have closed since the notice. */
function revealWindow(win: BrowserWindow | undefined) {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  app.focus({ steal: true });
}

function getWindow(): BrowserWindow {
  return (windowContext.getStore() ?? BrowserWindow.getFocusedWindow() ?? primaryWindow)!;
}

const HOME_TEXT_PREVIEW = /\.(txt|md|markdown|json|csv|tsv|srt|vtt|ass|log|ya?ml|xml|html?|js|ts|py)$/i;
let store: ProjectStore;
let agentChatStore: PersistentAgentChatStore;
let agentIpcHub: AgentIpcHub;
let agentChatService: ReturnType<typeof createAgentChatService>;
let connectors: ConnectorService;
let cloudConnectors: CloudConnectorService | undefined;
// QuickLook thumbnails for Agent reference chips (images and video posters), keyed by file.
const referenceThumbnails = new Map<string, Promise<string | undefined>>();

function referenceThumbnail(assetPath: string): Promise<string | undefined> {
  const resolved = path.resolve(assetPath);
  const rel = path.relative(path.resolve(store.assetDirectory), resolved);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return Promise.resolve(undefined);
  let pending = referenceThumbnails.get(resolved);
  if (!pending) {
    if (referenceThumbnails.size > 500) referenceThumbnails.clear();
    pending = nativeImage
      .createThumbnailFromPath(resolved, { width: 480, height: 480 })
      .then(image => (image.isEmpty() ? undefined : `data:image/jpeg;base64,${image.toJPEG(72).toString('base64')}`))
      .catch(() => undefined);
    referenceThumbnails.set(resolved, pending);
  }
  return pending;
}

let jobs: GenerationService;
let videoPosters: VideoPosterService | undefined;
let quitting = false;
const externalControlLifetime = new AbortController();
let externalControl: ReturnType<typeof createDesktopControl> | undefined;
let externalStatus: Omit<ExternalAgentStatus, 'bindings'> = {
  state: 'disabled',
  detail: '本次启动已禁用外部 Agent 连接。',
};
const externalGrants = new Map<string, CanvasAgentGrant>();
const externalGrantUsers = new Map<string, number>();
const externalBindings = new Map<string, Set<() => boolean>>();
const agentResultAuthority = new AgentResultAuthority();
let closeCoordinator: CloseCoordinator | undefined;
const closeRequests = new Map<BrowserWindow, { id: string; resolve: (saved: boolean) => void }>();

function prepareWindow(target: BrowserWindow): Promise<boolean> {
  // A gone renderer can never answer prepare-close; its unsaved state is already lost.
  if (target.isDestroyed() || target.webContents.isCrashed()) return Promise.resolve(true);
  return new Promise(resolve => {
    closeRequests.get(target)?.resolve(false);
    const id = randomUUID();
    closeRequests.set(target, { id, resolve });
    target.webContents.send('studio:prepare-close', id);
  });
}

let closeInProgress = false;
// The close flow's last step: a plain quit, or Squirrel's quitAndInstall for restart-to-update.
let finishQuit = () => app.quit();
let updateQuitCancelled: ((reason: string) => void) | undefined;
// Set once Squirrel's quitAndInstall owns shutdown; window-all-closed must not race it with app.quit.
let installingUpdate = false;
let appUpdates: AppUpdates;

function quitForUpdate(install: () => void, cancelled: (reason: string) => void): void {
  if (closeInProgress) throw new Error('OpenKino 正在退出，请等退出完成或取消后再重启更新。');
  if (refuseCloseDuringFileSelection())
    throw new Error(
      nativeOperations.choosingFile
        ? '请先完成或取消文件选择，再重启更新。'
        : '请先完成或取消当前操作确认，再重启更新。',
    );
  finishQuit = () => {
    installingUpdate = true;
    install();
  };
  updateQuitCancelled = cancelled;
  requestClose();
}

async function checkForUpdatesFromMenu(): Promise<void> {
  const { currentVersion, state } = await appUpdates.check();
  const currentLocale = locale();
  if (state.kind === 'ready') {
    const { response } = await dialog.showMessageBox({
      type: 'info',
      message: desktopMessage(currentLocale, 'native.update.ready', { version: state.version }),
      detail: desktopMessage(currentLocale, 'native.update.restartDetail'),
      buttons: [desktopMessage(currentLocale, 'native.later'), desktopMessage(currentLocale, 'native.update.restart')],
      defaultId: 1,
      cancelId: 0,
      noLink: true,
    });
    if (response === 1) appUpdates.install();
    return;
  }
  if (state.kind === 'available') {
    const zh = currentLocale === 'zh-CN';
    const { response } = await dialog.showMessageBox({
      type: 'info',
      message: zh ? `新版本 v${state.version} 已发布` : `OpenKino ${state.version} is available`,
      detail: zh
        ? `当前版本 ${currentVersion}。点击「下载新版」前往浏览器下载最新版本。`
        : `Current version: ${currentVersion}. Click Download to open the latest installer in your browser.`,
      buttons: [desktopMessage(currentLocale, 'native.later'), zh ? '下载新版' : 'Download'],
      defaultId: 1,
      cancelId: 0,
      noLink: true,
    });
    if (response === 1) appUpdates.install();
    return;
  }
  const detail =
    state.kind === 'up-to-date'
      ? desktopMessage(currentLocale, 'native.update.upToDate', { version: currentVersion })
      : state.kind === 'downloading'
        ? desktopMessage(currentLocale, 'native.update.downloading', { version: state.version, percent: state.percent })
        : state.kind === 'staging'
          ? desktopMessage(currentLocale, 'native.update.staging', { version: state.version })
          : state.kind === 'installing'
            ? desktopMessage(currentLocale, 'native.update.installing', { version: state.version })
            : state.kind === 'error'
              ? desktopMessage(currentLocale, 'native.update.failed', { error: state.message })
              : state.kind === 'disabled'
                ? desktopMessage(
                    currentLocale,
                    state.reason === 'unpackaged' ? 'native.update.unpackaged' : 'native.update.noChannel',
                  )
                : desktopMessage(currentLocale, 'native.update.current', { version: currentVersion });
  await dialog.showMessageBox({
    type: state.kind === 'error' ? 'warning' : 'info',
    message: desktopMessage(currentLocale, 'native.update.check'),
    detail,
    buttons: [desktopMessage(currentLocale, 'native.ok')],
    noLink: true,
  });
}

let closeAfterRecovery: Promise<void> | undefined;
const nativeOperations = new NativeOperations();
const pendingGenerations = new Set<string>();
const pendingSlotGenerations = new Set<string>();
const windowDrag = new WindowDragController();
const windowBounds = new WeakMap<BrowserWindow, ReturnType<typeof attachWindowBounds>>();

function asset(id: string, project = store.current): MediaAsset {
  const result = project.assets[id];
  if (!result) throw new Error('媒体不存在');
  return result;
}

function requireProject(projectId?: string): void {
  if (projectId !== undefined && projectId !== store.currentId) throw new Error('画布已切换；旧请求未应用到其他项目。');
}

async function addAssets(assets: MediaAsset[], projectId: string): Promise<MediaAsset[]> {
  if (assets.length) {
    try {
      await store.update(projectId, p =>
        applyCommand(p, {
          type: 'batch',
          commands: assets.map(a => ({ type: 'add_asset', asset: a })),
        }),
      );
    } catch (error) {
      await throwAfterCleaningUnrecorded(assets, projectId, error);
    }
  }
  return assets;
}

async function throwAfterCleaningUnrecorded(assets: MediaAsset[], projectId: string, error: unknown): Promise<never> {
  // An onChange callback can throw after the project commit. Keep any file
  // already referenced by that project, even though the caller saw failure.
  let recorded: Project['assets'];
  try {
    recorded = store.get(projectId).assets;
  } catch {
    throw new AggregateError([error], '操作失败，无法确认项目记录；已保留复制的素材以避免误删');
  }
  const cleanup = await Promise.allSettled(
    assets.filter(asset => !recorded[asset.id]).map(asset => discardPublishedAsset(store.assetDirectory, asset.path)),
  );
  const failures = cleanup.filter(result => result.status === 'rejected');
  if (failures.length)
    throw new AggregateError(
      [error, ...failures.map(result => result.reason)],
      '操作失败，部分未登记素材未能清理；请检查项目素材目录',
    );
  throw error;
}

async function importPaths(paths: unknown): Promise<MediaAsset[]> {
  if (!Array.isArray(paths) || paths.length > 100 || paths.some(p => typeof p !== 'string' || !path.isAbsolute(p)))
    throw new Error('无效的导入文件列表');
  const projectId = store.currentId;
  const assets: MediaAsset[] = [];
  try {
    for (const file of await withoutGltfCompanions(paths as string[])) {
      try {
        assets.push(await importAsset(file, store.assetDirectory));
      } catch (error) {
        throw new Error(
          `无法导入「${path.basename(file)}」。本批文件未添加；请检查文件是否完整、格式是否受支持，再重试。`,
          { cause: error },
        );
      }
    }
  } catch (error) {
    await throwAfterCleaningUnrecorded(assets, projectId, error);
  }
  const added = await addAssets(assets, projectId);
  captureMediaImported(added.map(asset => asset.kind));
  const candidate = added.map(asset => deriveProjectNameFromFile(asset.name)).find(Boolean);
  if (candidate) void store.autoRenameIfUntitled(projectId, candidate);
  return added;
}

let telemetry: DesktopTelemetry | undefined;

function captureMediaImported(kinds: string[]): void {
  if (!telemetry || !kinds.length) return;
  const counts = new Map<string, number>();
  for (const kind of kinds) counts.set(kind, (counts.get(kind) ?? 0) + 1);
  for (const [kind, count] of counts) telemetry.capture('media_imported', { kind, count });
}

function captureCanvasCommand(command: Command): void {
  if (!telemetry) return;
  if (command.type === 'batch') {
    for (const item of command.commands) captureCanvasCommand(item);
    return;
  }
  if (command.type === 'create_node') {
    telemetry.capture('canvas_node_created', { kind: command.node.kind });
  } else if (command.type === 'delete_nodes') {
    if (command.ids.length > 0) telemetry.capture('canvas_node_deleted', { count: command.ids.length });
  } else if (command.type === 'connect') {
    telemetry.capture('canvas_edge_connected', { role: command.edge.role });
  }
}

let videoEditor: FilmEditorView | undefined;
let appBrowser: AppBrowser | undefined;
let appBrowserAgent: AppBrowserAgent | undefined;
let editNodes: EditNodes | undefined;
type BrowserAccountsController = ReturnType<
  typeof import('./agent/agent-browser').createAgentBrowserRunner
>['accounts'];

/** Builds a crisp circular 16pt (@2x = 32px) NativeImage for macOS/Windows native menus. */
function circularMenuAvatarIcon(dataUrl?: string): Electron.NativeImage | undefined {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) return undefined;
  try {
    const raw = nativeImage.createFromDataURL(dataUrl);
    if (raw.isEmpty()) return undefined;
    const size = 32;
    const resized = raw.resize({ width: size, height: size, quality: 'best' });
    const bitmap = Buffer.from(resized.toBitmap());
    const half = (size - 1) / 2;
    const radius = size / 2;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const dist = Math.hypot(x - half, y - half);
        if (dist > radius) {
          bitmap[(y * size + x) * 4 + 3] = 0;
        } else if (dist > radius - 1) {
          const idx = (y * size + x) * 4 + 3;
          bitmap[idx] = Math.round(bitmap[idx] * (radius - dist));
        }
      }
    }
    return nativeImage.createFromBitmap(bitmap, { width: size, height: size, scaleFactor: 2 });
  } catch {
    return undefined;
  }
}

/** The browser panel's ⋯ menu, native so it shows above the web page. */
async function appBrowserMenu(
  owner: BrowserWindow,
  projectId: string,
  at: { x: number; y: number },
  browserAccounts: BrowserAccountsController,
): Promise<void> {
  const browser = appBrowser!;
  const zh = locale() === 'zh-CN';
  const currentState = browser.state(projectId);
  const currentTab = currentState.tabs.find(t => t.id === currentState.active);
  const currentSite = currentTab?.address.text ? normalizeCookieImportTargetUrl(currentTab.address.text) : null;
  const report = (
    title: string,
    result: { imported: number; rejected: number; skipped?: number; undecryptable?: number; firstError?: string },
  ) =>
    dialog.showMessageBox(owner, {
      type: result.imported ? 'info' : 'warning',
      title,
      message: zh ? `已导入 ${result.imported} 条站点 Cookie` : `Imported ${result.imported} site cookies`,
      detail:
        [
          result.skipped
            ? zh
              ? `跳过 ${result.skipped} 条（已过期或不可迁移）`
              : `Skipped ${result.skipped} (expired or non-transferable)`
            : '',
          result.undecryptable
            ? zh
              ? `${result.undecryptable} 条无法解密`
              : `${result.undecryptable} could not be decrypted`
            : '',
          result.rejected
            ? zh
              ? `浏览器拒收 ${result.rejected} 条：${result.firstError}`
              : `Browser rejected ${result.rejected}: ${result.firstError}`
            : '',
          !result.imported && !result.rejected && result.firstError ? result.firstError : '',
        ]
          .filter(Boolean)
          .join('\n') || undefined,
    });
  const importFrom = async (source: string, profileDirectory: string, profileName: string) => {
    if (!currentSite) {
      owner.webContents.send('studio:app-browser-open-settings');
      return;
    }
    const batch = await browserAccounts.importBatch({
      browser: source,
      profileDirectory,
      sites: [{ url: currentSite.url, name: `${currentSite.siteDomain} · ${profileName}` }],
    });
    const item = batch.results[0];
    const noCookies = item?.errorCode === 'no_cookies';
    const detailError = noCookies
      ? zh
        ? `该浏览器配置中未找到 ${currentSite.siteDomain} 可解密的有效 Cookie。`
        : `No active decryptable cookies found for ${currentSite.siteDomain}.`
      : item?.error;
    await report(zh ? `导入 ${currentSite.siteDomain} Cookie` : `Import ${currentSite.siteDomain} cookies`, {
      imported: item?.imported ?? 0,
      rejected: item?.error && !item.imported && !noCookies ? 1 : 0,
      skipped: item?.skipped ?? 0,
      undecryptable: item?.undecryptable ?? 0,
      ...(detailError ? { firstError: detailError } : {}),
    });
  };
  const importFile = async () => {
    const picked = await dialog.showOpenDialog(owner, {
      title: zh ? '选择导出的 Cookie 文件' : 'Choose exported cookie file',
      properties: ['openFile'],
      filters: [{ name: 'Cookie', extensions: ['json', 'txt'] }],
    });
    if (picked.canceled) return;
    const filePath = picked.filePaths[0];
    const parsed = parseCookieFile(await fs.readFile(filePath, 'utf8'));
    const result = await browserAccounts.importCookieFile(parsed, path.basename(filePath));
    await report(zh ? '从 Cookie 文件导入' : 'Import from cookie file', result);
  };
  const clearData = async () => {
    const { response } = await dialog.showMessageBox(
      owner,
      failClosedDialogOptions({
        type: 'warning',
        title: zh ? '清除浏览数据' : 'Clear browsing data',
        message: zh
          ? '清除内置浏览器的全部登录、Cookie、缓存和网站权限？'
          : 'Clear all logins, cookies, cache and site permissions in the built-in browser?',
        detail: zh
          ? '所有项目的标签页和已保存的浏览器账号登录态都会被清除。'
          : 'Tabs across all projects and all saved browser account logins will be cleared.',
        denyLabel: zh ? '取消' : 'Cancel',
        allowLabel: zh ? '清除' : 'Clear',
      }),
    );
    if (response !== 1) return;
    await browserAccounts.clearAll();
  };
  const sources = process.platform === 'darwin' ? await detectBrowserImportSources() : [];
  const run = (work: () => Promise<unknown>) => () => {
    work().catch(error =>
      dialog.showErrorBox(
        zh ? '内置浏览器' : 'Built-in Browser',
        error instanceof Error ? error.message : String(error),
      ),
    );
  };
  const importMenuItem: Electron.MenuItemConstructorOptions[] =
    sources.length && currentSite
      ? [
          {
            label: zh
              ? `从浏览器导入 ${currentSite.siteDomain} 登录`
              : `Import ${currentSite.siteDomain} login from browser`,
            submenu: sources.flatMap(source =>
              source.profiles.map(profile => {
                const icon = circularMenuAvatarIcon(profile.avatarDataUrl);
                return {
                  label: (source.profiles.length > 1 ? `${source.label} · ${profile.name}` : source.label).replaceAll(
                    '&',
                    '&&',
                  ),
                  ...(icon ? { icon } : {}),
                  click: run(() => importFrom(source.browser, profile.directory, profile.name)),
                };
              }),
            ),
          },
        ]
      : [];
  const items: Electron.MenuItemConstructorOptions[] = [
    {
      label: zh ? '新标签页' : 'New tab',
      click: () => {
        browser.open(projectId, owner, null);
      },
    },
    { type: 'separator' },
    ...importMenuItem,
    {
      label: zh ? '管理浏览器登录账号…' : 'Manage browser accounts…',
      click: () => {
        owner.webContents.send('studio:app-browser-open-settings');
      },
    },
    { label: zh ? '从 Cookie 文件导入…' : 'Import from cookie file…', click: run(importFile) },
    {
      label: zh ? '打开下载文件夹' : 'Open Downloads folder',
      click: () => {
        void shell.openPath(app.getPath('downloads'));
      },
    },
    { type: 'separator' },
    { label: zh ? '清除浏览数据…' : 'Clear browsing data…', click: run(clearData) },
  ];
  Menu.buildFromTemplate(items).popup({ window: owner, x: Math.round(at.x), y: Math.round(at.y) });
}

function hideWindowEditor(owner: BrowserWindow): void {
  const editor = videoEditor!;
  const shown = editor.visibleProject(owner);
  const origin = shown ? editor.originOf(shown) : undefined;
  // Key by the hidden editor's own project: the window may already have switched to another one.
  const selection = windows.get(owner);
  if (selection && origin && !webShadows.has(owner))
    editIntent.delete(editIntentKey({ desktopId: selection.desktopId, currentId: origin.projectId }));
  editor.hide(owner);
  if (origin) void editNodes!.refreshSummary(origin.projectId, origin.nodeId);
}

async function currentEditorState(owner: BrowserWindow): Promise<string | undefined> {
  const editorId = videoEditor?.visibleProject(owner);
  const origin = editorId ? videoEditor?.originOf(editorId) : undefined;
  const node = origin && store.get(origin.projectId).nodes.find(node => node.id === origin.nodeId);
  return node ? `用户打开的剪辑节点：${JSON.stringify({ nodeId: node.id, title: node.title })}` : undefined;
}

let pruneInternalControls: () => void = () => {};

async function syncDesktopProject(selection: { desktopId: string; currentId: string }): Promise<void> {
  pruneInternalControls();
  if (desktops.get(selection.desktopId).projectId === selection.currentId) {
    publishDesktops();
    return;
  }
  await desktops.update(selection.desktopId, { projectId: selection.currentId });
  publishDesktops();
}

function register(name: string, handler: (...args: any[]) => unknown): void {
  ipcMain.handle(`studio:${name}`, (event, ...args) => {
    const target = BrowserWindow.fromWebContents(event.sender);
    const selection = target && windows.get(target);
    if (
      !target ||
      !selection ||
      (webShadows.has(target) && desktopBrowserChannel(`studio:${name}`)) ||
      event.senderFrame !== target.webContents.mainFrame
    )
      throw new Error('不受信任的 IPC 来源');
    return windowContext.run(target, () =>
      store.withSelection(selection, () =>
        nativeOperations.run(name, () => {
          const generation = name === 'generate' || name === 'generateVariant' || name === 'retryTask';
          const result = generation
            ? store.withBackgroundWrites(selection.currentId, store.backgroundWrites.revision, () => handler(...args))
            : handler(...args);
          // Only these handlers change the window's selected project. Preserve
          // other handlers' synchronous errors/results and recovery's shared Promise.
          if (webShadows.has(target) || !['selectProject', 'newProject', 'openProject'].includes(name)) return result;
          return Promise.resolve(result).then(async value => {
            await syncDesktopProject(selection);
            return value;
          });
        }),
      ),
    );
  });
}

function requestClose(): void {
  if (refuseCloseDuringFileSelection()) return;
  if (nativeOperations.recovering) {
    if (!closeAfterRecovery)
      closeAfterRecovery = nativeOperations.waitForRecovery().then(() => {
        closeAfterRecovery = undefined;
        requestClose();
      });
    return;
  }
  if (!closeCoordinator) {
    quitting = true;
    finishQuit();
    return;
  }
  closeInProgress = true;
  void closeCoordinator.request().then(closed => {
    if (!closed) {
      closeInProgress = false;
      finishQuit = () => app.quit();
      updateQuitCancelled?.('退出流程被取消或出错，OpenKino 保持运行');
      updateQuitCancelled = undefined;
      nativeOperations.reset();
      for (const target of windows.keys()) {
        closeRequests.get(target)?.resolve(false);
        if (!target.isDestroyed()) target.webContents.send('studio:close-cancelled');
      }
      closeRequests.clear();
    }
  });
}

let fileSelectionCloseNotice = false;

function refuseCloseDuringFileSelection(): boolean {
  if (!nativeOperations.choosingFile && !nativeOperations.awaitingConfirmation) return false;
  if (!fileSelectionCloseNotice) {
    fileSelectionCloseNotice = true;
    // An unparented native notice remains actionable above an existing sheet.
    try {
      const currentLocale = locale();
      void dialog
        .showMessageBox({
          type: 'info',
          message: desktopMessage(
            currentLocale,
            nativeOperations.choosingFile ? 'native.quit.pendingFileSelection' : 'native.quit.pendingConfirmation',
          ),
          buttons: [desktopMessage(currentLocale, 'native.gotIt')],
          noLink: true,
        })
        .then(
          () => {
            fileSelectionCloseNotice = false;
          },
          () => {
            fileSelectionCloseNotice = false;
          },
        );
    } catch {
      // A failed notice must neither bypass the picker gate nor block a retry.
      fileSelectionCloseNotice = false;
    }
  }
  return true;
}

// A browser tab of the canvas (a web shadow window) answers these in the page instead of a native sheet.
async function showWindowMessageBox(
  target: BrowserWindow,
  options: Electron.MessageBoxOptions,
): Promise<Electron.MessageBoxReturnValue> {
  if (!(target && webShadows.has(target))) return dialog.showMessageBox(target, options);
  const buttons = options.buttons?.length ? options.buttons : ['好'];
  const answer = (await askWebDialog(target, {
    kind: 'message',
    options: {
      type: options.type,
      title: options.title,
      message: options.message,
      detail: options.detail,
      buttons,
      defaultId: options.defaultId,
      cancelId: options.cancelId,
      checkboxLabel: options.checkboxLabel,
      checkboxChecked: options.checkboxChecked,
    },
  })) as Electron.MessageBoxReturnValue | undefined;
  return answer ?? { response: options.cancelId ?? buttons.length - 1, checkboxChecked: false };
}

function showOpenDialog(target: BrowserWindow | undefined, options: Electron.OpenDialogOptions) {
  if (!(target && webShadows.has(target)))
    return nativeOperations.chooseFile(() =>
      target ? dialog.showOpenDialog(target, options) : dialog.showOpenDialog(options),
    );
  // A browser cannot hand over a folder of this machine, only files it uploads.
  if (options.properties?.includes('openDirectory'))
    throw new Error('网页版不能选择本机文件夹，请在 OpenKino 窗口操作');
  const ownsUpload = webUploadOwners.get(target)!;
  return nativeOperations.chooseFile(async () => {
    const extensions = (options.filters ?? [])
      .flatMap(filter => filter.extensions)
      .filter(extension => extension !== '*');
    // A zip downloaded from a tab's "save as" (a project with its assets) is accepted for the folder it stands for.
    const answer = (await askWebDialog(target, {
      kind: 'open',
      options: {
        multiple: !!options.properties?.includes('multiSelections'),
        extensions: extensions.length ? [...extensions, 'zip'] : [],
      },
    })) as { filePaths: string[] } | undefined;
    const picked = answer?.filePaths ?? [];
    if (!picked.every(ownsUpload)) throw new Error('所选文件不是本网页上传的文件');
    const filePaths = picked.flatMap(file =>
      extensions.length && !extensions.includes('zip') && file.toLowerCase().endsWith('.zip')
        ? unpackWebZip(file, extensions)
        : [file],
    );
    return { canceled: filePaths.length === 0, filePaths };
  });
}

function showSaveDialog(target: BrowserWindow | undefined, options: Electron.SaveDialogOptions) {
  if (!(target && webShadows.has(target)))
    return nativeOperations.chooseFile(() =>
      target ? dialog.showSaveDialog(target, options) : dialog.showSaveDialog(options),
    );
  // "Save as" in a browser tab: write into a fresh folder; the tab downloads the file once the request that wrote it settles.
  // Outside the data root: project and media exports refuse delivery locations inside it.
  const folder = path.join(webDownloadDirectory, randomUUID());
  mkdirSync(folder, { recursive: true });
  return Promise.resolve({
    canceled: false,
    filePath: webSavePath(target, path.join(folder, path.basename(options.defaultPath ?? 'OpenKino'))),
  });
}

let releaseRenderer!: () => void;
const rendererReady = new Promise<void>(resolve => {
  releaseRenderer = resolve;
});

async function loadRenderer(target: BrowserWindow): Promise<void> {
  await rendererReady;
  // Only the same native-owned entry used at startup; no URL/path from IPC.
  if (process.env.VITE_DEV_SERVER_URL) await target.loadURL(process.env.VITE_DEV_SERVER_URL);
  else await target.loadFile(path.join(app.getAppPath(), 'dist', 'index.html'));
  await target.webContents.executeJavaScript(
    'new Promise(resolve => requestAnimationFrame(() => requestIdleCallback(() => resolve())))',
  );
}

async function webDesktopId(projectId: string): Promise<string> {
  return (
    (primaryWindow && !primaryWindow.isDestroyed() ? windows.get(primaryWindow)?.desktopId : undefined) ??
    desktops.primary()?.id ??
    (await desktops.ensurePrimary(projectId)).id
  );
}

/** A browser tab of the canvas acts through this hidden window: same registry, selection and handlers as a real one. */
async function createWebShadowWindow(projectId: string): Promise<BrowserWindow> {
  store.snapshot(projectId);
  const desktopId = await webDesktopId(projectId);
  const shadow = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false },
  });
  await shadow.loadURL('about:blank');
  webShadows.add(shadow);
  registerProjectWindow(shadow, projectId, desktopId);
  shadow.once('closed', () => {
    webShadows.delete(shadow);
    windows.delete(shadow);
    publishDesktops();
  });
  return shadow;
}

async function switchMainProject(win: BrowserWindow, open: (validate: () => void) => Promise<Project>) {
  const selection = windows.get(win)!;
  return windowContext.run(win, () =>
    store.withSelection(selection, () =>
      nativeOperations.run('selectProject', async () => {
        const navigation = store.navigationToken;
        const validate = () => {
          if (win.isDestroyed() || navigation !== store.navigationToken || quitting || closeInProgress)
            throw new CanvasEditPreparationError('unavailable');
        };
        validate();
        if (closeRequests.has(win)) throw new CanvasEditPreparationError('busy');
        try {
          if (!(await prepareWindow(win))) throw new CanvasEditPreparationError('drafts');
          validate();
          const project = await open(validate);
          await syncDesktopProject(selection);
          if (selection.currentId === project.id)
            win.webContents.send('studio:project', jobs.projectForAccount(project), { showCanvas: true });
        } finally {
          if (!win.isDestroyed() && !closeInProgress) win.webContents.send('studio:close-cancelled');
        }
      }),
    ),
  );
}

let creatingMainWindow: Promise<BrowserWindow> | undefined;

async function ensureMainWindow(
  projectId = store.currentId,
  options: { deferRenderer?: boolean; background?: boolean; restoreCanvas?: boolean; signal?: AbortSignal } = {},
): Promise<BrowserWindow> {
  store.snapshot(projectId);
  if (creatingMainWindow) await creatingMainWindow;
  options.signal?.throwIfAborted();
  const existing = primaryWindow;
  if (existing) {
    if (windows.get(existing)!.currentId !== projectId)
      await switchMainProject(existing, validate => {
        validate();
        options.signal?.throwIfAborted();
        return store.select(projectId);
      });
    if (!options.background && !hiddenAcceptance) {
      if (existing.isMinimized()) existing.restore();
      existing.show();
      existing.focus();
    }
    return existing;
  }
  openingProjects.set(projectId, (openingProjects.get(projectId) ?? 0) + 1);
  const pending = (async () => {
    const desktop = desktops.primary()!;
    if (desktop.projectId !== projectId) await desktops.update(desktop.id, { projectId });
    return createStudioWindowForProject(
      projectId,
      Boolean(options.deferRenderer),
      desktop.id,
      Boolean(options.background),
      Boolean(options.restoreCanvas),
    );
  })();
  creatingMainWindow = pending;
  try {
    return await pending;
  } finally {
    if (creatingMainWindow === pending) creatingMainWindow = undefined;
    const remaining = (openingProjects.get(projectId) ?? 1) - 1;
    if (remaining) openingProjects.set(projectId, remaining);
    else openingProjects.delete(projectId);
  }
}

async function createStudioWindowForProject(
  projectId: string,
  deferRenderer: boolean,
  desktopId: string,
  background: boolean,
  restoreCanvas: boolean,
): Promise<BrowserWindow> {
  const desktop = desktops.get(desktopId);
  const target = new BrowserWindow({
    show: !hiddenAcceptance && !background,
    ...initialWindowBounds(screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea),
    title: distribution.appName,
    backgroundColor: '#080808',
    ...(platformFeatures(process.platform).macChrome
      ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 14, y: 16 } }
      : // Native frame keeps the platform's own window controls; the app menu stays one Alt press away.
        { autoHideMenuBar: true }),
    webPreferences: {
      devTools: !app.isPackaged,
      preload: path.join(app.getAppPath(), 'dist-electron', 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      webviewTag: true,
      // Electron applies disabled throttling to every WebContents in a window.
      // Keep native visibility handling for both host and embedded child: a
      // false setting on the host can also leave the macOS Agent surface stale.
      // Agent execution and file persistence remain owned by the main process.
      backgroundThrottling: true,
      additionalArguments: [
        `--studio-desktop-id=${desktop.id}`,
        '--studio-project-activity',
        '--studio-canvas-insertion',
        // Startup navigation must be known before the first React render.
        // loadRenderer can finish before onProject has subscribed.
        ...(restoreCanvas ? ['--studio-restore-canvas'] : []),
      ],
    },
  });
  (webpageCards ??= createCanvasHtmlCards(dataRoot)).attachOwner(target.webContents, (guest, { projectId, nodeId }) => {
    const selection = windows.get(target);
    if (selection?.currentId !== projectId) return;
    const owner = target.webContents;
    const edits = store.get(projectId).nodes.filter(node => node.edit);
    store.withSelection(selection, () => {
      const navigation = store.navigationToken;
      const add = async (editNodeId: string) => {
        const validate = () => {
          requireProject(projectId);
          if (guest.isDestroyed() || store.navigationToken !== navigation)
            throw new Error('网页预览已关闭或画布已切换');
        };
        try {
          validate();
          const project = store.get(projectId);
          const node = project.nodes.find(node => node.id === nodeId);
          if (!node?.html) throw new Error('网页节点不存在');
          const frame = await webpageCards!.capture(owner, project, node, guest.id);
          await editNodes!.addWebpageStill(projectId, editNodeId, { ...frame, nodeId }, { validate });
          if (!target.isDestroyed()) await dialog.showMessageBox(target, { message: '网页画面已加入剪辑素材库' });
        } catch (error) {
          if (!target.isDestroyed())
            await dialog.showMessageBox(target, {
              type: 'error',
              message: error instanceof Error ? error.message : String(error),
            });
        }
      };
      Menu.buildFromTemplate([
        {
          label: '将当前画面加入剪辑',
          enabled: Boolean(edits.length),
          submenu: edits.map(edit => ({
            label: edit.title,
            click: () => void windowContext.run(target, () => store.withSelection(selection, () => add(edit.id))),
          })),
        },
      ]).popup({ window: target });
    });
  });
  windowBounds.set(target, attachWindowBounds(target, screen));
  // SIGTERM to the whole process group (logout, pkill) can kill the renderer before quit asks it to prepare.
  target.webContents.on('render-process-gone', () => {
    closeRequests.get(target)?.resolve(true);
    closeRequests.delete(target);
    chatWindows.close(target);
  });
  // A replaced canvas document runs no React cleanup for its native child views.
  target.webContents.on('did-navigate', () => {
    chatWindows.close(target);
    hideWindowEditor(target);
  });
  const notifyWindowInactive = () => {
    if (!target.webContents.isDestroyed()) target.webContents.send('studio:window-inactive');
  };
  target.on('blur', notifyWindowInactive);
  target.on('hide', notifyWindowInactive);
  target.on('minimize', notifyWindowInactive);
  target.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  target.webContents.on('before-input-event', (event, input) => {
    if (appBrowser?.handleHostShortcut(target, input)) event.preventDefault();
  });
  target.on('page-title-updated', event => event.preventDefault());
  target.once('closed', () => {
    videoEditor?.disposeWindow(target);
    appBrowser?.disposeWindow(target);
  });
  target.webContents.on('did-finish-load', publishDesktops);
  target.webContents.on('will-navigate', event => event.preventDefault());

  registerProjectWindow(target, projectId, desktop.id);
  publishDesktops();
  primaryWindow ??= target;
  const coordinator = new CloseCoordinator({
    prepareRenderer: () => prepareWindow(target),
    confirmDiscard: async () => {
      const currentLocale = locale();
      return (
        (
          await dialog.showMessageBox(target, {
            type: 'warning',
            message: desktopMessage(currentLocale, 'native.windowClose.unsaved'),
            buttons: [
              desktopMessage(currentLocale, 'desktop.cancel'),
              desktopMessage(currentLocale, 'native.windowClose.discard'),
            ],
            defaultId: 0,
            cancelId: 0,
          })
        ).response === 1
      );
    },
    finish: async () => {
      if (refuseCloseDuringFileSelection()) throw new Error('文件选择尚未结束，取消关闭窗口。');
      await nativeOperations.waitForPending();
      await store.flush();
      target.destroy();
    },
  });
  target.on('close', event => {
    if (quitting) return;
    event.preventDefault();
    if (refuseCloseDuringFileSelection()) return;
    // The last window quits the app unless an external Agent is bound: then only the window
    // closes and window-all-closed keeps a hidden window for its project.
    if (desktopWindows().length === 1 && !externalControl?.snapshot().bindings.length && !headlessStartup) {
      requestClose();
      return;
    }
    void windowContext
      .run(target, () => coordinator.request())
      .then(closed => {
        if (!closed && !target.isDestroyed()) target.webContents.send('studio:close-cancelled');
      });
  });
  target.on('closed', () => {
    closeRequests.get(target)?.resolve(true);
    closeRequests.delete(target);
    windows.delete(target);
    chatWindows.close(target);
    // Single-desktop mode keeps the sole desktops.json entry on close so restarts reopen the last project.
    if (primaryWindow === target) primaryWindow = desktopWindows()[0]?.[0];
    pruneInternalControls();
    // Electron's window-all-closed waits for the browser stand-ins too.
    if (webShadows.size && !primaryWindow && !quitting) onDesktopWindowsClosed();
    publishDesktops();
  });
  if (!deferRenderer) {
    try {
      await loadRenderer(target);
    } catch (error) {
      target.destroy();
      throw error;
    }
  }
  return target;
}

async function initialize(): Promise<void> {
  if (process.platform === 'darwin') {
    app.dock?.setIcon(path.join(app.getAppPath(), 'assets/brand/openkino-icon.png'));
  }
  if (hiddenAcceptance || headlessStartup) app.dock?.hide();
  const root = dataRoot;
  // Seal secrets with AES-256-GCM; protect the master key in OS key storage (Keychain/DPAPI) when available.
  const localCipher = new LocalCipher(path.join(root, 'local.key'), safeStorage);
  const language = await openDesktopLanguage(root, app.getPreferredSystemLanguages(), state => {
    for (const target of windows.keys())
      if (!target.isDestroyed()) target.webContents.send(DESKTOP_LANGUAGE_CHANGED, state);
    videoEditor?.languageChanged();
    installAppMenu();
  });
  locale = () => language.read().locale;
  ipcMain.on('film:language', event => {
    event.returnValue = locale();
  });
  ipcMain.on('film:has-remote-library', event => {
    event.returnValue = Boolean(resolvedFilmLibraryUrl());
  });
  const desktopText = () => desktopCopy(locale());
  register('desktopLanguage', input => {
    const request = desktopLanguageCommand.parse(input);
    if (request.action === 'set' && webShadows.has(getWindow())) throw new Error(desktopText().desktopLanguageOnly);
    return language.command(request);
  });
  configureImageUpscaleResources(signal => runtimeResources.ensure('upscale', signal));
  register('runtimeResource', input => runtimeResources.command(input));
  const agentUsageService = new AgentUsageService(runtimeResources);
  register('agentUsage', (input?: { forceRefresh?: boolean }) => agentUsageService.getSnapshot(input));
  const desktopPower = new DesktopPower({ root, helper: path.join(__dirname, 'native', 'openkino-power') });
  register('desktopPower', input => desktopPower.command(input));
  appUpdates = startAppUpdates(quitForUpdate);
  register('appUpdate:status', () => appUpdates.snapshot());
  register('appUpdate:check', () => appUpdates.check());
  register('appUpdate:install', () => appUpdates.install());
  // net.fetch follows the system proxy; Node fetch in the main process does not.
  configureAppFonts(root, app.getAppPath(), (input, init) =>
    net.fetch(input instanceof URL ? input.href : input, init),
  );
  register('fontCommand', runFontCommand);
  register('fontPreview', (family: string) => {
    const request = fontCommandSchema.parse({ action: 'ensure', family });
    if (request.action !== 'ensure') throw Error('字体请求无效');
    return appFonts().ensure(request);
  });
  store = new ProjectStore(root, {
    isNodeReserved: (projectId, nodeId) => canvasTranscriptions.isRunning(projectId, nodeId),
  });
  const annotationImports = new AnnotationImportOperations(store);
  await store.initialize(desktopText().firstProject);
  const canvasTranscriptions = new CanvasTranscriptions(store, input =>
    transcribeForEditor({
      ...input,
      dataRoot,
      runtimeRoot: asrRuntimeRoot,
    }),
  );
  await recoverTimelineCommits(store);
  await recoverPublishedExports(store);
  await canvasTranscriptions.recoverInterrupted();
  const editMediaChanged = ({ projectId, nodeId }: { projectId: string; nodeId: string }) => {
    for (const [target, selection] of windows)
      if (!target.isDestroyed() && selection.currentId === projectId)
        target.webContents.send('studio:edit-node', { type: 'media_changed', projectId, nodeId });
  };
  configureCliNetworkEnvironment(() =>
    embeddedAgentNetworkEnvironment(url => electronSession.defaultSession.resolveProxy(url)),
  );
  agentChatStore = new PersistentAgentChatStore(root, (projectId, chatId, event) => {
    const emitted = agentIpcHub.emit(chatId, event);
    for (const [win, selection] of windows)
      if (!win.isDestroyed() && selection.currentId === projectId) win.webContents.send('agent:event', chatId, emitted);
  });
  const resolveActiveSecrets = () => {
    const token = platform.sessionToken();
    return token ? [token] : [];
  };
  const resolvePiCloud = async () => {
    const authToken = platform.sessionToken();
    if (!authToken) throw new Error('Sign in to OpenKino to use cloud models.');
    return { baseUrl: openkinoCloud.defaultBaseUrl, authToken, models: [...openkinoCloud.defaultChatModels] };
  };
  const createAgentRuntime = (projectId: string, source: AgentSource, model: string): AgentRuntime => {
    if (source === 'claude-local')
      return new AcpRuntime(agentChatStore, projectId, model, 'claude', undefined, claudeExecutable);
    if (source === 'codex-local')
      return new AcpRuntime(agentChatStore, projectId, model, 'codex', undefined, codexExecutable);
    if (source === 'antigravity-local')
      return new AcpRuntime(agentChatStore, projectId, model, 'antigravity', undefined, resolveAntigravityExecutable);
    return new AcpRuntime(agentChatStore, projectId, model, 'pi', undefined, undefined, resolvePiCloud);
  };
  const listUnifiedConnectors = async (signal?: AbortSignal) => [
    ...(cloudConnectors ? await cloudConnectors.list(signal) : []),
    ...(await connectors.list()),
  ];
  const broadcastConnectors = () => {
    void listUnifiedConnectors()
      .then(list => {
        for (const win of windows.keys()) if (!win.isDestroyed()) win.webContents.send('studio:connectors', list);
      })
      .catch(() => undefined);
  };
  connectors = createConnectorService({
    root: path.join(root, 'connectors'),
    crypt: localCipher,
    openBrowser: url => shell.openExternal(url),
    approve: (chatId, payload) => agentChatService.requestChatPermission(chatId, payload),
    // net.fetch follows the system proxy; Node fetch in the main process does not.
    fetch: (input, init) => net.fetch(input instanceof URL ? input.href : input, init),
    onChange: () =>
      void agentChatService
        .restartSessions()
        .then(() => listUnifiedConnectors())
        .then(list => {
          for (const win of windows.keys()) if (!win.isDestroyed()) win.webContents.send('studio:connectors', list);
        }),
  });
  const settings = new SettingsStore(path.join(root, 'settings.json'));
  await settings.load();
  const turnWebhook = new TurnWebhookSettings(path.join(root, 'agent', 'turn-webhook.json'), localCipher);
  await turnWebhook.load();
  register('turnWebhook:get', () => turnWebhook.status());
  register('turnWebhook:save', (input: unknown) => turnWebhook.save(input && typeof input === 'object' ? input : {}));
  const externalApprovals = new ExternalApprovalSettings(path.join(root, 'agent', 'external-approvals.json'));
  await externalApprovals.load();
  register('externalApprovals:get', () => externalApprovals.get());
  register('externalApprovals:save', (input: unknown) => externalApprovals.save(input));
  // Session callbacks can run during platform.load(), before the job
  // service and the activity center have been constructed.
  let activity: ProjectActivityCenter | undefined = undefined;
  agentChatService = createAgentChatService({
    project: id => store.get(id),
    account: () => JSON.stringify([platform.userId, accountEpoch]),
    accountId: () => platform.userId ?? 'local',
    onActivity: event => activity?.change(event),
    chats: agentChatStore,
    receiptDirectory: path.join(root, 'agent', 'turn-receipts'),
    externalApprovalPolicy: () => externalApprovals.get(),
    currentProjectId: () => store.currentId,
    defaultAgent: () => resolveDefaultAgentSelection(settings.get()),
    createRuntime: createAgentRuntime,
    replyForms: new AgentReplyForms({
      dataRoot: root,
      project: projectId => store.get(projectId),
      thumbnail: async file => {
        const image = await nativeImage.createThumbnailFromPath(file, { width: 480, height: 320 });
        return image.isEmpty() ? undefined : `data:image/jpeg;base64,${image.toJPEG(80).toString('base64')}`;
      },
      chooseFiles: async field => {
        const result = await showOpenDialog(getWindow(), {
          title: '选择交给 Agent 的文件',
          properties: field.multiple ? ['openFile', 'multiSelections'] : ['openFile'],
          filters: [
            { name: '支持的文件', extensions: replyFormExtensions(field.accept).map(extension => extension.slice(1)) },
          ],
        });
        return result.canceled ? [] : result.filePaths;
      },
    }),
    onShowChat: (projectId, chat) => {
      const target = [...windows.keys()].find(win => !win.isDestroyed() && windows.get(win)!.currentId === projectId);
      if (!target) throw new Error('Open the requested project in OpenKino to answer this form');
      target.webContents.send('agent:show-chat', projectId, agentChatStore.publicState(projectId, chat));
    },
    // Settings → Agent → Turn webhook: wakes an external supervisor the moment a turn ends or waits on the user.
    onTurnEvent: createTurnWebhookNotifier({
      target: () => turnWebhook.target(),
      projectName: projectId => store.get(projectId).name,
    }),
    onTurnStarted: (projectId, text, meta) => {
      const candidate = deriveProjectNameFromPrompt(text);
      if (candidate) void store.autoRenameIfUntitled(projectId, candidate);
      if (meta) telemetry?.capture('agent_turn_sent', { runtime: meta.runtime, model: meta.model });
    },
    // A production runs for many minutes; the user who switched away hears when it is done or has stopped on an error.
    onTurnEnded: (() => {
      let _notice: Notification | undefined; // held so the click handler outlives garbage collection
      return (outcome: 'done' | 'failed' | 'stopped', chatId: string, projectId: string) => {
        if (
          outcome === 'stopped' ||
          quitting ||
          !Notification.isSupported() ||
          chatWindows.showing(chatId).some(win => win.isFocused())
        )
          return;
        const notification = (_notice = new Notification(
          outcome === 'done'
            ? { title: `${distribution.appName} · Agent 已完成`, body: '这一轮做完了，点击回来查看结果。' }
            : { title: `${distribution.appName} · Agent 停下了`, body: '这一轮出错停下了，点击回来查看原因。' },
        ));
        notification.on('click', () => revealWindow(chatWindow(chatId, projectId)));
        notification.show();
        app.dock?.bounce('informational');
      };
    })(),
    // A turn waiting on a card makes no progress, so an unattended run must be visible outside the window.
    onUserWaiting: (() => {
      let shown = 0;
      let _notice: Notification | undefined; // held so the click handler outlives garbage collection
      return (count: number, chatId: string, projectId: string) => {
        app.dock?.setBadge(count ? String(count) : '');
        if (
          count > shown &&
          !quitting &&
          Notification.isSupported() &&
          !chatWindows.showing(chatId).some(win => win.isFocused())
        ) {
          const notification = (_notice = new Notification({
            title: `${distribution.appName} · Agent 在等你确认`,
            body: 'Agent 面板里有操作或问题等你回复，回复前任务不会继续。',
          }));
          notification.on('click', () => revealWindow(chatWindow(chatId, projectId)));
          notification.show();
          app.dock?.bounce('critical');
        }
        shown = count;
      };
    })(),
    onTurnAccessRevoked: ({ turnId, projectId }, access) =>
      jobs.revokeAgentResults(`internal-edit-${projectId}-${turnId}`, projectId, access),
    openProjectTurn: identity => {
      const owner = windowContext.getStore() ?? primaryWindow;
      return new ProjectTurn(store.runtimes, identity, () => {
        const selection = owner && !owner.isDestroyed() && windows.get(owner);
        return selection && selection.currentId === identity.projectId
          ? store.withSelection(selection, () => store.navigationToken)
          : undefined;
      });
    },
    turnContext: async (projectId, references, chatId, grant) => {
      // Panel warmups are not turns. They may discover adapter options,
      // but never install a project endpoint or a connector capability.
      const connection = grant ? await prepareInternalCanvasConnection(grant) : undefined;
      // References come only from explicit @ mentions; the canvas selection is never attached.
      // The edit node open in this window travels with each turn, read from the host at send time.
      const owner = grant?.windowAvailable() ? windowContext.getStore() : undefined;
      const editor = owner ? await currentEditorState(owner) : undefined;
      grant?.assert();
      // So is the node the user has open over the canvas: "this one" in the message most likely means it.
      const viewed = owner && grant?.windowAvailable() ? await viewedCanvasNode!(owner, projectId) : undefined;
      grant?.assert();
      const currentWindow = grant?.windowAvailable();
      const editorState = currentWindow ? editor : undefined;
      const viewingNodeId = currentWindow ? viewed : undefined;
      const canvas = buildTurnContext({
        selection: { nodeIds: [] },
        viewingNodeId,
        references,
        project: store.get(projectId),
      });
      const cwd = path.join(root, 'agent', 'projects', projectId);
      const mcpServers = grant ? await connectors.sessionServers(grant) : [];
      const services = mcpServers
        .map(server => `${CONNECTORS.find(item => item.id === server.name)!.name} as mcp__${server.name}__*`)
        .join(', ');
      // Only services the user connected are attached; their grant lives in OpenKino, so the Agent never handles a key.
      const connected = services
        ? `\n\nConnected creative services (Remote MCP, already authorized by the user in OpenKino): ${services}. Read account, credits and cost estimates first. Ids a service asks for (project_id and the like) come from that service's own tools, never from OpenKino. OpenKino itself asks the user before any call the service does not mark read-only, so do not ask again in chat, and never retry a refused or failed paid call on your own. Bring finished media onto the canvas with openkino_desktop canvas_download_url.`
        : '';
      return {
        turnContext: `${editorState ? `${canvas}\n\n${editorState}` : canvas}${connected}`,
        mcpServers,
        dataRoot: root,
        cwd,
        binDirectories: bundledMediaBinDirectories(),
        node: await localNodeRuntime(cwd),
        readDirectories: ['assets', 'pop', 'source-frames'].map(name => path.join(root, name)),
        ...(connection ? { mcpUrl: connection.url, mcpToken: connection.token } : {}),
        appRoot: app.getAppPath().replace(/\.asar$/, '.asar.unpacked'),
        codexHome: path.join(root, 'agent', 'codex-home'),
      };
    },
    // Antigravity's authenticate reuses a signed-in account unless the user requested a switch.
    signIn: async (source, switchAccount) =>
      source === 'claude-local'
        ? signInClaude(await claudeExecutable())
        : source === 'antigravity-local'
          ? signInAntigravity(await resolveAntigravityExecutable(), switchAccount)
          : signInCodex(await codexExecutable(), url => shell.openExternal(url)),
    readCodexVersion: async () => codexVersion(await codexExecutable()),
    prewarmLocalSessions: true,
  });
  agentIpcHub = new AgentIpcHub(agentChatService.handlers);
  register('agentSignIn', async (input: { id: 'claude' | 'codex' | 'antigravity'; switchAccount?: boolean }) => {
    if (input?.id !== 'claude' && input?.id !== 'codex' && input?.id !== 'antigravity')
      throw new Error('未知的本机 Agent');
    await agentChatService.signInSource(`${input.id}-local`, input.switchAccount === true);
    return agentUsageService.getSnapshot({ forceRefresh: true });
  });
  app.once('will-quit', () => {
    void agentChatService.disposeAll();
  });
  // Home's roomier title row sits the traffic lights lower; every other page keeps them at the window default.
  // Traffic lights are macOS-only (setWindowButtonPosition does not exist elsewhere).
  if (process.platform === 'darwin')
    ipcMain.on('studio:home-traffic-lights', (event, home: boolean) => {
      BrowserWindow.fromWebContents(event.sender)!.setWindowButtonPosition(home ? { x: 20, y: 24 } : { x: 14, y: 16 });
    });
  ipcMain.handle('agent:invoke', (event, request) => {
    const target = BrowserWindow.fromWebContents(event.sender);
    const selection = target && windows.get(target);
    if (!target || !selection || event.senderFrame !== target.webContents.mainFrame)
      throw new Error('不受信任的 Agent IPC 来源');
    if (request?.method === 'send' || request?.method === 'steer')
      throw new Error('Stage this message before submitting.');
    if (request?.method === 'resolveApproval' && !agentChatService.ownsActiveTurn(selection.currentId, request.chatId))
      throw new Error('This approval belongs to another project or an expired turn.');
    if (request?.method === 'pickElicitationFiles' && request.uploadedPaths !== undefined) {
      const ownsUpload = webUploadOwners.get(target);
      const files: unknown = request.uploadedPaths;
      if (
        !ownsUpload ||
        !Array.isArray(files) ||
        files.length > 100 ||
        files.some(file => typeof file !== 'string' || !ownsUpload(file))
      )
        throw new Error('回复表单需要当前网页选择并上传的文件');
    }
    return windowContext.run(target, () => store.withSelection(selection, () => agentIpcHub.invoke(request)));
  });
  // A panel that (re)subscribes gets the turn's current state as its first event, in sequence with the stream.
  ipcMain.on('agent:subscribe', (event, chatId: string) => {
    const target = BrowserWindow.fromWebContents(event.sender);
    if (!target || !windows.get(target) || event.senderFrame !== target.webContents.mainFrame)
      throw new Error('不受信任的 Agent IPC 来源');
    event.sender.send(
      'agent:event',
      chatId,
      agentIpcHub.emit(chatId, {
        type: 'running',
        running: agentChatService.isRunning(chatId),
        ...agentChatStore.live(chatId).activeTurn,
      }),
    );
    const live = agentChatStore.live(chatId);
    event.sender.send('agent:event', chatId, agentIpcHub.emit(chatId, { type: 'stalled', stalled: live.stalled }));
    if (live.plan)
      event.sender.send('agent:event', chatId, agentIpcHub.emit(chatId, { type: 'plan', plan: live.plan }));
    if (live.elicitation)
      event.sender.send(
        'agent:event',
        chatId,
        agentIpcHub.emit(chatId, { type: 'elicitation', elicitation: live.elicitation }),
      );
  });
  for (const [channel, apply] of [
    ['agent:shown', chatWindows.show],
    ['agent:hidden', chatWindows.hide],
  ] as const)
    ipcMain.on(channel, (event, chatId: string) => {
      const target = BrowserWindow.fromWebContents(event.sender);
      if (!target || !windows.get(target) || event.senderFrame !== target.webContents.mainFrame)
        throw new Error('不受信任的 Agent IPC 来源');
      apply.call(chatWindows, target, chatId);
    });
  await desktops.initialize();
  await cleanupIncompleteAssetImports(store.assetDirectory).catch(error =>
    console.warn('Could not clean incomplete asset imports', error),
  );
  let pendingAssets: string[] = [];
  try {
    const referenced = new Set(
      store.all().flatMap(project => Object.values(project.assets).map(asset => path.resolve(asset.path))),
    );
    pendingAssets = (await inspectPendingAssetPublications(store.assetDirectory, referenced)).sort();
    // Pending publications are retained and discoverable in the File menu.
    // Their presence alone is not a corrupt project and must not block every
    // launch. Actual inspection/storage failures still warn.
  } catch {
    store.recoveryWarnings.push(desktopMessage(locale(), 'native.recovery.inspectFailed'));
  }
  videoPosters = new VideoPosterService(store.assetDirectory);
  const imagePreviews = new CanvasImagePreviews(store.assetDirectory);
  const videoPlayback = new VideoPlaybackRenditions(path.join(dataRoot, 'cache', 'video-playback'));
  const library = new LibraryService(store);
  const history = new HistoryService(
    store,
    () => language.read().locale,
    task => jobs.canReadTask(task),
  );
  const downloads = new DesktopDownloads(store, {
    choosePath: async suggestedName => {
      const result = await showSaveDialog(getWindow(), {
        defaultPath: suggestedName,
      });
      return result.canceled ? undefined : result.filePath;
    },
    confirmOverwrite: async filePath => {
      const currentLocale = locale();
      const result = await nativeOperations.confirm(() =>
        showWindowMessageBox(getWindow(), {
          type: 'warning',
          message: desktopMessage(currentLocale, 'native.replaceExport.message'),
          detail: desktopMessage(currentLocale, 'native.replaceExport.detail', { filePath }),
          buttons: [
            desktopMessage(currentLocale, 'desktop.cancel'),
            desktopMessage(currentLocale, 'native.replaceExport.confirm'),
          ],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
        }),
      );
      return result.response === 1;
    },
  });
  const exportDirectories = new ExportDirectories(store, downloads, async () => {
    const result = await showOpenDialog(getWindow(), {
      title: '选择本次 Agent 交付目录',
      message:
        '仅允许当前画布连接在此目录新建媒体或 ZIP 文件；不替换现有文件，不使用子目录。1小时、连接断开或撤销后失效。',
      buttonLabel: '授权交付目录',
      properties: ['openDirectory', 'createDirectory'],
    });
    return result.canceled ? undefined : result.filePaths[0];
  });
  const shots = new ShotWorkflow(store);
  const nonVideoAuthorization = new NonVideoAuthorization(settings, async () => {
    if (!desktopWindows().some(([win]) => win.isVisible()))
      return confirmInClient(
        NON_VIDEO_AUTHORIZATION_TITLE,
        NON_VIDEO_AUTHORIZATION_DETAIL,
        '授权非视频 AI 操作',
        externalControlLifetime.signal,
      );
    const currentLocale = locale();
    const result = await confirmGeneration({
      type: 'question',
      message: desktopMessage(currentLocale, 'native.nonVideoAuthorization.message'),
      detail: desktopMessage(currentLocale, 'native.nonVideoAuthorization.detail'),
      buttons: [
        desktopMessage(currentLocale, 'desktop.cancel'),
        desktopMessage(currentLocale, 'native.nonVideoAuthorization.confirm'),
      ],
      defaultId: 0,
      cancelId: 0,
    });
    return result.response === 1;
  });
  const authorizeNonVideoGeneration = async (confirm?: () => Promise<boolean>) => {
    if (!(await nonVideoAuthorization.ensure(confirm))) throw generationNotSubmittedError('已取消非视频 AI 授权');
  };
  let platformLoginWindow: BrowserWindow | undefined;
  let visibleAccount: string | undefined;
  let accountEpoch = 0;
  const publishPlatformAccount = () => {
    const accountChanged = platform.userId !== visibleAccount;
    if (accountChanged) {
      accountEpoch++;
      activity?.reset();
      agentChatService.revokeAccountTurns();
    }
    visibleAccount = platform.userId;
    telemetry?.identifyUser(platform.userId, platform.analyticsDistinctId);
    cloudConnectors?.invalidateCache();
    for (const [target, selection] of windows) {
      if (target.isDestroyed()) continue;
      if (accountChanged && jobs)
        target.webContents.send('studio:project', jobs.projectForAccount(store.get(selection.currentId)));
      target.webContents.send('studio:platform-account-changed');
    }
  };
  const focusPlatformLogin = () => {
    publishPlatformAccount();
    const win = platformLoginWindow;
    if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.show();
      if (process.platform === 'darwin') app.focus({ steal: true });
      win.focus();
    }
  };
  focusPlatformReturn = () => {
    const win = platformLoginWindow && !platformLoginWindow.isDestroyed() ? platformLoginWindow : primaryWindow;
    if (!win || win.isDestroyed()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.moveTop();
    if (process.platform === 'darwin') app.focus({ steal: true });
    win.focus();
  };
  const openkinoPlatform = !distribution.staging;
  const developmentPlatform = !app.isPackaged && process.env.STUDIO_PLATFORM_ORIGIN;
  if (developmentPlatform && !process.env.STUDIO_DATA_DIR)
    throw Error('Local platform testing requires an isolated STUDIO_DATA_DIR');
  const e2eSessionFile = process.env.OPENKINO_E2E_SESSION_FILE;
  if (
    e2eSessionFile !== undefined &&
    (app.isPackaged || !openkinoPlatform || developmentPlatform || !process.env.STUDIO_DATA_DIR)
  ) {
    throw Error(
      'OPENKINO_E2E_SESSION_FILE requires an unpackaged OpenKino with an isolated STUDIO_DATA_DIR and the default platform origin',
    );
  }
  const platformOrigin = developmentPlatform || 'https://desktop.openkino.app';
  const platformRoot = path.join(root, developmentPlatform ? 'platform-local' : 'platform');
  const platform = new PlatformService(
    platformRoot,
    store,
    localCipher,
    (input, init) => net.fetch(input instanceof URL ? input.href : input, init),
    developmentPlatform
      ? {
          origin: platformOrigin,
          development: true,
          openExternal: url => shell.openExternal(url),
          onAccountChanged: publishPlatformAccount,
        }
      : openkinoPlatform
        ? {
            origin: platformOrigin,
            openExternal: url => shell.openExternal(url),
            onAuthenticated: focusPlatformLogin,
            onAccountChanged: publishPlatformAccount,
          }
        : undefined,
  );
  await platform.load(e2eSessionFile);
  visibleAccount = platform.userId;
  cloudConnectors = createCloudConnectorService({
    root: path.join(root, 'connectors'),
    origin: () => platform.platformOrigin,
    getAuthToken: () => platform.sessionToken(),
    getUserId: () => platform.userId,
    openBrowser: url => shell.openExternal(url),
    fetch: (input, init) => net.fetch(input instanceof URL ? input.href : input, init),
    onChange: broadcastConnectors,
  });
  const connectorToolsHost: ConnectorToolsHost = {
    listUnified: signal => listUnifiedConnectors(signal),
    connect: async (id, signal) => {
      if (isCloudConnectorId(id)) {
        await cloudConnectors!.connect(id, signal);
        return;
      }
      await connectors.connect(id);
    },
    disconnect: async (id, accountId, signal) => {
      if (isCloudConnectorId(id)) {
        await cloudConnectors!.disconnect(id, accountId, signal);
        return;
      }
      await connectors.disconnect(id);
    },
    cloud: cloudConnectors,
  };
  telemetry = new DesktopTelemetry({
    dataRoot: root,
    appVersion: app.getVersion(),
    platformOrigin,
    isEnabled: () => settings.telemetryEnabled(),
    isSignedIn: () => platform.signedIn,
    fetch: (input, init) => net.fetch(input instanceof URL ? input.href : input, init),
  });
  telemetry.identifyUser(platform.userId, platform.analyticsDistinctId);
  telemetry.captureStartup();
  const cloudSync = new CloudSync({ dataRoot, transport: platform.cloudTransport(), store });
  // createThumbnailFromPath reports the requested box from getSize() and keeps a Retina-scaled bitmap,
  // so re-decode it to read the real pixel size, then scale down to fit the box.
  const shareThumbnail = async (file: string, max: number) => {
    const image = await nativeImage.createThumbnailFromPath(file, { width: max, height: max });
    if (image.isEmpty()) return image;
    const flat = nativeImage.createFromBuffer(image.toPNG());
    const { width, height } = flat.getSize();
    const scale = Math.min(1, max / Math.max(width, height));
    return scale < 1
      ? flat.resize({ width: Math.round(width * scale), height: Math.round(height * scale), quality: 'best' })
      : flat;
  };
  const makeSharePreview = async (assetPath: string) => {
    const resolved = path.resolve(assetPath);
    const image = await shareThumbnail(resolved, 960);
    return image.isEmpty() ? undefined : image.toJPEG(80);
  };
  const studioMedia = async (request: Request): Promise<Response> => {
    try {
      const url = new URL(request.url);
      if (url.protocol !== 'studio-media:') return new Response('Not found', { status: 404 });
      if (url.hostname === 'poster') {
        return videoPosterResponse(videoPosters!, id => store.findAssetOwner(id), request);
      }
      if (url.hostname === 'image-preview') return imagePreviews.response(id => store.findAsset(id), request);
      if (url.hostname === 'agent-file') {
        const file = url.searchParams.get('path');
        if (!file || !mediaKindOf(file)) return new Response('Not found', { status: 404 });
        const allowedRoots = [path.join(dataRoot, 'agent'), store.assetDirectory];
        let matchedRoot: string | undefined;
        try {
          const realFile = await fs.realpath(file);
          for (const candidateRoot of allowedRoots) {
            const realRoot = await fs.realpath(candidateRoot).catch(() => path.resolve(candidateRoot));
            if (realFile === realRoot || realFile.startsWith(realRoot + path.sep)) {
              matchedRoot = realRoot;
              break;
            }
          }
        } catch {
          return new Response('Not found', { status: 404 });
        }
        if (!matchedRoot) return new Response('Forbidden', { status: 403 });
        return await mediaResponse({ path: file }, request, matchedRoot);
      }
      if (url.hostname === 'snapshot') {
        const name = decodeURIComponent(url.pathname.slice(1));
        if (!/^[a-f0-9]{64}\.webp$/.test(name)) return new Response('Not found', { status: 404 });
        return await mediaResponse(
          { path: path.join(dataRoot, 'cache', 'webpage-snapshots', name) },
          request,
          path.join(dataRoot, 'cache', 'webpage-snapshots'),
        );
      }
      if (url.hostname !== 'asset') return new Response('Not found', { status: 404 });
      const id = decodeURIComponent(url.pathname.slice(1));
      const asset = store.findAsset(id);
      if (asset?.kind === 'video') {
        const file = await videoPlayback.file(asset);
        return await mediaResponse(
          { path: file },
          request,
          file === asset.path ? store.assetDirectory : videoPlayback.directory,
        );
      }
      return await mediaResponse(asset, request, store.assetDirectory);
    } catch (error) {
      console.error('[studio-media]', request.url, error);
      return new Response('Media unavailable', { status: 404 });
    }
  };
  const canvasLocalView = createCanvasLocalView({
    store,
    dataRoot,
    makePreview: makeSharePreview,
    web: {
      distDirectory: path.join(app.getAppPath(), 'dist'),
      uploadDirectory: path.join(dataRoot, 'local-view', 'uploads'),
      downloadDirectory: webDownloadDirectory,
      media: studioMedia,
      connect: async (projectId, socket, valid, ownsUpload) => {
        const shadow = await createWebShadowWindow(projectId);
        webUploadOwners.set(shadow, ownsUpload);
        return attachWebSession(socket, shadow, valid);
      },
      desktopIdFor: webDesktopId,
    },
    staticDirectory: path.join(app.getAppPath(), 'dist-electron', 'local-view'),
    previewDirectory: path.join(dataRoot, 'local-view', 'previews'),
  });
  app.once('will-quit', () => {
    void canvasLocalView.close();
  });
  const shareService = new ShareService({
    dataRoot,
    assetDirectory: store.assetDirectory,
    platform,
    sync: cloudSync,
    makePreview: makeSharePreview,
    makeTiny: async assetPath => {
      const resolved = path.resolve(assetPath);
      const image = await shareThumbnail(resolved, 320);
      return image.isEmpty() ? undefined : image.toJPEG(70);
    },
    makeDisplay: async (assetPath, kind, signal) => {
      const resolved = path.resolve(assetPath);
      if (kind === 'image') {
        const source = nativeImage.createFromPath(resolved);
        if (source.isEmpty()) return undefined;
        const size = source.getSize();
        const extension = path.extname(resolved).toLowerCase();
        const stat = await fs.stat(resolved);
        if (
          (extension === '.jpg' || extension === '.jpeg' || extension === '.webp') &&
          size.width <= 2048 &&
          size.height <= 2048 &&
          stat.size <= 1.5 * 1024 * 1024
        )
          return undefined;
        const image = await shareThumbnail(resolved, 2048);
        return image.isEmpty() ? undefined : { data: image.toJPEG(85), mime: 'image/jpeg' };
      }
      if (kind !== 'video') return undefined;
      const temporary = await fs.mkdtemp(path.join(dataRoot, 'cloud', 'shares', '.display-'));
      const output = path.join(temporary, 'display.mp4');
      await runMedia(
        'ffmpeg',
        [
          '-v',
          'error',
          '-nostdin',
          '-i',
          resolved,
          '-map',
          '0:v:0',
          '-map',
          '0:a:0?',
          '-vf',
          "scale=-2:'min(720,ih)'",
          ...(await h264EncoderArgs({ crf: 24, pixFmt: 'yuv420p' })),
          '-c:a',
          'aac',
          '-b:a',
          '128k',
          '-movflags',
          '+faststart',
          '-y',
          output,
        ],
        { signal, timeoutMs: 1_800_000 },
      ).catch(async error => {
        await fs.rm(temporary, { recursive: true, force: true });
        throw error;
      });
      return { file: output, mime: 'video/mp4' };
    },
  });
  const agentProfileDirectory = () => path.join(dataRoot, 'agent', 'profile');
  let removedLoginNoticePending = false;
  const cloudCommands = new CloudCommands({
    store,
    sync: cloudSync,
    share: shareService,
    onOperation: operation => {
      for (const win of BrowserWindow.getAllWindows())
        if (!win.isDestroyed()) win.webContents.send('studio:cloud-operation', operation ?? null);
      cloudAutoSync.notifyOperation(operation);
    },
    loggedIn: () => platform.signedIn,
  });
  const cloudAutoSync = new CloudAutoSync({
    store,
    sync: cloudSync,
    commands: cloudCommands,
    loggedIn: () => platform.signedIn,
  });
  void cloudAutoSync.changed(store.current);
  app.once('will-quit', () => cloudAutoSync.dispose());
  void fs.rm(path.join(dataRoot, 'agent', 'profile', 'session.json'), { force: true }).catch(() => {});
  register('takeSkillDraft', () => skillDraftInbox.take() ?? null);
  // Cleared only on acknowledgement: the renderer that first asks may be reloaded.
  register('takeRemovedLoginNotice', (acknowledged?: boolean) => {
    if (acknowledged === true) removedLoginNoticePending = false;
    return removedLoginNoticePending;
  });
  register('platformAuth', async input => {
    if (input?.action === 'google-start') platformLoginWindow = getWindow();
    const result = await platform.authenticate(input);
    telemetry?.identifyUser(platform.userId, platform.analyticsDistinctId);
    if (input?.action === 'logout' || input?.action === 'google-cancel' || visibleAccount !== platform.userId)
      publishPlatformAccount();
    if (result.authenticated && input?.action !== 'google-poll') {
      const win = getWindow();
      if (win && !win.isDestroyed()) {
        if (win.isMinimized()) win.restore();
        win.show();
        if (process.platform === 'darwin') app.focus({ steal: true });
        win.focus();
      }
    }
    return result;
  });
  register('platformCommand', async input => {
    const args = platformCommandSchema.parse(input);
    const projectId = 'projectId' in args ? args.projectId : undefined;
    const validate = () => {
      if (projectId && store.currentId !== projectId) throw Error('画布已切换，请重新操作');
    };
    // The Platform panel's Generate shows the quote; that click is the user's own consent.
    validate();
    return platform.command(args, validate);
  });
  register('platformOpenWebsite', async (checkoutUrl?: unknown) => {
    if (checkoutUrl === undefined) return shell.openExternal(await platform.accountWebsiteUrl());
    if (
      checkoutUrl === PLATFORM_PRICING_URL ||
      checkoutUrl === PLATFORM_DOCS_URL_ZH ||
      checkoutUrl === PLATFORM_DOCS_URL_EN
    )
      return shell.openExternal(checkoutUrl);
    if (typeof checkoutUrl !== 'string') throw Error('无效支付地址');
    const url = new URL(checkoutUrl);
    if (!platform.trustedCheckoutUrl(url.href)) throw Error('不受信任的支付地址，请先刷新当前账号订单');
    return shell.openExternal(url.href);
  });
  const activeNotifications = new Set<Notification>();
  const completionNotifications = new GenerationNotifications(count => {
    if (quitting || !Notification.isSupported()) return;
    const notification = new Notification({
      title: `${distribution.appName} · 生成完成`,
      body: `${count === 1 ? '新的生成结果' : `${count} 个生成任务的结果`}已保存到本地，点击返回画布查看。`,
    });
    activeNotifications.add(notification);
    notification.on('click', () => {
      if (!getWindow() || getWindow().isDestroyed()) return;
      if (getWindow().isMinimized()) getWindow().restore();
      getWindow().show();
      getWindow().focus();
      app.focus({ steal: true });
    });
    notification.on('close', () => activeNotifications.delete(notification));
    notification.on('failed', () => activeNotifications.delete(notification));
    notification.show();
    if (getWindow() && !getWindow().isFocused()) app.dock?.bounce('informational');
  });
  jobs = new GenerationService(store, path.join(app.getAppPath(), 'public', 'fixtures'), {
    openkinoSessionToken: () => platform.sessionToken(),
    accountId: () => platform.userId,
    onSuccess: (projectId, taskId) => completionNotifications.completed(projectId, taskId),
    onWalletChanged: publishPlatformAccount,
    onTelemetry: (event, properties) => telemetry?.capture(event, properties),
    // The store could not record this task's end, so the canvas cannot show it;
    // the native error box is the one place the user sees the original error.
    onBackgroundFailure: (_projectId, taskId, error) =>
      dialog.showErrorBox(
        desktopMessage(locale(), 'native.generationStateFailed.title'),
        desktopMessage(locale(), 'native.generationStateFailed.detail', {
          taskId,
          error: error instanceof Error ? error.message : String(error),
        }),
      ),
    canApplyAgentResult: ({ sessionId, projectId }, limitedGrant) => {
      const grant = externalGrants.get(sessionId);
      if (grant && grant.projectId !== projectId) return false;
      if (limitedGrant && (sessionId.startsWith('external-') || sessionId.startsWith(`internal-edit-${projectId}-`)))
        return !grant || grant.access === 'edit';
      if (sessionId.startsWith('external-'))
        return agentResultAuthority.canApply(sessionId, externalBindings.get(sessionId));
      if (sessionId.startsWith(`internal-edit-${projectId}-`))
        return grant?.access === 'edit' && Boolean([...(externalBindings.get(sessionId) ?? [])].some(valid => valid()));
      return grant?.access === 'edit';
    },
  });
  // A main-frame read enrolls only the trusted desktop that made it. An
  // account transition or navigation invalidates the old subscription.
  let activityGeneration = 0;
  const subscribers = new WeakMap<BrowserWindow, { epoch: number; frame: Electron.WebFrameMain }>();
  const trusted = (win: BrowserWindow, frame: Electron.WebFrameMain) => {
    if (
      win.isDestroyed() ||
      win.webContents.isDestroyed() ||
      webShadows.has(win) ||
      !windows.has(win) ||
      win.webContents.mainFrame !== frame ||
      quitting ||
      nativeOperations.finishing
    )
      return false;
    const url = new URL(frame.url);
    const dev = process.env.VITE_DEV_SERVER_URL;
    return dev
      ? url.origin === new URL(dev).origin && url.pathname === new URL(dev).pathname
      : url.protocol === 'file:' && fileURLToPath(url) === path.join(app.getAppPath(), 'dist', 'index.html');
  };
  activity = new ProjectActivityCenter(
    store,
    agentChatService,
    jobs,
    () => platform.userId,
    signal => {
      if (signal === null) activityGeneration++;
      for (const [win] of desktopWindows()) {
        const sub = subscribers.get(win);
        if (!sub) continue;
        try {
          if (!trusted(win, sub.frame)) {
            subscribers.delete(win);
            continue;
          }
          if (signal === null || sub.epoch === accountEpoch)
            win.webContents.send('studio:activity', signal, activityGeneration);
          if (sub.epoch !== accountEpoch) subscribers.delete(win);
        } catch {
          subscribers.delete(win);
        }
      }
    },
  );
  register('activity:list', () => {
    const win = getWindow();
    const frame = win.webContents.mainFrame;
    if (!trusted(win, frame)) throw Error('Desktop required');
    subscribers.set(win, { epoch: accountEpoch, frame });
    return { generation: activityGeneration, projects: activity.list() };
  });
  register('activity:policy', () => {
    const win = getWindow();
    if (!trusted(win, win.webContents.mainFrame)) throw Error('Desktop required');
    return store.backgroundWrites;
  });
  register(
    'activity:setPolicy',
    async (request: import('../../../packages/shared/ipc/project-activity').BackgroundWrites) => {
      const win = getWindow();
      const frame = win.webContents.mainFrame;
      const epoch = accountEpoch;
      const before = store.backgroundWrites.revision;
      try {
        await store.setBackgroundWrites(request, () => {
          const sub = subscribers.get(win);
          if (epoch !== accountEpoch || sub?.epoch !== epoch || sub.frame !== frame || !trusted(win, frame))
            throw Error('Desktop session changed');
        });
      } finally {
        if (store.backgroundWrites.revision !== before) {
          if (store.backgroundWrites.paused) agentChatService.pauseBackgroundWrites();
          activity.policyChanged();
        }
      }
    },
  );
  register('activity:act', (input: unknown) => {
    const win = getWindow();
    const frame = win.webContents.mainFrame;
    const epoch = accountEpoch;
    return activity.act(input, () => {
      const sub = subscribers.get(win);
      if (epoch !== accountEpoch || sub?.epoch !== epoch || sub.frame !== frame || !trusted(win, frame))
        throw Error('Desktop session changed');
    });
  });
  const claudeConnection = new ClaudeConnectionStore(path.join(root, 'claude-connection.json'));
  await claudeConnection.load();
  const canvasFlushes = new CanvasEditPreparations();
  const canvasMedia = new CanvasMediaService(store);
  const projectTransfer = new ProjectTransfer(store, {
    chooseImport: async () => {
      const result = await showOpenDialog(getWindow(), {
        properties: ['openFile'],
        filters: [{ name: desktopText().projectFile(distribution.appName), extensions: ['json'] }],
      });
      return result.canceled ? undefined : result.filePaths[0];
    },
    chooseExport: async suggestedName => {
      const result = await showSaveDialog(getWindow(), {
        defaultPath: suggestedName,
        filters: [{ name: desktopText().projectFile(distribution.appName), extensions: ['json'] }],
      });
      return result.canceled ? undefined : result.filePath;
    },
  });
  const writeClipboardPng = async (png: Buffer) => {
    await clipboard.write([new ClipboardItem({ 'image/png': new Blob([new Uint8Array(png)], { type: 'image/png' }) })]);
  };
  const asrRuntimeRoot = app.isPackaged
    ? path.join(process.resourcesPath, 'asr')
    : path.join(app.getAppPath(), 'release', 'asr');
  const asrModels = localAsrModels(asrRuntimeRoot, dataRoot, (input, init) =>
    net.fetch(input instanceof URL ? input.href : input, init),
  );
  videoEditor = new FilmEditorView({
    preload: path.join(app.getAppPath(), 'dist-electron', 'film-editor-preload.cjs'),
    editorUrl: dir => filmHost.editorUrl(dir),
    warmUrl: () => filmHost.warmUrl(),
    language: locale(),
    onStatus: (owner, status) => {
      if (!owner.isDestroyed()) owner.webContents.send('studio:video-editor-status', status);
    },
  });
  editNodes = new EditNodes(store, filmHost, importAsset, {
    account: () => ({ id: platform.userId, epoch: accountEpoch }),
    drafting: id => !!videoEditor?.hasDraft(id),
    locale,
    mediaChanged: (projectId, nodeId) => editMediaChanged({ projectId, nodeId }),
    onExportCompleted: ({ ok, durationMs }) =>
      telemetry?.capture('editor_export_completed', { ok, duration_ms: durationMs }),
  });
  appBrowser = createAppBrowser({
    dataDir: dataRoot,
    locale,
    ownOrigins: () => [
      ...(process.env.VITE_DEV_SERVER_URL ? [new URL(process.env.VITE_DEV_SERVER_URL).origin] : []),
      ...ownLoopbackOrigins,
    ],
    tell: (projectId, state) => {
      for (const [win, selection] of windows)
        if (selection.currentId === projectId && !win.isDestroyed()) win.webContents.send('studio:app-browser', state);
    },
    importDownload: async (projectId, file, validate) => {
      // Near the middle of what the canvas shows now.
      const at = screenToWorld({ x: 640, y: 400 }, store.snapshot(projectId).viewport);
      const placed = await importCanvasFiles(
        store,
        projectId,
        importFilesSchema.parse({ operationId: randomUUID(), paths: [file.path], x: at.x, y: at.y }),
        randomUUID(),
        validate,
        { webSource: { url: file.url, page: file.page } },
      );
      // The project keeps its own copy; the browser's download folder is only a staging place.
      await fs.rm(path.dirname(file.path), { recursive: true, force: true });
      return placed.nodeIds;
    },
    focusAddress: projectId => {
      for (const [win, selection] of windows)
        if (selection.currentId === projectId && !win.isDestroyed())
          win.webContents.send('studio:app-browser-focus-address');
    },
    toggleAgentPanel: win => {
      if (!win.isDestroyed()) win.webContents.send('studio:toggle-agent-panel');
    },
    openBrowserSettings: win => {
      if (!win.isDestroyed()) win.webContents.send('studio:app-browser-open-settings');
    },
    log: line => console.warn(line),
  });
  const browser = appBrowser;
  appBrowserAgent = createAppBrowserAgent({
    browser: {
      state: projectId => browser.state(projectId),
      open: (projectId, text) => browser.open(projectId, null, text),
      close: (projectId, tabId) => browser.close(projectId, tabId),
      select: (projectId, tabId) => browser.select(projectId, tabId),
      go: (projectId, tabId, text, canWriteCanvas) => {
        browser.go(projectId, null, tabId, text, { kind: 'agent', canWriteCanvas });
      },
      back: (projectId, tabId) => browser.back(projectId, tabId),
      forward: (projectId, tabId) => browser.forward(projectId, tabId),
      pageOf: (projectId, tabId) => browser.pageOf(projectId, tabId),
      isShown: (projectId, tabId) => browser.isShown(projectId, tabId),
      drivenBy: (projectId, tabId, agent, canWriteCanvas) => browser.drivenBy(projectId, tabId, agent, canWriteCanvas),
      holdPosts: (projectId, tabId, ms, agent, canWriteCanvas) =>
        browser.holdPosts(projectId, tabId, ms, agent, canWriteCanvas),
      allowPosts: (projectId, tabId, ms, action) => browser.allowPosts(projectId, tabId, ms, action),
      askToSend: ask => browser.askToSend(ask),
      showCursor: (projectId, tabId, event) => browser.showCursor(projectId, tabId, event),
    },
    driverOf: contents => appBrowserDriverOf(contents),
    show: (projectId, tabId) => {
      for (const [win, selection] of windows)
        if (selection.currentId === projectId && !win.isDestroyed())
          win.webContents.send('studio:app-browser-show', tabId);
    },
    paceMs: 380,
    log: line => console.warn(line),
  });
  ipcMain.on('film:back', event => {
    videoEditor!.ownerOfPage(event.sender).webContents.send('studio:video-editor-back');
  });
  ipcMain.on('film:title', event => {
    const origin = videoEditor!.tryOriginOfPage(event.sender);
    event.returnValue = origin
      ? (store.snapshot(origin.projectId).nodes.find(node => node.id === origin.nodeId)?.title ?? '')
      : '';
  });
  ipcMain.handle('film:rename', (event, name: string) => {
    const { projectId, nodeId } = videoEditor!.originOfPage(event.sender);
    return editNodes!.rename(projectId, nodeId, name);
  });
  ipcMain.handle('film:canvas-media', async event => {
    const { projectId, nodeId } = videoEditor!.originOfPage(event.sender);
    return Promise.all(
      (await editNodes!.canvasMedia(projectId, nodeId)).map(async ({ file, ...item }) => ({
        ...item,
        thumb: item.kind === 'audio' ? undefined : await referenceThumbnail(file),
      })),
    );
  });
  ipcMain.handle('film:canvas-add', async (event, ids: string[]) => {
    const { projectId, nodeId } = videoEditor!.originOfPage(event.sender);
    await editNodes!.addCanvasMedia(projectId, nodeId, ids);
  });
  // The editor's 资产库: every project's media results, the list Home's and the canvas's 资产 show (one page, newest first).
  ipcMain.handle('film:library-media', async event => {
    const { projectId, nodeId } = videoEditor!.originOfPage(event.sender);
    const page = await history.query({ scope: 'all', projectId, limit: HISTORY_PAGE_LIMIT });
    const items = page.items.filter(item => item.asset && ['image', 'video', 'audio'].includes(item.asset.kind));
    return Promise.all(
      items.map(async item => {
        const source = { projectId: item.sourceProjectId, assetId: item.asset!.id };
        const asset = store.snapshot(source.projectId).assets[source.assetId];
        return {
          id: `${source.projectId}/${source.assetId}`,
          name: item.title || asset.name,
          kind: asset.kind as 'image' | 'video' | 'audio',
          ...(asset.duration ? { durationMs: Math.round(asset.duration * 1000) } : {}),
          thumb:
            asset.kind === 'audio'
              ? undefined
              : await referenceThumbnail(
                  path.isAbsolute(asset.path) ? asset.path : path.join(store.assetDirectory, asset.path),
                ),
          added: await editNodes!.hasFilmAsset(projectId, nodeId, source),
        };
      }),
    );
  });
  ipcMain.handle('film:library-add', async (event, ids: string[]) => {
    const { projectId, nodeId } = videoEditor!.originOfPage(event.sender);
    await editNodes!.addLibraryMedia(
      projectId,
      nodeId,
      ids.map(id => {
        const [sourceProjectId, assetId] = id.split('/');
        return { projectId: sourceProjectId, assetId };
      }),
    );
  });
  ipcMain.handle('film:video-exports-queued', (event, jobIds: string[], rev: string) => {
    const { projectId, nodeId } = videoEditor!.originOfPage(event.sender);
    for (const jobId of jobIds)
      void editNodes!
        .takeStudioExport(projectId, nodeId, jobId, rev)
        .catch(error => console.error('剪辑台导出未能回到画布', jobId, error));
  });
  register('mirroredEdit', () => {
    const view = getWindow(),
      selection = windows.get(view);
    if (!selection || !webShadows.has(view)) return null;
    const nodeId = editIntent.get(editIntentKey(selection));
    return nodeId && store.snapshot(selection.currentId).nodes.some(node => node.id === nodeId) ? { nodeId } : null;
  });
  register('appBrowser', async (input: unknown) => {
    const request = appBrowserRequestSchema.parse(input);
    const owner = getWindow();
    const projectId = windows.get(owner)!.currentId;
    const browser = appBrowser!;
    if (request.action === 'state') return browser.state(projectId);
    if (request.action === 'open') return browser.open(projectId, owner, request.text ?? null);
    if (request.action === 'close') return browser.close(projectId, request.tabId);
    if (request.action === 'select') return browser.select(projectId, request.tabId);
    if (request.action === 'reorder') return browser.reorder(projectId, request.tabId, request.toIndex);
    if (request.action === 'go') return browser.go(projectId, owner, request.tabId ?? null, request.text);
    if (request.action === 'back') return browser.back(projectId, request.tabId ?? null);
    if (request.action === 'forward') return browser.forward(projectId, request.tabId ?? null);
    if (request.action === 'reload') return browser.reload(projectId, request.tabId ?? null);
    if (request.action === 'stop') return browser.stop(projectId, request.tabId ?? null);
    if (request.action === 'focus') return browser.focus(projectId);
    if (request.action === 'place')
      return browser.place(owner, projectId, request.bounds, {
        raise: request.raise,
        floatingAgentDock: request.floatingAgentDock,
      });
    if (request.action === 'snapshot') return browser.snapshot(projectId);
    if (request.action === 'focus_scope') return browser.setHostFocusScope(owner, request.scope);
    if (request.action === 'take_over') return browser.takeOver(projectId, request.tabId, request.held);
    if (request.action === 'reveal_download') {
      const download = browser.download(projectId, request.downloadId);
      if (download?.path) shell.showItemInFolder(download.path);
      return;
    }
    if (request.action === 'menu') return appBrowserMenu(owner, projectId, request, canvasTools.browser.accounts);
    if (request.action === 'profile_menu') {
      const zh = locale() === 'zh-CN';
      const summary = platform.accountSummary;
      const items: Electron.MenuItemConstructorOptions[] = [];
      const currentState = browser.state(projectId);
      const currentTab = currentState.tabs.find(t => t.id === currentState.active);
      const currentSite = currentTab?.address.text ? normalizeCookieImportTargetUrl(currentTab.address.text) : null;
      if (currentSite) {
        const allAccounts = await canvasTools.browser.accounts.list().catch(() => []);
        const siteAccounts = allAccounts.filter(acct => {
          const norm = acct.url ? normalizeCookieImportTargetUrl(acct.url) : null;
          return norm?.siteDomain === currentSite.siteDomain && Boolean(acct.lastLoginAt) && !acct.pendingLogin;
        });
        if (siteAccounts.length > 0) {
          items.push({
            label: zh ? `${currentSite.siteDomain} 浏览器账号` : `${currentSite.siteDomain} browser accounts`,
            enabled: false,
          });
          for (const acct of siteAccounts) {
            const icon = circularMenuAvatarIcon(acct.avatarDataUrl);
            items.push({
              label: acct.name.replaceAll('&', '&&'),
              type: 'radio',
              checked: acct.active === true,
              ...(icon ? { icon } : {}),
              click: () => {
                void canvasTools.browser.accounts.activate(acct.id).catch((error: unknown) => {
                  dialog.showErrorBox(
                    zh ? '内置浏览器' : 'Built-in Browser',
                    error instanceof Error ? error.message : String(error),
                  );
                });
              },
            });
          }
          items.push({ type: 'separator' });
        }
      }
      if (summary) {
        const platformIcon = circularMenuAvatarIcon(summary.avatarDataUrl);
        items.push(
          {
            label: (summary.name ? `${summary.name} · ${summary.email}` : summary.email).replaceAll('&', '&&'),
            enabled: false,
            ...(platformIcon ? { icon: platformIcon } : {}),
          },
          {
            label: zh ? '账号与积分…' : 'Account && credits…',
            click: () => {
              if (!owner.isDestroyed()) owner.webContents.send('studio:open-platform-account');
            },
          },
        );
      } else {
        items.push(
          { label: zh ? '游客（未登录）' : 'Guest (not signed in)', enabled: false },
          {
            label: zh ? '使用 Google 登录 OpenKino…' : 'Sign in with Google…',
            click: () => {
              if (!owner.isDestroyed()) owner.webContents.send('studio:open-platform-account');
            },
          },
        );
      }
      items.push(
        { type: 'separator' },
        {
          label: zh ? '管理与导入网站登录态…' : 'Manage && import browser logins…',
          click: () => {
            if (!owner.isDestroyed()) owner.webContents.send('studio:app-browser-open-settings');
          },
        },
      );
      Menu.buildFromTemplate(items).popup({ window: owner, x: Math.round(request.x), y: Math.round(request.y) });
      return;
    }
  });
  register('videoEditor', async (input: unknown) => {
    const request = videoEditorRequestSchema.parse(input);
    const owner = getWindow();
    if (request.action === 'status') return videoEditor!.status(owner);
    if (request.action === 'warm') {
      void videoEditor!.warm(owner).catch(error => console.error('[openkino] videoEditor warm failed:', error));
      return { ok: true };
    }
    if (request.action === 'resize') return videoEditor!.resize(owner, request.bounds);
    if (request.action === 'cover') return videoEditor!.cover(owner, request.covered);
    if (request.action === 'agent_panel') return;
    if (request.action === 'agent_running') return videoEditor!.agentRunning(owner, request.running);
    if (request.action === 'hide') return hideWindowEditor(owner);
    if (request.action === 'inspect_export' || request.action === 'resume_export') {
      // register() also checks the sender's main frame. No web shadow,
      // editor iframe, external binding or former turn can grant this write.
      const frame = owner.webContents.mainFrame;
      const selection = store.navigationToken;
      const validate = () => {
        if (
          owner.isDestroyed() ||
          owner.webContents.isDestroyed() ||
          webShadows.has(owner) ||
          windowContext.getStore() !== owner ||
          !windows.has(owner) ||
          owner.webContents.mainFrame !== frame ||
          store.navigationToken !== selection ||
          quitting ||
          nativeOperations.finishing
        )
          throw new ToolRecoveryError('PERMISSION_CHANGED', 'This desktop request is no longer current.');
        const url = new URL(frame.url);
        const dev = process.env.VITE_DEV_SERVER_URL;
        if (
          dev
            ? url.origin !== new URL(dev).origin || url.pathname !== new URL(dev).pathname
            : url.protocol !== 'file:' || fileURLToPath(url) !== path.join(app.getAppPath(), 'dist', 'index.html')
        )
          throw new ToolRecoveryError('PERMISSION_DENIED', 'Trusted desktop required.');
      };
      validate();
      const confirm = async (digest: string) => {
        validate();
        const project = store.get(request.projectId);
        const node = editNodes!.node(request.projectId, request.nodeId);
        const clean = (text: string) =>
          text.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, ' ').slice(0, 200);
        const zh = locale() === 'zh-CN';
        const choice = await dialog.showMessageBox(owner, {
          type: 'question',
          message: zh ? '将已校验的导出添加到原项目？' : 'Publish this verified export to its original project?',
          detail: [
            clean(project.name),
            clean(node.title),
            request.projectId,
            request.nodeId,
            clean(request.exportId),
            request.base,
            'SHA-256 ' + digest,
          ].join('\n'),
          buttons: zh ? ['取消', '发布本次导出'] : ['Cancel', 'Publish this export'],
          defaultId: 0,
          cancelId: 0,
        });
        validate();
        return choice.response === 1;
      };
      return editNodes!.recoverExport(request, validate, request.action === 'resume_export' ? confirm : undefined);
    }
    requireProject(request.projectId);
    if (request.action === 'media_previews') return [];
    if (request.action === 'open') {
      const { projectId, nodeId } = request;
      const opened = windows.get(owner);
      if (opened && !webShadows.has(owner))
        editIntent.set(editIntentKey({ desktopId: opened.desktopId, currentId: projectId }), nodeId);
      const status = await videoEditor!.open(
        owner,
        {
          projectId,
          nodeId,
          editorId: editNodes!.node(projectId, nodeId).edit.projectId,
          dir: editNodes!.filmDirectory(projectId, nodeId),
        },
        request.bounds,
      );
      editNodes!.watchTimeline(projectId, nodeId);
      return status;
    }
    if (request.action === 'create_from_nodes')
      return editNodes!.createFromNodes(request.projectId, request.nodeIds, { order: request.order });
    if (request.action === 'create_empty')
      return editNodes!.createEmpty(
        request.projectId,
        { x: request.x, y: request.y },
        desktopText().edit,
        request.parentId,
        request.insert,
      );
    if (request.action === 'add_media')
      return editNodes!.addCanvasMedia(request.projectId, request.editNodeId, request.nodeIds);
    if (request.action === 'format') return editNodes!.format(request.projectId, request.nodeId);
    if (request.action === 'set_ratio') return editNodes!.setRatio(request.projectId, request.nodeId, request.ratio);
    return editNodes!.exportFilm(request.projectId, request.nodeId);
  });
  const editorToolHost: VideoEditorToolHost = {
    readFilm: (projectId, nodeId, access) => editNodes!.readFilm(projectId, nodeId, access),
    editorSelection: (projectId, nodeId) => videoEditor?.selectionOf(projectId, nodeId) ?? null,
    applyOps: (projectId, nodeId, base, ops, access) => editNodes!.applyOps(projectId, nodeId, base, ops, access),
    exportFilm: (projectId, nodeId, access) => editNodes!.exportFilm(projectId, nodeId, undefined, access),
    agentFocus: (projectId, nodeId) => {
      for (const [win, selection] of windows)
        if (!win.isDestroyed() && selection.currentId === projectId)
          win.webContents.send('studio:agent-touched', projectId, [nodeId], 'editor');
    },
    openEditNode: projectId => {
      const owner = windowContext.getStore();
      for (const target of owner ? [owner] : windows.keys()) {
        const shown = target.isDestroyed() ? undefined : videoEditor!.visibleProject(target);
        const origin = shown ? videoEditor!.originOf(shown) : undefined;
        if (origin?.projectId === projectId) return origin.nodeId;
      }
      return undefined;
    },
    listEdits: (projectId, scoped) => {
      const project = store.get(projectId);
      const open = new Set(
        scoped
          ? []
          : [...windows.keys()]
              .map(target => (target.isDestroyed() ? undefined : videoEditor!.visibleProject(target)))
              .filter(Boolean),
      );
      return project.nodes.filter(isEditNode).map(node => ({
        nodeId: node.id,
        title: node.title,
        open: open.has(node.edit.projectId),
        exports: mediaVersionIds(project, node).length,
        durationSeconds: node.edit.summary?.durationSeconds,
        clips: node.edit.summary?.clips,
      }));
    },
    listLibrary: options => editNodes!.listLibrary(options),
    addLibraryItem: (projectId, editNodeId, itemPath) => editNodes!.addLibraryItem(projectId, editNodeId, itemPath),
    createFromNodes: (projectId, nodeIds, options) => editNodes!.createFromNodes(projectId, nodeIds, options),
    addCanvasMedia: (projectId, editNodeId, nodeIds) => editNodes!.addCanvasMedia(projectId, editNodeId, nodeIds),
    captureWebpageStill: (projectId, editNodeId, input, signal, validate) =>
      editNodes!.captureWebpageStill(projectId, editNodeId, input, signal, validate),
    renderWebpageVideo: (projectId, editNodeId, input, signal, validate) =>
      editNodes!.renderWebpageVideo(projectId, editNodeId, input, signal, validate),
    open: async (projectId, nodeId) => {
      if (!getWindow()) throw new Error('HEADLESS_UI_REQUIRED: open_edit 需要 OpenKino 桌面窗口；请先打开桌面。');
      const bound = windowContext.getStore(),
        boundSelection = bound && windows.get(bound);
      // A browser tab that connects after this event reads the intent instead (mirroredEdit).
      if (boundSelection)
        editIntent.set(editIntentKey({ desktopId: boundSelection.desktopId, currentId: projectId }), nodeId);
      for (const target of projectViews(windows, projectId, windowContext.getStore()))
        if (!target.isDestroyed()) target.webContents.send('studio:edit-node', { type: 'open', projectId, nodeId });
    },
  };
  const embeddedBrowserCredentials: EmbeddedBrowserCredentials = {
    openLoginTab: url => {
      const targetWin =
        windowContext.getStore() ??
        BrowserWindow.getFocusedWindow() ??
        [...windows.keys()].find(win => !win.isDestroyed()) ??
        null;
      const selection = targetWin ? windows.get(targetWin) : undefined;
      const projectId = selection?.currentId ?? store.list()[0]?.id;
      if (!projectId) throw new Error('No open project available for the built-in browser.');
      const tabId = browser.open(projectId, targetWin, url, { front: true });
      if (!tabId)
        throw new Error('This project has reached the maximum number of browser tabs (12). Close a tab first.');
      for (const [win, bound] of windows) {
        if (bound.currentId === projectId && !win.isDestroyed()) {
          win.webContents.send('studio:app-browser-open-tab', tabId);
        }
      }
    },
    importCookies: async (cookies, targetSite, options) => {
      const written = await setSessionCookies(browser.session(), cookies);
      if (options?.reload === true) {
        browser.reloadMatching(url => {
          try {
            return cookieMatchesTargetSite(new URL(url).hostname, targetSite);
          } catch {
            return false;
          }
        });
      }
      return written;
    },
    clearSiteCookies: async (targetSite, options) => {
      await clearSessionCookiesForSite(browser.session(), targetSite);
      if (options?.reload !== false) {
        browser.reloadMatching(url => {
          try {
            return cookieMatchesTargetSite(new URL(url).hostname, targetSite);
          } catch {
            return false;
          }
        });
      }
    },
    readCookies: targetSite => readSessionCookies(browser.session(), targetSite),
    reloadSite: targetSite => {
      browser.reloadMatching(url => {
        try {
          return cookieMatchesTargetSite(new URL(url).hostname, targetSite);
        } catch {
          return false;
        }
      });
    },
    reloadAllTabs: () => {
      browser.reloadMatching(() => true);
    },
    clearBrowserStorage: () => browser.clearData(),
    onAccountsChanged: () => {
      for (const win of windows.keys()) {
        if (!win.isDestroyed()) win.webContents.send('studio:browser-accounts-changed');
      }
    },
    vault: {
      encrypt: plaintext => {
        if (!safeStorage.isEncryptionAvailable())
          throw new Error('System keychain encryption is unavailable for saving browser account snapshots.');
        return safeStorage.encryptString(plaintext);
      },
      decrypt: ciphertext => {
        if (!safeStorage.isEncryptionAvailable())
          throw new Error('System keychain encryption is unavailable for reading browser account snapshots.');
        return safeStorage.decryptString(ciphertext);
      },
    },
  };
  const canvasTools = new CanvasAgentTools({
    store,
    library,
    locale,
    receiptRoot: path.join(root, 'canvas-agent-operations'),
    authorizeNonVideoGeneration,
    videoAutoApproved: () => settings.generationApprovals().video,
    transcriptions: canvasTranscriptions,
    downloadUrl: downloadUrlMedia,
    appBrowserAgent,
    embeddedBrowserCredentials,
    videoEditor: editorToolHost,
    platformCommand: (input, validate) => platform.command(input, validate),
    sharePublish: async options => {
      options.signal?.throwIfAborted();
      const onAbort = () => cloudCommands.cloudCancel();
      options.signal?.addEventListener('abort', onAbort, { once: true });
      try {
        telemetry?.capture('cloud_share_triggered');
        const { share } = await cloudCommands.sharePublish(options);
        return share;
      } finally {
        options.signal?.removeEventListener('abort', onAbort);
      }
    },
    connectors: connectorToolsHost,
    videoPreviewBusy: () => quitting || closeInProgress || nativeOperations.finishing || nativeOperations.recovering,
    nativeVisionBusy: () => quitting || closeInProgress || nativeOperations.finishing || nativeOperations.recovering,
    onNativeIndexChanged: projectId => {
      for (const win of windows.keys()) if (!win.isDestroyed()) win.webContents.send('studio:native-index', projectId);
    },
    cancelTask: (taskId, projectId) => jobs.cancel(taskId, projectId),
    recoverTask: (taskId, projectId, validate) => jobs.resume(taskId, projectId, validate),
    isTaskActive: taskId => jobs.isTaskActive(taskId),
    canReadTask: task => jobs.canReadTask(task),
    onAgentTouched: (projectId, nodeIds, surface) => {
      for (const [win, selection] of windows)
        if (!win.isDestroyed() && selection.currentId === projectId)
          win.webContents.send('studio:agent-touched', projectId, nodeIds, surface);
    },
    onToolCalled: ({ tool, ok, durationMs }) =>
      telemetry?.capture('agent_tool_called', { tool, ok, duration_ms: durationMs }),
    onStepRunsChanged: projectId => {
      for (const [win, selection] of windows)
        if (!win.isDestroyed() && selection.currentId === projectId)
          win.webContents.send('studio:canvas-step-runs', projectId);
    },
    audioDefaults: () => configuredGeneration('audio', { ...settings.get(), platformManaged: false }),
    imageDefaults: () => configuredGeneration('image', { ...settings.get(), platformManaged: false }),
    videoDefaults: () => configuredGeneration('video', { ...settings.get(), platformManaged: false }),
    textDefaults: () => configuredGeneration('text', { ...settings.get(), platformManaged: false }),
    asrDefaults: () => asrModels.status(),
    agentDefaults: () => resolveDefaultAgentSelection(settings.get()),
    getCanvasGrant: (sessionId, projectId) => {
      const grant = externalGrants.get(sessionId);
      if (!grant || grant.projectId !== projectId) throw new Error('画布授权已失效，请重新连接');
      return grant;
    },
    prepareVideo: (projectId, nodeId, signal) => jobs.prepareCanvasVideo(projectId, nodeId, signal),
    quoteNonVideo: (projectId, nodeId, signal) => jobs.quoteCanvasNonVideo(projectId, nodeId, signal),
    quoteGeneration: (projectId, nodeId, signal) => jobs.quoteCanvasGeneration(projectId, nodeId, signal),
    generateVideo: request => jobs.generatePreparedCanvasVideo(request),
    discardVideoPlan: planId => jobs.discardCanvasVideoPlan(planId),
    credentialVersion: () => jobs.paidCredentialVersion(),
    beforeWrite: async (projectId, annotationOperationId) => {
      const targets = [...windows].filter(
        ([win, selection]) => !win.isDestroyed() && selection.currentId === projectId,
      );
      if (
        quitting ||
        nativeOperations.finishing ||
        (!targets.length && !headlessStartup && !store.hasTurnWriter(projectId))
      )
        throw new CanvasEditPreparationError('unavailable');
      const results = await Promise.all(
        targets.map(([win]) =>
          canvasFlushes.request(win.webContents.id, id =>
            win.webContents.send('studio:canvas-prepare-edit', id, projectId, annotationOperationId),
          ),
        ),
      );
      assertCanvasEditPrepared(results);
    },
    generate: async ({ project, nodeId, taskId, signal, validate, paidCredentialVersion, origin, paymentCheck }) =>
      jobs.generateForRun({
        projectId: project.id,
        nodeId,
        taskId,
        baseline: project,
        canvasAgent: true,
        canvasAgentOrigin: origin,
        allowPaid: true,
        paidCredentialVersion,
        signal,
        validateProject: validate,
        paymentCheck,
      }),
    headlessCanvasView: async (projectId, request, signal) => {
      await rendererReady;
      signal.throwIfAborted();
      store.snapshot(projectId);
      const desktopId = await webDesktopId(projectId);
      const target = new BrowserWindow({
        show: false,
        width: 1280,
        height: 800,
        backgroundColor: '#080808',
        webPreferences: {
          devTools: false,
          preload: path.join(app.getAppPath(), 'dist-electron', 'preload.cjs'),
          contextIsolation: true,
          sandbox: true,
          nodeIntegration: false,
          webSecurity: true,
          webviewTag: true,
          backgroundThrottling: false,
          ...(process.platform === 'win32' ? { offscreen: true } : {}),
          additionalArguments: [`--studio-desktop-id=${desktopId}`],
        },
      });
      (webpageCards ??= createCanvasHtmlCards(dataRoot)).attachOwner(target.webContents, () => {});
      webShadows.add(target);
      registerProjectWindow(target, projectId, desktopId);
      if (process.platform === 'win32') {
        target.webContents.setFrameRate(60);
        target.webContents.on('paint', () => {});
      }
      const valid = () =>
        !target.isDestroyed() && !target.webContents.isDestroyed() && windows.get(target)?.currentId === projectId;
      try {
        if (process.env.VITE_DEV_SERVER_URL) await target.loadURL(`${process.env.VITE_DEV_SERVER_URL}#canvas`);
        else await target.loadFile(path.join(app.getAppPath(), 'dist', 'index.html'), { hash: 'canvas' });
        const deadline = Date.now() + 15000;
        while (!signal.aborted && valid() && mountedCanvas.get(target) !== projectId && Date.now() < deadline)
          await new Promise(resolve => setTimeout(resolve, 50));
        signal.throwIfAborted();
        if (!valid() || mountedCanvas.get(target) !== projectId) throw new Error('画布尚未准备好');
        const view = canvasViews.bind({
          sender: target.webContents.id,
          currentProject: () => (valid() ? projectId : undefined),
          send: (id, pid, req) => target.webContents.send('studio:canvas-view', id, pid, req),
          cancel: id => {
            if (valid()) target.webContents.send('studio:canvas-view-cancel', id);
          },
          onClose: callback => {
            target.once('closed', callback);
            return () => {
              target.removeListener('closed', callback);
            };
          },
        });
        const state = await view(projectId, request, signal);
        await target.webContents.executeJavaScript(
          'document.fonts.ready.then(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))',
        );
        const image = await target.webContents.capturePage(undefined, { stayHidden: true });
        const png = image.toPNG();
        if (image.isEmpty() || !png.length) throw new Error('画布截图为空');
        return { state, png };
      } finally {
        mountedCanvas.delete(target);
        webShadows.delete(target);
        windows.delete(target);
        if (!target.isDestroyed()) target.destroy();
      }
    },
  });
  const canvasViews = new CanvasViewBridge();
  await canvasTools.pruneAcknowledgedEdits();
  register('browserAccounts:list', () => canvasTools.browser.accounts.list());
  register('browserAccounts:importSources', () => canvasTools.browser.accounts.importSources());
  register('browserAccounts:scanImportSources', (input: BrowserImportScanInput) =>
    canvasTools.browser.accounts.scanImportSources(input),
  );
  register('browserAccounts:importCookies', (input: BrowserImportInput) =>
    canvasTools.browser.accounts.importCookies(input),
  );
  register('browserAccounts:importBatch', (input: BrowserBatchImportInput) =>
    canvasTools.browser.accounts.importBatch(input),
  );
  register('browserAccounts:add', (name: string, url: string) => canvasTools.browser.accounts.add(name, url));
  register('browserAccounts:finishLogin', (id: string) => canvasTools.browser.accounts.finishLogin(id));
  register('browserAccounts:cancelLogin', (id: string) => canvasTools.browser.accounts.cancelLogin(id));
  register('browserAccounts:relogin', (id: string) => canvasTools.browser.accounts.relogin(id));
  register('browserAccounts:activate', (id: string) => canvasTools.browser.accounts.activate(id));
  register('browserAccounts:openUrl', (url: string) => canvasTools.browser.accounts.openUrl(url));
  register('browserAccounts:rename', (id: string, name: string) => canvasTools.browser.accounts.rename(id, name));
  register('browserAccounts:remove', (id: string) => canvasTools.browser.accounts.remove(id));
  register('canvasStepRuns', input => canvasTools.desktopStepRuns(input));
  const annotationSaves = new ImageAnnotationSaves(path.join(root, 'image-annotation-saves'), {
    prepare: source => canvasTools.desktopAnnotationPrepare(source),
    commit: (request, signal) => canvasTools.desktopAnnotationCommit(request, signal),
    status: request => canvasTools.desktopAnnotationStatus(request),
  });
  const annotationLifetimes = new Map<number, AbortController>();
  const annotationLifetime = () => {
    const win = windowContext.getStore()!;
    let lifetime = annotationLifetimes.get(win.id);
    if (!lifetime) {
      lifetime = new AbortController();
      annotationLifetimes.set(win.id, lifetime);
      const captured = lifetime;
      win.once('closed', () => {
        captured.abort();
        annotationLifetimes.delete(win.id);
      });
    }
    return lifetime.signal;
  };
  register('prepareImageAnnotation', input => {
    const args = annotationSaveSourceSchema.parse(input);
    requireProject(args.projectId);
    return annotationSaves.prepare(args);
  });
  register('commitImageAnnotation', input => {
    const args = annotationSaveCommitSchema.parse(input);
    requireProject(args.projectId);
    return annotationSaves.commit(args, annotationLifetime());
  });
  register('imageAnnotationSaveStatus', input => {
    const args = annotationSaveStatusSchema.parse(input);
    requireProject(args.projectId);
    return annotationSaves.status(args);
  });
  register('cancelImageAnnotationSave', input => {
    const args = annotationSaveStatusSchema.parse(input);
    requireProject(args.projectId);
    return annotationSaves.cancel(args);
  });
  register('acknowledgeImageAnnotationSave', input => {
    const args = annotationSaveStatusSchema.parse(input);
    requireProject(args.projectId);
    return annotationSaves.acknowledge(args, () => requireProject(args.projectId));
  });
  const cutoutOwners = new Map<number, { key: string; signal: AbortController }>();
  const cutoutOwner = () => {
    const win = windowContext.getStore()!;
    let owner = cutoutOwners.get(win.id);
    if (!owner) {
      owner = { key: `ui-cutout-${win.id}`, signal: new AbortController() };
      cutoutOwners.set(win.id, owner);
      const captured = owner;
      win.once('closed', () => {
        captured.signal.abort();
        canvasTools.releaseCutoutOwner(captured.key);
        cutoutOwners.delete(win.id);
      });
    }
    return owner;
  };
  register('previewCutout', input => {
    requireProject(input?.projectId);
    const owner = cutoutOwner();
    return canvasTools.desktopCutoutPreview(input, owner.key, owner.signal.signal);
  });
  register('inspectCutout', input => {
    requireProject(input?.projectId);
    const owner = cutoutOwner();
    return canvasTools.desktopCutoutInspect(input, owner.key, owner.signal.signal);
  });
  register('commitCutout', input => {
    requireProject(input?.projectId);
    const owner = cutoutOwner();
    return canvasTools.desktopCutoutCommit(input, owner.key, owner.signal.signal);
  });
  register('closeCutout', () => {
    const owner = cutoutOwner();
    canvasTools.releaseCutoutOwner(owner.key);
  });
  register('cutoutStatus', input => {
    requireProject(input?.projectId);
    return canvasTools.desktopCutoutStatus(input, cutoutOwner().key);
  });
  register('localAsrModel', input => asrModels.command(input));
  register('canvasTranscription', input => {
    requireProject(input?.projectId);
    const projectId = store.currentId;
    const navigation = store.navigationToken;
    return canvasTranscriptions.start(input, project => {
      requireProject(project.id);
      if (project.id !== projectId || store.navigationToken !== navigation) throw new Error('画布已切换');
    });
  });
  register('localMediaCapabilities', async () => ({ interpolation: await localVTAvailability() }));
  register('localMediaStatus', input => {
    requireProject(input?.projectId);
    return canvasTools.desktopLocalMediaStatus(input, cutoutOwner().key);
  });
  const localMediaJobs = new Map<string, { projectId: string; controller: AbortController }>();
  register('localMediaEdit', async input => {
    const args = desktopLocalMediaSchema.parse(input);
    requireProject(args.projectId);
    const owner = cutoutOwner(),
      key = `${owner.key}:${args.operationId}`;
    if (localMediaJobs.has(key)) throw Error('本机处理正在进行，请等待原操作');
    const controller = new AbortController();
    localMediaJobs.set(key, { projectId: args.projectId, controller });
    try {
      return await canvasTools.desktopLocalMedia(
        args,
        owner.key,
        AbortSignal.any([controller.signal, owner.signal.signal]),
      );
    } finally {
      localMediaJobs.delete(key);
    }
  });
  register('cancelLocalMedia', input => {
    const args = desktopLocalMediaSchema.pick({ projectId: true, operationId: true }).parse(input);
    requireProject(args.projectId);
    const job = localMediaJobs.get(`${cutoutOwner().key}:${args.operationId}`);
    if (job?.projectId === args.projectId) {
      job.controller.abort(Error('本机处理已取消'));
      return { cancelled: true };
    }
    return { cancelled: false };
  });
  const enhanceOwners = new Map<
    number,
    { key: string; lifetime: AbortController; jobs: Map<string, { projectId: string; abort: AbortController }> }
  >();
  const enhanceOwner = () => {
    const win = windowContext.getStore()!;
    let owner = enhanceOwners.get(win.id);
    if (!owner) {
      owner = { key: `ui-enhance-${win.id}`, lifetime: new AbortController(), jobs: new Map() };
      enhanceOwners.set(win.id, owner);
      const captured = owner;
      win.once('closed', () => {
        captured.lifetime.abort();
        for (const job of captured.jobs.values()) job.abort.abort();
        enhanceOwners.delete(win.id);
      });
    }
    return owner;
  };
  register('prepareImageEnhance', input => {
    requireProject(input?.projectId);
    return canvasTools.desktopEnhancePrepare(input, enhanceOwner().lifetime.signal);
  });
  register('runImageBatch', input => {
    requireProject(input?.projectId);
    const owner = enhanceOwner();
    return canvasTools.desktopImageBatch(input, owner.key, owner.lifetime.signal);
  });
  register('commitImageEnhance', async input => {
    const args = desktopEnhanceCommitSchema.parse(input);
    requireProject(args.projectId);
    const owner = enhanceOwner();
    if (owner.jobs.has(args.operationId))
      return canvasTools.desktopEnhanceStatus({ projectId: args.projectId, operationId: args.operationId }, owner.key);
    if (owner.jobs.size >= 2) return { state: 'failed', message: '已有增强正在处理，请等待或取消' };
    const abort = new AbortController();
    owner.jobs.set(args.operationId, { projectId: args.projectId, abort });
    try {
      return await canvasTools.desktopEnhanceCommit(
        args,
        owner.key,
        AbortSignal.any([abort.signal, owner.lifetime.signal]),
      );
    } finally {
      owner.jobs.delete(args.operationId);
    }
  });
  register('cancelImageEnhance', input => {
    const args = desktopEnhanceStatusSchema.parse(input),
      job = enhanceOwner().jobs.get(args.operationId);
    if (job?.projectId === args.projectId) {
      job.abort.abort();
      return { cancelled: true };
    }
    return { cancelled: false };
  });
  register('imageEnhanceStatus', input => {
    const args = desktopEnhanceStatusSchema.parse(input);
    requireProject(args.projectId);
    return canvasTools.desktopEnhanceStatus(args, enhanceOwner().key);
  });
  let analysisOwner: BrowserWindow | undefined;
  let analysisProviderExpected: string | undefined;
  const analysisProviderIdentity = () => 'local';
  const claudeAnalyzer = createClaudeAnnotationProvider({
    assetRoot: store.assetDirectory,
    runtimeRoot: path.join(root, 'annotation-runtime'),
    withRuntime: run => {
      if (analysisProviderExpected !== analysisProviderIdentity()) throw new Error('分析供应商配置已变化，请重新启用');
      return claudeConnection.withRuntime(async settingsFile => {
        let localEnvironment: NodeJS.ProcessEnv | undefined;
        if (!settingsFile) {
          try {
            const saved = JSON.parse(
              await fs.readFile(
                path.join(process.env.CLAUDE_CONFIG_DIR ?? path.join(app.getPath('home'), '.claude'), 'settings.json'),
                'utf8',
              ),
            );
            localEnvironment = saved.env;
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error('本地 Claude 配置不可读取');
          }
        }
        return run({ settingsFile, env: localEnvironment });
      });
    },
  });
  const annotationAnalysis: AnnotationAnalysisExecutor = new AnnotationAnalysisExecutor(
    store,
    canvasTools.annotationCache,
    request => {
      const status = annotationAnalysis.status();
      if (!analysisOwner || analysisOwner.isDestroyed() || windows.get(analysisOwner)?.currentId !== status?.projectId)
        throw new Error('分析来源窗口已关闭或切换');
      return claudeAnalyzer(request);
    },
    () => {
      const status = annotationAnalysis.status();
      if (
        status &&
        (!analysisOwner || analysisOwner.isDestroyed() || windows.get(analysisOwner)?.currentId !== status.projectId)
      ) {
        annotationAnalysis.cancel();
        return true;
      }
      return nativeOperations.finishing || nativeOperations.recovering;
    },
  );
  const analysisHost = createAnnotationAnalysisHost({
    config: async () => ({ ...(await claudeConnection.catalog()), provider: analysisProviderIdentity() }),
    requireProject,
    enable: async (request, validate) => {
      if (request.provider !== analysisProviderIdentity()) throw new Error('供应商配置已变化，请重新启用');
      const owner = getWindow();
      analysisOwner = owner;
      analysisProviderExpected = request.provider;
      const result = await annotationAnalysis.enable(request, validate);
      owner.once('closed', () => {
        if (annotationAnalysis.status()?.runId === result?.runId) annotationAnalysis.cancel();
      });
      return result;
    },
    status: () => annotationAnalysis.status(),
    cancel: () => annotationAnalysis.cancel(),
  });
  register('annotationAnalysisConfig', () => analysisHost.config());
  const nativeIndexResult = async <T>(operation: () => Promise<T>): Promise<NativeIndexResult<T>> => {
    try {
      return { ok: true, value: await operation() };
    } catch (error) {
      if (error instanceof NativeIndexError) return { ok: false, error: error.messageId };
      throw error;
    }
  };
  register('nativeIndex', (input: unknown) => {
    const request = nativeIndexRequestSchema.parse(input);
    requireProject(request.projectId);
    return nativeIndexResult(() =>
      canvasTools.nativeIndex.control(request.projectId, request.action, () => requireProject(request.projectId)),
    );
  });
  register('findSimilarImages', async (input: unknown) => {
    const request = similarImagesRequestSchema.parse(input);
    requireProject(request.projectId);
    const token = store.navigationToken;
    return nativeIndexResult(async () => {
      const result = await canvasTools.nativeIndex.similar(request.projectId, request.nodeId, request.limit);
      if (token !== store.navigationToken) throw new NativeIndexError('nativeIndex.canvasChanged');
      return result;
    });
  });
  register('startAnnotationAnalysis', async input => {
    requireProject(input?.projectId);
    const owner = getWindow(),
      revision = store.get(input?.projectId).revision;
    const validate = () => {
      requireProject(input?.projectId);
      if (owner.isDestroyed() || store.get(input.projectId).revision !== revision)
        throw new Error('确认期间画布已变化，请重新启用分析');
    };
    return startAnnotationAnalysisWithApproval(analysisHost, input, validate, authorizeNonVideoGeneration);
  });
  register('annotationAnalysisStatus', projectId => analysisHost.status(projectId));
  register('cancelAnnotationAnalysis', input => analysisHost.stop(input?.projectId, input?.runId));
  const mountedCanvas = new WeakMap<BrowserWindow, string>();
  register('canvasViewMounted', (projectId: unknown, mounted: unknown) => {
    const win = getWindow();
    if (mounted === false) {
      if (mountedCanvas.get(win) === projectId) mountedCanvas.delete(win);
      return;
    }
    if (typeof projectId !== 'string' || windows.get(win)?.currentId !== projectId) return;
    mountedCanvas.set(win, projectId);
  });
  viewedCanvasNode = async (win, projectId) => {
    if (mountedCanvas.get(win) !== projectId) return undefined;
    const view = canvasViews.bind({
      sender: win.webContents.id,
      currentProject: () => (!win.isDestroyed() && windows.get(win)?.currentId === projectId ? projectId : undefined),
      send: (id, pid, request) => win.webContents.send('studio:canvas-view', id, pid, request),
      cancel: id => {
        if (!win.isDestroyed()) win.webContents.send('studio:canvas-view-cancel', id);
      },
      onClose: callback => {
        win.once('closed', callback);
        return () => {
          win.removeListener('closed', callback);
        };
      },
    });
    return (await view(projectId, { action: 'get_state' }, AbortSignal.timeout(5000))).viewingNodeId;
  };
  openCanvasLink = async (value, requestSignal, owner) => {
    const signal = requestSignal
      ? AbortSignal.any([requestSignal, externalControlLifetime.signal])
      : externalControlLifetime.signal;
    signal.throwIfAborted();
    const link = parseCanvasLink(value);
    if (!link) throw new Error('无效的 OpenKino 元素链接');
    if (quitting || closeInProgress || nativeOperations.finishing || nativeOperations.recovering)
      throw new Error('应用正在退出或恢复，请稍后重试');
    const project = store.get(link.projectId);
    if (!project.nodes.some(node => node.id === link.nodeId))
      throw new Error('元素已删除或不在此项目中，请恢复元素后重试');
    if (owner && windows.get(owner)?.currentId !== link.projectId) throw new Error('画布已切换，请回到原项目后重试');
    const win = owner ?? (await ensureMainWindow(link.projectId));
    signal.throwIfAborted();
    const valid = () =>
      !win.isDestroyed() && !win.webContents.isDestroyed() && windows.get(win)?.currentId === link.projectId;
    win.webContents.send('studio:project', jobs.projectForAccount(store.get(link.projectId)), { showCanvas: true });
    const deadline = Date.now() + 10000;
    while (!signal.aborted && valid() && mountedCanvas.get(win) !== link.projectId && Date.now() < deadline)
      await new Promise(resolve => setTimeout(resolve, 50));
    signal.throwIfAborted();
    if (!valid() || mountedCanvas.get(win) !== link.projectId)
      throw new Error('画布尚未准备好或已切换，请重新点击链接');
    const view = canvasViews.bind({
      sender: win.webContents.id,
      currentProject: () => (valid() ? link.projectId : undefined),
      send: (id, projectId, request) => win.webContents.send('studio:canvas-view', id, projectId, request),
      cancel: id => {
        if (valid()) win.webContents.send('studio:canvas-view-cancel', id);
      },
      onClose: callback => {
        win.once('closed', callback);
        return () => {
          win.removeListener('closed', callback);
        };
      },
    });
    await view(link.projectId, { action: 'locate', nodeIds: [link.nodeId] }, signal);
    return win.id;
  };
  protocol.handle('studio-media', studioMedia);
  // Create the native host first, but expose no renderer until every IPC
  // registration and close/recovery boundary below has been installed.
  // Collapse any legacy multi-desktop state into one primary desktop pointing at the most recent valid project.
  const recentIds = store.list().map(project => project.id);
  const restoreCanvas = desktops.all().some(entry => recentIds.includes(entry.projectId));
  const primaryDesktop = await desktops.reconcileSingle(recentIds, store.currentId);
  const firstWindow = headlessStartup
    ? undefined
    : await ensureMainWindow(primaryDesktop.projectId, { deferRenderer: true, restoreCanvas });
  // Local MCP is available by default; explicit opt-out wins over legacy opt-in.
  const externalControlEnabled =
    process.env.STUDIO_EXTERNAL_CONTROL !== '0' && !process.argv.includes('--no-external-control');
  // External edit approvals per clientId+project, kept while the app runs so a
  // binding resuming on another window of the same project is not re-asked.
  // Explicit user revocation or desktop_release ends this authorization.
  const approvedEdits = new Set<string>();
  const externalSessionId = (projectId: string, access: 'read' | 'edit', clientId?: string) =>
    `external-${access}-${projectId}${clientId ? `-${clientId}` : ''}`;
  const pairedClient = (clientName?: string) => isPairedClient(root, clientName);
  const authorizeWindowEdit = async (
    win: BrowserWindow,
    {
      projectId,
      clientId,
      clientName,
      access,
    }: { projectId: string; clientId?: string; clientName?: string; access: 'read' | 'edit' },
    valid: () => boolean,
    requestSignal?: AbortSignal,
  ) => {
    const selection = windows.get(win)!;
    const windowId = win.id;
    if (!valid()) throw new ToolRecoveryError('BINDING_REVOKED', '画布窗口已变化');
    if (
      access === 'edit' &&
      !store.remoteEditAllowed(projectId) &&
      !(
        clientId &&
        (approvedEdits.has(`${clientId}:${projectId}`) || clientId === process.env.STUDIO_TEST_APPROVE_CLIENT_ID)
      ) &&
      !(await pairedClient(clientName))
    ) {
      const lifetime = new AbortController();
      const signal = AbortSignal.any([lifetime.signal, externalControlLifetime.signal]);
      const closed = () => lifetime.abort();
      win.once('closed', closed);
      try {
        await externalEditApprovals.request(
          {
            windowId,
            projectId,
            clientId,
            clientName,
            projectName: store.get(projectId).name,
            desktopName: desktopLabel(desktops.get(selection.desktopId), locale()),
          },
          async approvalSignal => {
            approvalSignal.throwIfAborted();
            const projectName = store.get(projectId).name;
            const desktop = desktops.get(selection.desktopId);
            const currentLocale = locale();
            const options = externalEditApprovalOptions(clientName, projectName, desktopLabel(desktop, currentLocale));
            if (win.isVisible()) {
              return nativeOperations.confirm(() =>
                dialog.showMessageBox(win, {
                  ...options,
                  signal: approvalSignal,
                  message: desktopMessage(currentLocale, 'native.externalEdit.message', {
                    clientName: clientName || desktopMessage(currentLocale, 'native.externalEdit.anonymousClient'),
                    projectName,
                  }),
                  detail: desktopMessage(currentLocale, 'native.externalEdit.detail', {
                    desktopName: desktopLabel(desktop, currentLocale),
                  }),
                  buttons: [
                    desktopMessage(currentLocale, 'desktop.cancel'),
                    desktopMessage(currentLocale, 'native.externalEdit.confirm'),
                  ],
                }),
              );
            }
            return {
              response: (await confirmInClient(options.message, options.detail, '允许编辑', approvalSignal)) ? 1 : 0,
            };
          },
          valid,
          requestSignal ? AbortSignal.any([signal, requestSignal]) : signal,
        );
      } finally {
        win.removeListener('closed', closed);
      }
      if (clientId) approvedEdits.add(`${clientId}:${projectId}`);
    }
  };
  const internalBridgeLifetime = new AbortController();
  const createControl = (grantTurn?: ProjectTurn, projectScope = false, insertionHint?: CanvasInsertionHint) => {
    const internalScope = grantTurn?.identity;
    const bridgeLifetime = internalScope ? internalBridgeLifetime : externalControlLifetime;
    return createDesktopControl({
      headless: headlessStartup || projectScope,
      ...(internalScope
        ? {
            implicit: {
              projectId: internalScope.projectId,
              clientId: internalScope.turnId,
              access: () => grantTurn.access(),
              ...(projectScope ? { projectGuard: () => grantTurn.assert() } : {}),
              navigationToken: () => {
                if (projectScope || !grantTurn.windowAvailable()) return undefined;
                const selection = primaryWindow && windows.get(primaryWindow);
                if (selection?.currentId !== internalScope.projectId) return undefined;
                return store.withSelection(selection, () => store.navigationToken);
              },
            },
          }
        : {
            projects: () => store.list(),
            activeProject: () =>
              primaryWindow
                ? projectSummary(store.snapshot(windows.get(primaryWindow)!.currentId))
                : { projectId: null },
            projectSnapshot: projectId => projectSummary(store.snapshot(projectId)),
            captureWrites: () => {
              const revision = store.backgroundWrites.revision;
              return {
                check: () => store.assertBackgroundWrite(revision),
                run: <T>(projectId: string, action: () => T) => store.withBackgroundWrites(projectId, revision, action),
              };
            },
            createProject: async name => {
              const revision = store.backgroundWrites.revision;
              store.assertBackgroundWrite(revision);
              const created = await store.create(name, () => store.assertBackgroundWrite(revision));
              telemetry?.capture('project_created', { source: 'agent' });
              return created;
            },
            desktopLanguage: language.command,
            confirm: id => chatConfirmations.approve(id),
            agentChats: agentChatService.external,
            revokeView: bindingId => canvasLocalView.revokeWeb(bindingId),
            openView: async (binding, mode, valid) => {
              const { bindingId, projectId } = binding;
              return {
                url:
                  mode === 'read'
                    ? await canvasLocalView.url(projectId)
                    : await canvasLocalView.webUrl(projectId, bindingId, valid),
              };
            },
            authorizeNavigation: async (target, signal) => {
              if (!store.list().some(p => p.id === target.projectId))
                throw new ToolRecoveryError('PROJECT_NOT_OPEN', 'Project unavailable.');
              store.snapshot(target.projectId);
              const win = target.windowId
                ? desktopWindows().find(([w]) => w.id === target.windowId)?.[0]
                : primaryWindow;
              if (!win) {
                // Never create a window as a way to solicit edit authorization.
                if (target.access === 'edit' && !store.remoteEditAllowed(target.projectId))
                  throw new ToolRecoveryError(
                    'PERMISSION_DENIED',
                    'Open the project in OpenKino before requesting edit access.',
                  );
                return;
              }
              const selection = windows.get(win)!;
              const token = store.withSelection(selection, () => store.navigationToken);
              const valid = () =>
                !quitting &&
                !nativeOperations.finishing &&
                !signal?.aborted &&
                !win.isDestroyed() &&
                !externalControlLifetime.signal.aborted &&
                store.withSelection(selection, () => store.navigationToken) === token;
              await authorizeWindowEdit(win, target, valid, signal);
              if (!valid()) throw new ToolRecoveryError('BINDING_REVOKED', '画布窗口已变化');
            },
            openProject: async (projectId, navigation, windowId, signal) => {
              const win = windowId
                ? desktopWindows().find(([w]) => w.id === windowId)?.[0]
                : await ensureMainWindow(projectId, { background: true, signal });
              signal?.throwIfAborted();
              if (!win || win.isDestroyed() || windows.get(win)?.currentId !== projectId)
                throw new ToolRecoveryError('PROJECT_NOT_OPEN', 'The requested window changed.');
              if (!hiddenAcceptance) {
                if (navigation === 'focus') {
                  if (win.isMinimized()) win.restore();
                  win.show();
                  win.focus();
                } else win.showInactive();
              }
              return win.id;
            },
            backgroundProgress: (info, args, signal) =>
              canvasTools.backgroundProgress(
                externalSessionId(info.projectId, info.access, info.clientId),
                info.projectId,
                args,
                signal,
              ),
          }),
      changed: () => queueMicrotask(publishDesktops),
      activity: internalScope
        ? undefined
        : event => {
            const win = [...windows.keys()].find(candidate => candidate.id === event.windowId);
            if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return;
            win.webContents.send('external-agent-activity', event);
            videoEditor?.agentActivity(win, event);
          },
      released: binding => {
        if (!internalScope && binding.access === 'edit')
          jobs.revokeAgentResults(
            externalSessionId(binding.projectId, binding.access, binding.clientId),
            binding.projectId,
          );
        if (binding.clientId && binding.access === 'edit')
          approvedEdits.delete(`${binding.clientId}:${binding.projectId}`);
      },
      windows: () =>
        desktopWindows()
          .filter(
            ([, selection]) => !projectScope && (!internalScope || selection.currentId === internalScope.projectId),
          )
          .map(([win, selection]) => ({
            windowId: win.id,
            projectId: selection.currentId,
            name: store.list().find(project => project.id === selection.currentId)?.name ?? '项目不可用',
            desktopId: selection.desktopId,
            desktopNumber: desktops.get(selection.desktopId).number,
            desktopName: desktopLabel(desktops.get(selection.desktopId), locale()),
            desktopColor: desktops.get(selection.desktopId).color,
            visible: win.isVisible(),
            focused: win.isFocused(),
            minimized: win.isMinimized(),
            maximized: win.isMaximized(),
            fullScreen: win.isFullScreen(),
            bounds: win.getBounds(),
          })),
      connect: async ({ windowId, projectId, access, clientId, clientName }, requestSignal, navigationApproved) => {
        if (internalScope && projectId !== internalScope.projectId) throw new Error('内置 Agent 不能连接其他画布');
        if (windowId === 0) {
          if (internalScope && !projectScope)
            throw new ToolRecoveryError('BINDING_REVOKED', '当前桌面未打开此项目，本次未执行');
          store.snapshot(projectId);
          const selection = { currentId: projectId };
          const run = <T>(action: () => T) =>
            grantTurn ? grantTurn.run(store, true, action) : store.withSelection(selection, action);
          const lifetime = new AbortController();
          const signal = AbortSignal.any([lifetime.signal, bridgeLifetime.signal]);
          const valid = () => !signal.aborted && !grantTurn?.signal.aborted && !quitting && !nativeOperations.finishing;
          const approvalKey = `${clientId}:${projectId}`;
          if (
            !internalScope &&
            access === 'edit' &&
            !store.remoteEditAllowed(projectId) &&
            !(clientId && (approvedEdits.has(approvalKey) || clientId === process.env.STUDIO_TEST_APPROVE_CLIENT_ID)) &&
            !(await pairedClient(clientName))
          ) {
            const approvalSignal = requestSignal ? AbortSignal.any([signal, requestSignal]) : signal;
            if (
              !(await confirmInClient(
                `允许 ${clientName ?? 'Agent'} 编辑项目？`,
                store.get(projectId).name,
                '允许编辑',
                approvalSignal,
              ))
            )
              throw new Error('用户未批准编辑项目');
            if (clientId) approvedEdits.add(approvalKey);
          }
          const sessionId = internalScope
            ? `internal-${access}-${projectId}-${clientId}`
            : externalSessionId(projectId, access, clientId);
          const grant = defaultCanvasGrant(projectId, access);
          grant.generation.image = access === 'edit';
          grant.generation.video = access === 'edit';
          externalGrants.set(sessionId, grant);
          externalGrantUsers.set(sessionId, (externalGrantUsers.get(sessionId) ?? 0) + 1);
          const validators = externalBindings.get(sessionId) ?? new Set<() => boolean>();
          validators.add(valid);
          externalBindings.set(sessionId, validators);
          agentResultAuthority.noteSession(sessionId);
          const session: CanvasToolSession = {
            id: sessionId,
            title: clientName ?? '外部 Agent',
            cwd: internalScope ? path.join(root, 'agent', 'projects', projectId) : root,
            permissionMode: access === 'edit' ? 'acceptEdits' : 'plan',
            canvasContext: { projectId, selectedNodeIds: [], access, grant },
          };
          const bound = run(() =>
            canvasTools.bind(
              session,
              {
                requestForm: (request, signal) =>
                  agentChatService.requestReplyForm(projectId, request, signal, !!internalScope),
                approve: async (request, paymentCheck) => ({
                  allow:
                    (await (request.payment || request.videoPlan
                      ? internalScope
                        ? agentChatService.requestApproval(
                            projectId,
                            'payment',
                            (request.payment ?? request.videoPlan) as never,
                            paymentCheck,
                          )
                        : confirmPaymentInClient(request.payment ?? request.videoPlan!, signal)
                      : internalScope
                        ? agentChatService.requestApproval(
                            projectId,
                            'permission',
                            panelPermission(request),
                            paymentCheck,
                          )
                        : confirmInClient(request.title, request.detail ?? '', '批准本次操作', signal))) && valid(),
                }),
              },
              signal,
              undefined,
              grantTurn ? write => grantTurn.assert(write) : undefined,
              insertionHint,
            ),
          );
          return {
            bound,
            valid,
            invalidReason: () => (signal.aborted ? '连接已结束' : '应用正在退出'),
            run: action =>
              run(() =>
                nativeOperations.run('dispatch', () =>
                  internalScope
                    ? agentChatService.runWithChatTurn(projectId, internalScope.chatId, action, grantTurn)
                    : action(),
                ),
              ),
            dispose: () => {
              lifetime.abort();
              bound.dispose();
              validators.delete(valid);
              if (!validators.size) externalBindings.delete(sessionId);
              const remaining = externalGrantUsers.get(sessionId)! - 1;
              if (remaining) externalGrantUsers.set(sessionId, remaining);
              else {
                externalGrantUsers.delete(sessionId);
                externalGrants.delete(sessionId);
              }
            },
          };
        }
        const win = desktopWindows().find(([candidate]) => candidate.id === windowId)?.[0];
        const selection = win && windows.get(win);
        if (
          !win ||
          win.isDestroyed() ||
          !selection ||
          selection.currentId !== projectId ||
          quitting ||
          nativeOperations.finishing
        )
          throw new Error('指定画布窗口不可用');
        const run = <T>(action: () => T) => windowContext.run(win, () => store.withSelection(selection, action));
        const navigation = run(() => store.navigationToken);
        const lifetime = new AbortController();
        // The requester owns only the connect/approval phase, not the resulting binding.
        const signal = AbortSignal.any([lifetime.signal, bridgeLifetime.signal]);
        const valid = () =>
          !signal.aborted &&
          !quitting &&
          !nativeOperations.finishing &&
          !win.isDestroyed() &&
          !win.webContents.isDestroyed() &&
          selection.currentId === projectId &&
          run(() => store.navigationToken) === navigation;
        // Same checks as valid(), in order, so a revoked binding can tell the Agent why.
        const invalidReason = () =>
          signal.aborted
            ? '连接已结束'
            : quitting || nativeOperations.finishing
              ? '应用正在退出'
              : win.isDestroyed() || win.webContents.isDestroyed()
                ? '原窗口已关闭'
                : selection.currentId !== projectId
                  ? '原窗口已切换到其他项目'
                  : run(() => store.navigationToken) !== navigation
                    ? '原窗口切换过项目后又打开了此项目，旧绑定按设计失效'
                    : undefined;
        if (!internalScope && !navigationApproved)
          await authorizeWindowEdit(win, { projectId, clientId, clientName, access }, valid, requestSignal);
        requestSignal?.throwIfAborted();
        if (!valid()) throw new ToolRecoveryError('BINDING_REVOKED', '画布窗口已变化');
        // Keep the existing receipt identity: reconnecting must still find past
        // operations, especially submissions whose provider result is uncertain.
        const sessionId = internalScope
          ? `internal-${access}-${projectId}-${clientId}`
          : externalSessionId(projectId, access, clientId);
        const grant = defaultCanvasGrant(projectId, access);
        grant.generation.image = access === 'edit';
        grant.generation.video = access === 'edit';
        externalGrants.set(sessionId, grant);
        externalGrantUsers.set(sessionId, (externalGrantUsers.get(sessionId) ?? 0) + 1);
        const validators = externalBindings.get(sessionId) ?? new Set<() => boolean>();
        agentResultAuthority.noteSession(sessionId);
        validators.add(valid);
        externalBindings.set(sessionId, validators);
        const session: CanvasToolSession = {
          id: sessionId,
          title: clientId
            ? `${clientName?.trim() || 'Agent'} · ${clientId.slice(0, 8)}`
            : clientName?.trim() || '共享连接',
          cwd: internalScope ? path.join(root, 'agent', 'projects', projectId) : root,
          permissionMode: access === 'edit' ? 'acceptEdits' : 'plan',
          canvasContext: { projectId, selectedNodeIds: [], access, grant },
        };
        const view = canvasViews.bind({
          sender: win.webContents.id,
          currentProject: () => (valid() ? selection.currentId : undefined),
          send: (id, pid, request) => win.webContents.send('studio:canvas-view', id, pid, request),
          cancel: id => {
            if (!win.isDestroyed()) win.webContents.send('studio:canvas-view-cancel', id);
          },
          onClose: callback => {
            win.once('closed', callback);
            return () => {
              win.removeListener('closed', callback);
            };
          },
        });
        const closed = () => lifetime.abort();
        win.once('closed', closed);
        const bound = run(() =>
          canvasTools.bind(
            session,
            {
              requestForm: (request, signal) =>
                agentChatService.requestReplyForm(projectId, request, signal, !!internalScope),
              ...(internalScope
                ? {
                    directorContext: () => {
                      if (!valid()) throw new Error('导演上下文窗口已失效');
                      const current = directorContexts.get(win.id);
                      return current?.projectId === projectId
                        ? { selectedNodeIds: current.context.selectedNodeIds }
                        : { selectedNodeIds: [] };
                    },
                  }
                : {}),
              approve: async (request, paymentCheck) => {
                if (!valid()) return { allow: false };
                // Every paid Agent request (single or batch) uses the one in-canvas payment card.
                if (request.payment || request.videoPlan) {
                  if (internalScope)
                    return {
                      allow: await agentChatService.requestApproval(
                        projectId,
                        'payment',
                        (request.payment ?? request.videoPlan) as never,
                        paymentCheck,
                      ),
                    };
                  if (!win.isVisible() && process.env.STUDIO_MOCK_PAYMENT_APPROVAL !== '1') {
                    return {
                      allow: (await confirmPaymentInClient(request.payment ?? request.videoPlan!, signal)) && valid(),
                    };
                  }
                  return {
                    allow:
                      (await nativeOperations.confirm(() =>
                        showVideoApproval(win, request.payment ?? request.videoPlan!, signal, valid, view, locale),
                      )) && valid(),
                  };
                }
                // A built-in Agent's approvals are cards in its own panel, beside the turn that waits on them.
                if (internalScope)
                  return {
                    allow:
                      (await agentChatService.requestApproval(
                        projectId,
                        'permission',
                        panelPermission(request),
                        paymentCheck,
                      )) && valid(),
                  };
                if (!win.isVisible())
                  return {
                    allow:
                      (await confirmInClient(request.title, request.detail ?? '', '批准本次操作', signal)) && valid(),
                  };
                const currentLocale = locale();
                const result = await nativeOperations.confirm(() =>
                  dialog.showMessageBox(win, {
                    type: 'warning',
                    message: request.title,
                    detail: request.detail,
                    buttons: [
                      desktopMessage(currentLocale, 'desktop.cancel'),
                      desktopMessage(currentLocale, 'native.approveOperation'),
                    ],
                    defaultId: 0,
                    cancelId: 0,
                    noLink: true,
                  }),
                );
                return { allow: result.response === 1 && valid() };
              },
            },
            signal,
            view,
            undefined,
            insertionHint,
          ),
        );
        let disposed = false;
        return {
          bound,
          valid,
          invalidReason,
          run: action =>
            run(() =>
              nativeOperations.run('dispatch', () => {
                if (!valid()) throw new ToolRecoveryError('BINDING_REVOKED', invalidReason() ?? '画布绑定已失效');
                return internalScope
                  ? agentChatService.runWithChatTurn(
                      projectId,
                      internalScope.chatId,
                      () => grantTurn.run(store, false, action),
                      grantTurn,
                    )
                  : action();
              }),
            ),
          dispose: () => {
            if (disposed) return;
            disposed = true;
            lifetime.abort();
            bound.dispose();
            win.removeListener('closed', closed);
            validators.delete(valid);
            if (!validators.size) externalBindings.delete(sessionId);
            const remaining = (externalGrantUsers.get(sessionId) ?? 1) - 1;
            if (remaining) externalGrantUsers.set(sessionId, remaining);
            else {
              externalGrantUsers.delete(sessionId);
              externalGrants.delete(sessionId);
            }
          },
        };
      },
    });
  };
  // A turn has one private bearer endpoint. The window half is tied to
  // its initial selection generation. Pruning it cannot touch project work.
  const windowControls = new Set<ReturnType<typeof createControl>>();
  pruneInternalControls = () => {
    for (const control of windowControls) control.prune();
  };
  const prepareInternalCanvasConnection = async (grant: ProjectTurn) => {
    grant.assert();
    // Share only the observed placement snapshot within this turn. Background
    // writes must not query the window or follow the user to another project.
    const insertionHint: CanvasInsertionHint = {};
    const project = createControl(grant, true, insertionHint);
    const view = createControl(grant, false, insertionHint);
    const service = routeTurnTools(grant, project, view);
    const signal = AbortSignal.any([internalBridgeLifetime.signal, grant.signal]);
    windowControls.add(view);
    signal.addEventListener('abort', () => windowControls.delete(view), { once: true });
    return startLocalMcpBridge(service, signal);
  };
  app.once('will-quit', () => {
    internalBridgeLifetime.abort();
    externalControlLifetime.abort();
    externalGrants.clear();
  });
  if (externalControlEnabled) {
    try {
      const service = createControl();
      externalControl = service;
      const bridge = await startLocalMcpBridge(service, externalControlLifetime.signal);
      const controlDirectory = path.join(root, 'desktop-control');
      await fs.mkdir(controlDirectory, { recursive: true, mode: 0o700 });
      await fs.chmod(controlDirectory, 0o700);
      const descriptor = path.join(controlDirectory, 'connection.json');
      await writeControlFile(
        descriptor,
        JSON.stringify({ version: 1, pid: process.pid, url: bridge.url, token: bridge.token }),
      );
      const launcherPath = await installExternalAgentLauncher(
        root,
        process.execPath,
        path.join(__dirname, 'canvas-control.cjs'),
        app.isPackaged,
      );
      externalStatus = {
        state: 'ready',
        detail: '本机连接服务已就绪。项目编辑需在此应用确认。',
        launcherPath,
        instructions: externalAgentInstructions(launcherPath, root, undefined, publicOpenkinoRelease, {
          locale: locale(),
        }),
      };
    } catch (error) {
      externalControlLifetime.abort();
      console.error('OpenKino local Agent service failed to start', error);
      externalStatus = {
        state: 'error',
        detail: '外部 Agent 服务启动失败。请检查应用安装和数据目录权限，重启后再次诊断。',
      };
    }
  }
  register('externalAgentStatus', () => {
    const target = getWindow();
    const selection = windows.get(target)!;
    const desktop = desktops.get(selection.desktopId);
    const projectName = store.get(selection.currentId).name;
    const currentLocale = locale();
    return {
      ...externalStatus,
      ...(externalControl?.snapshot() ?? { bindings: [] }),
      pendingApprovals: externalEditApprovals.snapshot(),
      exportDirectories: exportDirectories.list(selection.currentId, undefined, target.id),
      currentWindowId: target.id,
      desktopId: desktop.id,
      projectId: selection.currentId,
      desktopName: desktopLabel(desktop, currentLocale),
      projectName,
      instructions: externalStatus.launcherPath
        ? externalAgentInstructions(externalStatus.launcherPath, root, desktop.number, publicOpenkinoRelease, {
            locale: currentLocale,
          })
        : undefined,
    };
  });
  let localAgentSetup:
    Promise<import('../../../packages/shared/ipc/external-agent').ExternalAgentSetupResult> | undefined;
  const setupLocalAgents = (desktopNumber: number, client: ExternalAgentClient | 'auto' = 'auto') => {
    if (externalStatus.state !== 'ready' || !externalStatus.launcherPath) throw new Error('本机连接服务未就绪');
    if (localAgentSetup) throw new Error('正在连接本机 Agent，请等待回执后再检查。');
    localAgentSetup = connectLocalAgents(
      externalStatus.launcherPath,
      desktopNumber,
      undefined,
      agentProfileDirectory(),
      client,
    ).finally(() => {
      localAgentSetup = undefined;
    });
    return localAgentSetup;
  };
  register('pruneLocalAgents', (apply: unknown) => {
    if (externalStatus.state !== 'ready' || !externalStatus.launcherPath) throw new Error('本机连接服务未就绪');
    return pruneLocalAgents(externalStatus.launcherPath, apply === true, agentProfileDirectory());
  });
  register('connectLocalAgents', (client: unknown = 'auto') => {
    if (client !== 'auto' && !externalAgentClients.some(candidate => candidate === client))
      throw new Error('无效的本机 Agent 客户端');
    return setupLocalAgents(
      desktops.get(windows.get(getWindow())!.desktopId).number,
      client as ExternalAgentClient | 'auto',
    );
  });
  register('checkLocalAgents', () => {
    if (externalStatus.state !== 'ready' || !externalStatus.launcherPath) throw new Error('本机连接服务未就绪');
    return checkLocalAgents(
      externalStatus.launcherPath,
      desktops.get(windows.get(getWindow())!.desktopId).number,
      undefined,
      agentProfileDirectory(),
    );
  });
  // On every launch of a release build, OpenKino's skills go into the user's own agents' skill directories and
  // openkino_desktop is registered with each installed CLI, so the user's terminal agents reach for OpenKino. Test builds never touch them.
  if (
    publicOpenkinoRelease &&
    externalStatus.state === 'ready' &&
    process.env.OPENKINO_DESKTOP_DISABLE_AUTO_REGISTER !== '1'
  )
    void (async () => {
      const skills = await bundledSkillFiles();
      for (const skillRoot of userSkillRoots()) await syncSkills(skillRoot, skills);
      await setupLocalAgents(1, 'auto');
    })().catch(error => console.error('OpenKino agent auto-registration failed', error));
  register('revokeExternalAgent', (id: unknown) => {
    if (typeof id !== 'string') throw new Error('无效的连接标识');
    externalControl?.revoke(id);
  });
  register('respondExternalEditApproval', (requestId: unknown, allow: unknown) => {
    if (typeof requestId !== 'string' || typeof allow !== 'boolean') throw Error('无效的授权响应');
    externalEditApprovals.respond(requestId, allow, getWindow().id);
  });
  register('revokeExportDirectory', input => {
    if (!input || typeof input.projectId !== 'string' || typeof input.directoryId !== 'string')
      throw new Error('交付目录参数无效');
    requireProject(input.projectId);
    exportDirectories.revoke(input.directoryId, input.projectId);
  });
  register('setExternalAgentAccess', async (id: unknown, access: unknown) => {
    if (typeof id !== 'string' || (access !== 'read' && access !== 'edit')) throw new Error('无效的连接权限');
    if (!externalControl) throw new Error('连接服务不可用');
    await externalControl.setAccess(id, access);
  });
  register('diagnoseExternalAgent', async () => {
    if (externalStatus.state !== 'ready' || !externalStatus.launcherPath)
      return { ok: false, detail: externalStatus.detail };
    try {
      const { stdout } = await executeLauncher(externalStatus.launcherPath, ['windows'], {
        timeout: 15_000,
        maxBuffer: 1_048_576,
      });
      const result = JSON.parse(stdout);
      if (
        result.isError ||
        !result.content?.some(
          (part: { type: string; text?: string }) =>
            part.type === 'text' && Array.isArray(JSON.parse(part.text ?? '{}').windows),
        )
      )
        throw new Error('Invalid response');
      return {
        ok: true,
        detail:
          '启动器、应用自带运行时和本机 MCP 读取均正常。客户端注册可运行 doctor 检查；已开着的会话需新开会话才加载工具。',
      };
    } catch {
      return {
        ok: false,
        detail: '接入诊断失败。请确认应用安装完整、外部连接未禁用，再重启 OpenKino。未重试任何画布操作。',
      };
    }
  });
  const publishProject = (p: Project) => {
    const analysisState = annotationAnalysis.status();
    if (analysisState && analysisOwner && windows.get(analysisOwner)?.currentId !== analysisState.projectId)
      annotationAnalysis.cancel();
    for (const [target, selection] of windows)
      if (!target.isDestroyed() && selection.currentId === p.id) {
        target.webContents.send('studio:project', jobs.projectForAccount(p));
      }
    publishDesktops();
  };
  store.onChange = p => {
    publishProject(p);
    cloudAutoSync.projectChanged(p);
  };
  store.onProjectChange = p => {
    if (p.id !== store.currentId) publishProject(p);
    cloudAutoSync.projectChanged(p);
  };
  const checkCloudRecovery = () => {
    if (!quitting && !closeInProgress) void jobs.checkCloudRecovery(net.isOnline());
  };
  checkCloudRecovery();
  const recoveryTimer = setInterval(checkCloudRecovery, 5_000);
  app.once('will-quit', () => clearInterval(recoveryTimer));

  async function recoverPendingFile(file: string): Promise<void> {
    const target = getWindow();
    const selection = windows.get(target);
    if (!selection || target.isDestroyed()) throw new Error('当前画布窗口不可用');
    const projectId = selection.currentId;
    const before = store.get(projectId);
    const currentLocale = locale();
    const decision = await nativeOperations.confirm(() =>
      showWindowMessageBox(target, {
        type: 'warning',
        title: desktopMessage(currentLocale, 'native.recoverMedia.title'),
        message: desktopMessage(currentLocale, 'native.recoverMedia.message', {
          file: path.basename(file),
          project: before.name,
        }),
        detail: desktopMessage(currentLocale, 'native.recoverMedia.detail'),
        buttons: [
          desktopMessage(currentLocale, 'desktop.cancel'),
          desktopMessage(currentLocale, 'native.recoverMedia.confirm'),
        ],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      }),
    );
    if (decision.response !== 1) return;
    if (target.isDestroyed() || windows.get(target)?.currentId !== projectId)
      throw new Error('画布已切换，请重新选择恢复目标');
    const recovered = await describePendingAsset(store.assetDirectory, file);
    let recoveredNodeId: string | undefined;
    await store.updateDocument(projectId, project => {
      if (target.isDestroyed() || windows.get(target)?.currentId !== projectId || project.revision !== before.revision)
        throw new Error('画布已变化，请重新核对后恢复素材');
      if (
        store
          .all()
          .some(known =>
            Object.values(known.assets).some(
              asset => asset.id === recovered.id || path.resolve(asset.path) === path.resolve(file),
            ),
          )
      )
        throw new Error('素材已登记到项目，不能重复恢复');
      if (recovered.kind === 'font' || recovered.kind === 'model') throw Error('请通过本地文件导入字体或模型资产');
      const node = createNode(
        recovered.kind,
        (230 - project.viewport.x) / project.viewport.zoom,
        (200 - project.viewport.y) / project.viewport.zoom,
      );
      node.title = recovered.kind === 'image' ? '恢复的图片' : recovered.kind === 'video' ? '恢复的视频' : '恢复的音频';
      node.assetId = recovered.id;
      if (recovered.width && recovered.height) {
        node.height = 200;
        node.width = (node.height * recovered.width) / recovered.height;
      }
      const [placed] = placeMediaGroup(
        [node],
        project.nodes,
        (target.getContentBounds().width - 48 - project.viewport.x) / project.viewport.zoom,
      );
      recoveredNodeId = placed.id;
      return applyCommand(project, {
        type: 'batch',
        commands: [
          { type: 'add_asset', asset: recovered },
          { type: 'create_node', node: placed },
        ],
      });
    });
    pendingAssets = pendingAssets.filter(pending => pending !== file);
    installAppMenu();
    if (recoveredNodeId && !target.isDestroyed() && windows.get(target)?.currentId === projectId)
      target.webContents.send('studio:project', jobs.projectForAccount(store.get(projectId)), {
        focusNodeId: recoveredNodeId,
      });
  }

  function installAppMenu(): void {
    const text = desktopText();
    const buildInfo = appBuildInfo(appMetadata, app.getVersion(), locale());
    app.setAboutPanelOptions({
      applicationName: 'OpenKino',
      applicationVersion: buildInfo.version,
      version: buildInfo.aboutVersion,
    });
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        {
          label: titleAppName,
          submenu: [
            { role: 'about' },
            { type: 'separator' },
            { label: buildInfo.versionLabel, enabled: false },
            { label: buildInfo.buildTimeLabel, enabled: false },
            {
              label: text.updateCheck,
              click: () => {
                void checkForUpdatesFromMenu().catch(error =>
                  dialog.showErrorBox(desktopText().updateCheckFailed, String(error)),
                );
              },
            },
            { type: 'separator' },
            ...(platformFeatures(process.platform).macChrome
              ? ([
                  { role: 'services' },
                  { type: 'separator' },
                  { role: 'hide' },
                  { role: 'hideOthers' },
                  { role: 'unhide' },
                  { type: 'separator' },
                ] as const)
              : []),
            { role: 'quit' },
          ],
        },
        {
          label: text.fileMenu,
          submenu: [
            ...(pendingAssets.length
              ? [
                  {
                    label: text.recoveryMedia(pendingAssets.length),
                    submenu: pendingAssets.map(file => ({
                      label: path.basename(file),
                      submenu: [
                        { label: text.revealRecoveredMedia, click: () => shell.showItemInFolder(file) },
                        {
                          label: text.restoreRecoveredMedia,
                          click: () => {
                            void Promise.resolve()
                              .then(() => nativeOperations.run('recoverPendingAsset', () => recoverPendingFile(file)))
                              .catch(error => dialog.showErrorBox(desktopText().restoreMediaFailed, String(error)));
                          },
                        },
                      ],
                    })),
                  },
                ]
              : []),
            { role: 'close' },
          ],
        },
        { role: 'editMenu' },
        {
          label: text.viewMenu,
          submenu: appViewMenuRoles(app.isPackaged).map(role => {
            if (role !== 'resetZoom' && role !== 'zoomIn' && role !== 'zoomOut') return { role };
            const action = role === 'resetZoom' ? 'fit' : role === 'zoomIn' ? 'in' : 'out';
            return {
              label: role === 'resetZoom' ? text.actualSize : role === 'zoomIn' ? text.zoomIn : text.zoomOut,
              accelerator:
                role === 'resetZoom'
                  ? 'CommandOrControl+0'
                  : role === 'zoomIn'
                    ? 'CommandOrControl+Plus'
                    : 'CommandOrControl+-',
              click: () => {
                const contents = webContents.getFocusedWebContents();
                if (contents && !contents.isDestroyed())
                  contents.setZoomLevel(
                    action === 'fit' ? 0 : contents.getZoomLevel() + (action === 'in' ? 0.5 : -0.5),
                  );
              },
            };
          }),
        },
        { role: 'windowMenu' },
      ]),
    );
  }

  installAppMenu();
  electronSession.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    const owner = BrowserWindow.fromWebContents(contents);
    callback(
      Boolean(
        owner &&
        !owner.isDestroyed() &&
        windows.has(owner) &&
        permission === 'fullscreen' &&
        details.isMainFrame &&
        details.requestingUrl === contents.mainFrame.url,
      ),
    );
  });
  store.onWarning = message => {
    if (getWindow())
      void showWindowMessageBox(getWindow(), {
        type: 'warning',
        title: desktopText().storageNotice,
        message,
      });
  };
  register('loadProject', async () => {
    const selection = windows.get(getWindow());
    if (!selection) throw new Error('画布窗口已关闭');
    await store.flush(selection.currentId);
    return jobs.projectForAccount(await store.runtimes.readWindow(selection));
  });
  const draftOwners = new WeakMap<BrowserWindow, { token: symbol; active: () => boolean }>();
  register('textDraft', async (request: TextDraftRequest) => {
    const win = getWindow(),
      selection = windows.get(win);
    const { projectId, nodeId } = request;
    if (!selection || webShadows.has(win) || typeof projectId !== 'string' || typeof nodeId !== 'string')
      throw Error('Invalid draft target');
    if (selection.currentId !== projectId) {
      // A queued restore can arrive after navigation. Match the result of a
      // read invalidated in flight, without touching either project's drafts.
      if (request.action === 'read') return undefined;
      throw Error('Invalid draft target');
    }
    const token = store.navigationToken;
    let owner = draftOwners.get(win);
    if (owner?.token !== token) {
      const ref = new WeakRef(win);
      owner = {
        token,
        active: () => {
          const target = ref.deref();
          return (
            !!target &&
            !target.isDestroyed() &&
            windows.get(target) === selection &&
            selection.currentId === projectId &&
            store.withSelection(selection, () => store.navigationToken) === token
          );
        },
      };
      draftOwners.set(win, owner);
    }
    const { active } = owner;
    if (request.action === 'discard') {
      await store.discardTextDraft(projectId, nodeId, request.expectedId, active);
      return;
    }
    if (request.action === 'save')
      return store.saveTextDraft(projectId, nodeId, request.draft, request.expectedId, active);
    if (request.action !== 'read') throw Error('Invalid draft action');
    const result = await store.readTextDraft(projectId, nodeId, active);
    return active() ? result : undefined;
  });
  register('claimEmptyCanvasSuggestion', () => store.claimEmptyCanvasSuggestion());
  register('getRemoteEditAllowed', (projectId: string) => store.remoteEditAllowed(projectId));
  register('setRemoteEditAllowed', (projectId: string, allowed: boolean) =>
    store.setRemoteEditAllowed(projectId, allowed),
  );
  // Renderer-only for web mirrors; Agent tools route through confirm-gated CanvasAgentTools.
  register('connectors:list', () => listUnifiedConnectors());
  register('connectors:connect', async (id: unknown) => {
    const parsed = z.enum(unifiedConnectorIds).parse(id);
    if (isCloudConnectorId(parsed)) {
      await cloudConnectors!.connect(parsed);
      return;
    }
    await connectors.connect(parsed);
  });
  register('connectors:cancel', (id: unknown) => {
    const parsed = z.enum(unifiedConnectorIds).parse(id);
    if (isCloudConnectorId(parsed)) {
      cloudConnectors!.cancel(parsed);
      return;
    }
    connectors.cancel(parsed);
  });
  register('connectors:disconnect', async (id: unknown, accountId?: unknown) => {
    const parsed = z.enum(unifiedConnectorIds).parse(id);
    const parsedAccountId = z.string().trim().min(1).max(160).optional().parse(accountId);
    if (isCloudConnectorId(parsed)) {
      await cloudConnectors!.disconnect(parsed, parsedAccountId);
      return;
    }
    await connectors.disconnect(parsed);
  });
  register('connectors:pickFiles', async (id: unknown, accountId?: unknown) => {
    const parsed = z.enum(cloudConnectorIds).parse(id);
    const parsedAccountId = z.string().trim().min(1).max(160).optional().parse(accountId);
    if (parsed === 'google-drive') return cloudConnectors!.openGoogleDrivePicker({ accountId: parsedAccountId });
    throw new Error(`Unsupported picker connector: ${parsed}`);
  });
  register('getGenerationApprovals', () => settings.generationApprovals());
  register('setGenerationApproval', (kind: unknown, on: unknown) =>
    settings.setGenerationApproval(z.enum(['nonVideo', 'video']).parse(kind), z.boolean().parse(on)),
  );
  register('desktopSnapshot', () => desktopSnapshot(getWindow()));
  app.once('will-quit', () => {
    canvasTools.disposeQueries();
  });
  const queryUiOwners = new Map<number, { navigation: symbol; owner: string }>();
  register('queryCanvas', async request => {
    if (!request || request.projectId !== store.currentId) throw new Error('画布已切换，请重新搜索');
    const query = parseCanvasQuery(request.query);
    const win = getWindow();
    if (!win || win.isDestroyed()) throw new Error('画布窗口已关闭');
    const navigation = store.navigationToken;
    let state = queryUiOwners.get(win.id);
    const firstBinding = !state;
    if (!state || state.navigation !== navigation) {
      if (state) canvasTools.queries.release(state.owner);
      state = { navigation, owner: randomUUID() };
      queryUiOwners.set(win.id, state);
      if (firstBinding)
        win.once('closed', () => {
          const current = queryUiOwners.get(win.id);
          if (current) canvasTools.queries.release(current.owner);
          queryUiOwners.delete(win.id);
        });
    }
    const owner = state.owner;
    if (!query.resultSetId) await canvasTools.nativeIndex.prepare(store.current);
    const metadata = store.queryMetadata(store.currentId);
    if (!query.resultSetId && !canvasTools.queries.isSynced(metadata)) canvasTools.queries.sync(store.current);
    try {
      const result = await canvasTools.queries.query(owner, metadata, request.query, new AbortController().signal);
      if (win.isDestroyed() || navigation !== store.navigationToken) throw new Error('画布已切换，搜索结果已失效');
      return result;
    } catch (error) {
      if (error instanceof CanvasQueryError && error.code === 'BUDGET_EXCEEDED') return { error: error.code };
      throw error;
    }
  });
  register('dragWindow', (action, x, y) => {
    const target = getWindow();
    windowDrag.handle(target, action, x, y);
    if (action === 'start') windowBounds.get(target)?.setDragging(true);
    else if (action === 'end' || action === 'toggle-maximize') windowBounds.get(target)?.setDragging(false);
  });
  register('editHistory', (projectId: string) => {
    requireProject(projectId);
    return store.editHistory(projectId);
  });
  register('imageAnnotationDraft', request => {
    requireProject(request?.projectId);
    return canvasTools.annotationDrafts.execute(request, () => requireProject(request.projectId));
  });
  register('copyText', (text: unknown) => {
    if (typeof text !== 'string' || text.length > CANVAS_TEXT_MAX_BYTES) throw new Error('无效的文本内容');
    return clipboard.writeText(text);
  });
  let canvasCopyWrites = Promise.resolve();
  const canvasClipboardInfo = async () => {
    await canvasCopyWrites;
    const info = library.canvasClipboardInfo();
    if (!info) return null;
    const items = await clipboard.read();
    for (const item of items) {
      if (!item.types.includes(canvasNodesClipboardType)) continue;
      const marker = await item.getType(canvasNodesClipboardType);
      if (marker instanceof Blob && (await marker.text()) === String(info.sequence)) return info;
    }
    return null;
  };
  register('canvasClipboardInfo', canvasClipboardInfo);
  register('pasteCanvasNodes', async input => {
    const navigation = store.navigationToken;
    const target = getWindow();
    const info = await canvasClipboardInfo();
    if (!info || info.sequence !== input?.sequence) throw new Error(desktopMessage(locale(), 'clipboard.nodesChanged'));
    return library.pasteCanvasNodes(
      input,
      () => {
        if (target.isDestroyed() || navigation !== store.navigationToken)
          throw new Error(desktopMessage(locale(), 'clipboard.destinationChanged'));
      },
      locale(),
    );
  });
  register('copyCanvasNodes', async input => {
    const info = library.copyCanvasNodes(input?.sourceProjectId, input?.nodeIds, locale());
    const files = (info as typeof info & { files: { path: string; name: string }[] }).files;
    const writing = canvasCopyWrites.then(async () =>
      writeClipboardResource(
        info.sequence,
        await stageClipboardFiles(path.join(app.getPath('temp'), 'openkino-clipboard'), info.sequence, files),
        (info as typeof info & { text?: string }).text,
      ),
    );
    canvasCopyWrites = writing.catch(() => {});
    await writing;
    return info;
  });
  register('recoverRenderer', (...args: unknown[]) => {
    if (args.length) throw new Error('恢复界面不接受参数。');
    if (!getWindow() || getWindow().isDestroyed() || closeInProgress || quitting)
      throw new Error('应用正在关闭，无法恢复界面。');
    const target = getWindow();
    const frame = target.webContents.mainFrame;
    return nativeOperations.recover(async () => {
      if (
        target.isDestroyed() ||
        getWindow() !== target ||
        target.webContents.mainFrame !== frame ||
        closeInProgress ||
        quitting
      )
        throw new Error('原窗口不可用，无法恢复界面。');
      await store.flush();
      if (
        target.isDestroyed() ||
        getWindow() !== target ||
        target.webContents.mainFrame !== frame ||
        closeInProgress ||
        quitting
      )
        throw new Error('原窗口不可用，无法恢复界面。');
      await loadRenderer(target);
    }, target.id);
  });
  register('finishClose', (id: string, saved: boolean) => {
    const target = getWindow();
    const request = closeRequests.get(target);
    if (request?.id !== id) return;
    closeRequests.delete(target);
    request.resolve(saved === true);
  });
  register('listProjects', () => store.list());
  register('listDeletedProjects', () => store.listDeletedProjects());
  register('deleteProject', async (id: unknown, source: unknown) => {
    const owner = getWindow();
    const selection = windows.get(owner)!;
    let mayRebindHome = source === 'home' && selection.currentId === id && !webShadows.has(owner);
    const canRebindHome = (projectId: string) =>
      mayRebindHome &&
      selection.currentId === projectId &&
      !videoEditor!.visibleProject(owner) &&
      !externalControl
        ?.snapshot()
        .bindings.some(binding => binding.windowId === owner.id && binding.projectId === projectId);
    const deleted = await deleteProjectFromUI(
      store,
      id,
      projectId => {
        const rebindHome = canRebindHome(projectId);
        return projectDeletionBlocker({
          windowOpen:
            openingProjects.has(projectId) ||
            [...windows].some(
              ([win, bound]) => !win.isDestroyed() && bound.currentId === projectId && !(rebindHome && win === owner),
            ),
          desktopOpen: desktops
            .all()
            .some(desktop => desktop.projectId === projectId && !(rebindHome && desktop.id === selection.desktopId)),
          localWorkRunning: canvasTools.hasActiveStepWork(projectId),
        });
      },
      options =>
        nativeOperations.confirm(() =>
          showProjectDeletionConfirmation(owner, {
            ...options,
            detail:
              mayRebindHome && store.list().length === 1
                ? `${options.detail} 删除后会保留一个空白项目。`
                : options.detail,
          }),
        ),
      mayRebindHome
        ? async projectId => {
            const rebind = canRebindHome(projectId);
            mayRebindHome = false;
            if (!rebind) return;
            const replacement = store.list().find(project => project.id !== projectId);
            if (replacement) await store.select(replacement.id);
            else await store.create(desktopText().untitledProject);
            await syncDesktopProject(selection);
          }
        : undefined,
    );
    if (deleted && typeof id === 'string') {
      for (const binding of externalControl?.snapshot().bindings ?? [])
        if (binding.projectId === id) externalControl?.revoke(binding.bindingId);
      for (const key of approvedEdits) if (key.endsWith(':' + id)) approvedEdits.delete(key);
      appBrowser?.closeProject(id);
    }
    return deleted;
  });
  register('restoreProject', (id: unknown) => {
    if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{1,160}$/.test(id)) throw new Error('项目 ID 无效');
    return store.restoreProject(id);
  });
  register('importAnnotations', (request: unknown) => annotationImports.execute(request));
  register('annotationImportReceipt', (request: unknown) => annotationImports.get(request));
  // Changing selection or hiding a panel never invokes this explicit close.
  register('confirmProjectClose', async (id: unknown) => {
    const win = getWindow();
    if (webShadows.has(win) || typeof id !== 'string') throw Error('Invalid project close request');
    if (!agentChatService.activeIn(id)) return true;
    const instance = store.runtimes.instanceId(id);
    const zh = locale() === 'zh-CN';
    const answer = await dialog.showMessageBox(win, {
      type: 'question',
      message: zh
        ? '关闭此项目并撤销正在运行的 Agent 权限？'
        : 'Close this project and revoke access for its running Agent turns?',
      detail: store.get(id).name,
      buttons: zh ? ['取消', '关闭项目'] : ['Cancel', 'Close project'],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });
    if (answer.response !== 1 || win.isDestroyed() || instance !== store.runtimes.instanceId(id)) return false;
    jobs.revokeAgentResults(undefined, id);
    agentChatService.revokeProject(id);
    return true;
  });
  register('selectProject', async (id: unknown) => {
    if (typeof id !== 'string' || id.length > 160) throw new Error('项目 ID 无效');
    const selected = await store.select(id);
    telemetry?.capture('project_opened', { source: 'select' });
    return jobs.projectForAccount(selected);
  });
  register(
    'dispatch',
    async (
      command: Command,
      expected?: {
        projectId: string;
        revision?: number;
        nodeVersion?: { nodeId: string; version: string };
        unstackId?: string;
        addToGroup?: { nodeIds: string[]; targetGroupId: string };
      },
    ) => {
      safeUserCommand(command);
      if (command.type === 'patch_node' && command.patch.config && expected?.projectId === store.currentId)
        await verifyTextSelection(store.current, command, localTextStatus);
      if (
        expected &&
        (expected.projectId !== store.currentId ||
          (expected.revision !== undefined && (!Number.isSafeInteger(expected.revision) || expected.revision < 0)))
      )
        throw new Error('项目已切换或版本无效，请重新检查提案');
      if (
        expected?.unstackId !== undefined &&
        (typeof expected.unstackId !== 'string' ||
          !/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(expected.unstackId) ||
          expected.revision === undefined)
      )
        throw new Error('拆开堆叠需要明确的容器 ID 和项目版本');
      if (expected?.addToGroup !== undefined && (expected.revision === undefined || expected.unstackId !== undefined))
        throw new Error('加入分组需要项目版本，不能同时拆开堆叠');
      // Only single-node draft commands may replace a whole-document
      // precondition. Old clients and structural edits retain strict CAS.
      const target = expected?.nodeVersion;
      if (
        target !== undefined &&
        (!target ||
          expected?.revision === undefined ||
          expected.unstackId !== undefined ||
          expected.addToGroup !== undefined ||
          typeof target.version !== 'string' ||
          !/^[a-f0-9]{64}$/.test(target.version) ||
          !(
            (command.type === 'patch_node' &&
              command.id === target.nodeId &&
              Object.keys(command.patch).every(k => ['title', 'text', 'textFormat', 'prompt'].includes(k))) ||
            (command.type === 'set_node_prompt' && command.nodeId === target.nodeId)
          ))
      )
        throw Error('Invalid node edit precondition');
      const navigation = store.navigationToken;
      const dispatched = await store.dispatch(
        command,
        expected?.projectId ?? store.currentId,
        target ? undefined : expected?.revision,
        true,
        target
          ? project => {
              const node = project.nodes.find(n => n.id === target.nodeId);
              if (
                navigation !== store.navigationToken ||
                !node ||
                expected.revision! > project.revision ||
                canvasNodeVersion(project, node) !== target.version ||
                canvasNodeAncestors(project, node).some(n => n.locked)
              )
                throw Error('VERSION_CONFLICT: The node or its inputs changed. Your draft was kept.');
            }
          : expected?.addToGroup !== undefined
            ? project =>
                assertCanvasAddToGroupCommand(
                  project,
                  command,
                  expected.addToGroup!.nodeIds,
                  expected.addToGroup!.targetGroupId,
                )
            : expected?.unstackId !== undefined
              ? project => assertCanvasUnstackCommand(project, command, expected.unstackId!)
              : undefined,
      );
      captureCanvasCommand(command);
      return jobs.projectForAccount(dispatched);
    },
  );
  register('newProject', async (name: unknown) => {
    if (typeof name !== 'string' || name.length > 200) throw new Error('项目名称无效');
    const created = await store.create(name.trim() || desktopText().untitledProject);
    telemetry?.capture('project_created', { source: 'manual' });
    return created;
  });
  register('openProject', async () => {
    const origin = store.currentId;
    const opened = await projectTransfer.open({
      validate: () => {
        if (store.currentId !== origin) throw new Error('画布已切换，请重新选择项目');
      },
    });
    if (opened) telemetry?.capture('project_opened', { source: 'import' });
    return opened ? jobs.projectForAccount(opened) : null;
  });
  register('exportProject', async () => {
    const p = store.current;
    const result = await projectTransfer.save(jobs.projectForAccount(p), {
      validate: () => {
        if (store.currentId !== p.id) throw new Error('画布已切换，导出已取消');
      },
    });
    return result.status === 'exported' ? result.path : null;
  });
  register('cloudStatus', () => cloudCommands.cloudStatus());
  register('cloudSetAutoSync', async (enabled: boolean) => {
    const status = await cloudCommands.cloudSetAutoSync(enabled);
    await cloudAutoSync.changed(store.current);
    return status;
  });
  register('cloudSync', () => {
    telemetry?.capture('cloud_backup_triggered');
    return cloudCommands.cloudSync();
  });
  register('cloudCancel', () => cloudCommands.cloudCancel());
  register('cloudOperation', () => cloudCommands.cloudOperation());
  register('cloudListProjects', () => cloudCommands.cloudListProjects());
  register('cloudListSnapshots', (id: string) => cloudCommands.cloudListSnapshots(id));
  register('cloudRestore', (id: string) => cloudCommands.cloudRestore(id));
  register('cloudDeleteSnapshot', (id: string) => cloudCommands.cloudDeleteSnapshot(id));
  register('shareStatus', () => cloudCommands.shareStatus());
  register('sharePublish', async (options?: Parameters<typeof cloudCommands.sharePublish>[0]) => {
    telemetry?.capture('cloud_share_triggered');
    return cloudCommands.sharePublish(options);
  });
  register('shareSetAnonymous', (allow: boolean, shareId?: string) => cloudCommands.shareSetAnonymous(allow, shareId));
  register('shareRevoke', (shareId?: string) => cloudCommands.shareRevoke(shareId));
  register('shareComments', (shareId?: string) => cloudCommands.shareComments(shareId));
  register('shareDeleteComment', (id: string, shareId?: string) => cloudCommands.shareDeleteComment(id, shareId));
  register('importMedia', async (kind?: unknown) => {
    if (kind !== undefined && kind !== 'image' && kind !== 'video') throw new Error('不支持的上传类型');
    const projectId = store.currentId;
    const result = await showOpenDialog(getWindow(), {
      properties: kind ? ['openFile'] : ['openFile', 'multiSelections'],
      filters: [
        {
          name: desktopText().mediaPicker[kind ?? 'all'],
          extensions: mediaPickerExtensions(kind),
        },
      ],
    });
    if (result.canceled) return [];
    if (kind && result.filePaths.length !== 1) throw new Error('请选择一个媒体文件');
    requireProject(projectId);
    return importPaths(result.filePaths);
  });
  register('importPaths', (paths, expectedProjectId?: string) => {
    requireProject(expectedProjectId);
    return importPaths(paths);
  });
  const importReceipts = new Map<string, Promise<unknown>>();
  register(
    'importCanvasFiles',
    async (request: {
      insert?: import('../../../packages/shared/domain/node-placement').InsertIntent;
      projectId: string;
      operationId: string;
      paths: string[];
      x?: number;
      y?: number;
      parentId?: string;
    }) => {
      const receiptKey = `${request.projectId}:${request.operationId}`;
      const prior = importReceipts.get(receiptKey);
      if (prior) return prior;
      const receipt = (async () => {
        requireProject(request.projectId);
        const classification = await classifyCanvasImportPaths(request.paths);
        const result = classification.accepted.length
          ? await importCanvasFiles(
              store,
              request.projectId,
              importFilesSchema.parse({
                operationId: request.operationId,
                paths: classification.accepted,
                x: request.x,
                y: request.y,
              }),
              randomUUID(),
              () => requireProject(request.projectId),
              undefined,
              undefined,
              request.parentId,
              request.insert,
            )
          : {
              operationId: request.operationId,
              projectId: request.projectId,
              revision: store.get(request.projectId).revision,
              status: 'completed' as const,
              committed: false,
              undoable: false,
              outputs: [],
              nodeIds: [],
              assetIds: [],
              files: [],
            };
        if (result.committed) {
          captureMediaImported(result.files.map(file => file.kind));
          const candidate = classification.accepted.map(file => deriveProjectNameFromFile(file)).find(Boolean);
          if (candidate) void store.autoRenameIfUntitled(request.projectId, candidate);
        }
        return { ...result, rejected: classification.rejected };
      })();
      importReceipts.set(receiptKey, receipt);
      return receipt;
    },
  );
  register('measureCanvasHtmlCard', async (request: unknown) => {
    const { projectId, nodeId, revision } = z
      .object({ projectId: z.string(), nodeId: z.string(), revision: z.number().int() })
      .strict()
      .parse(request);
    requireProject(projectId);
    const project = store.get(projectId);
    const node = project.nodes.find(candidate => candidate.id === nodeId);
    if (!node?.html || project.revision !== revision) throw new Error('画布已更改，请重新整理');
    return measureCanvasHtmlCard(project, node, store.assetDirectory);
  });
  register('prepareCanvasHtmlCard', async (request: unknown) => {
    const { projectId, nodeId, preview } = z
      .object({ projectId: z.string(), nodeId: z.string(), preview: z.boolean().optional() })
      .strict()
      .parse(request);
    requireProject(projectId);
    const owner = getWindow().webContents;
    const project = store.get(projectId);
    const node = project.nodes.find(candidate => candidate.id === nodeId);
    if (!node?.html) throw new Error('网页节点不存在');
    return webpageCards!.prepare(owner, project, node, store.assetDirectory, preview === true, () =>
      requireProject(projectId),
    );
  });
  register('captureCanvasHtmlCard', async (request: unknown) => {
    const { projectId, nodeId, guestId } = z
      .object({ projectId: z.string(), nodeId: z.string(), guestId: z.number().int().positive() })
      .strict()
      .parse(request);
    requireProject(projectId);
    const navigation = store.navigationToken;
    const owner = getWindow().webContents;
    const project = store.get(projectId);
    const node = project.nodes.find(candidate => candidate.id === nodeId);
    if (!node?.html) throw new Error('网页节点不存在');
    const frame = await webpageCards!.capture(owner, project, node, guestId);
    const operationId = randomUUID();
    return saveCanvasWebpageImage(store, project, node, frame, operationId, operationId, () => {
      requireProject(projectId);
      if (owner.isDestroyed() || store.navigationToken !== navigation) throw new Error('画布已切换，未保存网页图片');
    });
  });
  register('snapshotCanvasHtmlCard', async (request: unknown) => {
    const { projectId, nodeId, guestId } = z
      .object({ projectId: z.string(), nodeId: z.string(), guestId: z.number().int().positive() })
      .strict()
      .parse(request);
    requireProject(projectId);
    const owner = getWindow().webContents;
    const project = store.get(projectId);
    const node = project.nodes.find(candidate => candidate.id === nodeId);
    if (!node?.html) throw new Error('网页节点不存在');
    return webpageCards!.snapshot(owner, project, node, guestId);
  });
  register('renderCanvasHtmlVideo', async (request: unknown) => {
    const { projectId, nodeId, editNodeId } = z
      .object({ projectId: z.string(), nodeId: z.string(), editNodeId: z.string() })
      .strict()
      .parse(request);
    requireProject(projectId);
    const navigation = store.navigationToken;
    const owner = getWindow().webContents;
    const project = store.get(projectId);
    const node = project.nodes.find(candidate => candidate.id === nodeId);
    if (!node?.html) throw new Error('网页节点不存在');
    return editNodes!.renderWebpageVideo(
      projectId,
      editNodeId,
      { nodeId, expectedVersion: canvasNodeVersion(project, node) },
      undefined,
      () => {
        requireProject(projectId);
        if (owner.isDestroyed() || store.navigationToken !== navigation) throw new Error('画布已切换，未保存网页动画');
      },
    );
  });
  register('releaseCanvasHtmlCard', (request: unknown) => {
    const id = z.string().uuid().parse(request);
    webpageCards!.release(getWindow().webContents, id);
  });
  register('pickImportFiles', async () => {
    const result = await showOpenDialog(getWindow(), {
      title: desktopText().pickImportFiles,
      properties: ['openFile', 'multiSelections'],
    });
    return result.canceled ? [] : result.filePaths;
  });
  const importHomeFiles = homeFileImporter(store, requireProject);
  register('importFiles', async (input: unknown) => {
    const result = await importHomeFiles(input);
    if (result.committed) captureMediaImported(result.files.map(file => file.kind));
    return result;
  });
  register('pickFeedbackScreenshots', async () => {
    const result = await showOpenDialog(getWindow(), {
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
    });
    return result.canceled ? [] : result.filePaths;
  });
  register('createFeedbackBundle', async (description: unknown, screenshots: unknown) => {
    if (
      typeof description !== 'string' ||
      !description.trim() ||
      !Array.isArray(screenshots) ||
      screenshots.some(file => typeof file !== 'string')
    )
      throw new Error('无效的反馈内容');
    const bundle = await writeFeedbackBundle({
      description,
      screenshots: screenshots as string[],
      now: new Date(),
      logDirectories: [...new Set([path.join(app.getPath('userData'), 'logs'), app.getPath('logs')])],
      environment: {
        appVersion: app.getVersion(),
        electron: process.versions.electron,
        platform: process.platform,
        arch: process.arch,
        locale: app.getLocale(),
      },
      outputDirectory: path.join(dataRoot, 'feedback'),
      activeSecrets: resolveActiveSecrets(),
    });
    shell.showItemInFolder(bundle);
    return bundle;
  });
  register('submitFeedback', async (raw: unknown) => {
    const input = raw as {
      description?: unknown;
      contact?: unknown;
      screenshots?: unknown;
      includeLogs?: unknown;
    } | null;
    const description = typeof input?.description === 'string' ? input.description.trim() : '';
    const contact = typeof input?.contact === 'string' ? input.contact.trim().slice(0, 200) : '';
    const screenshots =
      Array.isArray(input?.screenshots) && input.screenshots.every(file => typeof file === 'string')
        ? input.screenshots
        : [];
    const includeLogs = input?.includeLogs !== false;
    if (!description || description.length > 2000) throw new Error('无效的反馈内容');
    const endpoint = process.env.OPENKINO_FEEDBACK_URL?.trim() || 'https://openkino.app/api/feedback';
    const environment = {
      appVersion: app.getVersion(),
      electron: process.versions.electron,
      platform: process.platform,
      arch: process.arch,
      locale: app.getLocale(),
    };
    const form = new FormData();
    form.set('description', description);
    if (contact) form.set('contact', contact);
    form.set('environment', JSON.stringify(environment));
    for (const file of await validFeedbackScreenshots(screenshots)) {
      const data = await fs.readFile(file);
      form.append('screenshots', new Blob([data]), path.basename(file));
    }
    let tempBundleDir: string | undefined;
    try {
      if (includeLogs) {
        tempBundleDir = path.join(app.getPath('temp'), `openkino-fb-${randomUUID()}`);
        const zipPath = await writeFeedbackBundle({
          description,
          contact,
          screenshots: [],
          includeLogs: true,
          now: new Date(),
          logDirectories: [...new Set([path.join(app.getPath('userData'), 'logs'), app.getPath('logs')])],
          environment,
          outputDirectory: tempBundleDir,
          activeSecrets: resolveActiveSecrets(),
        });
        const zipBytes = await fs.readFile(zipPath);
        if (zipBytes.byteLength <= 10 * 1024 * 1024) {
          form.set('bundle', new Blob([zipBytes], { type: 'application/zip' }), path.basename(zipPath));
        }
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 25000);
      try {
        const response = await net.fetch(endpoint, { method: 'POST', body: form, signal: controller.signal });
        const payload = (await response.json().catch(() => ({}))) as {
          ok?: boolean;
          ticketId?: string;
          error?: string;
        };
        if (!response.ok || !payload.ticketId) {
          throw new Error(payload.error || `HTTP ${response.status}`);
        }
        return { ticketId: payload.ticketId };
      } finally {
        clearTimeout(timer);
      }
    } finally {
      if (tempBundleDir) await fs.rm(tempBundleDir, { recursive: true, force: true }).catch(() => undefined);
    }
  });
  register('canPasteClipboardResource', async () => {
    const resource = await readClipboardResource(async () => Boolean(await canvasClipboardInfo()));
    return resource.kind === 'text' ? Boolean(resource.text) : resource.kind !== 'empty';
  });
  register('prepareClipboardAttachments', async () => {
    const resource = await readClipboardResource(async () => Boolean(await canvasClipboardInfo()));
    if (resource.kind === 'files') return resource.paths;
    if (resource.kind !== 'image') throw new Error('剪贴板中没有可作为首页附件的文件或图片');
    const stamp = new Date().toLocaleTimeString('en-GB', { hour12: false }).replaceAll(':', '.');
    const folder = path.join(app.getPath('temp'), `openkino-paste-${randomUUID()}`);
    await fs.mkdir(folder, { mode: 0o700 });
    const file = path.join(folder, `${hostMessage('desktop.pastedImageName', { time: stamp })}.png`);
    const png = await sharp(resource.data, { limitInputPixels: 100_000_000 }).rotate().png().toBuffer();
    await fs.writeFile(file, png, { mode: 0o600 });
    return [file];
  });
  // Home attachments preview like the Agent composer: media play, text shows its opening, other documents use the OS thumbnail.
  register('previewHomeFiles', async (paths: unknown) => {
    if (
      !Array.isArray(paths) ||
      paths.length > 100 ||
      paths.some(value => typeof value !== 'string' || !path.isAbsolute(value))
    )
      throw new Error('无效的首页附件路径');
    const previews: HomeFilePreview[] = [];
    for (const file of paths as string[]) {
      if (!(await fs.stat(file)).isFile()) continue;
      const kind = mediaKindOf(file);
      const url = `studio-media://agent-file/?path=${encodeURIComponent(file)}`;
      if (kind === 'image' || kind === 'video') previews.push({ path: file, kind, url });
      else if (kind === 'audio') previews.push({ path: file, kind, url, duration: (await probe(file)).duration });
      else if (HOME_TEXT_PREVIEW.test(file)) {
        const handle = await fs.open(file, 'r');
        const { buffer, bytesRead } = await handle.read(Buffer.alloc(2048), 0, 2048, 0).finally(() => handle.close());
        previews.push({
          path: file,
          kind: 'text',
          text: buffer
            .subarray(0, bytesRead)
            .toString('utf8')
            .replace(/\uFFFD+$/, '')
            .trim()
            .slice(0, 400),
        });
      } else if (process.platform === 'darwin' || process.platform === 'win32') {
        // The OS has no thumbnail for some types (zip, unknown binaries); those keep the file icon.
        const image = await nativeImage
          .createThumbnailFromPath(file, { width: 480, height: 360 })
          .catch(() => undefined);
        if (image && !image.isEmpty())
          previews.push({
            path: file,
            kind: 'document',
            url: `data:image/jpeg;base64,${image.toJPEG(80).toString('base64')}`,
          });
      }
    }
    return previews;
  });
  // parentId: the folder the canvas is inside; pasted nodes belong to it.
  register(
    'pasteClipboardResource',
    async (request: {
      insert?: import('../../../packages/shared/domain/node-placement').InsertIntent;
      projectId: string;
      operationId: string;
      x: number;
      y: number;
      parentId?: string;
    }) => {
      const receiptKey = `${request.projectId}:${request.operationId}`;
      const prior = importReceipts.get(receiptKey);
      if (prior) return prior;
      const receipt = (async () => {
        requireProject(request.projectId);
        const resource = await readClipboardResource(async () => Boolean(await canvasClipboardInfo()));
        if (resource.kind === 'nodes' || resource.kind === 'empty') return resource;
        if (resource.kind === 'text') {
          if (!resource.text) return { kind: 'empty' as const };
          if (Buffer.byteLength(resource.text, 'utf8') > CANVAS_TEXT_MAX_BYTES)
            return { kind: 'textTooLarge' as const };
          const node = createNode('text', request.x, request.y);
          node.title = desktopMessage(locale(), 'clipboard.pastedTextTitle');
          node.text = resource.text;
          node.parentId = request.parentId;
          const saved = await store.dispatch(
            request.insert
              ? { type: 'batch', insert: request.insert, commands: [{ type: 'create_node', node }] }
              : { type: 'create_node', node },
            request.projectId,
            undefined,
            true,
            project => requireProject(project.id),
          );
          return { kind: 'imported' as const, nodeIds: [node.id], revision: saved.revision, rejected: [] };
        }
        const paths =
          resource.kind === 'files'
            ? resource.paths
            : [path.join(app.getPath('temp'), `canvas-paste-${randomUUID()}.png`)];
        if (resource.kind === 'image') {
          const png = await sharp(resource.data, { limitInputPixels: 100_000_000 }).rotate().png().toBuffer();
          await fs.writeFile(paths[0], png);
        }
        try {
          const classification = await classifyCanvasImportPaths(paths);
          const result = classification.accepted.length
            ? await importCanvasFiles(
                store,
                request.projectId,
                importFilesSchema.parse({
                  operationId: request.operationId,
                  paths: classification.accepted,
                  x: request.x,
                  y: request.y,
                }),
                randomUUID(),
                () => requireProject(request.projectId),
                undefined,
                undefined,
                request.parentId,
                request.insert,
              )
            : {
                operationId: request.operationId,
                projectId: request.projectId,
                revision: store.get(request.projectId).revision,
                status: 'completed' as const,
                committed: false,
                undoable: false,
                outputs: [],
                nodeIds: [],
                assetIds: [],
                files: [],
              };
          if (result.committed) captureMediaImported(result.files.map(file => file.kind));
          return { kind: 'imported' as const, ...result, rejected: classification.rejected };
        } finally {
          if (resource.kind === 'image') await fs.rm(paths[0], { force: true });
        }
      })();
      importReceipts.set(receiptKey, receipt);
      return receipt;
    },
  );
  register('quoteGeneration', (projectId: string, nodeId: string) => {
    requireProject(projectId);
    return jobs.quoteCanvasGeneration(projectId, nodeId, new AbortController().signal);
  });
  register('generate', async (id: string, allowPaid = false, projectId?: string, expectedFingerprint?: string) => {
    const node = checkGenerationPreflight(() => {
      requireProject(projectId);
      const before = store.current;
      const node = before.nodes.find(item => item.id === id);
      assertMockProviderAvailable(node?.config?.provider);
      if (
        node?.config &&
        (node.config.provider !== 'mock' || expectedFingerprint !== undefined) &&
        (typeof expectedFingerprint !== 'string' || generationFingerprint(before, id) !== expectedFingerprint)
      )
        throw new Error('生成输入已变化或缺少本次确认，请核对节点和引用后重新点击生成；未提交模型请求。');
      if (node?.config) assertPromptProviderSupport(node.config.provider, node.promptDocument, node.config.model);
      return node;
    });
    if (node?.kind === 'text') {
      await verifyTextGeneration(store.current, node, localTextStatus);
      requireProject(projectId);
      if (node.config?.provider !== 'mock' && generationFingerprint(store.current, id) !== expectedFingerprint)
        throw Error('TEXT_ADMISSION_changed');
    }
    if (!node?.config || node.config.provider === 'mock' || allowPaid !== true) return jobs.generate(id);
    checkGenerationPreflight(() => {
      if (pendingGenerations.has(id)) throw new Error('此节点正在提交生成请求，请核对原任务；本次未重复提交。');
      if (nativeOperations.finishing) throw new Error('应用正在退出，未提交生成请求。');
    });
    pendingGenerations.add(id);
    try {
      if (
        node.kind === 'video' &&
        generationNeedsNativeConfirmation(node.kind, node.config, settings.generationApprovals().video)
      ) {
        const credentialVersion = jobs.paidCredentialVersion();
        if (
          !(await approveVideoGeneration(
            node,
            options => confirmGeneration(options),
            locale(),
            () => jobs.quoteCanvasVideo(projectId ?? store.currentId, id, new AbortController().signal),
          ))
        )
          throw videoGenerationCancelledError();
        requireProject(projectId);
        if (
          credentialVersion !== jobs.paidCredentialVersion() ||
          generationFingerprint(store.current, id) !== expectedFingerprint
        )
          throw generationNotSubmittedError(desktopText().videoInputsChanged);
      }
      // An explicit Generate action is the user's approval; keep the service
      // gate so background/agent callers cannot silently submit paid jobs.
      const task = await jobs.generate(id, true);
      if (!jobs.canReadTask(task)) throw Error('Task unavailable in this account');
      const candidate = node.prompt ? deriveProjectNameFromPrompt(node.prompt) : undefined;
      if (candidate) void store.autoRenameIfUntitled(projectId ?? store.currentId, candidate);
      return task;
    } finally {
      pendingGenerations.delete(id);
    }
  });
  register(
    'generateVariant',
    async (sourceId: string, allowPaid: boolean, projectId: string, expectedFingerprint?: string) => {
      const { before, source, slotKey } = checkGenerationPreflight(() => {
        requireProject(projectId);
        const before = store.current;
        const source = before.nodes.find(node => node.id === sourceId);
        assertMockProviderAvailable(source?.config?.provider);
        if (
          source?.config &&
          (source.config.provider !== 'mock' || expectedFingerprint !== undefined) &&
          (typeof expectedFingerprint !== 'string' || generationFingerprint(before, sourceId) !== expectedFingerprint)
        )
          throw new Error('生成输入已变化或缺少本次确认，请核对节点和引用后重新点击生成；未创建候选或提交请求。');
        if (
          !source?.config ||
          !['image', 'video', 'audio'].includes(source.kind) ||
          (source.kind === 'video' && (!source.stackId || !source.assetId))
        )
          throw new Error('只能从图片、视频或音频节点生成新候选。');
        if (source.config.provider !== 'mock' && allowPaid !== true)
          throw new Error('真实生成需要本次明确的提交操作，未创建节点或请求。');
        assertPromptProviderSupport(source.config.provider, source.promptDocument, source.config.model);
        const slotKey = `${projectId}:${source.stackId ?? source.id}`;
        if (
          pendingSlotGenerations.has(slotKey) ||
          (source.kind !== 'image' && activeTasksForMediaNode(before, source).length)
        )
          throw new Error('此素材槽位已有生成任务，请等待完成；未重复创建节点或提交请求。');
        if (nativeOperations.finishing) throw new Error('应用正在退出，未提交生成请求。');
        return { before, source, slotKey };
      });
      pendingSlotGenerations.add(slotKey);
      let copyId: string | undefined;
      try {
        if (
          source.kind === 'video' &&
          generationNeedsNativeConfirmation(source.kind, source.config!, settings.generationApprovals().video)
        ) {
          const credentialVersion = jobs.paidCredentialVersion();
          if (
            !(await approveVideoGeneration(
              source,
              options => confirmGeneration(options),
              locale(),
              () => jobs.quoteCanvasVideo(projectId, sourceId, new AbortController().signal),
            ))
          )
            throw videoGenerationCancelledError();
          requireProject(projectId);
          if (
            credentialVersion !== jobs.paidCredentialVersion() ||
            generationFingerprint(store.current, sourceId) !== expectedFingerprint
          )
            throw generationNotSubmittedError(desktopText().videoInputsChanged);
        }
        const copy = createGenerationCopy(before, sourceId, Boolean(source.assetId));
        await store.dispatch(copy.command, projectId, undefined, true, current => {
          if (generationFingerprint(current, sourceId) !== generationFingerprint(before, sourceId))
            throw new Error('生成输入已变化，未创建候选或提交请求。');
        });
        copyId = copy.nodeIds[0];
        const task = await jobs.generate(copyId, allowPaid);
        if (!jobs.canReadTask(task)) throw Error('Task unavailable in this account');
        const candidate = source.prompt ? deriveProjectNameFromPrompt(source.prompt) : undefined;
        if (candidate) void store.autoRenameIfUntitled(projectId, candidate);
        return task;
      } catch (error) {
        // A rejected preflight must not leave a phantom candidate. Never erase a
        // task or an output if native submission progressed past admission.
        if (copyId) {
          const latest = store.get(projectId);
          const candidate = latest.nodes.find(node => node.id === copyId);
          if (
            candidate &&
            !candidate.assetId &&
            candidate.stackId === source.stackId &&
            !latest.tasks.some(task => task.nodeId === copyId || task.resultNodeId === copyId)
          ) {
            await store.dispatch({ type: 'delete_nodes', ids: [copyId] }, projectId).catch(() => undefined);
          }
        }
        throw error;
      } finally {
        pendingSlotGenerations.delete(slotKey);
      }
    },
  );
  register('resumeTask', (id: string, projectId?: string) => {
    requireProject(projectId);
    return jobs.resume(id);
  });
  const pendingRetries = new Set<string>();
  register('retryTask', async (selection: HistorySelection) => {
    await store.flush();
    const { taskId: id, sourceProjectId: projectId } = history.validateRetry(selection);
    requireProject(projectId);
    if (pendingRetries.has(id)) throw new Error('此任务正在提交重试');
    const task = store.get(projectId).tasks.find(t => t.id === id);
    if (
      !task ||
      !['failed', 'interrupted'].includes(task.status) ||
      !['image', 'video', 'audio'].includes(task.kind) ||
      task.config.provider === 'mock'
    )
      throw new Error('该任务不能重试');
    pendingRetries.add(id);
    try {
      const credentialVersion = jobs.paidCredentialVersion();
      if (nativeOperations.finishing) throw new Error('应用正在退出，未提交重试。');
      if (task.kind === 'video') {
        if (
          !(await approveVideoGeneration(
            {
              id: task.nodeId,
              title: desktopText().video,
              kind: 'video',
              config: { ...task.config, count: 1 },
              prompt: task.prompt,
            },
            options => confirmGeneration(options),
            locale(),
            () => {
              if (!task.inputReferences) throw new Error('旧任务缺少完整输入快照，请手动核对素材后生成');
              return jobs.quoteCanvasVideo(projectId, task.resultNodeId ?? task.nodeId, new AbortController().signal, {
                config: { ...task.config, count: 1 },
                prompt: task.prompt,
                promptDocument: task.promptDocument,
                references: task.inputReferences,
              });
            },
          ))
        )
          throw videoGenerationCancelledError();
        history.validateRetry(selection);
        requireProject(projectId);
      }
      await jobs.retryOne(id, projectId, credentialVersion);
    } finally {
      pendingRetries.delete(id);
    }
  });
  register('cancelTask', (id: string, projectId?: string) => {
    requireProject(projectId);
    return jobs.cancel(id, store.currentId);
  });
  register('getRuntimeInfo', () => runtimeInfo);
  const tempCacheDirectories = () => [
    ...new Set([
      path.join(dataRoot, 'temp'),
      path.join(dataRoot, 'logs'),
      path.join(dataRoot, 'feedback'),
      path.join(app.getPath('userData'), 'Cache'),
      path.join(app.getPath('userData'), 'Code Cache'),
      path.join(app.getPath('userData'), 'GPUCache'),
    ]),
  ];
  register('getStorageSummary', () => readStorageSummary(dataRoot, tempCacheDirectories()));
  register('openDataDirectory', async () => {
    await shell.openPath(dataRoot);
  });
  register('clearTempCache', () => clearTempCacheDirs(dataRoot, tempCacheDirectories()));
  register('runDiagnostics', () =>
    runDesktopDiagnostics({
      dataDir: dataRoot,
      checkFfmpeg: async () => {
        const out = await runMedia('ffmpeg', ['-version'], { timeoutMs: 4000 });
        return out.split(/\r?\n/)[0]?.trim() || 'FFmpeg ready';
      },
      checkMcpBridge: async () => ({
        ready: externalStatus.state === 'ready',
        detail:
          locale() === 'en'
            ? externalStatus.state === 'ready'
              ? 'Loopback MCP bridge ready'
              : `Bridge ${externalStatus.state}`
            : externalStatus.detail,
      }),
      secureStorageAvailable: safeStorage.isEncryptionAvailable(),
    }),
  );
  register('getLoginItem', () => {
    const supported = process.platform === 'darwin' || process.platform === 'win32';
    return { supported, openAtLogin: supported ? Boolean(app.getLoginItemSettings().openAtLogin) : false };
  });
  register('setLoginItem', (openAtLogin: unknown) => {
    const next = z.boolean().parse(openAtLogin);
    const supported = process.platform === 'darwin' || process.platform === 'win32';
    if (supported) app.setLoginItemSettings({ openAtLogin: next });
    return { supported, openAtLogin: supported ? Boolean(app.getLoginItemSettings().openAtLogin) : false };
  });
  register('getMagpieIcon', () => installedMagpieIcon((file, options) => app.getFileIcon(file, options)));

  async function revealProjectFile(projectId: string, directory: string, assetPath: string) {
    const [root, file] = await Promise.all([fs.realpath(directory), fs.realpath(assetPath)]);
    if (!file.startsWith(root + path.sep)) throw new Error('文件不在资源目录中');
    if (!(await fs.stat(file)).isFile()) throw new Error('素材路径不是文件');
    requireProject(projectId);
    shell.showItemInFolder(file);
  }

  register('revealNodeInFinder', (request: { projectId?: unknown; nodeId?: unknown }) => {
    if (typeof request?.projectId !== 'string' || typeof request?.nodeId !== 'string') throw new Error('节点参数无效');
    requireProject(request.projectId);
    const project = store.current;
    const node = project.nodes.find(item => item.id === request.nodeId);
    if (!node) throw new Error('节点不存在');
    const assetPath = node.assetId ? project.assets[node.assetId]?.path : undefined;
    if (!assetPath) throw new Error('该节点没有本地文件');
    return revealProjectFile(project.id, store.assetDirectory, assetPath);
  });
  register('revealAssetInFinder', async (request: unknown) => {
    const { projectId, assetId, editNodeId } = z
      .object({ projectId: z.string(), assetId: z.string(), editNodeId: z.string().optional() })
      .strict()
      .parse(request);
    requireProject(projectId);
    if (editNodeId === undefined) return revealProjectFile(projectId, store.assetDirectory, asset(assetId).path);

    // Film media lives in the film folder's assets/ (hard links of the canvas files).
    shell.showItemInFolder(path.join(editNodes!.filmDirectory(projectId, editNodeId), 'assets'));
  });
  register('getSettings', () => ({ ...settings.get(), platformManaged: false }));
  register('copyImage', async (id: string, projectId: string) => {
    requireProject(projectId);
    const currentLocale = locale();
    const source = asset(id),
      frozen = JSON.stringify(source);
    await copyImageToClipboard(
      source,
      store.assetDirectory,
      writeClipboardPng,
      () => {
        requireProject(projectId);
        if (JSON.stringify(asset(id)) !== frozen)
          throw new Error(desktopMessage(currentLocale, 'clipboard.imageChanged'));
      },
      currentLocale,
    );
  });
  register('saveSettings', async input => {
    const saved = await settings.save(input);
    const next = { ...saved, platformManaged: false };
    for (const win of windows.keys()) {
      if (!win.isDestroyed()) win.webContents.send('studio:settings-changed', next);
    }
    return next;
  });
  register('localCliMediaStatus', (cli: unknown, target?: unknown) =>
    target === 'text' && (cli === 'codex' || cli === 'antigravity' || cli === 'claude')
      ? localTextStatus(cli)
      : localCliMediaStatus(cli),
  );
  register('exportAssets', async (ids: string[], projectId?: string) => {
    requireProject(projectId);
    if (!Array.isArray(ids) || !ids.length || ids.length > 500 || ids.some(id => typeof id !== 'string'))
      throw new Error('导出列表无效');
    const p = store.current;
    const assets = [...new Set(ids)].map(id => asset(id, p));
    return publicDownload(await downloads.save(assets));
  });
  register('queryHistory', input => history.query(input));
  register('restoreHistory', input => history.restore(input));
  register('downloadHistory', async (selected: HistorySelection[]) => {
    const resolution = await history.resolveExportAssets(selected);
    return historyDownloadResult(
      resolution,
      resolution.assets.length ? await downloads.save(resolution.assets) : undefined,
    );
  });
  register('resumeHistoryTask', async (selected: HistorySelection) => {
    await store.flush();
    const source = history.validateResume(selected);
    // No async gap between semantic validation and reserving the native job.
    await jobs.resume(source.taskId, source.sourceProjectId);
  });
  register('alignDoodleDraft', async input => {
    const parsed = doodleAlignInputSchema.parse(input);
    requireProject(parsed.projectId);
    const result = await canvasMedia.alignDoodleDraft(
      parsed.projectId,
      parsed.assetId,
      parsed.marks,
      parsed.ids,
      'action' in parsed ? parsed.action : parsed.alignment,
    );
    requireProject(parsed.projectId);
    return result;
  });
  register('editImage', async input => {
    requireProject(input?.projectId);
    const p = store.current;
    const { projectId: _projectId, ...operation } = input;
    const dependencies: MediaAsset[] = [];
    const outputs = await editImageAsset(
      asset(input.assetId, p),
      operation,
      store.assetDirectory,
      p.assets[input.assetId]?.doodleLayer ? p.assets[p.assets[input.assetId].doodleLayer!.baseAssetId] : undefined,
      assets => {
        dependencies.push(...assets);
      },
    );
    const registered = await addAssets([...dependencies, ...outputs], p.id);
    return registered.slice(dependencies.length);
  });
  register('captureFrame', async (id: string, time: number, projectId?: string) => {
    const p = store.current;
    if (projectId !== undefined && projectId !== p.id) throw new Error('画布已切换，请重新选择视频');
    return (await addAssets([await captureVideoFrame(asset(id, p), time, store.assetDirectory)], p.id))[0];
  });
  register('trimVideo', async input => {
    const p = store.current;
    if (!input || input.projectId !== p.id) throw new Error('画布已切换，请重新选择视频');
    const result = await trimVideoAsset(
      asset(input.assetId, p),
      { in: input.in, out: input.out },
      store.assetDirectory,
    );
    return (await addAssets([result], p.id))[0];
  });
  register('trimAudio', async input => {
    const p = store.current;
    if (!input || input.projectId !== p.id) throw new Error('画布已切换，请重新选择音频');
    const result = await trimAudioAsset(
      asset(input.assetId, p),
      { in: input.in, out: input.out },
      store.assetDirectory,
    );
    return (await addAssets([result], p.id))[0];
  });
  register('extractAudio', async input => {
    const p = store.current;
    if (!input || input.projectId !== p.id) throw new Error('画布已切换，请重新选择视频');
    const result = await extractVideoAudio(asset(input.assetId, p), store.assetDirectory);
    return (await addAssets([result], p.id))[0];
  });
  register('analyzeVideoShots', input => shots.analyze(input));
  register('renderVideoShots', input => shots.render(input));
  register('librarySnapshot', () => library.snapshot());
  register('editLibrary', input => library.edit(input));
  register('importLibraryAssets', (ids, projectId) => library.importAssets(ids, projectId));
  register('useLibraryElement', (source, id, projectId, point) => library.useElement(source, id, projectId, point));
  register('attachLibraryElements', input => library.attachElements(input));
  register('useLibraryTemplate', (source, id, projectId, point) => library.useTemplate(source, id, projectId, point));
  register('captureVisibleFrame', async input => {
    if (!input || input.projectId !== store.currentId) throw new Error('画布已切换，请重新选择视频。');
    const p = store.current;
    const result = await persistVisibleFrame(
      asset(input.assetId, p),
      { time: input.time, png: input.png },
      store.assetDirectory,
    );
    return (await addAssets([result], p.id))[0];
  });
  register('canvasEditReady', (id: string, result: unknown) => {
    canvasFlushes.ready(getWindow()?.webContents.id, id, result);
  });
  register('canvasViewReady', (id: string, state: unknown, error?: string) => {
    if (typeof id !== 'string' || (error !== undefined && typeof error !== 'string'))
      throw new Error('画布视图回执无效');
    canvasViews.reply(getWindow().webContents.id, id, state, error);
  });
  // Files an Agent reply points at (the Agent already reads and writes the whole disk): answer links are relative to the project's Agent folder.
  const agentFilePath = async (projectId: unknown, value: unknown) => {
    if (typeof projectId !== 'string' || typeof value !== 'string' || value.length > 4096)
      throw new Error('无效文件路径');
    const raw = value.startsWith('file://') ? fileURLToPath(value) : decodeURI(value);
    return fs.realpath(path.resolve(dataRoot, 'agent', 'projects', projectId, raw)).catch(() => undefined);
  };
  register('agentFiles', async (projectId, paths) => {
    if (!Array.isArray(paths) || paths.length > 50) throw new Error('无效文件列表');
    const files = [];
    for (const value of paths) {
      const file = await agentFilePath(projectId, value);
      const kind = file && mediaKindOf(file);
      if (!file || (kind !== 'video' && kind !== 'audio' && kind !== 'image')) continue;
      const stat = await fs.stat(file);
      if (!stat.isFile()) continue;
      files.push({
        path: file,
        name: path.basename(file),
        size: stat.size,
        kind,
        url: `studio-media://agent-file/?path=${encodeURIComponent(file)}`,
      });
    }
    return files;
  });
  register('revealAgentFile', async (projectId, value) => {
    const file = await agentFilePath(projectId, value);
    if (!file) throw new Error('文件不存在');
    shell.showItemInFolder(file);
  });
  register('openAgentLink', async value => {
    if (typeof value !== 'string' || value.length > 2048) throw new Error('无效链接');
    if (hasCanvasLinkScheme(value)) {
      await canvasLinkQueue.interactive(value);
      return;
    }
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol) || !url.hostname || url.username || url.password)
      throw new Error('仅支持打开网页链接');
    await shell.openExternal(url.toString());
  });
  register('trackEvent', (event: unknown, properties?: unknown) => {
    telemetry?.captureRendererEvent(
      event,
      properties && typeof properties === 'object' && !Array.isArray(properties)
        ? (properties as Record<string, unknown>)
        : undefined,
    );
  });
  register('getHomeBanner', async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    try {
      const response = await net.fetch('https://openkino.app/banner.json', {
        cache: 'no-store',
        signal: controller.signal,
      });
      return response.ok ? await response.json() : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  });
  closeCoordinator = new CloseCoordinator({
    prepareRenderer: async () =>
      (await Promise.all(desktopWindows().map(([target]) => prepareWindow(target)))).every(Boolean),
    confirmDiscard: async () => {
      const currentLocale = locale();
      const result = await showWindowMessageBox(getWindow(), {
        type: 'warning',
        title: desktopMessage(currentLocale, 'native.quit.unfinished.title'),
        message: desktopMessage(currentLocale, 'native.quit.unfinished.message'),
        detail: desktopMessage(currentLocale, 'native.quit.unfinished.detail'),
        buttons: [
          desktopMessage(currentLocale, 'native.quit.cancel'),
          desktopMessage(currentLocale, 'native.quit.unfinished.discard'),
        ],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      });
      return result.response === 1;
    },
    finish: () =>
      nativeOperations.finish(async () => {
        const notice = activePaidTaskNotice(store.all(), jobs.liveTaskIds(), locale());
        if (notice.count > 0) {
          // Nothing is left to interrupt once the tasks finish, so the question closes itself.
          const settled = new AbortController();
          const watch = setInterval(() => {
            if (!activePaidTaskCount(store.all(), jobs.liveTaskIds())) settled.abort();
          }, 1000);
          let decision;
          try {
            const currentLocale = locale();
            decision = await showWindowMessageBox(getWindow(), {
              type: 'warning',
              title: desktopMessage(currentLocale, 'native.quit.generations.title'),
              message: notice.message,
              detail: notice.detail,
              buttons: [
                desktopMessage(currentLocale, 'native.quit.generations.wait'),
                desktopMessage(currentLocale, 'native.quit.generations.interrupt'),
              ],
              defaultId: 0,
              cancelId: 0,
              noLink: true,
              signal: settled.signal,
            });
          } finally {
            clearInterval(watch);
          }
          if (!settled.signal.aborted && decision.response !== 1)
            throw closeError(CLOSE_CANCELLED_BY_USER, '用户选择等待生成任务，取消退出。');
        }
        await canvasTranscriptions.drain();
        // Freeze/cancel native background group admission before waiting for
        // Agent cleanup or its discard dialog. The IPC gate alone cannot stop
        // a dependency scheduler from submitting its next paid child.
        // drain is reusable if the user later cancels this close attempt.
        await canvasTools.disposeRuns();
        annotationAnalysis.cancel();
        await annotationAnalysis.idle();
        await canvasTools.nativeIndex.stopAll();
        // Browser.close lets each account Chrome flush cookies and storage to its profile before the app exits.
        await canvasTools.closeBrowser();
        await Promise.allSettled([jobs.dispose(), nativeOperations.waitForPending()]);
        await store.flush();
        await store.runtimes.close();
        videoEditor?.stop();
        await filmHost.stop().catch(() => undefined);
        for (const request of closeRequests.values()) request.resolve(false);
        closeRequests.clear();
        quitting = true;
        finishQuit();
      }),
    reportError: createCloseErrorReporter({
      // A picker may open after close preparation began; preserve its own notice.
      refuseCloseDuringFileSelection,
      showAgentCleanupNotice: () =>
        dialog.showMessageBox({
          type: 'warning',
          title: desktopMessage(locale(), 'native.quit.cancelled'),
          message: desktopMessage(locale(), 'native.quit.agentCleanupFailed'),
          buttons: [desktopMessage(locale(), 'native.gotIt')],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
        }),
      showCloseFailureNotice: message =>
        dialog.showMessageBox({
          type: 'warning',
          title: desktopMessage(locale(), 'native.quit.cancelled'),
          message: desktopMessage(locale(), 'native.quit.failed'),
          detail: message,
          buttons: [desktopMessage(locale(), 'native.gotIt')],
          defaultId: 0,
          cancelId: 0,
          noLink: true,
        }),
    }),
  });
  releaseRenderer();
  if (headlessStartup) {
    const idleMs =
      process.env.STUDIO_HEADLESS_IDLE_MS === undefined ? 600_000 : Number(process.env.STUDIO_HEADLESS_IDLE_MS);
    if (!Number.isFinite(idleMs) || idleMs <= 0) throw new Error('STUDIO_HEADLESS_IDLE_MS must be a positive number');
    const shouldExit = headlessIdleDeadline(idleMs);
    const timer = setInterval(
      () => {
        const busy =
          windows.size > 0 ||
          Boolean(externalControl?.activeCalls) ||
          nativeOperations.hasPendingWork ||
          pendingGenerations.size > 0 ||
          agentChatService.hasRunningTurns ||
          jobs.liveTaskIds().size > 0;
        const lastRequestAt = externalControl?.snapshot().lastRequestAt;
        if (shouldExit(Date.now(), busy, lastRequestAt ? Date.parse(lastRequestAt) : 0)) requestClose();
      },
      Math.min(1000, idleMs),
    );
    app.once('will-quit', () => clearInterval(timer));
  }
  if (firstWindow && !firstWindow.isDestroyed()) await loadRenderer(firstWindow);
  if (firstWindow && !firstWindow.isDestroyed() && !hiddenAcceptance) firstWindow.focus();
  // Custom data roots/QA builds must never claim the user's daily URL handler.
  if (app.isPackaged && !distribution.staging && !process.env.STUDIO_DATA_DIR && distribution.registerProtocolClient)
    app.setAsDefaultProtocolClient(canvasLinkScheme);
  canvasLinksReady = true;
  for (const file of new Set([...process.argv.slice(1), ...pendingProjectFiles.splice(0)]))
    if (path.isAbsolute(file)) receiveProjectFile(file);
  if (pendingPlatformReturn) {
    pendingPlatformReturn = false;
    focusPlatformReturn?.();
  }
  // The launch argument predates OS clicks received while startup was pending.
  for (const link of [
    ...process.argv.filter(arg => hasCanvasLinkScheme(arg) && !parseSkillLink(arg)),
    ...pendingCanvasLinks.splice(0),
  ])
    receiveCanvasLink(link);
  if (firstWindow && !firstWindow.isDestroyed()) firstWindow.webContents.send('studio:skill-draft');
  if (store.recoveryWarnings.length)
    void showWindowMessageBox(getWindow(), {
      type: 'warning',
      title: desktopMessage(locale(), 'native.recovery.title'),
      message: desktopMessage(locale(), 'native.recovery.message'),
      detail: store.recoveryWarnings.join('\n'),
      buttons: pendingAssets.length
        ? [desktopMessage(locale(), 'native.later'), desktopText().revealRecoveredMedia]
        : [desktopMessage(locale(), 'native.gotIt')],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    })
      .then(({ response }) => {
        if (response === 1 && pendingAssets[0]) shell.showItemInFolder(pendingAssets[0]);
      })
      .catch(error => console.warn('Could not show local recovery warning', error));
}

app.on('before-quit', event => {
  if (quitting || !store) return;
  event.preventDefault();
  requestClose();
});

function onDesktopWindowsClosed() {
  if (quitting || installingUpdate) return;
  if (headlessStartup) {
    app.dock?.hide();
    return;
  }
  const bindings = externalControl?.snapshot().bindings ?? [];
  if (!bindings.length) {
    app.quit();
    return;
  }
  const projectId = bindings[0]?.projectId ?? desktops.primary()?.projectId ?? store.currentId;
  void ensureMainWindow(projectId, { background: true });
}

app.on('window-all-closed', onDesktopWindowsClosed);
app.on('will-quit', () => {
  appBrowser?.closeAll();
  videoPosters?.dispose();
});

// Dock click brings back the window kept hidden for a bound external Agent.
async function showStudioWindow() {
  await rendererReady;
  const target = primaryWindow ?? (await ensureMainWindow(desktops.primary()!.projectId));
  if (hiddenAcceptance) return target;
  await app.dock?.show();
  if (target.isMinimized()) target.restore();
  target.show();
  target.focus();
  return target;
}

app.on('activate', () => {
  if (!canvasLinksReady || hiddenAcceptance) return;
  if (BrowserWindow.getAllWindows().some(window => window.isVisible())) return;
  void showStudioWindow();
});
app.on('second-instance', (_event, argv, cwd) => {
  if (argv.includes('--headless')) return;
  const links = argv.filter(arg => hasCanvasLinkScheme(arg));
  if (links.length) {
    links.forEach(receiveCanvasLink);
    return;
  }
  const file = argv.find(arg => arg.toLowerCase().endsWith('.canvas.json'));
  if (file) {
    receiveProjectFile(path.resolve(cwd, file));
    return;
  }
  void showStudioWindow();
});
if (ownsInstance)
  void app
    .whenReady()
    .then(() => {
      const purged = Promise.resolve(false);
      // OSCrypt has captured the stable identity. UI/menu branding can now
      // change without selecting a different macOS Keychain encryption key.
      app.setName(titleAppName);
      return purged;
    })
    .then(async () => {
      await initialize();
    })
    .catch(async error => {
      const detail = (error as Error).stack ?? String(error);
      const diagnostic = `${new Date().toISOString()} OpenKino ${app.getVersion()} (${process.platform} ${process.getSystemVersion()}, ${process.arch})\n${detail}\n`;
      console.error('Desktop initialization failed', diagnostic);
      try {
        await fs.appendFile(path.join(headlessStartup ? dataRoot : app.getPath('logs'), 'startup.log'), diagnostic, {
          mode: 0o600,
        });
      } catch (logError) {
        console.error('Could not write the startup log', logError);
      }
      if (headlessStartup) {
        app.exit(1);
        return;
      }
      if (!hiddenAcceptance)
        dialog.showErrorBox(
          desktopMessage(locale(), 'native.startupFailed', { appName: distribution.appName }),
          detail,
        );
      quitting = true;
      app.quit();
    });
