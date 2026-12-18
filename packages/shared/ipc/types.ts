import type { LibrarySnapshot, LibraryPlacement, LibraryPoint, LibraryElementAttachment } from '../domain/library';
import type { ShotSource, ShotAnalysis, ShotPlacement } from '../media/video-shots';
import type { TrimRange } from '../media/media-edits';
import type {
  HistoryQuery,
  HistoryPage,
  HistoryRestoreRequest,
  HistoryRestoreResult,
  HistorySelection,
} from '../domain/history';
import type { DownloadResult, HistoryDownloadResult } from '../domain/downloads';
import type { PromptDocument } from '../media/prompt-document';

export type NodeKind = 'image' | 'video' | 'audio' | 'text' | 'html' | 'playlist' | 'group' | 'stack';
/** A local file shown under an Agent reply, like the reference chat's turn file cards. */
export interface AgentFile {
  path: string;
  name: string;
  size: number;
  kind: 'video' | 'audio' | 'image';
  url: string;
}

export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}
export interface FalDraft {
  id: string;
  model: string;
  requestId: string;
  receivedAt: string;
  seed?: number;
}
export interface MediaAsset {
  audioMetadata?: import('./platform-audio').PlatformAudioMetadata;
  doodleLayer?: import('../media/image-doodle').DoodleLayer;
  cutoutLayer?: import('../media/image-cutout').CutoutLayer;
  imageEnhancement?: import('../media/image-upscale').ImageEnhancement;
  /** Authored input frozen with this output, independent of task retention. */
  generationPrompt?: PromptSnapshot;
  /** Code that rendered this output, frozen with it like generationPrompt: text files inline, media files as project assets (relative path -> asset id). */
  renderSource?: { files: Record<string, string>; assets?: Record<string, string> };
  falDraft?: FalDraft;
  id: string;
  name: string;
  kind: 'image' | 'video' | 'audio' | 'font' | 'lut' | 'model';
  /** glTF statistics and where a model came from (source, license), recorded at import. */
  model?: {
    triangles: number;
    animations: string[];
    bounds: [number, number, number];
    texturesResized?: boolean;
    resizedTextureCount?: number;
    attribution?: { source?: string; url?: string; author?: string; license?: string };
  };
  path: string;
  url: string;
  width?: number;
  height?: number;
  duration?: number;
  /** Present for media inspected at import; older assets are probed on demand. */
  hasAudio?: boolean;
  createdAt: string;
  source: 'import' | 'mock' | 'openkino' | 'platform' | 'local_cli' | 'edit' | 'recovered';
  sourceAssetId?: string;
  /** Where the built-in browser downloaded it from: the file address and the page it was on. */
  webSource?: { url: string; page?: string };
}
export interface GenerationQuote {
  credits: number;
  breakdown: {
    unit_credits: number;
    quantity: number;
    input_seconds: number;
    input_billing: 'input' | 'max_output_input';
    reference_count: number;
    reference_credits: number;
    markup_bps: number;
    internal_units: number;
  };
}

export interface GenerationConfig {
  /** Parameters from the gateway model catalog. */
  parameters?: Record<string, unknown>;
  /** Seedance draft preview; omitted means enabled on supported endpoints. */
  draft?: boolean;
  inpaint?: { sourceAssetId: string; maskAssetId: string; width: number; height: number };
  provider: 'mock' | 'openkino' | 'local_cli';
  model: string;
  ratio: string;
  resolution: string;
  duration: number;
  count: number;
  mode: string;
}
export interface ExternalAgentActivityEvent {
  phase: 'start' | 'end';
  bindingId: string;
  clientName?: string;
  windowId: number;
  projectId: string;
  tool: string;
  nodeIds: string[];
  /** Clip ids the call's edit ops name (apply_edit's `clip`), for the editor's cursor. */
  clipIds: string[];
  /** The edit node an edit tool call names; an edit tool without one works on the edit that is open. */
  editNodeId?: string;
  at: string;
  ok?: boolean;
  /** Tool error code when ok is false, e.g. APPROVAL_DENIED. */
  code?: string;
}
export interface CanvasNode {
  /** Hide only the failed empty reservation belonging to this exact request. */
  dismissedSlotTaskId?: string;
  /** Agent placeholder status; needsUser marks a handoff that stays valid after the Agent leaves. */
  agentStatus?: { text: string; updatedAt: string; needsUser?: true };
  /** Evidence of editing an output whose original generation input is unknown. */
  promptEditOrigin?: PromptSnapshot & { assetId: string };
  /** Result input projected into a copied/result node's reference identities. */
  promptResultOrigin?: PromptSnapshot & { assetId: string };
  annotation?: import('../domain/node-annotation').NodeAnnotation;
  id: string;
  /** Absent on legacy nodes; never inferred from a layout/edit timestamp. */
  createdAt?: string;
  kind: NodeKind;
  html?: import('../domain/canvas-html').CanvasHtml;
  /** Validated animation scene. Opaque legacy payloads are preserved only on read. */
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  assetId?: string;
  mediaVersionAssetIds?: string[];
  composition?: import('../media/composition/document').CompositionDocument;
  /** Local Pop project bound to this canvas editing node (legacy compositions are not migrated). */
  popProjectPath?: string;
  /** Last persisted Pop timeline revision for the bound project. */
  popRevision?: number;
  /** Inert saved binding retained until explicit migration. */
  fluxProjectPath?: unknown;
  fluxRevision?: unknown;
  /** Explicit uploaded node origin; never inferred from an asset's import source. */
  mediaOrigin?: 'upload';
  text?: string;
  transcription?: import('../domain/canvas-transcript').CanvasTranscript;
  textStyle?: 'document' | 'sticky';
  /** Missing means plain text; conversion is always explicit. Body remains in text. */
  textFormat?: 'plain' | 'markdown';
  textAppearance?: {
    theme: 'default' | 'yellow' | 'green' | 'blue' | 'pink' | 'purple';
    fontSize: 'small' | 'medium' | 'large';
  };
  noteColor?: 'yellow' | 'green' | 'blue' | 'pink' | 'purple';
  /** A text document folded to a small card; its height is derived again on expand. Stored only as true. */
  collapsed?: boolean;
  prompt?: string;
  promptDocument?: PromptDocument;
  config?: GenerationConfig;
  pin?: string;
  /** Canonical multi-color markers. When present this supersedes legacy pin. */
  pins?: string[];
  parentId?: string;
  /** A group folded into a folder: its members stay in the project, shown only inside the folder. */
  folded?: true;
  /** Collapsed media membership, independent of ordinary Group ownership. */
  stackId?: string;
  /** Selected display variant in the latest anchored image result batch. */
  batchPrimaryIndex?: number;
  stackInline?: boolean;
  /** New provider fan-out image batch; absent preserves legacy/manual stack defaults. */
  stackOrigin?: 'generated-batch';
  stackPrimaryId?: string;
  favoriteVideo?: boolean;
  /** Agent working material (analysis, reports, compositions, previews): kept in the project, hidden from the canvas by default. */
  workFile?: boolean;
  /** Composition revision rendered into this complete film (absent on previews). */
  compositionRenderRevision?: string;
  /** Complete film output binding and immutable export receipts. */
  editOutput?: {
    sourceEditNodeId: string;
    revision: string;
    exports: Array<{
      id: string;
      assetId: string;
      revision: string;
      motionCheck?: { passed: string; report: string; untracked?: number };
    }>;
  };
  favoriteImage?: boolean;
  favoriteAudio?: boolean;
  favoriteText?: boolean;
  /** Creative intent and stable links; actual media/tasks/cuts remain authoritative. */
  productionPlan?: import('../domain/production-plan').ProductionPlan;
  locked?: boolean;
  /** Code-first edit project; complete films also have independent output nodes. */
  edit?: import('../domain/edit-node').EditNodeState;
}
export interface PromptSnapshot {
  prompt: string;
  promptDocument?: PromptDocument;
}
export interface CanvasEdge {
  id: string;
  source: string;
  target: string;
  role: 'reference' | 'first-frame' | 'last-frame' | 'derived';
  /** Visual story organization only, excluded from generation references. */
  storyRelation?: 'sequence' | 'cause' | 'contrast';
  /** Fix this stack-source edge to one member; absent follows the stack primary. */
  sourceMemberId?: string;
  /** Select an already saved batch output of this source (zero-based). */
  sourceOutputIndex?: number;
}
/** Ordered model-input slot. Identity and role are provenance, not live graph
 * foreign keys: deleting a canvas node must not rewrite historical requests. */
export interface GenerationReference {
  edgeId: string;
  sourceNodeId: string;
  role: Exclude<CanvasEdge['role'], 'derived'>;
  /** Provenance of a fixed stack member; assetId is the immutable task input. */
  sourceMemberId?: string;
  /** Saved batch output slot; task inputs retain this and its assetId. */
  sourceOutputIndex?: number;
  /** Absent with no text means unresolved input, never a guessed media asset. */
  assetId?: string;
  /** A Text source's authored content, copied into the immutable task request. */
  text?: string;
}
export type TaskStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled' | 'interrupted';
export interface GenerationTask {
  falDraft?: FalDraft;
  id: string;
  nodeId: string;
  /** Non-empty Text and batched videos reserve separate result nodes when queued. */
  resultNodeId?: string;
  kind: 'image' | 'video' | 'audio' | 'text';
  prompt: string;
  /** Immutable authored document, resolved only against inputReferences. */
  promptDocument?: PromptDocument;
  config: GenerationConfig;
  referenceAssetIds: string[];
  /** Legacy tasks omit this. Do not reconstruct their historical slot order. */
  inputReferences?: GenerationReference[];
  /** Frozen target identity; legacy tasks without it recover into History only. */
  targetFingerprint?: string;
  /** Local admission identity. Never use a copied task to authorize a different installation or restore. */
  jobInstance?: string;
  /** Scope of the admitted result. Old jobs cannot publish after a pause. */
  jobWriteRevision?: string;
  /** Opaque, instance-specific account binding established before any job can be claimed. */
  jobPrincipal?: string;
  /** Independent from presentation status: interrupted can be safe to claim or unsafe to resend. */
  jobPhase?:
    | 'registered'
    | 'awaiting_authorization'
    | 'submit_unknown'
    | 'accepted'
    | 'cancel_pending'
    | 'completed'
    | 'cancelled'
    | 'failed';
  /** The result is available, but the Agent must explicitly continue its own workflow. */
  agentDeliveryPending?: true;
  status: TaskStatus;
  progress: number;
  /** Native lifecycle description; never a fabricated model percentage. */
  stage?: string;
  createdAt: string;
  updatedAt: string;
  error?: string;
  resultAssetIds: string[];
  /** Ordered media output receipts, including detached image results and appended video takes. */
  resultNodeIds?: string[];
  /** Text results live in the task document; they are not media files. */
  resultText?: string;
  /** Generated result retained in history without changing its target. */
  writeConflict?: 'VERSION_CONFLICT' | 'DRAFT_CONFLICT' | 'BACKGROUND_PAUSED';
  providerRequestId?: string;
  /** Video primary output was saved, but its requested last-frame image failed to fetch and can be recovered separately. */
  missingLastFrame?: boolean;
  autoRecoveryDisabled?: boolean;
  batchId?: string;
  /** Assigned at fan-out admission, never inferred from arrival time. */
  batchSlot?: { batchId: string; ordinal: number; count: number };
  /** The failed/interrupted historical request explicitly retried by this new task. */
  retryOfTaskId?: string;
}
export interface ElementRecord {
  id: string;
  name: string;
  description: string;
  assetIds: string[];
  references?: ElementReference[];
}
export type ElementReference =
  { id: string; kind: 'media'; assetId: string } | { id: string; kind: 'text'; title: string; text: string };
export interface LibraryEntry {
  description?: string;
  id: string;
  name: string;
  assetId: string;
  folderId?: string;
}
export interface LibraryFolder {
  id: string;
  name: string;
  parentId?: string;
}
export interface TemplateRecord {
  id: string;
  name: string;
  description?: string;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}
export type DraftDocument = { text: string; textFormat?: CanvasNode['textFormat'] };
export type TextDraftInput = { base: DraftDocument; value: DraftDocument };
export type SavedTextDraft = TextDraftInput & { id: string; projectId: string; nodeId: string };
export type TextDraftRequest = { projectId: string; nodeId: string } & (
  | { action: 'read' }
  | { action: 'save'; draft: TextDraftInput; expectedId: string | null }
  | { action: 'discard'; expectedId: string }
);

export interface Project {
  trash?: { id: string; deletedAt: string; nodes: CanvasNode[]; edges: CanvasEdge[] }[];
  schemaVersion: 1;
  id: string;
  name: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  assets: Record<string, MediaAsset>;
  tasks: GenerationTask[];
  library: string[];
  libraryEntries?: LibraryEntry[];
  libraryFolders?: LibraryFolder[];
  elements: ElementRecord[];
  templates: TemplateRecord[];
  viewport: Viewport;
}
export type Command =
  | {
      type: 'set_production_plan';
      nodeId: string;
      expectedPlanRevision: number;
      plan: import('../domain/production-plan').ProductionPlan;
    }
  | {
      type: 'record_production_review';
      nodeId: string;
      expectedPlanRevision: number;
      eventId: string;
      createdAt: string;
      author: 'human' | 'agent';
      review: import('../domain/production-review').ProductionReviewInput;
    }
  | {
      type: 'set_node_annotation';
      nodeId: string;
      annotation: import('../domain/node-annotation').NodeAnnotation | null;
      actor: 'human' | 'agent';
      expected: ReturnType<typeof import('../domain/node-annotation').annotationIdentity>;
    }
  | { type: 'batch'; commands: Command[]; insert?: import('../domain/node-placement').InsertIntent }
  | { type: 'create_node'; node: CanvasNode; autoPlace?: boolean }
  | {
      type: 'patch_node';
      id: string;
      expectedConfig?: GenerationConfig | null;
      patch: Partial<Omit<CanvasNode, 'id' | 'kind' | 'pin' | 'pins' | 'promptDocument' | 'annotation'>>;
    }
  | {
      type: 'set_node_prompt';
      nodeId: string;
      prompt: string;
      promptDocument: PromptDocument | null;
      expected: {
        prompt: string | null;
        promptDocument: PromptDocument | null;
      };
    }
  | {
      type: 'toggle_node_pin';
      id: string;
      /** null explicitly clears both new markers and the legacy field. */
      color: string | null;
      expected: { pin: string | null; pins: string[] | null };
    }
  | { type: 'delete_nodes'; ids: string[] }
  | { type: 'restore_deleted'; id: string }
  | { type: 'move_nodes'; moves: { id: string; x: number; y: number }[] }
  | { type: 'reorder_stack_members'; stackId: string; memberIds: string[] }
  | { type: 'connect'; edge: CanvasEdge }
  | { type: 'delete_edges'; ids: string[] }
  | {
      type: 'reorder_references';
      nodeId: string;
      edgeIds: string[];
      expectedEdgeIds: string[];
      /** All callers bind the media versions and input roles being reordered. */
      expectedReferences: GenerationReference[];
    }
  | { type: 'add_asset'; asset: MediaAsset }
  | { type: 'dismiss_failed_slot'; nodeId: string; taskId: string }
  | { type: 'set_task'; task: GenerationTask }
  | { type: 'rename_project'; name: string }
  | { type: 'set_viewport'; viewport: Viewport }
  | { type: 'save_to_library'; assetId: string }
  | { type: 'remove_from_library'; assetId: string }
  | { type: 'save_library_entry'; entry: LibraryEntry }
  | { type: 'delete_library_entry'; id: string }
  | { type: 'save_library_folder'; folder: LibraryFolder }
  | { type: 'delete_library_folder'; id: string }
  | { type: 'save_element'; element: ElementRecord }
  | { type: 'delete_element'; id: string }
  | { type: 'save_template'; template: TemplateRecord }
  | { type: 'delete_template'; id: string }
  | { type: 'undo' }
  | { type: 'redo' };
export interface ProviderSettings {
  platformManaged?: boolean;
  provider: 'mock' | 'openkino';
  /** Anonymous product telemetry preference (default true). */
  telemetryEnabled?: boolean;
  imageModel: string;
  videoModel: string;
  audioModel?: string;
  /** Default local CLI text generation (LLM) model for new canvas text nodes. */
  textModel?: string;
  /** Default built-in Creative Agent source for Home, empty projects, and new chats. */
  agentSource?: import('./agent-chat-contract').AgentSource;
  /** Optional default model ID for the selected agentSource. */
  agentModel?: string;
}
export interface BrowserAccount {
  id: string;
  name: string;
  /** Login page; accounts imported from a browser profile have none. */
  url?: string;
  lastLoginAt: string | null;
  /** True when this account is currently active in the built-in browser session for its site. */
  active?: boolean;
  /** True while an interactive sign-in or re-login is still awaiting confirmation in the built-in browser. */
  pendingLogin?: boolean;
  /** Whether the stored credentials came from interactive sign-in or cookie import. */
  credentialSource?: 'signin' | 'imported';
  /** Verified raster profile avatar data URL captured from the source browser profile. */
  avatarDataUrl?: string;
}
export type BrowserImportSource = {
  browser: string;
  label: string;
  profiles: { directory: string; name: string; avatarDataUrl?: string }[];
};
export type BrowserImportScanInput = { browser: string; profileDirectory: string };
export type BrowserImportScanResult = { sites: { siteId: string; siteDomain: string; cookieCount: number }[] };
/** Imports cookies for one target website from a browser profile, into an existing account or a new one named `name`. */
export type BrowserImportInput = {
  browser: string;
  profileDirectory: string;
  /** Target website URL; required for new accounts or existing accounts without a saved URL. */
  url?: string;
} & ({ accountId: string } | { name: string });
export type BrowserImportResult = { account: BrowserAccount; imported: number; skipped: number; undecryptable: number };
export type BrowserBatchImportInput = {
  browser: string;
  profileDirectory: string;
  sites: { url: string; name: string }[];
};
export type BrowserBatchImportErrorCode =
  'invalid_url' | 'duplicate_site' | 'no_cookies' | 'rejected' | 'limit_exceeded' | 'unknown';
export type BrowserBatchImportSiteResult = {
  url: string;
  siteDomain: string;
  account?: BrowserAccount;
  imported: number;
  skipped: number;
  undecryptable: number;
  error?: string;
  errorCode?: BrowserBatchImportErrorCode;
};
export type BrowserBatchImportResult = {
  results: BrowserBatchImportSiteResult[];
  accounts: BrowserAccount[];
};
/** The single running long cloud operation, owned by the main process. */
export interface CloudOperation {
  kind: 'sync' | 'restore' | 'publish';
  projectId: string;
  startedAt: number;
  progress?: { phase: string; done: number; total: number; bytes: number };
}

export interface CanvasImportRejection {
  name: string;
  reason: 'unsupported' | 'documentMismatch' | 'unreadable';
}

/** What a Home attachment chip and its hover show; "document" is an OS thumbnail of a PDF, Office or similar file. */
export type HomeFilePreview =
  | { path: string; kind: 'image' | 'video' | 'document'; url: string }
  | { path: string; kind: 'audio'; url: string; duration?: number }
  | { path: string; kind: 'text'; text: string };

export interface NativeAPI {
  desktopLanguage(
    input: import('./desktop-language').DesktopLanguageCommand,
  ): Promise<import('./desktop-language').DesktopLanguage>;
  onDesktopLanguage(callback: (state: import('./desktop-language').DesktopLanguage) => void): () => void;
  desktopPower(
    input: import('./desktop-power').DesktopPowerCommand,
  ): Promise<import('./desktop-power').DesktopPowerStatus>;
  appUpdate: {
    status(): Promise<import('./app-update').AppUpdateSnapshot>;
    check(): Promise<import('./app-update').AppUpdateSnapshot>;
    install(): Promise<import('./app-update').AppUpdateSnapshot>;
    onChange(callback: (snapshot: import('./app-update').AppUpdateSnapshot) => void): () => void;
  };
  browserAccounts: {
    list(): Promise<BrowserAccount[]>;
    add(name: string, url: string): Promise<BrowserAccount>;
    finishLogin(id: string): Promise<BrowserAccount>;
    cancelLogin(id: string): Promise<BrowserAccount[]>;
    relogin(id: string): Promise<BrowserAccount>;
    activate(id: string): Promise<BrowserAccount[]>;
    openUrl(url: string): Promise<void>;
    rename(id: string, name: string): Promise<BrowserAccount>;
    remove(id: string): Promise<void>;
    importSources(): Promise<BrowserImportSource[]>;
    scanImportSources(input: BrowserImportScanInput): Promise<BrowserImportScanResult>;
    importCookies(input: BrowserImportInput): Promise<BrowserImportResult>;
    importBatch(input: BrowserBatchImportInput): Promise<BrowserBatchImportResult>;
    onChange?(callback: () => void): () => void;
  };
  agentInvoke?(request: import('./agent-ipc').AgentIpcRequest): Promise<unknown>;
  onAgentEvent?(chatId: string, callback: (event: import('./agent-ipc').SequencedAgentIpcEvent) => void): () => void;
  /** The window's Agent panel is visibly showing this chat until the returned function runs. */
  showAgentChat?(chatId: string): () => void;
  onAgentShowChat?(
    callback: (projectId: string, chat: import('./agent-chat-contract').AgentChatState) => void,
  ): () => void;
  fontCommand?(
    request: import('./font-command').FontCommand,
  ): Promise<Awaited<ReturnType<typeof import('../../../apps/desktop/main/media/app-fonts').runFontCommand>>>;
  fontPreview?(family: string): Promise<import('../media/font-catalog').FontEnsureReceipt>;
  openAgentLink(url: string): Promise<void>;
  getHomeBanner?(): Promise<unknown>;
  trackEvent?(event: string, properties?: Record<string, string | number | boolean>): Promise<void>;
  /** Local files an Agent turn produced (answer links, exports), resolved against the project's Agent folder; missing or non-media files are left out. */
  agentFiles(projectId: string, paths: string[]): Promise<AgentFile[]>;
  revealAgentFile(projectId: string, path: string): Promise<void>;
  onCanvasPrepareEdit(
    callback: (
      projectId: string,
      annotationOperationId?: string,
    ) => Promise<boolean | import('../domain/canvas-edit-preparation').CanvasEditPreparation>,
  ): () => void;
  onCanvasView(
    callback: (
      projectId: string,
      request: import('../domain/canvas-view').CanvasViewRequest,
      id: string,
    ) => Promise<import('../domain/canvas-view').CanvasViewState>,
    cancelRequest: (id: string) => void,
    projectId?: string,
  ): () => void;
  takeSkillDraft(): Promise<{ skillId: string; prompt: string } | null>;
  takeRemovedLoginNotice?(acknowledged?: boolean): Promise<boolean>;
  onSkillDraft(listener: () => void): () => void;
  onToggleAgentPanel?: (callback: () => void) => () => void;
  onOpenExternalAgent?: (callback: () => void) => () => void;
  homeTrafficLights?: (home: boolean) => void;
  onFocusAgentComposer?: (callback: () => void) => () => void;
  onAgentEscape?: (callback: () => void) => () => void;
  imageAnnotationDraft?(
    request: import('../media/image-annotation-draft').AnnotationDraftRequest,
  ): Promise<import('../media/image-annotation-draft').AnnotationDraftResult>;
  nativeIndex?(request: {
    projectId: string;
    action: 'status' | 'start' | 'pause' | 'resume' | 'stop';
  }): Promise<import('../media/native-vision').NativeIndexResult<import('../media/native-vision').NativeIndexStatus>>;
  findSimilarImages?(request: {
    projectId: string;
    nodeId: string;
    limit?: number;
  }): Promise<import('../media/native-vision').NativeIndexResult<import('../media/native-vision').SimilarImagesResult>>;
  onNativeIndexChanged?(callback: (projectId: string) => void): () => void;
  readonly desktopId?: string;
  /** What this desktop's platform ships (shared/platform-features). */
  readonly platformFeatures: import('./platform-features').PlatformFeatures;
  desktopSnapshot?(): Promise<import('./desktops').DesktopSnapshot>;
  onDesktops?(callback: (snapshot: import('./desktops').DesktopSnapshot) => void): () => void;
  canvasStepRuns?(
    request: import('../domain/canvas-step-runs').DesktopStepRunRequest,
  ): Promise<import('../domain/canvas-step-runs').DesktopStepRunList>;
  runImageBatch?(
    request: import('../domain/canvas-step-runs').StepRunRequest & { projectId: string },
  ): Promise<import('../domain/canvas-step-runs').DesktopStepRunList>;
  onCanvasStepRuns?(callback: (projectId: string) => void): () => void;
  /** An Agent write committed nodes on this project; the canvas may glide to them. */
  onAgentTouched?(callback: (projectId: string, nodeIds: string[], surface: 'canvas' | 'editor') => void): () => void;
  /** Returns local Claude Code model metadata only; credentials never cross IPC. */
  annotationAnalysisConfig?(): Promise<import('../media/annotation-analysis-control').AnnotationAnalysisConfig>;
  startAnnotationAnalysis?(
    request: import('../media/annotation-analysis-control').AnnotationAnalysisStart,
  ): Promise<import('../media/annotation-analysis-control').AnnotationAnalysisStatus | undefined>;
  annotationAnalysisStatus?(
    projectId: string,
  ): Promise<import('../media/annotation-analysis-control').AnnotationAnalysisStatus | undefined>;
  cancelAnnotationAnalysis?(request: {
    projectId: string;
    runId: string;
  }): Promise<import('../media/annotation-analysis-control').AnnotationAnalysisStatus | undefined>;
  importAnnotations?(
    request: import('../media/annotation-import-operation').AnnotationImportRequest,
  ): Promise<import('../media/annotation-import-operation').AnnotationImportReceipt>;
  annotationImportReceipt?(request: {
    projectId: string;
    operationId: string;
  }): Promise<import('../media/annotation-import-operation').AnnotationImportReceipt>;
  queryCanvas?: (request: { projectId: string; query: unknown }) => Promise<
    | {
        resultSetId: string;
        nextCursor: string | null;
        totalCount: number;
        items: {
          id: string;
          ocrText?: string;
          matchEvidence?: { field?: string; snippet?: string; seconds?: number; assetId?: string }[];
        }[];
      }
    | { error: 'BUDGET_EXCEEDED' }
  >;
  dragWindow(action: 'start' | 'move' | 'end' | 'toggle-maximize', screenX: number, screenY: number): Promise<void>;
  getRuntimeInfo(): Promise<import('./runtime-info').RuntimeInfo>;
  getStorageSummary(): Promise<import('./desktop-diagnostics').StorageSummary>;
  openDataDirectory(): Promise<void>;
  clearTempCache(): Promise<{ freedBytes: number; summary: import('./desktop-diagnostics').StorageSummary }>;
  runDiagnostics(): Promise<import('./desktop-diagnostics').DiagnosticsReport>;
  getLoginItem(): Promise<import('./desktop-diagnostics').LoginItemStatus>;
  setLoginItem(openAtLogin: boolean): Promise<import('./desktop-diagnostics').LoginItemStatus>;
  /** Advertised only by task-center capable desktop windows. Authorization stays in the main process. */
  readonly projectActivity: boolean;
  readonly canvasInsertion?: boolean;
  readonly restoreCanvas?: boolean;
  getBackgroundWrites(): Promise<import('./project-activity').BackgroundWrites>;
  setBackgroundWrites(input: import('./project-activity').BackgroundWrites): Promise<void>;
  listProjectActivity(): Promise<import('./project-activity').ProjectActivity[]>;
  onProjectActivity(callback: (signal: import('./project-activity').ActivitySignal | null) => void): () => void;
  actOnProjectActivity(input: import('./project-activity').ActivityAction): Promise<void>;
  getTurnWebhook(): Promise<import('./turn-webhook').TurnWebhookStatus>;
  getExternalApprovals(): Promise<import('./external-approvals').ExternalApprovalPolicy>;
  saveExternalApprovals(
    input: Partial<import('./external-approvals').ExternalApprovalPolicy>,
  ): Promise<import('./external-approvals').ExternalApprovalPolicy>;
  saveTurnWebhook(
    input: import('./turn-webhook').TurnWebhookInput,
  ): Promise<import('./turn-webhook').TurnWebhookStatus>;
  platformAuth(input: import('./platform').PlatformAuth): Promise<import('./platform').PlatformResult>;
  onPlatformAccountChanged?(callback: () => void): () => void;
  onOpenPlatformAccount?(callback: () => void): () => void;
  platformCommand(input: import('./platform').PlatformCommand): Promise<import('./platform').PlatformResult>;
  platformOpenWebsite(checkoutUrl?: string): Promise<void>;
  revealAgentWorkspace?(projectId: string): Promise<void>;
  revealNodeInFinder?(request: { projectId: string; nodeId: string }): Promise<void>;
  revealAssetInFinder(request: { projectId: string; assetId: string; editNodeId?: string }): Promise<void>;
  videoEditor?(request: import('./video-editor').VideoEditorRequest): Promise<unknown>;
  appBrowser?(request: import('./app-browser').AppBrowserRequest): Promise<unknown>;
  onAppBrowser?(callback: (state: import('./app-browser').AppBrowserState) => void): () => void;
  onAppBrowserFocusAddress?(callback: () => void): () => void;
  /** An Agent works in the bound project's built-in browser: notifies the window of the active tab. */
  onAppBrowserShow?(callback: (tabId?: string) => void): () => void;
  /** Opens a specific built-in browser tab in front for the user (e.g. site sign-in from Browser Accounts). */
  onAppBrowserOpenTab?(callback: (tabId: string) => void): () => void;
  /** Opens the Settings modal on the Browser Accounts page from the built-in browser menu. */
  onAppBrowserOpenSettings?(callback: () => void): () => void;
  onVideoEditorStatus?(callback: (status: import('./video-editor').VideoEditorStatus) => void): () => void;
  /** The editor page's back button: show this canvas again. */
  onVideoEditorBack?(callback: () => void): () => void;
  /** Minimum width the open editor's layout needs; the Agent panel never squeezes it below this. */
  onEditNodeEvent?(callback: (event: import('./video-editor').EditNodeEvent) => void): () => void;
  /** Browser canvas only: the edit node the desktop window it mirrors has open (or was asked to open). */
  mirroredEdit?(): Promise<{ nodeId: string } | null>;
  /** Recover only the native-owned app document; never accepts renderer URLs. */
  recoverRenderer(): Promise<void>;
  onBeforeClose(callback: () => Promise<boolean>): () => void;
  onCloseCancelled(callback: () => void): () => void;
  onWindowInactive(callback: () => void): () => void;
  loadProject(): Promise<Project>;
  textDraft?(request: TextDraftRequest): Promise<SavedTextDraft | undefined>;
  editHistory(projectId: string): Promise<{ canUndo: boolean; canRedo: boolean }>;
  copyText(text: string): Promise<void>;
  copyCanvasNodes(input: {
    sourceProjectId: string;
    nodeIds: string[];
  }): Promise<{ sequence: number; sourceProjectId: string }>;
  canvasClipboardInfo(): Promise<{ sequence: number; sourceProjectId: string } | null>;
  pasteCanvasNodes(input: {
    parentId?: string;
    insert?: import('../domain/node-placement').InsertIntent;
    projectId: string;
    sequence: number;
    point: LibraryPoint;
    occupied: import('../domain/geometry').Bounds[];
  }): Promise<LibraryPlacement>;
  dispatch(
    command: Command,
    expected?: {
      projectId: string;
      revision?: number;
      nodeVersion?: { nodeId: string; version: string };
      unstackId?: string;
      addToGroup?: { nodeIds: string[]; targetGroupId: string };
    },
  ): Promise<Project>;
  onProject(
    callback: (project: Project, navigation?: { focusNodeId: string } | { showCanvas: true }) => void,
  ): () => void;
  newProject(name: string): Promise<Project>;
  listProjects(): Promise<
    { id: string; name: string; updatedAt: string; nodeCount: number; thumbnailAssetId?: string }[]
  >;
  confirmProjectClose?(id: string): Promise<boolean>;
  selectProject(id: string): Promise<Project>;
  /** UI-only project lifecycle; deliberately not available to Agent tools. */
  deleteProject(id: string, source?: 'home'): Promise<boolean>;
  listDeletedProjects(): Promise<{ id: string; name: string; deletedAt: string }[]>;
  restoreProject(id: string): Promise<void>;
  openProject(): Promise<Project | null>;
  exportProject(): Promise<string | null>;
  cloudStatus(): Promise<any>;
  cloudSetAutoSync(enabled: boolean): Promise<any>;
  cloudSync(): Promise<any>;
  cloudCancel(): Promise<void>;
  cloudListProjects(): Promise<any[]>;
  cloudListSnapshots(projectLocalId: string): Promise<any[]>;
  cloudRestore(snapshotId: string): Promise<{ projectId: string }>;
  cloudDeleteSnapshot(snapshotId: string): Promise<{ deleted: true }>;
  shareStatus(): Promise<any>;
  sharePublish(options?: {
    title?: string;
    nodeIds?: string[];
    shareId?: string;
    viewMode?: 'canvas' | 'page';
    description?: string;
    skillId?: string;
  }): Promise<any>;
  shareSetAnonymous(allow: boolean, shareId?: string): Promise<any>;
  shareRevoke(shareId?: string): Promise<any>;
  shareComments(shareId?: string): Promise<any>;
  shareDeleteComment(commentId: string, shareId?: string): Promise<any>;
  cloudOperation(): Promise<CloudOperation | null>;
  onCloudOperation(callback: (operation: CloudOperation | null) => void): () => void;
  importMedia(kind?: 'image' | 'video'): Promise<MediaAsset[]>;
  measureCanvasHtmlCard(request: { projectId: string; nodeId: string; revision: number }): Promise<number>;
  prepareCanvasHtmlCard(request: {
    projectId: string;
    nodeId: string;
    preview?: boolean;
  }): Promise<{ id: string; url: string; partition: string; sourceRevision?: string; snapshotUrl?: string }>;
  captureCanvasHtmlCard(request: {
    projectId: string;
    nodeId: string;
    guestId: number;
  }): Promise<
    Awaited<ReturnType<typeof import('../../../apps/desktop/main/canvas/canvas-html').saveCanvasWebpageImage>>
  >;
  snapshotCanvasHtmlCard(request: {
    projectId: string;
    nodeId: string;
    guestId: number;
  }): Promise<{ url: string; sourceRevision: string }>;
  releaseCanvasHtmlCard(id: string): Promise<void>;
  onCanvasHtmlPreviewEscape(callback: (id: string) => void): () => void;
  renderCanvasHtmlVideo(request: {
    projectId: string;
    nodeId: string;
    editNodeId: string;
  }): Promise<
    Awaited<ReturnType<import('../../../apps/desktop/main/editor/edit-nodes').EditNodes['renderWebpageVideo']>>
  >;
  importPaths(paths: string[]): Promise<MediaAsset[]>;
  pickImportFiles(): Promise<string[]>;
  pickFeedbackScreenshots(): Promise<string[]>;
  /** Zips the description, screenshots and local logs, reveals the ZIP in Finder and returns its path. */
  createFeedbackBundle(description: string, screenshots: string[]): Promise<string>;
  /** Submits feedback directly to the configured cloud feedback endpoint and returns a ticket ID. */
  submitFeedback?(input: {
    description: string;
    contact?: string;
    screenshots: string[];
    includeLogs: boolean;
  }): Promise<{ ticketId: string }>;
  importCanvasFiles(request: {
    insert?: import('../domain/node-placement').InsertIntent;
    projectId: string;
    operationId: string;
    paths: string[];
    x?: number;
    y?: number;
    parentId?: string;
  }): Promise<
    Awaited<ReturnType<typeof import('../../../apps/desktop/main/canvas/canvas-import-files').importCanvasFiles>> & {
      rejected: CanvasImportRejection[];
    }
  >;
  importFiles(request: {
    projectId: string;
    operationId: string;
    paths: string[];
  }): Promise<
    Awaited<ReturnType<typeof import('../../../apps/desktop/main/canvas/canvas-import-files').importCanvasFiles>>
  >;
  pasteClipboardResource(request: {
    insert?: import('../domain/node-placement').InsertIntent;
    projectId: string;
    operationId: string;
    x: number;
    y: number;
    parentId?: string;
  }): Promise<
    | { kind: 'nodes' | 'empty' | 'textTooLarge' }
    | { kind: 'imported'; nodeIds: string[]; rejected: CanvasImportRejection[] }
  >;
  prepareClipboardAttachments(): Promise<string[]>;
  previewHomeFiles(paths: string[]): Promise<HomeFilePreview[]>;
  canPasteClipboardResource(): Promise<boolean>;
  getPathForFile(file: File): string | Promise<string>;
  quoteGeneration(projectId: string, nodeId: string): Promise<GenerationQuote | undefined>;
  generate(
    nodeId: string,
    allowPaid?: boolean,
    projectId?: string,
    /** Required by the native IPC handler for any paid image/video request. */
    expectedFingerprint?: string,
  ): Promise<GenerationTask>;
  /** Atomic native copy-and-generate for an existing media-slot candidate. */
  generateVariant?(
    sourceNodeId: string,
    allowPaid: boolean,
    projectId: string,
    expectedFingerprint?: string,
  ): Promise<GenerationTask>;
  resumeTask(taskId: string, projectId?: string): Promise<GenerationTask>;
  cancelTask(taskId: string, projectId?: string): Promise<void>;
  getSettings(): Promise<ProviderSettings>;
  localAsrModel(
    input: import('../media/local-asr-model').LocalAsrModelCommand,
  ): Promise<import('../media/local-asr-model').LocalAsrModelStatus>;
  canvasTranscription(
    input: import('../domain/canvas-transcript').CanvasTranscriptionInput,
  ): Promise<import('../domain/canvas-transcript').CanvasTranscriptionReceipt>;
  runtimeResource(
    input: import('./runtime-resources').RuntimeResourceCommand,
  ): Promise<import('./runtime-resources').RuntimeResourceStatus[]>;
  agentUsage?(input?: import('./agent-usage').AgentUsageRequest): Promise<import('./agent-usage').AgentUsageSnapshot>;
  agentSignIn?(input: import('./agent-usage').AgentSignInRequest): Promise<import('./agent-usage').AgentUsageSnapshot>;
  localMediaEdit(
    input: import('../media/local-media').DesktopLocalMediaRequest,
  ): Promise<import('../media/local-media').DesktopLocalMediaResult>;
  cancelLocalMedia(input: { projectId: string; operationId: string }): Promise<{ cancelled: boolean }>;
  localMediaStatus(input: {
    projectId: string;
    operationId: string;
  }): Promise<import('../media/local-media').DesktopLocalMediaResult>;
  localMediaCapabilities(): Promise<{ interpolation: { supported: boolean; reason?: string } }>;
  localCliMediaStatus(
    cli: import('../media/local-cli-media').LocalCli | 'claude',
    target?: 'text',
  ): Promise<import('../media/local-cli-media').LocalCliStatus>;
  externalAgentStatus(): Promise<import('./external-agent').ExternalAgentStatus>;
  respondExternalEditApproval(requestId: string, allow: boolean): Promise<void>;
  onExternalAgentConnections?(
    callback: (status: import('./external-agent').ExternalAgentConnections) => void,
  ): () => void;
  onExternalAgentActivity?(callback: (event: ExternalAgentActivityEvent) => void): () => void;
  /** Atomically persist global consumption before showing the one-time hint. */
  claimEmptyCanvasSuggestion?(): Promise<boolean>;
  /** Renderer-only: whether external Agents may edit this project without a per-connection card. */
  getRemoteEditAllowed(projectId: string): Promise<boolean>;
  setRemoteEditAllowed(projectId: string, allowed: boolean): Promise<void>;
  /** Unified connectors: remote MCP creative services + cloud OAuth connectors (shared/ipc/connectors.ts). */
  connectors: {
    list(): Promise<import('./connectors').ConnectorStatus[]>;
    connect(id: import('./connectors').UnifiedConnectorId): Promise<void>;
    cancel(id: import('./connectors').UnifiedConnectorId): Promise<void>;
    disconnect(id: import('./connectors').UnifiedConnectorId, accountId?: string): Promise<void>;
    pickFiles(
      id: import('./connectors').CloudConnectorId,
      accountId?: string,
    ): Promise<import('./connectors').GoogleDrivePickerResult>;
    onChange(callback: (list: import('./connectors').ConnectorStatus[]) => void): () => void;
  };
  getGenerationApprovals(): Promise<import('../models/generation-authorization').GenerationApprovals>;
  setGenerationApproval(
    kind: keyof import('../models/generation-authorization').GenerationApprovals,
    on: boolean,
  ): Promise<import('../models/generation-authorization').GenerationApprovals>;
  diagnoseExternalAgent(): Promise<{ ok: boolean; detail: string }>;
  connectLocalAgents(
    client?: import('./external-agent').ExternalAgentClient | 'auto',
  ): Promise<import('./external-agent').ExternalAgentSetupResult>;
  checkLocalAgents(): Promise<import('./external-agent').ExternalAgentSetupResult>;
  pruneLocalAgents(apply: boolean): Promise<{
    applied: boolean;
    stale: { client: string; name: string; launcher: string }[];
    hooks: { matcher: string; launcher: string }[];
    unchecked: string[];
  }>;
  revokeExternalAgent(bindingId: string): Promise<void>;
  setExternalAgentAccess(bindingId: string, access: 'read' | 'edit'): Promise<void>;
  copyImage(assetId: string, projectId: string): Promise<void>;
  retryTask(selection: HistorySelection): Promise<void>;
  saveSettings(settings: Partial<ProviderSettings>): Promise<ProviderSettings>;
  onSettingsChanged?(listener: (settings: ProviderSettings) => void): () => void;
  exportAssets(assetIds: string[], projectId?: string): Promise<DownloadResult>;
  queryHistory(query: HistoryQuery): Promise<HistoryPage>;
  restoreHistory(input: HistoryRestoreRequest): Promise<HistoryRestoreResult>;
  downloadHistory(selections: HistorySelection[]): Promise<HistoryDownloadResult>;
  resumeHistoryTask(selection: HistorySelection): Promise<void>;
  revokeExportDirectory(input: { projectId: string; directoryId: string }): Promise<void>;
  alignDoodleDraft(
    input: import('../media/image-doodle').DoodleAlignInput,
  ): Promise<import('../media/image-doodle').DoodleMark[]>;
  previewCutout(
    input: import('zod').infer<typeof import('../media/image-cutout').desktopCutoutPreviewSchema>,
  ): Promise<import('../media/image-cutout').CutoutPreview>;
  inspectCutout(
    input: import('zod').infer<typeof import('../media/image-cutout').desktopCutoutDetailSchema>,
  ): Promise<import('../media/image-cutout').CutoutDetail>;
  commitCutout(input: {
    projectId: string;
    nodeId: string;
    expectedVersion: string;
    operationId: string;
    previewId: string;
    previewVersion?: number;
  }): Promise<import('../media/image-cutout').CutoutCommitResult>;
  closeCutout(): Promise<void>;
  prepareImageEnhance(
    input: import('zod').infer<typeof import('../media/image-upscale').desktopEnhancePrepareSchema>,
  ): Promise<import('../media/image-upscale').ImageEnhanceInfo>;
  commitImageEnhance(
    input: import('zod').infer<typeof import('../media/image-upscale').desktopEnhanceCommitSchema>,
  ): Promise<import('../media/image-cutout').CutoutCommitResult>;
  cancelImageEnhance(input: { projectId: string; operationId: string }): Promise<{ cancelled: boolean }>;
  imageEnhanceStatus(input: {
    projectId: string;
    operationId: string;
  }): Promise<import('../media/image-cutout').CutoutCommitResult>;
  cutoutStatus(input: {
    projectId: string;
    operationId: string;
  }): Promise<import('../media/image-cutout').CutoutCommitResult>;
  prepareImageAnnotation(
    input: import('../media/image-annotation-save').AnnotationSaveSource,
  ): Promise<import('../media/image-annotation-save').AnnotationSaveInfo>;
  commitImageAnnotation(
    input: import('../media/image-annotation-save').AnnotationSaveCommit,
  ): Promise<import('../media/image-annotation-save').AnnotationSaveResult>;
  imageAnnotationSaveStatus(
    input: import('../media/image-annotation-save').AnnotationSaveStatus,
  ): Promise<import('../media/image-annotation-save').AnnotationSaveResult>;
  cancelImageAnnotationSave(
    input: import('../media/image-annotation-save').AnnotationSaveStatus,
  ): Promise<{ cancelled: boolean }>;
  acknowledgeImageAnnotationSave(
    input: import('../media/image-annotation-save').AnnotationSaveStatus,
  ): Promise<{ acknowledged: true }>;
  editImage(input: {
    assetId: string;
    projectId?: string;
    operation: 'crop' | 'resize' | 'split' | 'doodle' | 'transform' | 'convert';
    format?: 'png' | 'jpeg' | 'webp';
    quality?: number;
    background?: string;
    /** Defaults to stored pixels for compatibility; UI edits use display pixels. */
    coordinateSpace?: 'stored' | 'display';
    fit?: 'fill' | 'inside';
    rotation?: 0 | 90 | 180 | 270;
    flipHorizontal?: boolean;
    flipVertical?: boolean;
    marks?: import('../media/image-doodle').DoodleMark[];
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    grid?: number;
  }): Promise<MediaAsset[]>;
  captureFrame(assetId: string, time: number, projectId?: string): Promise<MediaAsset>;
  captureVisibleFrame(input: {
    assetId: string;
    projectId: string;
    time: number;
    png: Uint8Array;
  }): Promise<MediaAsset>;
  trimVideo(input: { assetId: string; projectId: string; in: number; out: number }): Promise<MediaAsset>;
  trimAudio(input: { assetId: string; projectId: string; in: number; out: number }): Promise<MediaAsset>;
  extractAudio(input: { assetId: string; projectId: string }): Promise<MediaAsset>;
  analyzeVideoShots(input: ShotSource & { threshold?: number }): Promise<ShotAnalysis>;
  renderVideoShots(input: ShotSource & { segments: TrimRange[] }): Promise<ShotPlacement>;
  librarySnapshot(): Promise<LibrarySnapshot>;
  editLibrary(input: import('../domain/library').CatalogMutation): Promise<LibrarySnapshot>;
  importLibraryAssets(assetIds: string[], projectId: string): Promise<MediaAsset[]>;
  useLibraryElement(
    sourceProjectId: string,
    elementId: string,
    projectId: string,
    point: LibraryPoint,
  ): Promise<LibraryPlacement>;
  attachLibraryElements(input: LibraryElementAttachment): Promise<LibraryPlacement>;
  useLibraryTemplate(
    sourceProjectId: string,
    templateId: string,
    projectId: string,
    point: LibraryPoint,
  ): Promise<LibraryPlacement>;
}
declare global {
  interface Window {
    studio: NativeAPI;
  }
}
