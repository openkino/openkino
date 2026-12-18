import { CanvasOverlay } from './CanvasOverlay';
import { useCanvasInsertion, type BeginInsertion, type Insertion } from './use-canvas-insertion';
import { resolveMediaUrl } from '../../../../packages/shared/media/media-url';
import {
  Activity,
  Fragment,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { nextFrame } from './next-frame';
import { createPortal, flushSync } from 'react-dom';
import { nodeActions } from '../../../../packages/shared/domain/canvas-node-actions';
import { desktopCanvasMenuCopy } from '../../../../packages/shared/i18n/desktop-canvas-menu-copy';
import { desktopMessage, type DesktopMessage } from '../../../../packages/shared/i18n/desktop-i18n';
import type { DesktopLocale } from '../../../../packages/shared/ipc/desktop-language';
import type { DesktopMessageId } from '../../../../packages/shared/i18n/locales/desktop.en';
import { useDesktopLanguage, useDesktopMessage } from '../shared-ui/desktop-language';
import { Select } from '../shared-ui/Select';
import {
  expandGroupSelection,
  snapshotCanvasClipboard,
  type CanvasClipboard,
} from '../../../../packages/shared/domain/canvas-clipboard';
import { canvasNodeLink } from '../../../../packages/shared/domain/canvas-link';
import { EmptyCanvasGuide, EmptyCanvasSuggestion } from './EmptyCanvasGuide';
import {
  parseCanvasView,
  type CanvasViewHandler,
  type CanvasViewState,
} from '../../../../packages/shared/domain/canvas-view';
import { VideoComparisonDialog, type OpenVideoComparison } from '../generation/VideoComparisonDialog';
import type { VideoComparisonHandle } from './SynchronizedVideoComparison';
import { validateComparisonAssets } from '../../../../packages/shared/media/video-comparison';
import { FrameUpdate } from './frame-update';
import { LoudnessPopover } from './LoudnessPopover';
import { useCanvasViewport } from './use-canvas-viewport';
import { CanvasAgentCursor } from '../agent-chat/agent-presence/AgentPresence';
import { useCommittedCallbacks } from './use-committed-callbacks';
import { isCanvasInteractionBlocked } from './canvas-event-origin';
import { marqueeFrame, stopMarquee, type Marquee } from './marquee-pan';
import { MarqueePreview } from './marquee-preview';
import { TextGuidance } from './TextGuidance';
import { StickyNoteControls } from './StickyNoteControls';
import { useUnreadResults } from './use-unread-results';
import { GenerationNavigator } from '../generation/GenerationNavigator';
import { useCollapsedStacks } from './use-collapsed-stacks';
import { canvasEdgeProjection } from './canvas-edge-projection';
import { latestCanvasTasks } from './canvas-activity';
import { editExportStale } from '../../../../packages/shared/domain/edit-node';
import type { EditMediaAdded } from '../../../../packages/shared/ipc/video-editor';
import { CanvasEditChooser } from './CanvasEditChooser';
import { WebpageOutputActions, type WebpageOutput } from './CanvasHtmlCard';
import {
  cameraStyle,
  canvasBackgroundStyle,
  canvasImageEdge,
  edgeGeometry,
  isActualSizeKey,
  isFitKey,
  panViewport,
  wheelViewport,
  worldVars,
  zoomStepFor,
} from './canvas-camera';
import { CanvasCardScene, cardIntersectsViewport } from './CanvasCardScene';
import { canvasImagePreviewURL } from '../../../../packages/shared/domain/canvas-image-preview';
import { videoPosterURL } from '../../../../packages/shared/media/video-posters';
import type { ComponentProps, PointerEvent as ReactPointerEvent } from 'react';
import {
  AtSign,
  AudioLines,
  Clipboard,
  Image as ImageIcon,
  LoaderCircle,
  Music,
  Repeat2,
  RotateCw,
  Scaling,
  UserRound,
  BookOpen,
  Captions,
  ChevronDown,
  CircleHelp,
  Clapperboard,
  Copy,
  FileImage,
  Crop,
  Download,
  Expand,
  FolderPlus,
  FolderOpen,
  FolderInput,
  FolderOutput,
  ChevronLeft,
  ChevronRight,
  Grid2X2,
  Group,
  History,
  HardDriveDownload,
  Layers,
  LayoutGrid,
  Link2,
  LocateFixed,
  Map,
  MessageCircle,
  Play,
  Plus,
  PlusSquare,
  Minus,
  Scan,
  Scissors,
  Search,
  Settings2,
  SlidersHorizontal,
  Share2,
  SkipBack,
  SkipForward,
  Proportions,
  Sparkles,
  Star,
  Trash2,
  Unlink,
  Ungroup,
  Upload,
  Film,
  Grab,
  Mouse,
  MouseLeft,
} from 'lucide-react';
import { CANVAS_TEXT_MAX_LABEL } from '../../../../packages/shared/domain/canvas-text-limit';
import { ColoredPencilIcon, MinimalSketchIcon, DoodleIcon } from './ImageToolIcons';
import type { CanvasNode, Command, NodeKind, Project, Viewport } from '../../../../packages/shared/ipc/types';
import { applyCommand, createProject, duplicateNodes } from '../../../../packages/shared/domain/domain';
import type { GenerationSetupIntent } from '../../../../packages/shared/models/generation-ui';
import { createAddToGroupCommand, createGroupingCommand } from '../../../../packages/shared/domain/grouping';
import { createUngroupingCommand } from '../../../../packages/shared/domain/ungrouping';
import {
  createCollectIntoFolderCommand,
  folderFootprint,
  createFoldCommand,
  createMoveUpCommand,
  createRemoveFromFolderCommand,
  folderPath,
  folderProjection,
  isFolder,
} from '../../../../packages/shared/domain/folders';
import {
  createAddStackMemberCommand,
  createStackCommand,
  createUnstackCommand,
} from '../../../../packages/shared/domain/stacks';
import { StackCard } from './StackView';
import { createShotStack, shotVideoCounts } from '../../../../packages/shared/domain/shot-stack';
import { VideoFavorites } from '../generation/VideoFavorites';
import { normalizeFavoriteVideoNamesCommand } from '../../../../packages/shared/media/video-favorites';
import {
  MAX_ZOOM,
  MIN_ZOOM,
  fitViewport,
  screenToWorld,
  selectionBounds,
  worldToScreen,
  zoomAtPoint,
} from '../../../../packages/shared/domain/geometry';
import type { Bounds } from '../../../../packages/shared/domain/geometry';
import type { Dispatch, DrawerName } from '../App';
import { IconButton, isEditing, KindIcon, Popover, uid } from './ui';
import { QUICK_OPEN_EDIT_EVENT } from './EditsDrawer';
import { AddNodeDrawer, type AddNodeDrawerKind } from './AddNodeDrawer';
import { NodeCard, NodeComposer, VideoPlayer, type FolderSummary, type NodeTextActions } from './Node';
import { PromptGenerationProvider } from '../generation/PromptGenerationStatus';
import type { Rect as PlacementRect } from '../../../../packages/shared/domain/node-placement';
import {
  minimapCorners,
  type MinimapCorner,
  minimapSideForComposer,
  slotComposerPosition,
  stackComposerPosition,
} from './composer-layout';
import { NODE_TOOLBAR_GAP, NODE_TOOLBAR_MIN_TOP, nodeToolbarLeft, nodeToolbarTop } from './node-toolbar-layout';
import { latestTaskForMediaNode } from '../../../../packages/shared/domain/slot-tasks';
import { flushProjectDrafts, hasProjectDrafts } from './draft-registry';
import './canvas-reference-picker.css';
import { PinBar, PinButton } from './PinControls';
import { nodePins } from '../../../../packages/shared/domain/pins';
import { canvasDownloadAssets } from '../../../../packages/shared/domain/downloads';
import { orderedReferences } from '../../../../packages/shared/domain/references';
import { videoFrameCount, videoInputCommand } from '../../../../packages/shared/media/video-inputs';
import './canvas-organization.css';
import { calculateAutoLayout } from './auto-layout';
import {
  layoutFootprints,
  measuredWebpageHeight,
  withoutWorkFiles,
  type WebpageMeasurement,
} from '../../../../packages/shared/domain/auto-layout';
import { organizeSelection } from '../../../../packages/shared/domain/canvas-shortcuts';
import { effectiveMediaNode, primaryMedia, selectPrimaryCommand } from '../../../../packages/shared/media/media-slot';
import { avoidMediaOverlap, duplicateOffsetNearSource } from '../../../../packages/shared/media/media-placement';
import {
  resultBatchForRoot,
  resultBatchProjection,
  selectBatchPrimaryCommand,
  type ResultBatch,
} from '../../../../packages/shared/domain/result-batch';
import { placeResultBatchCards } from './result-batch-placement';
import { batchGroupFrames, inlineStackGroupFrames, mergeGroupFrames } from './result-batch-group-view';
import {
  canvasHotkeysBlocked,
  moveCommandFromPointer,
  movedPastThreshold,
  resizeCommandFromPointer,
} from './canvas-gesture-commands';
import {
  canvasFitBounds,
  canvasCurveVisible,
  existingSelection,
  selectionFromScreenBox,
  screenRectsOverlap,
  panViewportToRevealBounds,
  selectedBoundsCoveredByOverlay,
  selectedBoundsClippedAfterShrink,
  visibleSelectionBounds,
} from './canvas-spatial';

export {
  canvasHotkeysBlocked,
  moveCommandFromPointer,
  movedPastThreshold,
  resizeCommandFromPointer,
} from './canvas-gesture-commands';
export {
  canvasFitBounds,
  canvasPaintOrder,
  existingSelection,
  selectionFromScreenBox,
  visibleCanvasNodes,
  visibleSelectionBounds,
} from './canvas-spatial';
import { ExternalAgentActivityLine } from '../agent-chat/ExternalAgentActivity';

const EMPTY_STACK_MEMBERS: CanvasNode[] = [];

/** Module scope on purpose: the handler captures only the node and the stable start callback,
 * never a Canvas render's closure context. */
function skeletonCard(node: CanvasNode, onStart: (event: ReactPointerEvent, node: CanvasNode) => void) {
  return (
    <article
      key={`skeleton:${node.id}`}
      className='node canvas-node-placeholder canvas-node-skeleton'
      data-node-skeleton='true'
      aria-hidden='true'
      style={{ left: node.x, top: node.y, width: node.width, height: node.height }}
      onPointerDown={event => onStart(event, node)}
    >
      <span>{node.title}</span>
    </article>
  );
}

export interface CanvasReferencePicker {
  selection: string[];
  eligibleIds: string[];
  pending?: boolean;
  error?: string;
  onSelection: (ids: string[]) => void;
  onConfirm: () => void;
  onCancel: () => void;
}

interface Props {
  agentResult?: string[];
  onReadAgentResult?: () => void;
  agentEditingNodeId?: string;
  /** The node the running Agent turn last committed a write to; the Agent cursor rests on it. */
  agentCursor?: { nodeId: string; seq: number };
  musicEnabled?: boolean;
  insertion?: React.RefObject<BeginInsertion | null>;
  onShareSelection?: (ids: string[]) => void;
  project: Project;
  selection: string[];
  setSelection: (ids: string[]) => void;
  viewport: Viewport;
  onViewport: (v: Viewport) => void;
  onJumpBack?: () => void;
  dispatch: Dispatch;
  onCreate: (
    kind: NodeKind,
    x: number,
    y: number,
    sourceIds?: string[],
    centered?: boolean,
    sourceMemberId?: string,
    sourceOutputIndex?: number,
    textStyle?: 'sticky',
  ) => Promise<CanvasNode | undefined>;
  onImport: (paths?: string[], point?: { x: number; y: number }) => Promise<void>;
  onPasteResource?: (
    point: {
      x: number;
      y: number;
    },
    request: Insertion,
  ) => Promise<{ kind: 'nodes' | 'empty' } | { kind: 'imported'; nodeIds: string[] }>;
  onPlayFavoriteSequence?: (node: CanvasNode, videos: CanvasNode[]) => void;
  onAction: (node: CanvasNode, action: string, time?: number, png?: Uint8Array) => void;
  onDrawer: (name: DrawerName | null, signal?: AbortSignal) => void | Promise<boolean>;
  /** The folder the canvas shows (absent = the board); App owns it. */
  openFolderId?: string;
  onOpenFolder: (folderId: string | undefined) => void;
  drawer: DrawerName | null;
  onAgent: () => void;
  agentOpen: boolean;
  onAgentTask?: (text: string, submit?: boolean) => void;
  onReferenceToAgent?: (nodeIds: string[]) => void;
  notify: (message: string | DesktopMessage) => void;
  onWebpageOutput?: (nodeId: string, output: WebpageOutput) => void;
  /** 剪成片: a new edit node from the selected media. */
  onCreateEdit?: (ids: string[]) => void;
  /** 空剪辑: an empty edit node at a canvas point. */
  onCreateEmptyEdit?: (x: number, y: number, centered?: boolean) => void;
  onSettings: (intent?: GenerationSetupIntent) => void;
  /** The rail's settings button: the settings dialog itself, never the platform panel. */
  onOpenSettings?: () => void;
  onCreateTemplate: (template: Project['templates'][number]) => void;
  /** Opens the parent's confirmation dialog; the canvas never starts generation. */
  onDownload?: (nodeIds: string[]) => Promise<void>;
  downloading?: boolean;
  onAddSubject?: (nodeId: string) => void;
  referencePicker?: CanvasReferencePicker;
  /** Keep the visible canvas mounted behind History while disabling its gestures. */
  suspended?: boolean;
  /** Host visibility is separate from an editor/interaction suspension. */
  displayed?: boolean;
  onShowBoundProject?: (projectId: string, signal: AbortSignal) => boolean;
  imageEditing?: boolean;
  onPin?: (nodeId: string, color: string | null) => Promise<boolean>;
  onLocate?: (nodeId: string, pinColor?: string, signal?: AbortSignal, batch?: string[]) => Promise<boolean>;
  highlightedNodeId?: string;
  viewedResult?: { nodeId: string; assetId: string };
  /** The node open over the canvas (editor, media preview or text document). */
  viewingNodeId?: string;
  navigatorHost?: HTMLElement | null;
  agentEntryInToolbar?: boolean;
  highlightToken?: number;
}
type Point = { x: number; y: number };
type InputReferencePick = { nodeId: string; sourceOutputIndex?: number };
const inputReferencePickKey = (pick: InputReferencePick) =>
  JSON.stringify([pick.nodeId, pick.sourceOutputIndex ?? null]);
const inputReferenceSourceKey = (sourceId: string, sourceMemberId?: string, sourceOutputIndex?: number) =>
  JSON.stringify([sourceId, sourceMemberId ?? null, sourceOutputIndex ?? null]);

/** Return the top painted canvas node beneath pointer capture, including an
 * exact expanded stack card when the card extends beyond its saved slot. */
/** Where a dragged selection would go under the pointer: into a closed folder card, or up to a level of the
 * open folder's path (data-folder-level: an ancestor folder id, or "" for the board), as in Milanote's breadcrumb. */
function folderDropAt(clientX: number, clientY: number, dragged: ReadonlySet<string>) {
  for (const element of document.elementsFromPoint?.(clientX, clientY) ?? []) {
    const level = element.closest<HTMLElement>('[data-folder-level]');
    if (level) return level;
    const card = element.closest<HTMLElement>('.node-folder[data-node-id]');
    if (card && !dragged.has(card.dataset.nodeId!)) return card;
  }
  return undefined;
}

function paintedCanvasNodeAt(
  project: Project,
  clientX: number,
  clientY: number,
  excludedId: string,
  expandedStackIds: ReadonlySet<string>,
  movingSource = false,
):
  | { node: CanvasNode; stackMemberId?: string; sourceOutputIndex?: number; connectionPort?: 'input' | 'output' }
  | undefined {
  const paintedElements = document.elementsFromPoint?.(clientX, clientY) ?? [];
  for (const element of paintedElements) {
    const owner = element.closest<HTMLElement>('[data-node-id]');
    const ownerId = owner?.getAttribute('data-node-id');
    if (!ownerId) continue;
    const node = project.nodes.find(item => item.id === ownerId);
    if (!node) continue;
    // A gesture dropped on its own painted node must not pass through to a
    // different node beneath it, even when the pointer is outside its saved slot.
    if (ownerId === excludedId) {
      if (movingSource) continue;
      return { node };
    }
    const card = element.closest<HTMLElement>('.inline-stack-image[data-stack-member]');
    const memberId = card?.getAttribute('data-stack-member');
    const stackMemberId =
      node.kind === 'stack' &&
      node.stackInline &&
      expandedStackIds.has(node.id) &&
      card?.closest('[data-node-id]') === owner &&
      memberId &&
      project.nodes.some(item => item.id === memberId && item.stackId === node.id)
        ? memberId
        : undefined;
    const resultCard = element.closest<HTMLElement>('.result-batch-card[data-result-batch-card]');
    const outputIndex =
      resultCard?.closest('[data-node-id]') === owner ? Number(resultCard.getAttribute('data-result-batch-card')) : NaN;
    const sourceOutputIndex =
      Number.isInteger(outputIndex) && resultBatchForRoot(project, node.id)?.members[outputIndex]?.assetId
        ? outputIndex
        : undefined;
    // Ports straddle the saved node boundary. Accept their visible outside half
    // only when the foremost painted element belongs to that exact direct-child
    // button; an overlay, toolbar or nested lookalike must not widen the target.
    const port = element === paintedElements[0] ? element.closest<HTMLButtonElement>('button.node-port') : null;
    const ordinaryPort =
      port &&
      owner?.matches('.node') &&
      port.parentElement === owner &&
      !port.disabled &&
      !port.hasAttribute('data-source-output-index') &&
      !port.classList.contains('future-output-handle');
    const connectionPort =
      ordinaryPort && port.classList.contains('derive-button') && !port.classList.contains('output-handle')
        ? 'input'
        : ordinaryPort && port.classList.contains('output-handle') && !port.classList.contains('derive-button')
          ? 'output'
          : undefined;
    return {
      node,
      ...(stackMemberId ? { stackMemberId } : {}),
      ...(sourceOutputIndex !== undefined ? { sourceOutputIndex } : {}),
      ...(connectionPort ? { connectionPort } : {}),
    };
  }
  return undefined;
}

type Gesture = {
  pointerId: number;
  zoom: number;
  moved: boolean;
  button: number;
  projectId: string;
  referenceEpoch?: number;
  captureOwner?: Element;
} & (
  | { type: 'pan'; start: Point; viewport: Viewport }
  | ({ type: 'box' } & Marquee)
  | {
      type: 'move';
      start: Point;
      grabbedNodeId: string;
      nodes: CanvasNode[];
      groupIds: string[];
      membershipKey: string;
      membershipNodes: CanvasNode[];
    }
  | { type: 'resize'; start: Point; node: CanvasNode }
  | {
      type: 'connect';
      source: CanvasNode;
      sources: string[];
      sourceMemberId?: string;
      sourceOutputIndex?: number;
      start: Point;
    }
  | { type: 'connect-input'; target: CanvasNode; start: Point }
  | { type: 'reference-node'; start: Point; nodeId: string }
  | { type: 'reference-box'; start: Point; additive: string[] }
  | { type: 'input-reference'; start: Point; nodeId: string; targetId: string }
);
export {
  expandGroupSelection,
  snapshotCanvasClipboard,
  type CanvasClipboard,
} from '../../../../packages/shared/domain/canvas-clipboard';

type TemplateCaptureState = {
  project: Project;
  selection: string[];
  /** Changes even when the user switches away and back during the same request. */
  epoch: number;
};
const selectionKey = (ids: string[]) => JSON.stringify([...ids].sort());
const agentFileExtensions = new Set(['.xlsx', '.xls', '.pptx', '.ppt']);
const ghostVideoExtensions = new Set(['.mp4', '.mov', '.webm', '.m4v', '.mkv', '.avi']);
/** Drop-point stand-in shown until the native import of that file finishes. Renderer-only, never persisted. */
interface ImportGhost {
  id: string;
  name: string;
  size: number;
  x: number;
  y: number;
  width: number;
  height: number;
}
const ghostSize = (bytes: number) =>
  bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
export const agentFileTask = (paths: string[]) =>
  `请直接执行，不要先询问或等待确认。处理这些附件：\n${paths.map(path => `- ${path}`).join('\n')}\nExcel 转 CSV，PPT 提取文字和内嵌图片；扫描 PDF 转图片并识别文字。结果拆分为不超过 ${CANVAS_TEXT_MAX_LABEL} 的文件后，用 canvas_import_files 导入画布，并在 derivedFrom 中填写来源节点。读取文件、转换、导入和验证都在本机完成；压缩包仍拒绝。`;

function templateCaptureStructure(project: Project, ids: string[]): string {
  if (!ids.length || new Set(ids).size !== ids.length || ids.some(id => !project.nodes.some(node => node.id === id)))
    throw new Error('选中的节点已不存在，请重新选择后保存模板。');
  const expanded = new Set(expandGroupSelection(project.nodes, ids));
  return JSON.stringify({
    nodes: project.nodes
      .filter(node => expanded.has(node.id))
      .map(({ title: _title, text: _text, prompt: _prompt, promptDocument: _promptDocument, ...node }) => node)
      .sort((a, b) => a.id.localeCompare(b.id)),
    edges: project.edges
      .filter(edge => expanded.has(edge.source) && expanded.has(edge.target))
      .slice()
      .sort((a, b) => a.id.localeCompare(b.id)),
  });
}

/** Flush may update native state before React receives it. Capture from the native reread,
 * never from props retained by the click handler. This only opens the template editor.
 */
export async function captureCanvasTemplate(
  pending: { current: boolean },
  current: () => TemplateCaptureState | undefined,
  dependencies: {
    flush: (projectId: string) => Promise<boolean>;
    loadProject: () => Promise<Project>;
    hasDrafts: (projectId: string) => boolean;
    create: (template: Project['templates'][number]) => void;
    newId?: () => string;
    templateName: (number: number) => string;
  },
): Promise<boolean> {
  if (pending.current) return false;
  pending.current = true;
  try {
    const initial = current();
    if (!initial) return false;
    const projectId = initial.project.id;
    const initialRevision = initial.project.revision;
    const selectedIds = [...initial.selection];
    const selectedKey = selectionKey(selectedIds);
    const epoch = initial.epoch;
    const structure = templateCaptureStructure(initial.project, selectedIds);
    const stillCurrent = () => {
      const latest = current();
      return latest &&
        latest.project.id === projectId &&
        latest.epoch === epoch &&
        selectionKey(latest.selection) === selectedKey
        ? latest
        : undefined;
    };
    if (!(await dependencies.flush(projectId))) throw new Error('仍有未保存或冲突的输入，未创建模板。请处理后重试。');
    if (!stillCurrent()) return false;
    const native = await dependencies.loadProject();
    const latest = stillCurrent();
    if (!latest || native.id !== projectId) return false;
    if (
      native.revision < initialRevision ||
      templateCaptureStructure(native, selectedIds) !== structure ||
      templateCaptureStructure(latest.project, selectedIds) !== structure
    )
      throw new Error('保存期间选中节点的结构或素材已变化，请重新选择后创建模板。');
    if (dependencies.hasDrafts(projectId)) throw new Error('读取画布期间又出现了未保存输入，请保存后重新创建模板。');
    const copy = snapshotCanvasClipboard(native, selectedIds);
    // A newer rendered snapshot is relevant only if the selected contents changed.
    if (
      latest.project.revision > native.revision &&
      JSON.stringify(snapshotCanvasClipboard(latest.project, selectedIds)) !== JSON.stringify(copy)
    )
      throw new Error('读取期间选中内容再次变化，请重新保存模板。');
    dependencies.create({
      id: (dependencies.newId ?? uid)(),
      name: dependencies.templateName(native.templates.length + 1),
      description: '',
      nodes: copy.nodes,
      edges: copy.edges,
    });
    return true;
  } finally {
    pending.current = false;
  }
}

/** Share the existing pointer-commit lock and select only an acknowledged group.
 * A late result cannot alter selection after a project switch, unmount, or undo.
 */
export async function commitCanvasGrouping(
  pending: { current: boolean },
  current: () => { project: Project; selection: string[] } | undefined,
  dispatch: Dispatch,
  select: (ids: string[]) => void,
  targetGroupId?: string,
): Promise<boolean> {
  if (pending.current) return false;
  pending.current = true;
  try {
    const initial = current();
    if (!initial) return false;
    const plan =
      targetGroupId === undefined
        ? createGroupingCommand(initial.project, initial.selection)
        : createAddToGroupCommand(
            initial.project,
            initial.selection.filter(id => id !== targetGroupId),
            targetGroupId,
          );
    const result = await dispatch(plan.command, {
      projectId: initial.project.id,
      revision: initial.project.revision,
      ...(targetGroupId === undefined
        ? {}
        : {
            addToGroup: {
              nodeIds: initial.selection.filter(id => id !== targetGroupId),
              targetGroupId,
            },
          }),
    });
    const latest = current()?.project;
    if (
      !result ||
      !latest ||
      result.id !== initial.project.id ||
      latest.id !== initial.project.id ||
      !result.nodes.some(node => node.id === plan.groupId && node.kind === 'group') ||
      (latest.revision > result.revision &&
        !latest.nodes.some(node => node.id === plan.groupId && node.kind === 'group'))
    )
      return false;
    select([plan.groupId]);
    return true;
  } finally {
    pending.current = false;
  }
}

/** Preserve draft saves and source hierarchy, then select only a confirmed result.
 * Selection epoch catches a switch away and back while native IO is pending.
 */
export async function commitCanvasUngrouping(
  pending: { current: boolean },
  current: () => TemplateCaptureState | undefined,
  dependencies: {
    flush: (projectId: string) => Promise<boolean>;
    loadProject: () => Promise<Project>;
    hasDrafts: (projectId: string) => boolean;
    dispatch: Dispatch;
    select: (ids: string[]) => void;
  },
): Promise<boolean> {
  if (pending.current) return false;
  pending.current = true;
  try {
    const initial = current();
    if (!initial) return false;
    const selected = [...initial.selection],
      key = selectionKey(selected);
    const projectId = initial.project.id,
      epoch = initial.epoch;
    const structure = (project: Project) => {
      const plan = createUngroupingCommand(project, selected);
      const ids = new Set(plan.memberIds);
      return JSON.stringify({
        command: plan.command,
        nodes: project.nodes
          .filter(node => ids.has(node.id))
          .map(({ title: _title, text: _text, prompt: _prompt, promptDocument: _promptDocument, ...node }) => node),
      });
    };
    const originalStructure = structure(initial.project);
    const stillCurrent = () => {
      const latest = current();
      return latest &&
        latest.project.id === projectId &&
        latest.epoch === epoch &&
        selectionKey(latest.selection) === key
        ? latest
        : undefined;
    };
    if (!(await dependencies.flush(projectId))) throw new Error('仍有未保存或冲突的输入，请处理后再取消分组。');
    if (!stillCurrent()) return false;
    const native = await dependencies.loadProject();
    const latest = stillCurrent();
    if (!latest || native.id !== projectId) return false;
    if (
      native.revision < initial.project.revision ||
      structure(native) !== originalStructure ||
      structure(latest.project) !== originalStructure
    )
      throw new Error('保存期间分组结构或素材已变化，请重新选择后取消分组。');
    if (dependencies.hasDrafts(projectId)) throw new Error('读取期间又出现未保存输入，请保存后重试取消分组。');
    const plan = createUngroupingCommand(native, selected);
    const expected = applyCommand(native, plan.command);
    const result = await dependencies.dispatch(plan.command, {
      projectId,
      revision: native.revision,
    });
    const acknowledged = stillCurrent();
    if (
      !result ||
      !acknowledged ||
      result.id !== projectId ||
      result.revision !== expected.revision ||
      JSON.stringify(result.nodes) !== JSON.stringify(expected.nodes) ||
      JSON.stringify(result.edges) !== JSON.stringify(expected.edges) ||
      JSON.stringify(result.assets) !== JSON.stringify(expected.assets)
    )
      return false;
    if (acknowledged.project.revision > result.revision) {
      if (acknowledged.project.nodes.some(node => plan.groupIds.includes(node.id))) return false;
      for (const id of plan.memberIds.filter(id => !plan.groupIds.includes(id))) {
        if (
          JSON.stringify(acknowledged.project.nodes.find(node => node.id === id)) !==
          JSON.stringify(result.nodes.find(node => node.id === id))
        )
          return false;
      }
    }
    dependencies.select(plan.selectionIds);
    return true;
  } finally {
    pending.current = false;
  }
}

/** Explicit IDs only: a reference selection never expands a group or follows edges. */
export function referencePickerSelection(nodes: CanvasNode[], eligibleIds: string[], ids: string[]): string[] {
  const eligible = new Set(eligibleIds);
  const candidates = nodes.filter(
    node => !node.stackId && !['group', 'playlist'].includes(effectiveMediaNode({ nodes }, node).kind),
  );
  return existingSelection(candidates, ids).filter(id => eligible.has(id));
}

/** Additive IDs are the parent's existing, version-bound selection. Preserve
 * stale IDs for the broker to reject; never silently turn a conflict into success. */
export function referenceSelectionFromScreenBox(
  nodes: CanvasNode[],
  eligibleIds: string[],
  start: Point,
  point: Point,
  viewport: Viewport,
  additive: string[] = [],
  expandedStackIds: ReadonlySet<string> = new Set(),
): string[] {
  const eligible = new Set(referencePickerSelection(nodes, eligibleIds, eligibleIds));
  return [
    ...new Set([
      ...additive,
      ...selectionFromScreenBox(nodes, start, point, viewport, [], expandedStackIds).filter(id => eligible.has(id)),
    ]),
  ];
}

export function referencePickerSourceKey(project: Project, eligibleIds: string[]): string {
  const eligible = new Set(eligibleIds);
  return JSON.stringify([
    project.id,
    [...eligible].sort(),
    project.nodes
      .filter(node => eligible.has(node.id))
      .map(node => [
        node.id,
        node.kind,
        node.x,
        node.y,
        node.width,
        node.height,
        node.title,
        node.kind === 'text' ? node.text : undefined,
        node.assetId,
        node.assetId ? project.assets[node.assetId] : undefined,
      ]),
  ]);
}

/** A drag captures descendants once. A later generated/regrouped member must
 * invalidate that capture, not remain behind while its group moves. Include
 * locked members too: they are omitted from moves, but can be unlocked later.
 * Positions and cosmetic fields are deliberately excluded; movement already
 * checks its own geometry, and unrelated edits do not invalidate this gesture.
 */
function groupDragMembershipKey(nodes: CanvasNode[], groupIds: string[]): string {
  if (!groupIds.length) return '';
  const members = new Set(expandGroupSelection(nodes, groupIds));
  return JSON.stringify(
    nodes
      .filter(node => members.has(node.id))
      .sort((a, b) => a.id.localeCompare(b.id))
      .map(node => [node.id, node.kind, node.parentId, node.stackId, node.locked === true]),
  );
}

function assertGroupDragMembership(nodes: CanvasNode[], gesture: Extract<Gesture, { type: 'move' }>): void {
  // Project snapshots are immutable. Pointer previews alone must not rescan a
  // large canvas; validate only when a different document snapshot arrives.
  if (gesture.membershipNodes === nodes) return;
  if (groupDragMembershipKey(nodes, gesture.groupIds) !== gesture.membershipKey)
    throw new Error('拖动期间分组成员已变化，请重新拖动；本次未移动任何节点。');
  gesture.membershipNodes = nodes;
}

type GesturePointer = { pointerId: number; clientX: number; clientY: number };

export function pasteCanvasClipboard(
  project: Project,
  clipboard: CanvasClipboard,
  point: Point,
  occupied: readonly Bounds[] = [],
  locale: DesktopLocale = 'zh-CN',
): ReturnType<typeof duplicateNodes> {
  const bounds = selectionBounds(clipboard.nodes.filter(node => !node.stackId));
  if (!bounds) throw new Error(desktopMessage(locale, 'clipboard.noNodes'));
  for (const node of clipboard.nodes)
    if (node.assetId && !project.assets[node.assetId])
      throw new Error(desktopMessage(locale, 'clipboard.assetMissing'));
  const source = {
    ...createProject('剪贴板'),
    assets: project.assets,
    nodes: clipboard.nodes,
    edges: clipboard.edges,
  };
  // Paste lands where the user pointed and only slides off occupied space;
  // it never joins the board's packed layout.
  const placement = avoidMediaOverlap(
    [
      {
        x: point.x,
        y: point.y,
        width: bounds.width,
        height: bounds.height,
      },
    ],
    occupied,
  )[0];
  return duplicateNodes(
    source,
    source.nodes.map(node => node.id),
    { x: placement.x - bounds.x, y: placement.y - bounds.y },
  );
}
/** Draw the same visible footprints as the canvas, without mutating saved nodes. */
export function minimapProjection(
  nodes: readonly CanvasNode[],
  hidden: ReadonlySet<string>,
  expandedStackIds: ReadonlySet<string>,
  expandedBatch?: { root: CanvasNode; cards: readonly Bounds[] },
): CanvasNode[] {
  const visible = nodes.filter(node => !node.stackId && !hidden.has(node.id));
  const projected = visible.map(node => {
    const footprint = visibleSelectionBounds(node, nodes, expandedStackIds);
    return {
      ...node,
      width: Math.max(node.width, footprint.width),
      height: Math.max(node.height, footprint.height),
    };
  });
  if (expandedBatch)
    projected.push(
      ...expandedBatch.cards.map((card, index) => ({
        ...expandedBatch.root,
        id: `${expandedBatch.root.id}:expanded-output:${index + 1}`,
        x: card.x,
        y: card.y,
        width: card.width,
        height: card.height,
      })),
    );
  return projected;
}
// View keys sit on ⌘1/⌘2/⌘3 (within reach); ⌘+/⌘−/⌘0 stay with the app's View
// menu (page zoom), so canvas zoom uses bare +/−. Older keys (1, 0, ⇧1, ⇧0,
// ⌃⌥T, ⌥⌘F) keep working.
const isMacPlatform = typeof navigator !== 'undefined' && /Mac|iPhone|iPad|iPod/i.test(navigator.platform);
const commandDigit = (e: KeyboardEvent, digit: string) =>
  (isMacPlatform ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) &&
  !e.altKey &&
  !e.shiftKey &&
  e.code === `Digit${digit}`;
// Use code because Option changes the produced character on macOS.
const isArrangeKey = (e: KeyboardEvent) =>
  commandDigit(e, '3') ||
  (!e.shiftKey &&
    ((e.ctrlKey && e.altKey && !e.metaKey && e.code === 'KeyT') ||
      (e.metaKey && e.altKey && !e.ctrlKey && e.code === 'KeyF')));

// macOS symbols throughout; "+" joins a chord with a pointer action, "/" separates alternatives.
type CanvasShortcut = [DesktopMessageId, ...(string | { label: DesktopMessageId })[]];
// Pointer actions read as a mouse gesture: wheel, left button or grabbing hand.
const POINTER_ICONS: Partial<Record<DesktopMessageId, typeof Mouse>> = {
  'canvasUi.scroll': Mouse,
  'canvasUi.click': MouseLeft,
  'canvasUi.doubleClick': MouseLeft,
  'canvasUi.dragBlank': MouseLeft,
  'canvasUi.drag': Grab,
  'canvasUi.dragFolder': Grab,
  'canvasUi.dragBreadcrumb': Grab,
};
const MOD_KEY = isMacPlatform ? '⌘' : 'Ctrl';
const modKey = (k: string) => (isMacPlatform ? `⌘${k}` : `Ctrl+${k}`);
const ALT_MOD_LEFT = isMacPlatform ? '⌥⌘←' : 'Alt+Ctrl+←';
const SHIFT_KEY = isMacPlatform ? '⇧' : 'Shift';
const DEL_KEY = isMacPlatform ? '⌫' : 'Del';
const REDO_KEY = isMacPlatform ? '⇧⌘Z' : 'Ctrl+Y';
const CANVAS_SHORTCUTS: [DesktopMessageId, CanvasShortcut[]][] = [
  [
    'canvasUi.view',
    [
      ['catalog.fitCanvas', modKey('1')],
      ['canvasUi.actualSize', modKey('2')],
      ['canvasUi.arrange', modKey('3')],
      ['canvasUi.jumpBack', ALT_MOD_LEFT],
      ['canvasUi.zoomInOut', '+', '/', '−'],
      ['canvasUi.zoom', MOD_KEY, '+', { label: 'canvasUi.scroll' }],
      ['canvasUi.pan', { label: 'canvasUi.scroll' }],
      ['canvasUi.pan', 'Space', '+', { label: 'canvasUi.drag' }],
      ['canvasUi.playPause', 'Space'],
    ],
  ],
  [
    'canvasUi.selection',
    [
      ['canvasUi.marquee', { label: 'canvasUi.dragBlank' }],
      ['canvasUi.multi', SHIFT_KEY, '+', { label: 'canvasUi.click' }],
      ['canvasUi.selectAll', modKey('A')],
      ['canvasUi.clearSelection', 'Esc'],
    ],
  ],
  [
    'canvasUi.folder',
    [
      ['canvasUi.openFolder', { label: 'canvasUi.doubleClick' }, '/', '↵'],
      ['canvasUi.parentFolder', 'Esc', '/', modKey('U')],
      ['canvasUi.intoFolder', { label: 'canvasUi.dragFolder' }],
      ['canvasUi.outOfFolder', { label: 'canvasUi.dragBreadcrumb' }],
    ],
  ],
  [
    'canvasUi.edit',
    [
      ['canvasUi.copyPaste', modKey('C'), '/', modKey('V')],
      ['canvasUi.duplicate', modKey('D')],
      ['canvasUi.delete', DEL_KEY],
      ['canvasUi.undoRedo', modKey('Z'), '/', REDO_KEY],
      ['canvasUi.stack', modKey('G')],
    ],
  ],
  [
    'canvasUi.tools',
    [
      ['canvasUi.search', modKey('F')],
      ['canvasUi.agent', modKey('J')],
      ['canvasUi.openEdit', modKey('E')],
      ['canvasUi.nextPinned', modKey('4')],
      ['canvasUi.nextGenerating', modKey('5')],
    ],
  ],
];

export function Canvas(props: Props) {
  const locale = useDesktopLanguage()?.locale ?? 'en';
  const menuCopy = desktopCanvasMenuCopy(locale);
  const t = useDesktopMessage();
  const suspended = Boolean(props.suspended || props.displayed === false);
  const {
    project,
    selection,
    setSelection,
    viewport,
    onViewport,
    onJumpBack,
    dispatch,
    onCreate,
    onImport,
    onPasteResource,
    onAction,
    onDrawer,
    drawer,
    onAgent,
    agentOpen,
    notify,
    referencePicker,
  } = props;
  const ref = useRef<HTMLDivElement>(null);
  const textActions = useRef<NodeTextActions>(null);
  const canvasProject = useMemo(() => withoutWorkFiles(project), [project]);
  const results = useUnreadResults(canvasProject);
  useEffect(() => {
    const node = project.nodes.find(
      node => node.id === props.viewedResult?.nodeId && node.assetId === props.viewedResult.assetId,
    );
    if (node) results.view(node);
  }, [props.viewedResult?.nodeId, props.viewedResult?.assetId, project.nodes, results.view]);
  const gesture = useRef<Gesture | null>(null);
  const pendingCommit = useRef(false);
  const suppressContext = useRef(false);
  const contextNodeId = useRef<string | undefined>(undefined);
  const latestProject = useRef(project);
  latestProject.current = project;
  const latestSelection = useRef(selection);
  latestSelection.current = selection;
  const latestPicker = useRef(referencePicker);
  latestPicker.current = referencePicker;
  const [inputReferenceTargetId, setInputReferenceTargetId] = useState<string>();
  const [inputReferenceSlot, setInputReferenceSlot] = useState<0 | 1>();
  const [inputReferenceSelection, setInputReferenceSelection] = useState<InputReferencePick[]>([]);
  const [inputReferenceSaving, setInputReferenceSaving] = useState(false);
  const latestInputSlot = useRef(inputReferenceSlot);
  latestInputSlot.current = inputReferenceSlot;
  const latestInputReference = useRef(inputReferenceTargetId);
  latestInputReference.current = inputReferenceTargetId;
  const pickingReference = Boolean(referencePicker || inputReferenceTargetId);
  const latestSuspended = useRef(suspended);
  latestSuspended.current = suspended;
  const latestEditorSuspended = useRef(Boolean(props.suspended));
  latestEditorSuspended.current = Boolean(props.suspended);
  const sourceNodeKey = referencePicker ? referencePickerSourceKey(project, referencePicker.eligibleIds) : undefined;
  const pickerScope = useRef({
    key: sourceNodeKey,
    epoch: 0,
    pending: Boolean(referencePicker?.pending),
  });
  if (pickerScope.current.key !== sourceNodeKey || pickerScope.current.pending !== Boolean(referencePicker?.pending))
    pickerScope.current = {
      key: sourceNodeKey,
      epoch: pickerScope.current.epoch + 1,
      pending: Boolean(referencePicker?.pending),
    };
  const selectionIdKey = selectionKey(selection);
  const templateScope = useRef({
    projectId: project.id,
    selection: selectionIdKey,
    epoch: 0,
  });
  if (templateScope.current.projectId !== project.id || templateScope.current.selection !== selectionIdKey)
    templateScope.current = {
      projectId: project.id,
      selection: selectionIdKey,
      epoch: templateScope.current.epoch + 1,
    };
  const viewportInput = useCanvasViewport(project.id, viewport, onViewport);
  const latestViewport = viewportInput.latest;
  const insertion = useCanvasInsertion(
    props.insertion,
    ref,
    latestViewport,
    onViewport,
    JSON.stringify([project.id, project.createdAt, props.openFolderId, suspended, pickingReference]),
    () => notify(t('canvasUi.makeRoom')),
  );
  const [size, setSize] = useState({ width: 768, height: 768 });
  const recent = insertion.recent;
  const recentNode =
    recent && selection[0] === recent.ids[0] ? project.nodes.find(n => n.id === selection[0]) : undefined;
  const justCreated =
    recent &&
    recentNode &&
    recent.canvasWidth === size.width &&
    recent.canvasHeight === size.height &&
    recent.primary.x === recentNode.x &&
    recent.primary.y === recentNode.y &&
    recent.primary.width === recentNode.width &&
    recent.primary.height === recentNode.height &&
    recent.ids.length === selection.length &&
    recent.ids.every(id => selection.includes(id)) &&
    recent.view.x === viewport.x &&
    recent.view.y === viewport.y &&
    recent.view.zoom === viewport.zoom
      ? recent
      : undefined;

  const handledLocation = useRef<number | undefined>(undefined);
  const space = useRef(false);
  // A Space press with no pointer down before keyup is a tap: it plays/pauses the selected video.
  const spaceTap = useRef(false);
  const lastPointer = useRef<Point>({ x: 350, y: 280 });
  // The last pointer sample of the active gesture, so an interruption can finish it there.
  const lastPointerEvent = useRef<GesturePointer | undefined>(undefined);
  const [preview, setPreview] = useState<Record<string, Partial<CanvasNode>>>({});
  const previewFrame = useMemo(() => new FrameUpdate(setPreview), []);
  useEffect(() => () => previewFrame.cancel(), [previewFrame]);
  const shotCounts = useMemo(() => shotVideoCounts(project), [project.nodes, project.assets]);
  const boxHost = useRef<HTMLDivElement>(null);
  const boxPreview = useMemo(() => new MarqueePreview(() => boxHost.current), []);
  const setBox = useCallback(
    (rect?: Bounds) => {
      if (rect) boxPreview.schedule(rect);
      else boxPreview.clear();
    },
    [boxPreview],
  );
  useEffect(() => () => boxPreview.clear(), [boxPreview]);
  const [wire, setWire] = useState<{ from: Point; to: Point }>();
  const [contextCanPaste, setContextCanPaste] = useState(false);
  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    world: Point;
    sources: string[];
    sourceMemberId?: string;
    sourceOutputIndex?: number;
    contextVariantMemberId?: string;
    context?: boolean;
    toolbar?: boolean;
  }>();
  const [creatingFromMenu, setCreatingFromMenu] = useState(false);
  const creatingFromMenuRef = useRef(false);
  const [deletingNodes, setDeletingNodes] = useState(false);
  const deletingNodesRef = useRef(false);
  const [duplicatingNodes, setDuplicatingNodes] = useState(false);
  const duplicatingNodesRef = useRef(false);
  const [showMinimap, setShowMinimap] = useState(true);
  const [showEdges, setShowEdges] = useState(true);
  const [snap, setSnap] = useState(false);
  const [help, setHelp] = useState(false);
  const [zoomPopover, setZoomPopover] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [importGhosts, setImportGhosts] = useState<ImportGhost[]>([]);
  const [grouping, setGrouping] = useState(false);
  const [arranging, setArranging] = useState(false);
  const [ungrouping, setUngrouping] = useState(false);
  const [expandedResultBatchId, setExpandedResultBatchId] = useState<string>();
  const stackPreferences = useCollapsedStacks(project.id);
  const [revealedStackId, setRevealedStackId] = useState<string>();
  const expandedStackIds = new Set(
    project.nodes
      .filter(
        n =>
          n.kind === 'stack' &&
          n.stackInline &&
          (!stackPreferences.isCollapsed(n.id, n.stackOrigin === 'generated-batch') || revealedStackId === n.id),
      )
      .map(n => n.id),
  );
  const favoritesOpen = drawer === 'favorites';
  const [capturingTemplate, setCapturingTemplate] = useState(false);
  const [referenceBoxSelection, setReferenceBoxSelection] = useState<string[]>();
  const clipboard = useRef<CanvasClipboard>(undefined);
  const clipboardSequence = useRef<number>(undefined);
  const nodeCopyPending = useRef<Promise<void>>(undefined);
  const nodePastePending = useRef<Promise<void>>(Promise.resolve());
  const [editChooser, setEditChooser] = useState<{ mode: 'add' | 'cut' | 'focus'; nodeIds: string[] }>();
  const [addingEditMedia, setAddingEditMedia] = useState(false);
  useEffect(() => {
    setEditChooser(undefined);
  }, [project.id]);
  const editMediaNodeId = (nodeId: string, outputIndex?: number) => {
    const batch = resultBatchForRoot(latestProject.current, nodeId);
    if (outputIndex === undefined) return batch?.primary.id ?? nodeId;
    const member = batch?.members[outputIndex];
    if (!member) throw new Error('生成结果已变化，请重新选择剪辑素材');
    return member.id;
  };
  const addEditMedia = async (editNode: CanvasNode, nodeIds: string[]) => {
    const result = (await window.studio.videoEditor!({
      action: 'add_media',
      projectId: latestProject.current.id,
      editNodeId: editNode.id,
      nodeIds,
    })) as EditMediaAdded;
    notify(
      menuCopy.mediaAdded(editNode.title, result.added.length, result.alreadyPresent.length, result.skipped.length),
    );
  };
  const chooseEdit = async (editNode: CanvasNode) => {
    const choice = editChooser!;
    if (choice.mode === 'focus') {
      onAction(
        latestProject.current.nodes.find(node => node.id === choice.nodeIds[0])!,
        `locate-edit:${editNode.id}`,
      );
      setEditChooser(undefined);
      return;
    }
    setAddingEditMedia(true);
    try {
      await addEditMedia(editNode, choice.nodeIds);
      setEditChooser(undefined);
      if (choice.mode === 'cut')
        onAction(
          latestProject.current.nodes.find(node => node.id === choice.nodeIds[0])!,
          `locate-edit:${editNode.id}`,
        );
    } catch (error) {
      notify(String(error).replace(/^Error: /, ''));
    } finally {
      setAddingEditMedia(false);
    }
  };
  // Source node -> edit nodes whose timeline uses it.
  const usedIn = useMemo(() => {
    const map = new globalThis.Map<string, Array<{ id: string; title: string }>>();
    for (const edit of project.nodes)
      for (const source of edit.edit?.sources ?? []) {
        if (!map.has(source)) map.set(source, []);
        map.get(source)!.push({ id: edit.id, title: edit.title });
      }
    return map;
  }, [project.nodes]);
  const toEdit = (mode: 'add' | 'cut', nodeIds: string[]) => {
    if (latestProject.current.nodes.some(node => node.edit)) setEditChooser({ mode, nodeIds });
    else props.onCreateEdit?.(nodeIds);
  };
  const mediaNodeAction: typeof onAction = (node, action, ...rest) => {
    if (action === 'join-edit' || action === 'create-edit') {
      toEdit(action === 'join-edit' ? 'add' : 'cut', [node.id]);
      return;
    }
    if (action === 'focus-used-edit') {
      const edits = usedIn.get(node.id)!;
      if (edits.length === 1) onAction(node, `locate-edit:${edits[0].id}`);
      else setEditChooser({ mode: 'focus', nodeIds: [node.id] });
      return;
    }
    onAction(node, action, ...rest);
  };
  // The folder the board is inside (absent = the board root); App owns it so the user's new nodes land there.
  const { openFolderId, onOpenFolder: setOpenFolderId } = props;
  const viewFolder = openFolderId ? canvasProject.nodes.find(node => node.id === openFolderId) : undefined;
  const latestViewFolder = useRef(viewFolder);
  latestViewFolder.current = viewFolder;
  const folders = useMemo(
    () => folderProjection(canvasProject.nodes, viewFolder?.id),
    [canvasProject.nodes, viewFolder?.id],
  );
  // A closed folder occupies its card on the board; its group frame geometry is kept for when it opens.
  const [webpageHeights, setWebpageHeights] = useState<Record<string, WebpageMeasurement>>({});
  const nodes = useMemo(
    () =>
      canvasProject.nodes.map(n => {
        const node = !referencePicker && preview[n.id] ? { ...n, ...preview[n.id] } : n;
        if (folders.hidden.has(node.id)) return node;
        const height = measuredWebpageHeight(node, webpageHeights[node.id]);
        if (height !== undefined && height > node.height) return { ...node, height };
        return folderFootprint(node);
      }),
    [canvasProject.nodes, preview, Boolean(referencePicker), folders.hidden, webpageHeights],
  );
  const enlargedPages = useMemo(
    () =>
      nodes.filter(
        (node, index) => node.html && !folders.hidden.has(node.id) && node.height > canvasProject.nodes[index].height,
      ),
    [nodes, folders.hidden, canvasProject.nodes],
  );
  useLayoutEffect(() => {
    insertion.extraBounds.current = enlargedPages;
  }, [insertion.extraBounds, enlargedPages]);
  const freshBatch = results.pending;
  const incoming = useMemo(() => {
    const ids = new Set(freshBatch?.ids ?? props.agentResult);
    return ids.size ? canvasProject.nodes.filter(node => ids.has(node.id)) : [];
  }, [canvasProject.nodes, freshBatch, props.agentResult]);
  const resultIds = incoming.map(node => node.id);
  const resultNotice = freshBatch
    ? t('canvasUi.batchDone', { success: freshBatch.success, count: freshBatch.count }) +
      (freshBatch.failed.length
        ? t('canvasUi.batchFailures', { slots: freshBatch.failed.join(locale === 'zh-CN' ? '、' : ', #') })
        : '') +
      (freshBatch.unknown ? t('canvasUi.batchPending', { count: freshBatch.unknown }) : '')
    : t('canvasUi.updated');
  const acknowledge = () => {
    if (freshBatch) results.acknowledge(freshBatch);
    if (!freshBatch || props.agentResult?.every(id => resultIds.includes(id))) props.onReadAgentResult?.();
  };
  const resultBatches = useMemo(() => resultBatchProjection(canvasProject), [canvasProject]);
  const hiddenNodes = useMemo(
    () => (folders.hidden.size ? new Set([...resultBatches.hidden, ...folders.hidden]) : resultBatches.hidden),
    [resultBatches.hidden, folders.hidden],
  );
  const displayNodes = useMemo(() => nodes.filter(node => !hiddenNodes.has(node.id)), [nodes, hiddenNodes]);
  const membersByStack = useMemo(() => {
    const byStack = new globalThis.Map<string, CanvasNode[]>();
    for (const member of canvasProject.nodes) {
      if (!member.stackId) continue;
      const members = byStack.get(member.stackId) ?? [];
      members.push(member);
      byStack.set(member.stackId, members);
    }
    return byStack;
  }, [canvasProject.nodes]);
  const projectedEdges = useMemo(
    () => canvasEdgeProjection(canvasProject.edges, nodes, hiddenNodes, folders.cardOf),
    [canvasProject.edges, nodes, hiddenNodes, folders.cardOf],
  );
  const resultPlacementFor = (
    batch: ResultBatch,
    allNodes: CanvasNode[] = nodes,
    visibleNodes: CanvasNode[] = displayNodes,
  ) => {
    const root = allNodes.find(node => node.id === batch.root.id) ?? batch.root;
    const byId = new globalThis.Map(allNodes.map(node => [node.id, node]));
    const ancestorIds = new Set<string>();
    let parentId = root.parentId;
    while (parentId && !ancestorIds.has(parentId)) {
      ancestorIds.add(parentId);
      const parent = byId.get(parentId);
      parentId = parent?.kind === 'group' ? parent.parentId : undefined;
    }
    const parent = root.parentId ? byId.get(root.parentId) : undefined;
    return placeResultBatchCards(
      root,
      batch.members.length - 1,
      visibleNodes
        .filter(node => node.id !== batch.root.id && !ancestorIds.has(node.id))
        .map(node => {
          const footprint = visibleSelectionBounds(node, allNodes, expandedStackIds, membersByStack);
          return {
            x: node.x - 24,
            y: node.y - 28,
            width: Math.max(node.width, footprint.width) + 48,
            height: Math.max(node.height, footprint.height) + 56,
          };
        }),
      parent?.kind === 'group' ? { x: parent.x, y: parent.y, width: parent.width, height: parent.height } : undefined,
    );
  };
  const activeResultBatch = expandedResultBatchId ? resultBatches.roots.get(expandedResultBatchId) : undefined;
  // Panning, zooming and hover re-render the canvas without changing node
  // footprints. Keep the collision search out of those hot paths.
  const expandedStackKey = [...expandedStackIds].sort().join('\0');
  const latestExpandedStackKey = useRef(expandedStackKey);
  latestExpandedStackKey.current = expandedStackKey;
  const latestExpandedResultBatchId = useRef(expandedResultBatchId);
  latestExpandedResultBatchId.current = expandedResultBatchId;
  const activeResultPlacement = useMemo(
    () => (activeResultBatch ? resultPlacementFor(activeResultBatch) : undefined),
    [activeResultBatch, project.nodes, preview, expandedStackKey, referencePicker],
  );
  const activeResultGroupFrames = useMemo(
    () =>
      activeResultBatch && activeResultPlacement
        ? batchGroupFrames(activeResultBatch.root, activeResultPlacement, nodes)
        : [],
    [activeResultBatch, activeResultPlacement, nodes],
  );
  const activeStackGroupFrames = useMemo(
    () => inlineStackGroupFrames(nodes, expandedStackIds),
    [nodes, expandedStackKey],
  );
  const visualGroupFrames = useMemo(
    () => mergeGroupFrames([...activeResultGroupFrames, ...activeStackGroupFrames], nodes),
    [activeResultGroupFrames, activeStackGroupFrames, nodes],
  );
  const nodesById = useMemo(() => new globalThis.Map(nodes.map(n => [n.id, n])), [nodes]);
  const tasksByNode = useMemo(() => latestCanvasTasks(project.tasks), [project.tasks]);
  // What each closed folder card shows: member count, first media covers, and running/failed generations inside.
  const folderSummaries = useMemo(() => {
    const summaries = new globalThis.Map<string, FolderSummary>();
    for (const [id, count] of folders.memberCount)
      if (!folders.hidden.has(id)) summaries.set(id, { count, covers: [], running: 0, failed: 0 });
    for (const node of canvasProject.nodes) {
      const summary = summaries.get(folders.cardOf.get(node.id) ?? '');
      if (!summary) continue;
      const asset = node.assetId ? project.assets[node.assetId] : undefined;
      if (summary.covers.length < 3 && asset?.kind === 'image')
        summary.covers.push(
          asset.url.startsWith('studio-media://asset/') ? canvasImagePreviewURL(asset.id, 512) : asset.url,
        );
      else if (summary.covers.length < 3 && asset?.kind === 'video') summary.covers.push(videoPosterURL(asset.id));
      const status = tasksByNode.get(node.id)?.status;
      if (status === 'queued' || status === 'running') summary.running++;
      else if (status === 'failed') summary.failed++;
    }
    return summaries;
  }, [folders, canvasProject.nodes, project.assets, tasksByNode]);
  const stackActions = useCommittedCallbacks({ onAction: mediaNodeAction, onPin: props.onPin });
  const renderStackMedia = useCallback(
    (stackId: string, member: CanvasNode) => {
      const asset = member.assetId ? project.assets[member.assetId] : undefined;
      return asset?.kind === 'video' ? (
        <VideoPlayer
          key={asset.id}
          asset={asset}
          selected={selection.includes(member.id) || (!expandedStackIds.has(stackId) && selection.includes(stackId))}
          favorite={member.favoriteVideo}
          onPreview={() => stackActions.onAction(member, 'preview')}
          onCapture={frame => stackActions.onAction(member, 'frame-current', frame.time, frame.png)}
        />
      ) : undefined;
    },
    [project.assets, selection, expandedStackKey, stackActions.onAction],
  );
  const stackMediaRenderers = useMemo(
    () =>
      new globalThis.Map(
        project.nodes
          .filter(node => node.kind === 'stack')
          .map(node => [node.id, (member: CanvasNode) => renderStackMedia(node.id, member)]),
      ),
    [project.nodes, renderStackMedia],
  );
  const renderStackTools = useCallback(
    (member: CanvasNode) => (
      <NodeToolbar
        projectId={project.id}
        node={member}
        hasAudio={member.assetId ? project.assets[member.assetId]?.hasAudio : undefined}
        left={0}
        top={0}
        onAction={action => stackActions.onAction(member, action)}
        onPin={props.onPin ? color => stackActions.onPin!(member.id, color) : undefined}
      />
    ),
    [project, Boolean(props.onPin), stackActions.onAction, stackActions.onPin],
  );
  const connectedOutputIndicesByNode = useMemo(() => {
    const byNode = new globalThis.Map<string, Set<number>>();
    for (const edge of project.edges) {
      if (edge.sourceOutputIndex === undefined) continue;
      let indices = byNode.get(edge.source);
      if (!indices) byNode.set(edge.source, (indices = new Set<number>()));
      indices.add(edge.sourceOutputIndex);
    }
    return byNode;
  }, [project.edges]);
  const referenceSelection = referencePicker ? [...new Set(referenceBoxSelection ?? referencePicker.selection)] : [];
  const referenceEligible = new Set(
    referencePickerSelection(nodes, referencePicker?.eligibleIds ?? [], referencePicker?.eligibleIds ?? []),
  );
  const referenceSelectable = new Set([...referenceEligible, ...referenceSelection]);
  const inputSources = new Set(
    inputReferenceTargetId
      ? orderedReferences(project, inputReferenceTargetId).map(r =>
          inputReferenceSourceKey(r.sourceNodeId, r.sourceMemberId, r.sourceOutputIndex),
        )
      : [],
  );
  const inputBatchEligible = new globalThis.Map<string, Set<number>>();
  if (inputReferenceTargetId)
    for (const batch of resultBatches.roots.values()) {
      if (batch.root.id === inputReferenceTargetId) continue;
      const indices = new Set<number>();
      batch.members.forEach((member, index) => {
        if (
          member.assetId &&
          project.assets[member.assetId] &&
          !inputSources.has(inputReferenceSourceKey(batch.root.id, undefined, index))
        )
          indices.add(index);
      });
      inputBatchEligible.set(batch.root.id, indices);
    }
  const inputReferenceEligible = new Set(
    inputReferenceTargetId
      ? nodes.flatMap(node => {
          if (node.id === inputReferenceTargetId) return [];
          if (hiddenNodes.has(node.id)) return [];
          const stack = node.stackId ? nodesById.get(node.stackId) : undefined;
          const fixed = stack?.kind === 'stack' && node.assetId && project.assets[node.assetId];
          if (node.stackId && !fixed) return [];
          const source = fixed ? stack : node;
          const kind = fixed ? node.kind : effectiveMediaNode(project, node).kind;
          const batch = resultBatches.roots.get(source?.id ?? '');
          if (
            !source ||
            ['group', 'playlist', 'stack'].includes(kind) ||
            (inputReferenceSlot !== undefined && kind !== 'image') ||
            (batch
              ? !inputBatchEligible.get(source.id)?.has(batch.primaryIndex)
              : inputSources.has(inputReferenceSourceKey(source.id, fixed ? node.id : undefined)))
          )
            return [];
          return [node.id];
        })
      : [],
  );
  const inputReferenceSelected = (pick: InputReferencePick) =>
    inputReferenceSelection.some(item => inputReferencePickKey(item) === inputReferencePickKey(pick));
  const selected = nodes.filter(n => !n.stackId && selection.includes(n.id));
  // Generated galleries are media browsers. Keep manual stacks' existing
  // selection/editor behavior; it is part of their edit workflow.
  const active =
    selected.length === 1 &&
    selected[0].id !== expandedResultBatchId &&
    !(selected[0].stackOrigin === 'generated-batch' && expandedStackIds.has(selected[0].id))
      ? selected[0]
      : undefined;
  // A candidate click edits that candidate while the stack remains the visual
  // anchor. Do not require collapsing the comparison or changing its primary.
  const selectedMember =
    selection.length === 1 ? project.nodes.find(node => node.id === selection[0] && node.stackId) : undefined;
  const selectedMemberSlot = selectedMember
    ? project.nodes.find(node => node.id === selectedMember.stackId && node.kind === 'stack')
    : undefined;
  const composerActive = active ?? selectedMemberSlot;
  const localPoint = (e: { clientX: number; clientY: number }): Point => {
    const r = ref.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const updateViewport = (next: Viewport) => {
    viewportInput.schedule(next);
  };
  const folderDropCard = useRef<HTMLElement>(undefined);
  const markFolderDrop = (card: HTMLElement | undefined) => {
    if (folderDropCard.current === card) return;
    folderDropCard.current?.removeAttribute('data-folder-drop');
    card?.setAttribute('data-folder-drop', '');
    // The dragged cards sit over the folder; the canvas fades them so the target shows through.
    ref.current?.toggleAttribute('data-folder-drop-active', Boolean(card));
    folderDropCard.current = card;
  };
  const cancelGesture = () => {
    markFolderDrop(undefined);
    viewportInput.flush();
    previewFrame.cancel();
    const active = gesture.current;
    gesture.current = null;
    if (active?.type === 'box') {
      stopMarquee(active);
      if (active.projectId === latestProject.current.id) setSelection(active.original);
    }
    const owner = active?.captureOwner ?? ref.current;
    if (active && owner?.hasPointerCapture(active.pointerId)) owner.releasePointerCapture(active.pointerId);
    // Pointer cancellation/blur must not roll back the preview of an already dispatched write.
    if (!pendingCommit.current) setPreview({});
    setBox(undefined);
    setWire(undefined);
    setReferenceBoxSelection(undefined);
  };
  useLayoutEffect(
    () => () => {
      const active = gesture.current;
      if (active?.type !== 'box') return;
      gesture.current = null;
      stopMarquee(active);
      if (active.captureOwner?.hasPointerCapture(active.pointerId))
        active.captureOwner.releasePointerCapture(active.pointerId);
      boxPreview.clear();
    },
    [boxPreview, project.id],
  );

  const marqueeScene = useRef({ displayNodes, expandedStackIds });
  marqueeScene.current = { displayNodes, expandedStackIds };
  const paintBox = (g: Marquee, elapsed: number, final = false) => {
    const el = ref.current!;
    const surface = el.getBoundingClientRect();
    const rail = el.querySelector('.left-toolbar')?.getBoundingClientRect();
    const current = latestViewport.current;
    const { box, point, start, camera } = marqueeFrame(g, current, surface, rail?.right ?? surface.left, elapsed);
    const scene = marqueeScene.current;
    const ids = selectionFromScreenBox(scene.displayNodes, start, point, camera, g.additive, scene.expandedStackIds);
    if (camera !== current) {
      viewportInput.schedule(camera);
      viewportInput.flush();
    }
    if (selectionKey(ids) !== selectionKey(latestSelection.current)) setSelection(ids);
    if (!final) boxPreview.paint(box);
  };

  function panMarquee(time: number) {
    const g = gesture.current;
    if (g?.type !== 'box' || !g.moved) return;
    if (
      g.projectId !== latestProject.current.id ||
      !ref.current?.hasPointerCapture(g.pointerId) ||
      latestPicker.current ||
      latestSuspended.current
    ) {
      cancelGesture();
      return;
    }
    const elapsed = time - (g.time ?? time);
    g.time = time;
    // Publish selection, camera and the imperative overlay in the same paint.
    flushSync(() => paintBox(g, elapsed));
    if (gesture.current === g) g.frame = requestAnimationFrame(panMarquee);
  }

  /** Focus loss (an Agent opening the editor or a browser window) or a lost capture is not the user
   * abandoning a drag: a moved node or resize lands at the last pointer sample, as if released there.
   * Escape, pointercancel (the system took the pointer), a project switch or a picker still cancel. */
  const interruptGesture = () => {
    const g = gesture.current,
      last = lastPointerEvent.current;
    if (g && (g.type === 'move' || g.type === 'resize') && g.moved && last?.pointerId === g.pointerId) void end(last);
    else cancelGesture();
  };
  const cancelInputReference = () => {
    if (pendingCommit.current) return;
    cancelGesture();
    latestInputReference.current = undefined;
    setInputReferenceTargetId(undefined);
    setInputReferenceSelection([]);
  };
  const beginInputConnect = (node: CanvasNode) => {
    if (latestPicker.current || gesture.current) return;
    setMenu(undefined);
    setSelection([node.id]);
    setInputReferenceSlot(undefined);
    setInputReferenceSelection([]);
    latestInputReference.current = node.id;
    setInputReferenceTargetId(node.id);
  };
  const pickInputReference = async (sourceId: string, outputIndex?: number) => {
    const batch = resultBatches.roots.get(sourceId);
    const sourceOutputIndex = outputIndex ?? batch?.primaryIndex;
    const pick: InputReferencePick = {
      nodeId: sourceId,
      ...(sourceOutputIndex !== undefined ? { sourceOutputIndex } : {}),
    };
    const eligible =
      sourceOutputIndex !== undefined
        ? inputBatchEligible.get(sourceId)?.has(sourceOutputIndex)
        : inputReferenceEligible.has(sourceId);
    if (latestInputSlot.current === undefined) {
      if (pendingCommit.current || !eligible) return;
      setInputReferenceSelection(items =>
        items.some(item => inputReferencePickKey(item) === inputReferencePickKey(pick))
          ? items.filter(item => inputReferencePickKey(item) !== inputReferencePickKey(pick))
          : [...items, pick],
      );
      return;
    }
    if (eligible) await commitInputReferences([pick]);
  };
  const commitInputReferences = async (picks: InputReferencePick[]) => {
    const targetId = latestInputReference.current;
    const current = latestProject.current;
    const sources = picks.map(pick => current.nodes.find(node => node.id === pick.nodeId));
    const choices = sources.map((source, index) => {
      if (!source) return undefined;
      const outputIndex = picks[index].sourceOutputIndex;
      const batch = resultBatchForRoot(current, source.id);
      if (outputIndex !== undefined) {
        const member = batch?.members[outputIndex];
        return member?.assetId && current.assets[member.assetId]
          ? { sourceId: source.id, sourceOutputIndex: outputIndex, kind: member.kind }
          : undefined;
      }
      if (batch) return undefined;
      if (!source.stackId) return { sourceId: source.id, kind: effectiveMediaNode(current, source).kind };
      const stack = current.nodes.find(node => node.id === source.stackId && node.kind === 'stack');
      return stack && source.assetId && current.assets[source.assetId]
        ? { sourceId: stack.id, sourceMemberId: source.id, kind: source.kind }
        : undefined;
    });
    const connected = targetId ? orderedReferences(current, targetId) : [];
    if (
      !targetId ||
      pendingCommit.current ||
      !picks.length ||
      choices.some(
        choice =>
          !choice ||
          choice.sourceId === targetId ||
          ['group', 'playlist', 'stack'].includes(choice.kind) ||
          (latestInputSlot.current !== undefined && choice.kind !== 'image') ||
          connected.some(
            reference =>
              reference.sourceNodeId === choice.sourceId &&
              reference.sourceMemberId === choice.sourceMemberId &&
              reference.sourceOutputIndex === choice.sourceOutputIndex,
          ),
      ) ||
      new Set(picks.map(inputReferencePickKey)).size !== picks.length ||
      !current.nodes.some(node => node.id === targetId) ||
      (latestInputSlot.current !== undefined && choices.length !== 1)
    )
      return;
    pendingCommit.current = true;
    setInputReferenceSaving(true);
    try {
      const target = current.nodes.find(node => node.id === targetId)!;
      const saved = target.edit
        ? (await addEditMedia(
            target,
            picks.map(pick => editMediaNodeId(pick.nodeId, pick.sourceOutputIndex)),
          ),
          true)
        : await dispatch(
            target.kind === 'video' && videoFrameCount(target.config?.mode)
              ? videoInputCommand(current, targetId, {
                  type: 'add',
                  sourceId: choices[0]!.sourceId,
                  sourceMemberId: choices[0]!.sourceMemberId,
                  sourceOutputIndex: choices[0]!.sourceOutputIndex,
                  slot: latestInputSlot.current,
                })
              : {
                  type: 'batch',
                  commands: choices.map(choice => ({
                    type: 'connect' as const,
                    edge: {
                      id: uid(),
                      source: choice!.sourceId,
                      ...(choice!.sourceMemberId ? { sourceMemberId: choice!.sourceMemberId } : {}),
                      ...(choice!.sourceOutputIndex !== undefined
                        ? { sourceOutputIndex: choice!.sourceOutputIndex }
                        : {}),
                      target: targetId,
                      role: 'reference' as const,
                    },
                  })),
                },
            { projectId: current.id, revision: current.revision },
          );
      if (
        saved &&
        ref.current &&
        latestProject.current.id === current.id &&
        latestInputReference.current === targetId
      ) {
        latestInputReference.current = undefined;
        setInputReferenceTargetId(undefined);
        setInputReferenceSelection([]);
        if (latestInputSlot.current !== undefined) setSelection([]);
      }
    } catch (error) {
      notify(String(error).replace(/^Error: /, ''));
    } finally {
      pendingCommit.current = false;
      setInputReferenceSaving(false);
    }
  };
  const changeReferences = (ids: string[], epoch = pickerScope.current.epoch) => {
    const picker = latestPicker.current;
    if (!picker || picker.pending || epoch !== pickerScope.current.epoch) return;
    const eligible = new Set(
      referencePickerSelection(latestProject.current.nodes, picker.eligibleIds, picker.eligibleIds),
    );
    const next = [...new Set(ids)].filter(id => picker.selection.includes(id) || eligible.has(id));
    if (JSON.stringify(next) !== JSON.stringify(picker.selection)) picker.onSelection(next);
  };
  const toggleReference = (id: string, epoch = pickerScope.current.epoch) => {
    const picker = latestPicker.current;
    if (
      !picker ||
      picker.pending ||
      (!picker.selection.includes(id) &&
        !referencePickerSelection(latestProject.current.nodes, picker.eligibleIds, [id]).length)
    )
      return;
    const ids = [...new Set(picker.selection)];
    changeReferences(ids.includes(id) ? ids.filter(item => item !== id) : [...ids, id], epoch);
  };
  const confirmReferences = () => {
    const picker = latestPicker.current;
    if (picker && !picker.pending && !gesture.current) picker.onConfirm();
  };
  const cancelReferences = () => {
    const picker = latestPicker.current;
    if (!picker || picker.pending) return;
    cancelGesture();
    picker.onCancel();
  };
  const duplicateSelection = async (ids: string[]): Promise<boolean> => {
    if (latestPicker.current || duplicatingNodesRef.current) return false;
    const request = insertion.begin(false);
    if (!request) return false;
    duplicatingNodesRef.current = true;
    setDuplicatingNodes(true);
    const projectId = latestProject.current.id,
      epoch = pickerScope.current.epoch;
    try {
      if (!(await flushProjectDrafts(projectId))) {
        notify(menuCopy.duplicateUnsaved);
        return false;
      }
      const current = await window.studio.loadProject();
      if (
        latestPicker.current ||
        pickerScope.current.epoch !== epoch ||
        latestProject.current.id !== projectId ||
        current.id !== projectId
      )
        return false;
      const selected = expandGroupSelection(current.nodes, ids);
      const source = selected.length === 1 ? current.nodes.find(node => node.id === selected[0]) : undefined;
      const hidden = source ? resultBatchProjection(current).hidden : new Set<string>();
      const occupied = source
        ? [
            ...canvasFitBounds(
              current.nodes.filter(node => !hidden.has(node.id)),
              expandedStackIds,
            ),
            ...(activeResultPlacement?.cards ?? []),
          ]
        : [];
      const result = duplicateNodes(
        current,
        selected,
        source ? duplicateOffsetNearSource(source, occupied) : undefined,
        { preserveInputs: true },
      );
      const batch = source && resultBatchForRoot(current, source.id);
      if (batch && result.command.type === 'batch') {
        const copy = result.command.commands.find(
          command => command.type === 'create_node' && command.node.id === result.nodeIds[0],
        );
        if (copy?.type === 'create_node') {
          copy.node.assetId = batch.primary.assetId;
          delete copy.node.batchPrimaryIndex;
        }
      }
      if (
        result.command.type === 'batch' &&
        request.intent &&
        ids.every(id => current.nodes.find(n => n.id === id)?.parentId === props.openFolderId)
      )
        result.command.insert = request.intent;
      const saved = await dispatch(result.command, {
        projectId,
        revision: current.revision,
      });
      const accepted = Boolean(
        saved && !latestPicker.current && pickerScope.current.epoch === epoch && latestProject.current.id === projectId,
      );
      if (accepted && saved && request.valid()) {
        setSelection(result.nodeIds);
        request.reveal(saved.nodes.filter(n => result.nodeIds.includes(n.id)));
      }
      return accepted;
    } catch (error) {
      notify(String(error).replace(/^Error: /, ''));
      return false;
    } finally {
      duplicatingNodesRef.current = false;
      setDuplicatingNodes(false);
    }
  };
  const groupSelection = async (targetGroupId?: string) => {
    if (latestPicker.current || pendingCommit.current || gesture.current) return;
    const epoch = pickerScope.current.epoch;
    setGrouping(true);
    try {
      await commitCanvasGrouping(
        pendingCommit,
        () =>
          ref.current && !latestPicker.current && pickerScope.current.epoch === epoch
            ? {
                project: latestProject.current,
                selection: latestSelection.current,
              }
            : undefined,
        dispatch,
        setSelection,
        targetGroupId,
      );
    } catch (error) {
      notify(String(error).replace(/^Error: /, ''));
    } finally {
      if (ref.current) setGrouping(false);
    }
  };
  /** Folder actions share the pointer-commit lock and report a refused command (locked, not a member) as a notice. */
  const folderCommand = async (build: (project: Project) => { command: Command; select?: string[] }) => {
    if (latestPicker.current || pendingCommit.current || gesture.current) return;
    pendingCommit.current = true;
    setGrouping(true);
    try {
      const project = latestProject.current;
      const plan = build(project);
      const result = await dispatch(plan.command, { projectId: project.id, revision: project.revision });
      if (result && plan.select) setSelection(plan.select);
    } catch (error) {
      notify(String(error).replace(/^Error: /, ''));
    } finally {
      pendingCommit.current = false;
      if (ref.current) setGrouping(false);
    }
  };
  const collectIntoFolder = () =>
    void folderCommand(project => {
      const plan = createCollectIntoFolderCommand(project, latestSelection.current);
      return { command: plan.command, select: [plan.folderId] };
    });
  const unfoldFolder = (id: string) =>
    void folderCommand(project => ({ command: createFoldCommand(project, id, false), select: [id] }));
  const removeFromFolder = () =>
    void folderCommand(project => ({
      command: createRemoveFromFolderCommand(project, latestSelection.current, latestViewFolder.current!.id),
      select: [],
    }));
  const changeStack = async (stackId?: string, shotSourceId?: string) => {
    if (latestPicker.current || pendingCommit.current || gesture.current) return;
    const initial = latestProject.current;
    const startingViewport = latestViewport.current;
    const ids = [...latestSelection.current];
    const epoch = templateScope.current.epoch;
    const current = () =>
      ref.current &&
      !latestPicker.current &&
      latestProject.current.id === initial.id &&
      templateScope.current.epoch === epoch;
    pendingCommit.current = true;
    setGrouping(true);
    try {
      if (!(await flushProjectDrafts(initial.id))) throw new Error(menuCopy.stackUnsaved);
      if (!current()) return;
      const fresh = await window.studio.loadProject();
      if (!current() || fresh.id !== initial.id) return;
      const created = stackId
        ? undefined
        : shotSourceId
          ? createShotStack(fresh, shotSourceId)
          : createStackCommand(fresh, ids);
      const plan = created ?? createUnstackCommand(fresh, stackId!);
      const saved = await dispatch(plan.command, {
        projectId: fresh.id,
        revision: fresh.revision,
        ...(stackId ? { unstackId: stackId } : {}),
      });
      if (saved && current() && saved.id === fresh.id) {
        setMenu(undefined);
        setSelection([]);
        if (
          shotSourceId &&
          created &&
          latestViewport.current.x === startingViewport.x &&
          latestViewport.current.y === startingViewport.y &&
          latestViewport.current.zoom === startingViewport.zoom
        ) {
          const stack = saved.nodes.find(node => node.id === created.stackId);
          if (stack)
            fitVisible(
              [
                {
                  x: stack.x,
                  y: stack.y,
                  ...visibleSelectionBounds(stack, saved.nodes, created.stackId),
                },
              ],
              100,
              startingViewport.zoom,
            );
        }
      }
    } catch (error) {
      notify(String(error).replace(/^Error: /, ''));
    } finally {
      pendingCommit.current = false;
      if (ref.current) setGrouping(false);
    }
  };
  const ungroupSelection = async () => {
    if (latestPicker.current || pendingCommit.current || gesture.current) return;
    const epoch = pickerScope.current.epoch;
    setUngrouping(true);
    try {
      await commitCanvasUngrouping(
        pendingCommit,
        () =>
          ref.current && !latestPicker.current && pickerScope.current.epoch === epoch
            ? {
                project: latestProject.current,
                selection: latestSelection.current,
                epoch: templateScope.current.epoch,
              }
            : undefined,
        {
          flush: flushProjectDrafts,
          loadProject: () => window.studio.loadProject(),
          hasDrafts: hasProjectDrafts,
          dispatch,
          select: setSelection,
        },
      );
    } catch (error) {
      if (ref.current) notify(String(error).replace(/^Error: /, ''));
    } finally {
      if (ref.current) setUngrouping(false);
    }
  };
  const createTemplate = async () => {
    if (latestPicker.current || pendingCommit.current || gesture.current) return;
    const epoch = pickerScope.current.epoch;
    const projectId = latestProject.current.id;
    setCapturingTemplate(true);
    try {
      const captured = await captureCanvasTemplate(
        pendingCommit,
        () =>
          ref.current && !latestPicker.current && pickerScope.current.epoch === epoch
            ? {
                project: latestProject.current,
                selection: latestSelection.current,
                epoch: templateScope.current.epoch,
              }
            : undefined,
        {
          flush: flushProjectDrafts,
          loadProject: () => window.studio.loadProject(),
          hasDrafts: hasProjectDrafts,
          create: props.onCreateTemplate,
          templateName: number => desktopMessage(locale, 'catalog.defaultTemplateName', { number }),
        },
      );
      if (!captured && ref.current && latestProject.current.id === projectId)
        notify(desktopMessage(locale, 'catalog.templateSelectionChanged'));
    } catch (error) {
      if (ref.current && latestProject.current.id === projectId) notify(String(error).replace(/^Error: /, ''));
    } finally {
      if (ref.current) setCapturingTemplate(false);
    }
  };
  const fitVisible = useCallback(
    (bounds: readonly Bounds[], padding = 100, maxZoom?: number) => {
      const canvas = ref.current;
      const canvasRect = canvas?.getBoundingClientRect();
      const width = canvasRect?.width ?? size.width;
      const height = canvasRect?.height ?? size.height;
      // The workbench keeps this canvas mounted but hidden at zero size.
      if (latestSuspended.current || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0)
        return;
      const drawer = canvas?.closest('.workspace')?.querySelector('.drawer');
      const drawerRight = Math.max(
        0,
        Math.min(width - 1, (drawer?.getBoundingClientRect().right ?? 0) - (canvasRect?.left ?? 0)),
      );
      const fitted = fitViewport(bounds, { width: width - drawerRight, height }, padding, maxZoom);
      onViewport({ ...fitted, x: fitted.x + drawerRight });
    },
    [onViewport, size],
  );
  const previousCanvasSize = useRef(size);
  const agentViewHandler = useRef<CanvasViewHandler>(async () => {
    throw new Error('画布尚未就绪');
  });
  const agentViewBusy = useRef(false);
  const [videoComparisonDialog, setVideoComparisonDialog] = useState(false);
  const [videoComparison, setVideoComparison] = useState<OpenVideoComparison>();
  const videoComparisonHandle = useRef<VideoComparisonHandle>(null);
  useEffect(() => {
    setVideoComparisonDialog(false);
    setVideoComparison(undefined);
  }, [project.id]);
  agentViewHandler.current = async (projectId, input, signal) => {
    const request = parseCanvasView(input);
    const assertCurrent = () => {
      signal.throwIfAborted();
      if (!ref.current?.isConnected || latestProject.current.id !== projectId) throw new Error('画布已关闭或切换项目');
    };
    assertCurrent();
    const state = (): CanvasViewState => ({
      projectId,
      selectedNodeIds: [...latestSelection.current],
      ...(window.studio.canvasInsertion && props.displayed !== false && !suspended
        ? { insertionArea: insertion.snapshot() }
        : {}),
      ...(props.viewingNodeId ? { viewingNodeId: props.viewingNodeId } : {}),
      ...(props.highlightedNodeId ? { locatedNodeId: props.highlightedNodeId } : {}),
      viewport: { ...latestViewport.current },
      openFolder: latestViewFolder.current
        ? { nodeId: latestViewFolder.current.id, title: latestViewFolder.current.title }
        : null,
      minimap: showMinimap,
      minimapVisible: props.displayed !== false && showMinimap && nodes.length > 0,
      edges: showEdges,
      snap,
      panel: drawer,
      agentOpen: props.agentOpen,
      ...(videoComparisonHandle.current ? { comparison: videoComparisonHandle.current.read() } : {}),
    });
    if (request.action === 'get_state') return state();
    if (props.displayed === false && props.onShowBoundProject) {
      const assertRevealable = () => {
        assertCurrent();
        // Home is navigation, not a busy editor. Every other interaction guard
        // remains in force both before and after the asynchronous draft flush.
        if (
          latestEditorSuspended.current ||
          latestPicker.current ||
          latestInputReference.current ||
          gesture.current ||
          pendingCommit.current ||
          document.querySelector('[role="dialog"]')
        )
          throw new Error('画布正在交互或编辑器忙碌，请结束当前操作后重试');
      };
      assertRevealable();
      if (!(await flushProjectDrafts(projectId))) throw new Error('画布有未保存或冲突的草稿，请先处理');
      assertRevealable();
      if (!props.onShowBoundProject?.(projectId, signal)) throw new Error('画布已切换或窗口忙碌，请处理当前编辑后重试');
      assertCurrent();
      if (latestSuspended.current) throw new Error('画布当前不可见或正在交互');
      // Use the committed render after the host reveals the workspace, so view
      // geometry, panel state and all original operation checks stay current.
      return agentViewHandler.current(projectId, request, signal);
    }
    if (request.action === 'video_compare') {
      const comparison = request.comparison!;
      if (comparison.command === 'open') {
        const { command: _command, comparisonId, ...config } = comparison;
        validateComparisonAssets(config, latestProject.current.assets);
        if (videoComparison) {
          if (
            videoComparison.comparisonId !== comparisonId ||
            JSON.stringify(videoComparison.config) !== JSON.stringify(config)
          )
            throw Error('已有另一项同步比较，请先关闭并确认当前比较标识');
          return state();
        }
        const check = () => {
          assertCurrent();
          if (
            latestSuspended.current ||
            latestPicker.current ||
            latestInputReference.current ||
            gesture.current ||
            pendingCommit.current ||
            document.querySelector('[role="dialog"]')
          )
            throw Error('窗口忙碌或有其他编辑器，请先处理');
        };
        check();
        if (!(await flushProjectDrafts(projectId))) throw Error('请先处理未保存的编辑');
        check();
        flushSync(() => {
          setVideoComparison({ comparisonId, config });
          setVideoComparisonDialog(true);
        });
        assertCurrent();
        if (!videoComparisonHandle.current) throw Error('同步比较尚未打开');
        return state();
      }
      const handle = videoComparisonHandle.current;
      if (!handle || handle.read().comparisonId !== comparison.comparisonId)
        throw Error('同步比较已关闭或切换，请读取当前比较标识');
      if (comparison.command === 'close') {
        const closed = await handle.control(comparison, signal);
        assertCurrent();
        flushSync(() => {
          setVideoComparison(undefined);
          setVideoComparisonDialog(false);
        });
        return { ...state(), comparison: closed };
      }
      const actual = await handle.control(comparison, signal);
      assertCurrent();
      return { ...state(), comparison: actual };
    }
    if (
      latestSuspended.current ||
      latestPicker.current ||
      latestInputReference.current ||
      gesture.current ||
      pendingCommit.current
    )
      throw new Error('画布正在交互，请结束当前操作后重试');
    if (!(await flushProjectDrafts(projectId))) throw new Error('画布有未保存或冲突的草稿，请先处理');
    assertCurrent();
    if (
      latestSuspended.current ||
      latestPicker.current ||
      latestInputReference.current ||
      gesture.current ||
      pendingCommit.current
    )
      throw new Error('画布正在交互，请结束当前操作后重试');
    if (request.action === 'locate') {
      if (
        latestProject.current.nodes.some(node => node.id === request.nodeIds![0]) &&
        !withoutWorkFiles(latestProject.current).nodes.some(node => node.id === request.nodeIds![0])
      )
        throw new Error('工作文件不属于画布内容，请读取文件内容而非定位画布节点');
      if (!props.onLocate || !(await props.onLocate(request.nodeIds![0], undefined, signal)))
        throw new Error('节点未定位，请检查当前画布和未保存输入');
      await nextFrame();
      await nextFrame();
      assertCurrent();
      const id = request.nodeIds![0];
      // React may commit the locator after viewport persistence or stack reveal.
      // A fixed number of frames is not an acknowledgement of that commit.
      const deadline = performance.now() + 2000;
      while (!ref.current?.querySelector(`[data-highlight-node-id="${id}"]`) && performance.now() < deadline) {
        await nextFrame();
        assertCurrent();
      }
      if (!ref.current?.querySelector(`[data-highlight-node-id="${id}"]`))
        throw new Error('定位标记尚未显示，请读取当前视图后重试');
      return { ...(await agentViewHandler.current(projectId, { action: 'get_state' }, signal)), locatedNodeId: id };
    }
    const visibleProject = withoutWorkFiles(latestProject.current);
    // Focusing or selecting nodes inside a folder opens that folder first, like locate.
    if (request.action === 'focus' || request.action === 'select') {
      const holders = new Set((request.nodeIds ?? []).map(id => folderPath(visibleProject, id).at(-1)?.id));
      if (holders.size > 1) throw new Error('目标节点分属不同文件夹，请分别定位');
      const [holder] = holders;
      if (holder !== latestViewFolder.current?.id)
        flushSync(() => {
          setSelection([]);
          setOpenFolderId(holder);
        });
    }
    if (request.action === 'open_folder') {
      const id = request.nodeIds?.[0];
      if (id !== undefined && !isFolder(visibleProject.nodes.find(node => node.id === id)))
        throw new Error('目标不是文件夹，请读取画布后重试');
      flushSync(() => enterFolder(id));
    }
    const currentHidden = new Set([
      ...resultBatchProjection(visibleProject).hidden,
      ...folderProjection(visibleProject.nodes, latestViewFolder.current?.id).hidden,
    ]);
    const currentDisplayNodes = visibleProject.nodes.filter(node => !currentHidden.has(node.id)).map(folderFootprint);
    const targetNodes =
      request.action === 'open_folder'
        ? []
        : (request.nodeIds ?? []).map(id => {
            const node = currentDisplayNodes.find(node => node.id === id);
            if (!node || (node.stackId && !expandedStackIds.has(node.stackId)))
              throw new Error('目标节点不存在或当前已折叠，请先展开后重试');
            return node;
          });
    if (request.action === 'open_folder') {
      // enterFolder fitted the opened view.
    } else if (request.action === 'open_panel') {
      const ok = await onDrawer(request.panel!, signal);
      assertCurrent();
      if (ok === false) throw new Error('画布侧栏未打开，请处理未保存草稿后重试');
    } else if (request.action === 'select') {
      flushSync(() => setSelection(request.nodeIds!));
    } else if (request.action === 'set_options') {
      flushSync(() => {
        if (request.minimap !== undefined) setShowMinimap(request.minimap);
        if (request.edges !== undefined) setShowEdges(request.edges);
        if (request.snap !== undefined) setSnap(request.snap);
        if (request.agentOpen !== undefined && request.agentOpen !== props.agentOpen) props.onAgent();
      });
    } else {
      const canvasRect = ref.current!.getBoundingClientRect();
      if (canvasRect.width <= 0 || canvasRect.height <= 0) throw new Error('画布当前不可见');
      const drawerRect = ref.current!.closest('.workspace')?.querySelector('.drawer')?.getBoundingClientRect();
      const left = Math.max(
        0,
        Math.min(canvasRect.width - 1, (drawerRect?.right ?? canvasRect.left) - canvasRect.left),
      );
      const next =
        request.action === 'set_zoom'
          ? zoomAtPoint(
              latestViewport.current,
              { x: (canvasRect.width + left) / 2, y: canvasRect.height / 2 },
              request.zoom!,
            )
          : (() => {
              const bounds =
                request.action === 'focus' ? targetNodes : canvasFitBounds(currentDisplayNodes, expandedStackIds);
              if (!bounds.length) throw new Error('画布没有可定位的节点');
              const fitted = fitViewport(bounds, { width: canvasRect.width - left, height: canvasRect.height }, 100, 2);
              return { ...fitted, x: fitted.x + left };
            })();
      assertCurrent();
      const saved = await dispatch({ type: 'set_viewport', viewport: next }, { projectId });
      assertCurrent();
      if (!saved) throw new Error('画布视口保存失败');
      flushSync(() => {
        onViewport(next);
        if (request.action === 'focus') setSelection(request.nodeIds!);
      });
    }
    // Read from the handler installed by the committed React render, not the
    // closure that described state before the operation.
    await nextFrame();
    assertCurrent();
    const actual = await agentViewHandler.current(projectId, { action: 'get_state' }, signal);
    if (
      (request.action === 'open_panel' && actual.panel !== request.panel) ||
      (request.action === 'set_zoom' && actual.viewport.zoom !== request.zoom) ||
      (request.action === 'open_folder' && actual.openFolder?.nodeId !== request.nodeIds?.[0]) ||
      ((request.action === 'select' || request.action === 'focus') &&
        JSON.stringify(actual.selectedNodeIds) !== JSON.stringify(request.nodeIds)) ||
      (request.action === 'set_options' &&
        (['minimap', 'edges', 'snap', 'agentOpen'] as const).some(
          key => request[key] !== undefined && actual[key] !== request[key],
        ))
    )
      throw new Error('画布视图未达到请求状态，请读取当前状态后重试');
    return actual;
  };
  useEffect(() => {
    const active = new globalThis.Map<string, AbortController>();
    const remove = window.studio.onCanvasView?.(
      async (projectId, request, id) => {
        const controller = new AbortController();
        active.set(id, controller);
        let ownsBusy = false;
        try {
          if (request.action !== 'get_state') {
            if (agentViewBusy.current) throw new Error('画布正在执行另一项视图操作，请读取状态后重试');
            agentViewBusy.current = true;
            ownsBusy = true;
          }
          return await agentViewHandler.current(projectId, request, controller.signal);
        } finally {
          active.delete(id);
          if (ownsBusy) agentViewBusy.current = false;
        }
      },
      id => active.get(id)?.abort(),
      project.id,
    );
    return () => {
      remove?.();
      for (const controller of active.values()) controller.abort();
      active.clear();
    };
  }, [project.id]);
  useEffect(() => {
    if (drawer) setMenu(current => (current?.toolbar ? undefined : current));
  }, [drawer]);
  const previousDrawer = useRef(drawer);
  useLayoutEffect(() => {
    const before = previousCanvasSize.current;
    previousCanvasSize.current = size;
    const openingDrawer = Boolean(drawer && previousDrawer.current !== drawer);
    previousDrawer.current = drawer;
    const selectedId = selection.length === 1 ? selection[0] : undefined;
    const member = selectedId ? project.nodes.find(node => node.id === selectedId) : undefined;
    const target = member?.stackId ? project.nodes.find(node => node.id === member.stackId) : member;
    if (!target) return;
    const visible = visibleSelectionBounds(target, project.nodes, expandedStackIds, membersByStack);
    const bounds = {
      x: target.x,
      y: target.y,
      width: Math.max(target.width, visible.width),
      height: Math.max(target.height, visible.height),
    };
    const current = latestViewport.current;
    const canvasRect = openingDrawer ? ref.current?.getBoundingClientRect() : undefined;
    const drawerRect = openingDrawer
      ? ref.current
          ?.closest('.workspace')
          ?.querySelector('.drawer:not(.history-panel-backdrop)')
          ?.getBoundingClientRect()
      : undefined;
    const editorRect = openingDrawer
      ? ref.current?.querySelector('.node-composer:not([data-large-editor])')?.getBoundingClientRect()
      : undefined;
    const covered = Boolean(
      !suspended &&
      canvasRect &&
      drawerRect &&
      selectedBoundsCoveredByOverlay(bounds, current, {
        left: drawerRect.left - canvasRect.left,
        top: drawerRect.top - canvasRect.top,
        right: drawerRect.right - canvasRect.left,
        bottom: drawerRect.bottom - canvasRect.top,
      }),
    );
    const editorCovered = Boolean(!suspended && editorRect && drawerRect && screenRectsOverlap(editorRect, drawerRect));
    if (selectedBoundsClippedAfterShrink(bounds, current, before, size) || covered || editorCovered)
      fitVisible([bounds], 100, current.zoom);
  }, [size, selection, project.nodes, expandedStackIds, fitVisible, drawer, suspended]);
  const layoutProject = (initial: Project, layer?: { parentId?: string }) =>
    layoutFootprints(
      layer ? initial : withoutWorkFiles(initial),
      node =>
        window.studio.measureCanvasHtmlCard({
          projectId: initial.id,
          revision: initial.revision,
          nodeId: node.id,
        }),
      webpageHeights,
      layer,
    );
  const fitLayoutNodes = (saved: Project, layout: Project, hidden: Set<string>) => {
    const heights = new globalThis.Map(layout.nodes.filter(n => n.html).map(n => [n.id, n.height]));
    return withoutWorkFiles(saved)
      .nodes.filter(n => !hidden.has(n.id))
      .map(n => (heights.has(n.id) ? { ...n, height: heights.get(n.id)! } : folderFootprint(n)));
  };
  const arrangeCanvas = async () => {
    if (pendingCommit.current || gesture.current || pickingReference || suspended) return;
    // Inside a folder, arranging means its own contents, packed from the folder's corner (the card does not move).
    if (latestViewFolder.current) return arrangeFolder(latestViewFolder.current.id);
    pendingCommit.current = true;
    setArranging(true);
    const initial = latestProject.current;
    try {
      const canvasRect = ref.current?.getBoundingClientRect();
      const aspectRatio = canvasRect && canvasRect.height > 0 ? canvasRect.width / canvasRect.height : 1.6;
      const layout = await layoutProject(initial);
      const plan = await calculateAutoLayout(layout, expandedStackIds, expandedResultBatchId, aspectRatio);
      if (
        !ref.current ||
        latestProject.current.id !== initial.id ||
        latestSuspended.current ||
        latestPicker.current ||
        latestInputReference.current
      )
        return;
      if (
        latestExpandedStackKey.current !== expandedStackKey ||
        latestExpandedResultBatchId.current !== expandedResultBatchId
      ) {
        notify({ id: 'canvasUi.arrangeStackChanged' });
        return;
      }
      if (latestProject.current.revision !== initial.revision) {
        notify({ id: 'canvasUi.arrangeCanvasChanged' });
        return;
      }
      if (!plan.moved && !plan.command.commands?.length) {
        notify({ id: plan.skipped ? 'canvasUi.arrangeLocked' : 'canvasUi.arrangeUnchanged' });
        return;
      }
      const saved = await dispatch(plan.command, { projectId: initial.id, revision: initial.revision });
      if (!saved || !ref.current || latestProject.current.id !== initial.id) return;
      setSelection([]);
      const savedBatches = resultBatchProjection(saved);
      const savedFolders = folderProjection(withoutWorkFiles(saved).nodes);
      const visibleNodes = fitLayoutNodes(saved, layout, new Set([...savedBatches.hidden, ...savedFolders.hidden]));
      const expandedBatch = expandedResultBatchId ? savedBatches.roots.get(expandedResultBatchId) : undefined;
      const placement = expandedBatch ? resultPlacementFor(expandedBatch, saved.nodes, visibleNodes) : undefined;
      fitVisible([...canvasFitBounds(visibleNodes, expandedStackIds, true), ...(placement ? [placement.bounds] : [])]);
      notify({
        id: 'canvasUi.arrangeSaved',
        values: {
          locked: plan.skipped ? 'yes' : 'no',
          stacks: plan.retainedStacks ? 'yes' : 'no',
        },
      });
    } catch (error) {
      if (ref.current && latestProject.current.id === initial.id) notify(String(error).replace(/^Error: /, ''));
    } finally {
      pendingCommit.current = false;
      if (ref.current) setArranging(false);
    }
  };
  const arrangeFolder = async (folderId: string) => {
    pendingCommit.current = true;
    setArranging(true);
    const initial = latestProject.current;
    try {
      const layout = await layoutProject(initial, { parentId: folderId });
      const saved = await dispatch(
        organizeSelection(layout, { action: 'organize', scope: 'group', groupId: folderId }),
        { projectId: initial.id, revision: initial.revision },
      );
      if (!saved || !ref.current || latestProject.current.id !== initial.id) return;
      setSelection([]);
      const shown = folderProjection(withoutWorkFiles(saved).nodes, folderId);
      fitVisible(canvasFitBounds(fitLayoutNodes(saved, layout, shown.hidden), expandedStackIds, true));
      notify({ id: 'canvasUi.arrangeFolderSaved' });
    } catch (error) {
      if (ref.current && latestProject.current.id === initial.id) notify(String(error).replace(/^Error: /, ''));
    } finally {
      pendingCommit.current = false;
      if (ref.current) setArranging(false);
    }
  };
  const arrangeSelected = async () => {
    if (pendingCommit.current || gesture.current || pickingReference || suspended) return;
    pendingCommit.current = true;
    setArranging(true);
    const initial = latestProject.current,
      ids = [...latestSelection.current];
    try {
      const group = ids.length === 1 && initial.nodes.find(n => n.id === ids[0] && n.kind === 'group');
      const layout = await layoutProject(initial, {
        parentId: group ? group.id : initial.nodes.find(n => n.id === ids[0])?.parentId,
      });
      const command = organizeSelection(
        layout,
        group
          ? { action: 'organize', scope: 'group', groupId: group.id }
          : { action: 'organize', scope: 'selection', nodeIds: ids },
      );
      const saved = await dispatch(command, { projectId: initial.id, revision: initial.revision });
      if (saved) notify({ id: 'canvasUi.arrangeSelectionSaved' });
    } catch (error) {
      notify(String(error).replace(/^Error: /, ''));
    } finally {
      pendingCommit.current = false;
      setArranging(false);
    }
  };
  const fit = useCallback(
    () =>
      fitVisible([
        ...canvasFitBounds(displayNodes, expandedStackIds),
        ...(activeResultPlacement ? [activeResultPlacement.bounds] : []),
      ]),
    [displayNodes, expandedStackIds, activeResultPlacement, fitVisible],
  );
  useEffect(() => {
    const el = ref.current!;
    const observer = new ResizeObserver(() => setSize({ width: el.clientWidth, height: el.clientHeight }));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const retained = existingSelection(
      canvasProject.nodes.filter(
        node => !hiddenNodes.has(node.id) && (!node.stackId || expandedStackIds.has(node.stackId)),
      ),
      selection,
    );
    // Our own ungroup acknowledgement removes selected containers before it
    // selects their children. Do not mistake that native update for user selection.
    if (!referencePicker && !ungrouping && !grouping && retained.length !== selection.length) setSelection(retained);
    if (gesture.current?.projectId !== undefined && gesture.current.projectId !== project.id) cancelGesture();
  }, [project.id, project.nodes, selection, setSelection, ungrouping, grouping, hiddenNodes, Boolean(referencePicker)]);
  useEffect(() => {
    if (
      props.highlightToken === undefined ||
      handledLocation.current === props.highlightToken ||
      !props.highlightedNodeId
    )
      return;
    const member = project.nodes.find(node => node.id === props.highlightedNodeId);
    if (!member) return;
    if (!canvasProject.nodes.some(node => node.id === member.id)) return;
    // Every locate entry (search, minimap, used-in, comments, history, Agent) opens the folder holding the node,
    // and one outside the open folder returns to the board.
    setOpenFolderId(folderPath(project, member.id).at(-1)?.id);
    const batch = [...resultBatches.roots.values()].find(batch => batch.members.some(node => node.id === member.id));
    if (batch) {
      handledLocation.current = props.highlightToken;
      const placement = resultPlacementFor(batch);
      const index = batch.members.findIndex(node => node.id === member.id);
      const target =
        index === batch.primaryIndex ? batch.root : placement.cards[index < batch.primaryIndex ? index : index - 1];
      setExpandedResultBatchId(batch.root.id);
      setSelection([batch.root.id]);
      if (target) fitVisible([target], 100, 1);
      return;
    }
    if (!member.stackId) {
      handledLocation.current = props.highlightToken;
      setRevealedStackId(undefined);
      return;
    }
    const stack = project.nodes.find(node => node.id === member.stackId);
    if (!stack || stack.kind !== 'stack') return;
    handledLocation.current = props.highlightToken;
    if (stack.stackInline) {
      setRevealedStackId(
        stackPreferences.isCollapsed(stack.id, stack.stackOrigin === 'generated-batch') ? stack.id : undefined,
      );
      setSelection([member.id]);
    } else {
      setRevealedStackId(undefined);
      setSelection([stack.id]);
    }
  }, [props.highlightToken, props.highlightedNodeId, project.nodes, setSelection]);
  useEffect(() => {
    cancelGesture();
    space.current = false;
    ref.current?.classList.remove('pan-ready');
    setMenu(undefined);
    setHelp(false);
    setDragOver(false);
    if (latestPicker.current || latestSuspended.current) {
      const focused = document.activeElement;
      if (focused instanceof HTMLElement && ref.current?.contains(focused) && focused.closest('[data-node-id]'))
        focused.blur();
      ref.current?.querySelectorAll<HTMLMediaElement>('video,audio').forEach(media => media.pause());
    }
  }, [sourceNodeKey, referencePicker?.pending, suspended]);
  useEffect(() => {
    if (
      inputReferenceTargetId &&
      (referencePicker ||
        suspended ||
        (composerActive?.id !== inputReferenceTargetId &&
          primaryMedia(project, composerActive)?.id !== inputReferenceTargetId))
    ) {
      cancelGesture();
      latestInputReference.current = undefined;
      setInputReferenceTargetId(undefined);
    }
  }, [inputReferenceTargetId, referencePicker, suspended, project, composerActive]);
  useEffect(() => {
    const el = ref.current!;
    const wheel = (event: WheelEvent) => {
      if (isCanvasInteractionBlocked(event.target)) return;
      if (latestSuspended.current) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest('.canvas-overlay, .node-composer, .popover, .text-document-editor')) return;
      // Text nodes participate in canvas gestures just like media nodes. While
      // the node is selected (or its sticky textarea is focused), preserve
      // native scrolling of its body only when there is room to scroll in the
      // wheel direction; pinch/ctrl-wheel always belongs to the canvas.
      const textBody = target?.closest(
        '.node.selected .text-content, .node.selected textarea.sticky-text, textarea.sticky-text:focus',
      ) as HTMLElement | null;
      if (textBody && !event.ctrlKey && !event.metaKey) {
        const canScroll =
          event.deltaY < 0
            ? textBody.scrollTop > 0
            : event.deltaY > 0
              ? textBody.scrollTop + textBody.clientHeight < textBody.scrollHeight
              : false;
        if (canScroll) return;
      }
      if (gesture.current || pendingCommit.current) return;
      event.preventDefault();
      const current = latestViewport.current;
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? size.height : 1;
      updateViewport(wheelViewport(current, event, unit, localPoint(event)));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [project.id, onViewport, size.height]);
  const removeSelectedNodes = useCallback(
    async (selected: string[]): Promise<boolean> => {
      // Locked nodes survive every delete path (keyboard, menus), matching the disabled toolbar button.
      const locked = new Set(latestProject.current.nodes.filter(n => n.locked).map(n => n.id));
      const ids = selected.filter(id => !locked.has(id));
      if (!ids.length || deletingNodesRef.current) return false;
      deletingNodesRef.current = true;
      setDeletingNodes(true);
      const projectId = latestProject.current.id;
      try {
        const saved = await dispatch({ type: 'delete_nodes', ids });
        if (!saved || saved.id !== projectId || latestProject.current.id !== projectId) return false;
        if (selectionKey(latestSelection.current) === selectionKey(selected)) setSelection([]);
        return true;
      } catch (error) {
        notify(String(error).replace(/^Error: /, ''));
        return false;
      } finally {
        deletingNodesRef.current = false;
        setDeletingNodes(false);
      }
    },
    [dispatch, notify, setSelection],
  );
  useEffect(() => {
    const keyDown = (event: KeyboardEvent) => {
      if (isCanvasInteractionBlocked(event.target)) return;
      if (latestSuspended.current) return;
      if (latestInputReference.current) {
        if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
        if (event.key === 'Escape') {
          event.preventDefault();
          cancelInputReference();
          return;
        }
        if (isEditing(event.target)) return;
        const target = event.target instanceof Element ? event.target : undefined;
        if (event.code === 'Space' && !target?.closest('button,[role=button]')) {
          event.preventDefault();
          space.current = true;
          ref.current?.classList.add('pan-ready');
        } else if (isFitKey(event)) fit();
        return;
      }
      // Hidden parent editors/timeline stay mounted; their presence must not
      // block this explicitly active read-only interaction mode.
      const picker = latestPicker.current;
      if (picker) {
        if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || isEditing(event.target)) return;
        const target = event.target instanceof Element ? event.target : undefined;
        if (target?.closest('[data-node-id]')) {
          event.preventDefault();
          return;
        }
        if (event.repeat && event.code !== 'Space') return;
        const mod = event.metaKey || event.ctrlKey;
        if (event.key === 'Escape') {
          event.preventDefault();
          cancelReferences();
        } else if (event.key === 'Enter' && !target?.closest('button')) {
          event.preventDefault();
          confirmReferences();
        } else if (event.code === 'Space' && !target?.closest('button')) {
          event.preventDefault();
          const nodeId = target?.closest('[data-reference-node-id]')?.getAttribute('data-reference-node-id');
          if (nodeId) {
            if (!event.repeat) toggleReference(nodeId);
          } else {
            space.current = true;
            ref.current?.classList.add('pan-ready');
          }
        } else if (isFitKey(event)) fit();
        else if (isActualSizeKey(event))
          onViewport(zoomAtPoint(latestViewport.current, { x: size.width / 2, y: size.height / 2 }, 1));
        else if (
          (mod && ['a', 'c', 'v', 'x', 'd', 'j', 'f', 'z', 'y', 'g'].includes(event.key.toLowerCase())) ||
          ['Delete', 'Backspace'].includes(event.key)
        )
          event.preventDefault();
        return;
      }
      if (
        event.defaultPrevented ||
        event.isComposing ||
        canvasHotkeysBlocked({
          editing: isEditing(event.target),
          timelineOpen: Boolean(document.querySelector('.video-editor-workspace')),
          dialogOpen: Boolean(document.querySelector('[role="dialog"]')),
          foreignFocus:
            event.target instanceof Element &&
            Boolean(event.target.closest('.agent-panel,.drawer,.node-composer,.popover,.pin-control,.pin-bar')),
        })
      )
        return;
      if (event.repeat && event.code !== 'Space') return;
      const mod = event.metaKey || event.ctrlKey;
      const interactiveTarget = event.target instanceof Element && event.target.closest('button,[role=button]');
      // Native controls own Space; only the canvas surface uses it for panning.
      if (event.code === 'Space' && !interactiveTarget) {
        event.preventDefault();
        if (!event.repeat) spaceTap.current = true;
        space.current = true;
        ref.current?.classList.add('pan-ready');
      }
      if (event.key === 'Escape') {
        // With nothing selected, Escape leaves the open folder for its parent (or the board).
        const leaving = !latestSelection.current.length && !gesture.current ? latestViewFolder.current : undefined;
        setMenu(undefined);
        setSelection([]);
        cancelGesture();
        setHelp(false);
        ref.current?.focus({ preventScroll: true });
        if (leaving) enterFolder(folderPath(latestProject.current, leaving.id).at(-1)?.id);
        return;
      }
      if (pendingCommit.current || gesture.current) return;
      if (isArrangeKey(event)) {
        event.preventDefault();
        if (project.nodes.length) void arrangeCanvas();
        return;
      }
      if (mod && event.key.toLowerCase() === 'j') {
        event.preventDefault();
        onAgent();
      }
      // Folders as in Milanote: Enter opens the selected folder, ⌘U goes to the parent level.
      const selectedFolder =
        latestSelection.current.length === 1
          ? latestProject.current.nodes.find(node => node.id === latestSelection.current[0] && isFolder(node))
          : undefined;
      if (event.key === 'Enter' && !mod && !interactiveTarget && selectedFolder) {
        event.preventDefault();
        enterFolder(selectedFolder.id);
      }
      if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'u' && latestViewFolder.current) {
        event.preventDefault();
        enterFolder(folderPath(latestProject.current, latestViewFolder.current.id).at(-1)?.id);
      }
      if (mod && !event.altKey && !event.shiftKey && event.key.toLowerCase() === 'e') {
        event.preventDefault();
        window.dispatchEvent(new Event(QUICK_OPEN_EDIT_EVENT));
      }
      if (mod && !event.altKey && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        void onDrawer('search');
      }
      if (mod && event.altKey && event.code === 'ArrowLeft') {
        event.preventDefault();
        onJumpBack?.();
      }
      if (mod && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        void dispatch({ type: event.shiftKey ? 'redo' : 'undo' });
      }
      if (mod && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'y') {
        event.preventDefault();
        void dispatch({ type: 'redo' });
      }
      if (mod && event.key.toLowerCase() === 'a') {
        event.preventDefault();
        // What this view shows: not hidden results, work files, or nodes outside / inside a closed folder.
        const shown = withoutWorkFiles(latestProject.current).nodes;
        const hidden = new Set([
          ...resultBatchProjection(latestProject.current).hidden,
          ...folderProjection(shown, latestViewFolder.current?.id).hidden,
        ]);
        setSelection(shown.filter(n => !n.stackId && !hidden.has(n.id)).map(n => n.id));
      }
      if (mod && !event.shiftKey && event.key.toLowerCase() === 'g') {
        event.preventDefault();
        void changeStack();
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && selection.length && !interactiveTarget) {
        event.preventDefault();
        void removeSelectedNodes(selection);
      }
      if (mod && event.key.toLowerCase() === 'c') {
        if (!selection.length) return;
        event.preventDefault();
        copySelectedNodes(selection);
      }
      if (mod && event.key.toLowerCase() === 'd' && selection.length) {
        event.preventDefault();
        void duplicateSelection(selection);
      }
      if (isFitKey(event) || isActualSizeKey(event)) event.preventDefault();
      if (isFitKey(event)) fit();
      if (isActualSizeKey(event)) onViewport(zoomAtPoint(viewport, { x: size.width / 2, y: size.height / 2 }, 1));
      const step = zoomStepFor(event);
      if (step) {
        event.preventDefault();
        onViewport(zoomAtPoint(viewport, { x: size.width / 2, y: size.height / 2 }, viewport.zoom * step));
      }
    };
    const keyUp = (e: KeyboardEvent) => {
      if (isCanvasInteractionBlocked(e.target)) return;
      if (e.code === 'Space') {
        space.current = false;
        ref.current?.classList.remove('pan-ready');
        const selected = latestSelection.current;
        // Reuse the card's own play button so Space and pointer share one playback
        // path; a stack's member players belong to the members, not the stack.
        if (spaceTap.current && selected.length === 1)
          [
            ...ref.current!.querySelectorAll<HTMLButtonElement>(
              `[data-node-id="${CSS.escape(selected[0])}"] [data-video-playback]`,
            ),
          ]
            .find(button => button.closest('[data-node-id]')!.getAttribute('data-node-id') === selected[0])
            ?.click();
        spaceTap.current = false;
      }
    };
    const pointerDown = () => {
      spaceTap.current = false;
    };
    const blur = () => {
      spaceTap.current = false;
      space.current = false;
      ref.current?.classList.remove('pan-ready');
      interruptGesture();
    };
    // Media/stack buttons intentionally stop bubbling keyboard events. Handle
    // only arrange in capture; keyDown still applies editing/dialog/picker guards.
    const captureArrange = (event: KeyboardEvent) => {
      if (isArrangeKey(event)) keyDown(event);
    };
    // PromptEditor and the views open over the canvas (media preview, text
    // document) stop bubbling keyboard events, so the chat toggle needs capture too.
    const captureAgentToggle = (event: KeyboardEvent) => {
      if (isCanvasInteractionBlocked(event.target) || latestSuspended.current) return;
      if (
        !event.repeat &&
        (event.metaKey || event.ctrlKey) &&
        event.key.toLowerCase() === 'j' &&
        event.target instanceof Element &&
        event.target.closest('.agent-panel, .media-preview, .text-document-editor')
      ) {
        event.preventDefault();
        onAgent();
      }
    };
    window.addEventListener('keydown', captureArrange, true);
    window.addEventListener('keydown', captureAgentToggle, true);
    window.addEventListener('keydown', keyDown);
    window.addEventListener('keyup', keyUp);
    window.addEventListener('pointerdown', pointerDown, true);
    window.addEventListener('blur', blur);
    return () => {
      window.removeEventListener('keydown', captureArrange, true);
      window.removeEventListener('keydown', captureAgentToggle, true);
      window.removeEventListener('keydown', keyDown);
      window.removeEventListener('keyup', keyUp);
      window.removeEventListener('pointerdown', pointerDown, true);
      window.removeEventListener('blur', blur);
    };
  }, [
    project,
    selection,
    viewport,
    size,
    fit,
    onAgent,
    onJumpBack,
    onDrawer,
    onViewport,
    dispatch,
    removeSelectedNodes,
    setSelection,
    notify,
    referencePicker,
    inputReferenceTargetId,
  ]);
  const startReference = (event: ReactPointerEvent, node?: CanvasNode) => {
    const picker = latestPicker.current;
    if (!picker || gesture.current || pendingCommit.current || event.isPrimary === false) return;
    if (![0, 1, 2].includes(event.button)) return;
    if ((event.target as Element).closest('.canvas-overlay')) return;
    event.stopPropagation();
    event.preventDefault();
    const p = localPoint(event);
    lastPointer.current = p;
    const initial = {
      pointerId: event.pointerId,
      zoom: latestViewport.current.zoom,
      moved: false,
      button: event.button,
      projectId: latestProject.current.id,
      referenceEpoch: pickerScope.current.epoch,
    };
    // A group is a transparent ownership container, not a reference. Its
    // background must remain a place to start a marquee around its children.
    if (node?.kind === 'group') node = undefined;
    if (space.current || event.button === 1 || event.button === 2)
      gesture.current = {
        ...initial,
        type: 'pan',
        start: p,
        viewport: latestViewport.current,
      };
    else if (picker.pending) return;
    else if (node) {
      if (
        !picker.selection.includes(node.id) &&
        !referencePickerSelection(latestProject.current.nodes, picker.eligibleIds, [node.id]).length
      )
        return;
      gesture.current = {
        ...initial,
        type: 'reference-node',
        start: p,
        nodeId: node.id,
      };
    } else {
      gesture.current = {
        ...initial,
        type: 'reference-box',
        start: p,
        additive: event.shiftKey ? [...new Set(picker.selection)] : [],
      };
      setReferenceBoxSelection(gesture.current.additive);
    }
    ref.current?.setPointerCapture(event.pointerId);
  };
  const start = (
    event: ReactPointerEvent,
    node?: CanvasNode,
    mode?: 'resize' | 'connect' | 'connect-input',
    sourceMemberId?: string,
    sourceOutputIndex?: number,
  ) => {
    if (latestPicker.current) {
      startReference(event, node);
      return;
    }
    if (gesture.current || pendingCommit.current || event.isPrimary === false) return;
    if (event.button !== 0 && event.button !== 1 && event.button !== 2) return;
    const targetId = latestInputReference.current;
    if (targetId) {
      if ((event.target as Element).closest('.canvas-overlay')) return;
      event.stopPropagation();
      event.preventDefault();
      const p = localPoint(event);
      const initial = {
        pointerId: event.pointerId,
        zoom: latestViewport.current.zoom,
        moved: false,
        button: event.button,
        projectId: latestProject.current.id,
      };
      if (space.current || event.button === 1 || event.button === 2)
        gesture.current = {
          ...initial,
          type: 'pan',
          start: p,
          viewport: latestViewport.current,
        };
      else if (node && inputReferenceEligible.has(node.id))
        gesture.current = {
          ...initial,
          type: 'input-reference',
          start: p,
          nodeId: node.id,
          targetId,
        };
      else return;
      ref.current?.setPointerCapture(event.pointerId);
      return;
    }
    // A sticky note's textarea is a drag surface like any node body until the
    // user double-clicks into it; only the focused (editing) textarea keeps
    // native pointer behaviour.
    const stickyText = (event.target as Element).closest('textarea.sticky-text');
    if (
      (event.target as Element).closest('button,input,textarea,select,audio,[contenteditable="true"]') &&
      !(stickyText && document.activeElement !== stickyText) &&
      !mode
    )
      return;
    // Pointer capture would retarget the edge's dblclick (disconnect) to the canvas.
    if (event.button === 0 && !mode && !space.current && (event.target as Element).closest('.edge-hit')) return;
    event.stopPropagation();
    event.preventDefault();
    if (event.button === 0 && !mode && !space.current)
      (event.currentTarget as HTMLElement).focus({ preventScroll: true });
    setMenu(undefined);
    const p = localPoint(event);
    lastPointer.current = p;
    suppressContext.current = false;
    contextNodeId.current = node?.id;
    const initial = {
      pointerId: event.pointerId,
      zoom: latestViewport.current.zoom,
      moved: false,
      button: event.button,
      projectId: project.id,
    };
    if (space.current || event.button === 1 || event.button === 2)
      gesture.current = { ...initial, type: 'pan', start: p, viewport: latestViewport.current };
    else if (node && mode === 'connect-input') {
      gesture.current = { ...initial, type: 'connect-input', target: node, start: p };
      setWire({
        from: p,
        to: worldToScreen({ x: node.x, y: node.y + node.height / 2 }, latestViewport.current),
      });
    } else if (node && mode === 'connect') {
      gesture.current = {
        ...initial,
        type: 'connect',
        source: node,
        sources:
          sourceMemberId || sourceOutputIndex !== undefined
            ? [node.id]
            : selection.includes(node.id)
              ? existingSelection(project.nodes, selection).filter(
                  id =>
                    !hiddenNodes.has(id) &&
                    !['group', 'playlist', 'html'].includes(project.nodes.find(n => n.id === id)!.kind),
                )
              : [node.id],
        sourceMemberId,
        sourceOutputIndex,
        start: p,
      };
      setWire({
        from:
          sourceMemberId || sourceOutputIndex !== undefined
            ? p
            : worldToScreen({ x: node.x + node.width, y: node.y + node.height / 2 }, latestViewport.current),
        to: p,
      });
    } else if (node && mode === 'resize') {
      if (node.locked) return;
      gesture.current = { ...initial, type: 'resize', start: p, node };
    } else if (node) {
      const ids = event.shiftKey
        ? selection.includes(node.id)
          ? selection.filter(id => id !== node.id)
          : [...selection, node.id]
        : selection.includes(node.id)
          ? selection
          : [node.id];
      setSelection(ids);
      if (!ids.includes(node.id) || node.locked) return;
      const movingIds = new Set(expandGroupSelection(project.nodes, ids));
      const moving = project.nodes.filter(n => movingIds.has(n.id) && !n.locked);
      const groupIds = moving.filter(n => n.kind === 'group' || n.kind === 'stack').map(n => n.id);
      gesture.current = {
        ...initial,
        type: 'move',
        start: p,
        grabbedNodeId: node.id,
        nodes: moving,
        groupIds,
        membershipKey: groupDragMembershipKey(project.nodes, groupIds),
        membershipNodes: project.nodes,
      };
    } else {
      gesture.current = {
        ...initial,
        type: 'box',
        start: p,
        pointer: { clientX: event.clientX, clientY: event.clientY },
        original: selection,
        anchor: screenToWorld(p, latestViewport.current),
        captureOwner: ref.current!,
        additive: event.shiftKey ? selection : [],
      };
      if (!event.shiftKey) setSelection([]);
    }
    if (gesture.current.type === 'move' && node?.kind === 'stack') gesture.current.captureOwner = event.currentTarget;
    if (
      gesture.current.type === 'move' &&
      node &&
      (['text', 'image', 'video', 'html'].includes(node.kind) || isFolder(node))
    ) {
      const body = (event.target as Element).closest('.node-body');
      if (body?.closest('[data-node-id]')?.getAttribute('data-node-id') === node.id)
        // Captured pointerup determines native click/dblclick targeting. Keep
        // Text editing, image/video preview, entering a folder and the 3D workbench on the body while drags bubble.
        gesture.current.captureOwner = (event.target as Element).closest('.video-player') ?? body;
    }
    (gesture.current.captureOwner ?? ref.current)?.setPointerCapture(event.pointerId);
  };
  const pointerMove = (event: ReactPointerEvent) => {
    const p = localPoint(event);
    lastPointer.current = p;
    lastPointerEvent.current = { pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY };
    const g = gesture.current;
    if (!g || g.pointerId !== event.pointerId) return;
    // A moving selection over a folder card marks it as the drop target (dropping puts the selection inside).
    markFolderDrop(
      g.type === 'move' && g.moved
        ? folderDropAt(event.clientX, event.clientY, new Set(g.nodes.map(node => node.id)))
        : undefined,
    );
    if (
      g.projectId !== latestProject.current.id ||
      (g.referenceEpoch !== undefined && g.referenceEpoch !== pickerScope.current.epoch) ||
      (latestPicker.current && g.referenceEpoch === undefined)
    ) {
      cancelGesture();
      return;
    }
    const firstMove = !g.moved;
    g.moved ||= movedPastThreshold(g.start, p);
    if (!g.moved) return;
    if (firstMove && g.type === 'move') {
      ref.current?.querySelectorAll('video').forEach(video => video.pause());
    }
    if (g.type === 'pan') {
      suppressContext.current = true;
      setMenu(undefined);
      updateViewport(panViewport(g.viewport, g.start, p));
    }
    try {
      if (g.type === 'move') {
        assertGroupDragMembership(latestProject.current.nodes, g);
        const command = moveCommandFromPointer(latestProject.current, g.nodes, g.start, p, g.zoom, snap);
        if (command?.type === 'move_nodes')
          previewFrame.schedule(Object.fromEntries(command.moves.map(move => [move.id, { x: move.x, y: move.y }])));
      }
      if (g.type === 'resize') {
        const command = resizeCommandFromPointer(latestProject.current, g.node, g.start, p, g.zoom);
        if (command?.type === 'patch_node') setPreview({ [g.node.id]: command.patch });
      }
    } catch (error) {
      cancelGesture();
      notify(String(error).replace(/^Error: /, ''));
      return;
    }
    if (g.type === 'connect') setWire(old => (old ? { ...old, to: p } : undefined));
    if (g.type === 'connect-input') setWire(old => (old ? { ...old, from: p } : undefined));
    if (g.type === 'box') {
      g.pointer = { clientX: event.clientX, clientY: event.clientY };
      if (g.frame === undefined && ref.current?.hasPointerCapture(g.pointerId))
        g.frame = requestAnimationFrame(panMarquee);
      return;
    }
    if (g.type === 'reference-box') {
      const rect = {
        x: Math.min(g.start.x, p.x),
        y: Math.min(g.start.y, p.y),
        width: Math.abs(p.x - g.start.x),
        height: Math.abs(p.y - g.start.y),
      };
      setBox(rect);
      const picker = latestPicker.current;
      if (picker && !picker.pending)
        setReferenceBoxSelection(
          referenceSelectionFromScreenBox(
            displayNodes,
            picker.eligibleIds,
            g.start,
            p,
            latestViewport.current,
            g.additive,
            expandedStackIds,
          ),
        );
    }
  };
  const end = async (event: GesturePointer) => {
    const g = gesture.current;
    if (!g || g.pointerId !== event.pointerId) return;
    markFolderDrop(undefined);
    previewFrame.cancel();
    if (g.type === 'input-reference') {
      gesture.current = null;
      if (ref.current?.hasPointerCapture(event.pointerId)) ref.current.releasePointerCapture(event.pointerId);
      if (
        g.projectId === latestProject.current.id &&
        g.targetId === latestInputReference.current &&
        !g.moved &&
        !movedPastThreshold(g.start, localPoint(event))
      )
        await pickInputReference(g.nodeId);
      return;
    }
    if (g.referenceEpoch !== undefined) {
      gesture.current = null;
      if (ref.current?.hasPointerCapture(event.pointerId)) ref.current.releasePointerCapture(event.pointerId);
      setBox(undefined);
      setReferenceBoxSelection(undefined);
      const picker = latestPicker.current;
      if (!picker || g.projectId !== latestProject.current.id || g.referenceEpoch !== pickerScope.current.epoch) return;
      const point = localPoint(event);
      if (g.type === 'pan' && (g.moved || movedPastThreshold(g.start, point)))
        updateViewport(panViewport(g.viewport, g.start, point));
      else if (g.type === 'reference-node' && !g.moved && !movedPastThreshold(g.start, point))
        toggleReference(g.nodeId, g.referenceEpoch);
      else if (g.type === 'reference-box')
        changeReferences(
          movedPastThreshold(g.start, point)
            ? referenceSelectionFromScreenBox(
                latestProject.current.nodes,
                picker.eligibleIds,
                g.start,
                point,
                latestViewport.current,
                g.additive,
                expandedStackIds,
              )
            : g.additive,
          g.referenceEpoch,
        );
      return;
    }
    if (latestPicker.current) {
      cancelGesture();
      return;
    }
    gesture.current = null;
    if (g.type === 'box') stopMarquee(g);
    const point = localPoint(event);
    pendingCommit.current = true;
    try {
      const owner = g.captureOwner ?? ref.current;
      if (owner?.hasPointerCapture(event.pointerId)) owner.releasePointerCapture(event.pointerId);
      if (g.projectId !== latestProject.current.id) return;
      if (g.type === 'pan') {
        if (g.moved || movedPastThreshold(g.start, point)) {
          suppressContext.current = true;
          updateViewport(panViewport(g.viewport, g.start, point));
        }
      }
      if (g.type === 'move') {
        if (movedPastThreshold(g.start, point)) assertGroupDragMembership(latestProject.current.nodes, g);
        const command = moveCommandFromPointer(latestProject.current, g.nodes, g.start, point, g.zoom, snap);
        if (command?.type === 'move_nodes') {
          // Dropping onto a closed folder card moves the selection there and puts it inside, as one undo.
          const dragged = new Set(g.nodes.map(node => node.id));
          const folderTarget = folderDropAt(event.clientX, event.clientY, dragged);
          const level = folderTarget?.dataset.folderLevel;
          if (level !== undefined && latestViewFolder.current) {
            // Dropped on the folder path: the selection moves up to that level, keeping its position.
            const fresh = latestProject.current;
            try {
              await dispatch(
                createMoveUpCommand(
                  fresh,
                  latestSelection.current.filter(id => dragged.has(id)),
                  latestViewFolder.current.id,
                  level || undefined,
                ),
                { projectId: fresh.id, revision: fresh.revision },
              );
              if (ref.current && latestProject.current.id === g.projectId) setSelection([]);
            } catch (error) {
              notify(String(error).replace(/^Error: /, ''));
            }
            return;
          }
          const folderCard = folderTarget;
          if (folderCard) {
            const fresh = latestProject.current;
            const ids = latestSelection.current.filter(id => dragged.has(id));
            try {
              const add = createCollectIntoFolderCommand(applyCommand(fresh, command), ids, folderCard.dataset.nodeId);
              await dispatch(
                { type: 'batch', commands: [command, add.command] },
                { projectId: fresh.id, revision: fresh.revision },
              );
              if (ref.current && latestProject.current.id === g.projectId) setSelection([add.folderId]);
            } catch (error) {
              notify(String(error).replace(/^Error: /, ''));
            }
            return;
          }
          const member = g.nodes.length === 1 ? g.nodes[0] : undefined;
          if (
            latestSelection.current.length === 1 &&
            member &&
            !member.stackId &&
            ['image', 'video'].includes(member.kind)
          ) {
            const world = screenToWorld(point, latestViewport.current);
            const visualHit = paintedCanvasNodeAt(
              latestProject.current,
              event.clientX,
              event.clientY,
              member.id,
              expandedStackIds,
              true,
            );
            const visualTarget = visualHit?.node;
            const target = visualTarget
              ? visualTarget.kind === 'stack' &&
                (visualHit.stackMemberId ||
                  (world.x >= visualTarget.x &&
                    world.x <= visualTarget.x + visualTarget.width &&
                    world.y >= visualTarget.y &&
                    world.y <= visualTarget.y + visualTarget.height))
                ? visualTarget
                : undefined
              : [...latestProject.current.nodes]
                  .reverse()
                  .find(
                    node =>
                      node.id !== member.id &&
                      !node.stackId &&
                      node.kind !== 'group' &&
                      world.x >= node.x &&
                      world.x <= node.x + node.width &&
                      world.y >= node.y &&
                      world.y <= node.y + node.height,
                  );
            if (target?.kind === 'stack' && !target.locked) {
              const fresh = latestProject.current;
              const saved = await dispatch(createAddStackMemberCommand(fresh, target.id, member.id), {
                projectId: fresh.id,
                revision: fresh.revision,
              });
              if (saved?.id === g.projectId && ref.current && latestProject.current.id === g.projectId)
                setSelection([target.id]);
              return;
            }
          }
          setPreview(Object.fromEntries(command.moves.map(move => [move.id, { x: move.x, y: move.y }])));
          await dispatch(command);
        }
      }
      if (g.type === 'resize') {
        const command = resizeCommandFromPointer(latestProject.current, g.node, g.start, point, g.zoom);
        if (command?.type === 'patch_node') {
          setPreview({ [g.node.id]: command.patch });
          await dispatch(command);
        }
      }
      if (g.type === 'box' && (g.moved || movedPastThreshold(g.start, point))) {
        g.pointer = event;
        paintBox(g, 0, true);
      }
      if (g.type === 'connect') {
        const world = screenToWorld(point, latestViewport.current);
        if (!g.moved && !movedPastThreshold(g.start, point)) {
          derive(g.source, g.sourceMemberId, g.sourceOutputIndex);
          return;
        }
        const hidden = resultBatchProjection(latestProject.current).hidden;
        const visualHit = paintedCanvasNodeAt(
          latestProject.current,
          event.clientX,
          event.clientY,
          g.source.id,
          expandedStackIds,
        );
        const painted = visualHit?.node;
        // The visible top card owns the drop. Never connect through an
        // expanded stack (or another non-connectable owner) to a node below.
        const target = visualHit
          ? painted &&
            !hidden.has(painted.id) &&
            !painted.stackId &&
            !['group', 'stack', 'playlist', 'html'].includes(painted.kind) &&
            (visualHit.connectionPort === 'input' ||
              visualHit.sourceOutputIndex !== undefined ||
              (world.x >= painted.x &&
                world.y >= painted.y &&
                world.x <= painted.x + painted.width &&
                world.y <= painted.y + painted.height))
            ? painted
            : undefined
          : [...latestProject.current.nodes]
              .reverse()
              .find(
                n =>
                  !hidden.has(n.id) &&
                  !n.stackId &&
                  !['group', 'stack', 'playlist', 'html'].includes(n.kind) &&
                  world.x >= n.x &&
                  world.y >= n.y &&
                  world.x <= n.x + n.width &&
                  world.y <= n.y + n.height,
              );
        if (target && !g.sources.includes(target.id)) {
          if (target.edit) {
            await addEditMedia(
              target,
              g.sourceMemberId
                ? [g.sourceMemberId]
                : g.sources.map(id => editMediaNodeId(id, id === g.source.id ? g.sourceOutputIndex : undefined)),
            );
          } else if (target.kind === 'video' && videoFrameCount(target.config?.mode)) {
            let draft = latestProject.current;
            const commands: Command[] = [];
            for (const sourceId of g.sources) {
              if (
                draft.edges.some(
                  edge =>
                    edge.source === sourceId &&
                    edge.target === target.id &&
                    edge.role !== 'derived' &&
                    edge.sourceMemberId === (sourceId === g.source.id ? g.sourceMemberId : undefined) &&
                    edge.sourceOutputIndex === (sourceId === g.source.id ? g.sourceOutputIndex : undefined),
                )
              )
                continue;
              const command = videoInputCommand(draft, target.id, {
                type: 'add',
                sourceId,
                ...(sourceId === g.source.id && g.sourceMemberId ? { sourceMemberId: g.sourceMemberId } : {}),
                ...(sourceId === g.source.id && g.sourceOutputIndex !== undefined
                  ? { sourceOutputIndex: g.sourceOutputIndex }
                  : {}),
              });
              draft = applyCommand(draft, command);
              commands.push(command);
            }
            if (commands.length) await dispatch({ type: 'batch', commands });
          } else {
            const commands: Command[] = g.sources
              .filter(
                source =>
                  latestProject.current.nodes.some(node => node.id === source) &&
                  !latestProject.current.edges.some(
                    edge =>
                      edge.source === source &&
                      edge.target === target.id &&
                      edge.role === 'reference' &&
                      edge.sourceMemberId === (source === g.source.id ? g.sourceMemberId : undefined) &&
                      edge.sourceOutputIndex === (source === g.source.id ? g.sourceOutputIndex : undefined),
                  ),
              )
              .map(source => ({
                type: 'connect',
                edge: {
                  id: uid(),
                  source,
                  target: target.id,
                  role: 'reference',
                  ...(source === g.source.id && g.sourceMemberId ? { sourceMemberId: g.sourceMemberId } : {}),
                  ...(source === g.source.id && g.sourceOutputIndex !== undefined
                    ? { sourceOutputIndex: g.sourceOutputIndex }
                    : {}),
                },
              }));
            if (commands.length) await dispatch({ type: 'batch', commands });
          }
        } else if (!target && !visualHit)
          setMenu({
            ...point,
            world,
            sources: g.sources,
            sourceMemberId: g.sourceMemberId,
            sourceOutputIndex: g.sourceOutputIndex,
          });
      }
      if (g.type === 'connect-input') {
        if (!g.moved && !movedPastThreshold(g.start, point)) {
          beginInputConnect(g.target);
          return;
        }
        const world = screenToWorld(point, latestViewport.current);
        const hidden = resultBatchProjection(latestProject.current).hidden;
        const visualHit = paintedCanvasNodeAt(
          latestProject.current,
          event.clientX,
          event.clientY,
          g.target.id,
          expandedStackIds,
        );
        const painted = visualHit?.node;
        const source = visualHit
          ? painted &&
            painted.id !== g.target.id &&
            !hidden.has(painted.id) &&
            !painted.stackId &&
            !['group', 'playlist', 'html'].includes(painted.kind) &&
            (visualHit.connectionPort === 'output' ||
              visualHit.stackMemberId ||
              visualHit.sourceOutputIndex !== undefined ||
              (world.x >= painted.x &&
                world.y >= painted.y &&
                world.x <= painted.x + painted.width &&
                world.y <= painted.y + painted.height))
            ? painted
            : undefined
          : [...latestProject.current.nodes]
              .reverse()
              .find(
                node =>
                  node.id !== g.target.id &&
                  !hidden.has(node.id) &&
                  !node.stackId &&
                  !['group', 'playlist', 'html'].includes(node.kind) &&
                  world.x >= node.x &&
                  world.y >= node.y &&
                  world.x <= node.x + node.width &&
                  world.y <= node.y + node.height,
              );
        const sourceMemberId =
          source?.kind === 'stack' && source.id === visualHit?.node.id ? visualHit.stackMemberId : undefined;
        const sourceOutputIndex =
          visualHit && source?.id === visualHit.node.id ? visualHit.sourceOutputIndex : undefined;
        if (source) {
          if (g.target.edit) {
            await addEditMedia(g.target, [sourceMemberId ?? editMediaNodeId(source.id, sourceOutputIndex)]);
          } else if (g.target.kind === 'video' && videoFrameCount(g.target.config?.mode)) {
            if (
              !latestProject.current.edges.some(
                edge =>
                  edge.source === source.id &&
                  edge.target === g.target.id &&
                  edge.role !== 'derived' &&
                  edge.sourceMemberId === sourceMemberId &&
                  edge.sourceOutputIndex === sourceOutputIndex,
              )
            ) {
              await dispatch(
                videoInputCommand(latestProject.current, g.target.id, {
                  type: 'add',
                  sourceId: source.id,
                  ...(sourceMemberId ? { sourceMemberId } : {}),
                  ...(sourceOutputIndex !== undefined ? { sourceOutputIndex } : {}),
                }),
              );
            }
          } else if (
            !latestProject.current.edges.some(
              edge =>
                edge.source === source.id &&
                edge.target === g.target.id &&
                edge.role === 'reference' &&
                edge.sourceMemberId === sourceMemberId &&
                edge.sourceOutputIndex === sourceOutputIndex,
            )
          ) {
            await dispatch({
              type: 'connect',
              edge: {
                id: uid(),
                source: source.id,
                target: g.target.id,
                role: 'reference',
                ...(sourceMemberId ? { sourceMemberId } : {}),
                ...(sourceOutputIndex !== undefined ? { sourceOutputIndex } : {}),
              },
            });
          }
        }
      }
    } catch (error) {
      notify(String(error).replace(/^Error: /, ''));
    } finally {
      pendingCommit.current = false;
      setPreview({});
      setBox(undefined);
      setWire(undefined);
    }
  };
  const openMenu = (
    point: Point,
    sources: string[] = [],
    context = false,
    toolbar = false,
    sourceMemberId?: string,
    sourceOutputIndex?: number,
    contextVariantMemberId?: string,
  ) => {
    if (latestPicker.current || latestInputReference.current) return;
    setMenu({
      ...point,
      world: screenToWorld(toolbar ? { x: size.width / 2, y: size.height / 2 } : point, latestViewport.current),
      sources: sources.filter(id => latestProject.current.nodes.find(node => node.id === id)?.kind !== 'html'),
      sourceMemberId,
      sourceOutputIndex,
      contextVariantMemberId,
      context,
      toolbar,
    });
    if (!context && !toolbar) setSelection([]);
  };
  const derive = (node: CanvasNode, sourceMemberId?: string, sourceOutputIndex?: number) =>
    openMenu(
      worldToScreen({ x: node.x + node.width + 30, y: node.y + node.height / 2 }, viewport),
      (sourceMemberId || sourceOutputIndex !== undefined
        ? [node.id]
        : selection.includes(node.id)
          ? selection
          : [node.id]
      ).filter(id =>
        project.nodes.some(
          source => source.id === id && ['text', 'image', 'video'].includes(effectiveMediaNode(project, source).kind),
        ),
      ),
      false,
      false,
      sourceMemberId,
      sourceOutputIndex,
    );
  const bounds = selectionBounds(
    selected.map(node => ({
      ...node,
      ...visibleSelectionBounds(node, nodes, expandedStackIds, membersByStack),
    })),
  );
  const multiDerive = selected.length > 1 && selected.every(node => ['text', 'image', 'video'].includes(node.kind));
  const showMultiSelection = multiDerive && !pickingReference && !suspended;
  const deriveSelection = () => {
    if (!bounds || pendingCommit.current || gesture.current) return;
    openMenu(
      worldToScreen({ x: bounds.x + bounds.width + 30, y: bounds.y + bounds.height / 2 }, viewport),
      selected.filter(node => ['text', 'image', 'video'].includes(node.kind)).map(node => node.id),
    );
  };
  const activePosition = active && (inputReferenceTargetId || !gesture.current) && worldToScreen(active, viewport);
  const intersectsCanvas = (rect: { x: number; y: number; width: number; height: number }) =>
    rect.x < size.width && rect.y < size.height && rect.x + rect.width > 0 && rect.y + rect.height > 0;
  const activeBounds = active && visibleSelectionBounds(active, project.nodes, expandedStackIds, membersByStack);
  const activeControlsVisible =
    active &&
    activePosition &&
    activeBounds &&
    intersectsCanvas({
      x: activePosition.x,
      y: activePosition.y,
      width: activeBounds.width * viewport.zoom,
      height: activeBounds.height * viewport.zoom,
    });
  const activeScreenRect = activePosition &&
    activeBounds && {
      left: activePosition.x,
      top: activePosition.y,
      width: activeBounds.width * viewport.zoom,
      height: activeBounds.height * viewport.zoom,
    };
  const measuredToolbarRef = useRef<HTMLDivElement>(null);
  const [measuredToolbarSize, setMeasuredToolbarSize] = useState({ width: 0, height: 0, titleRise: 0 });
  const selectionToolbarBounds =
    !referencePicker && bounds && (selected.length > 1 || (selected.length === 1 && selected[0].kind === 'group'))
      ? bounds
      : undefined;
  const hasTextToolbar =
    !props.imageEditing &&
    !pickingReference &&
    (active?.kind === 'text' || active?.kind === 'html') &&
    Boolean(activePosition);
  const hasMediaControls =
    !props.imageEditing &&
    !referencePicker &&
    activeControlsVisible &&
    (active.kind === 'image' || active.kind === 'video');
  const hasUpload =
    hasMediaControls &&
    !pickingReference &&
    !active.assetId &&
    !project.tasks.some(task => task.nodeId === active.id && ['running', 'queued'].includes(task.status));
  const mediaControls = active?.assetId ? 'media' : hasUpload ? 'upload' : 'pin';
  const measuredToolbar = selectionToolbarBounds
    ? 'selection'
    : hasTextToolbar
      ? 'text'
      : hasMediaControls && mediaControls;
  const measuredSelection = measuredToolbar ? selectionIdKey : '';
  const titleZoom = measuredSelection ? viewport.zoom : 0;
  useLayoutEffect(() => {
    if (!measuredToolbar) return;
    const canvas = ref.current;
    if (!canvas) return;
    const controls = measuredToolbarRef.current
      ? [measuredToolbarRef.current]
      : Array.from(
          canvas.querySelectorAll<HTMLElement>(
            '.selection-ui > :is(.empty-node-upload, .node-pin-only, .media-node-toolbar)',
          ),
        );
    if (!controls.length) return;
    const titles = Array.from(canvas.querySelectorAll<HTMLElement>('.node.selected > .node-title'));
    const measure = () => {
      const width = controls[0].offsetWidth;
      const height = Math.max(...controls.map(el => el.offsetHeight));
      // Selection bounds use card bodies. Their titles sit outside those
      // bounds, with a scale cap and an extra offset on folded folders.
      let titleRise = 0;
      if (titles.length) {
        const sy = canvas.clientHeight / (canvas.getBoundingClientRect().height || canvas.clientHeight || 1);
        for (const title of titles) {
          const box = title.getBoundingClientRect();
          if (box.height && title.parentElement)
            titleRise = Math.max(titleRise, (title.parentElement.getBoundingClientRect().top - box.top) * sy);
        }
      }
      setMeasuredToolbarSize(previous =>
        previous.width === width && previous.height === height && previous.titleRise === titleRise
          ? previous
          : { width, height, titleRise },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const el of controls) observer.observe(el);
    for (const title of titles) observer.observe(title);
    return () => observer.disconnect();
  }, [measuredToolbar, measuredSelection, titleZoom]);
  const mediaToolbarHeight = measuredToolbarSize.height || (active?.kind === 'video' ? 38 : 48);
  const mediaToolbarAboveTop = activePosition
    ? activePosition.y - measuredToolbarSize.titleRise - NODE_TOOLBAR_GAP - mediaToolbarHeight
    : 0;
  const emptyControlsTop = Math.max(55, mediaToolbarAboveTop);
  // Leave room for the scaled title/badge, then an 8px gap above it. The
  // toolbar itself stays 38px in screen space.
  const textToolbarAboveTop = activePosition
    ? activePosition.y - Math.min(16 * viewport.zoom, 8) - 24 * Math.min(2 * viewport.zoom, 1) - 8 - 38
    : 0;
  const composerPositionOnCanvas =
    composerActive && (inputReferenceTargetId || !gesture.current) && worldToScreen(composerActive, viewport);
  const composerNodeForLayout =
    composerActive?.kind === 'stack' ? (selectedMember ?? primaryMedia(project, composerActive)) : composerActive;
  const expandedComposerStack = Boolean(
    composerActive?.kind === 'stack' && composerActive.stackInline && expandedStackIds.has(composerActive.id),
  );
  const composerBounds =
    composerActive && visibleSelectionBounds(composerActive, project.nodes, expandedStackIds, membersByStack);
  const composerScreenBounds = composerActive &&
    composerPositionOnCanvas && {
      x: composerPositionOnCanvas.x,
      y: composerPositionOnCanvas.y,
      width: (composerBounds?.width ?? composerActive.width) * viewport.zoom,
      height: (composerBounds?.height ?? composerActive.height) * viewport.zoom,
    };
  const composerTask = composerNodeForLayout && latestTaskForMediaNode(project, composerNodeForLayout.id);
  const composerShowsFailure = Boolean(
    composerTask?.error && (composerTask.status === 'failed' || composerTask.status === 'interrupted'),
  );
  const composerIsImportedMedia = Boolean(
    composerNodeForLayout &&
    (composerNodeForLayout.kind === 'image' || composerNodeForLayout.kind === 'video') &&
    (composerNodeForLayout.mediaOrigin === 'upload' ||
      (composerNodeForLayout.assetId &&
        project.assets[composerNodeForLayout.assetId]?.source === 'import' &&
        !composerNodeForLayout.prompt?.trim() &&
        !composerNodeForLayout.promptDocument?.parts.length &&
        !composerTask)),
  );
  const defaultComposerLayout =
    !props.imageEditing &&
    !referencePicker &&
    composerActive &&
    composerScreenBounds &&
    composerPositionOnCanvas &&
    composerNodeForLayout &&
    !composerNodeForLayout.productionPlan &&
    !composerNodeForLayout.transcription &&
    ['image', 'video', 'audio', 'text'].includes(composerNodeForLayout.kind) &&
    (composerActive.kind === 'stack' || !composerIsImportedMedia)
      ? expandedComposerStack
        ? stackComposerPosition(
            composerScreenBounds,
            size,
            composerNodeForLayout.kind === 'video' ? 512 : composerNodeForLayout.kind === 'image' ? 680 : 512,
            160,
          )
        : slotComposerPosition(
            composerScreenBounds,
            size,
            composerNodeForLayout.kind === 'video' ? 512 : composerNodeForLayout.kind === 'image' ? 680 : 512,
            composerNodeForLayout.kind === 'image' || composerNodeForLayout.kind === 'video'
              ? // A failure summary needs room beside the prompt, not instead of it.
                composerShowsFailure
                ? 260
                : 200
              : 160,
            64,
            active?.id === composerActive.id && activePosition && active.assetId && !active.stackId
              ? Math.max(NODE_TOOLBAR_MIN_TOP, mediaToolbarAboveTop)
              : // An empty media card shows its floating upload chip above the node.
                active?.id === composerActive.id &&
                  activePosition &&
                  !active.assetId &&
                  (active.kind === 'image' || active.kind === 'video')
                ? emptyControlsTop
                : undefined,
          )
      : undefined;
  const composerLayout =
    defaultComposerLayout && composerActive?.id === justCreated?.ids[0] && !expandedComposerStack
      ? (justCreated?.layout?.editor ?? defaultComposerLayout)
      : defaultComposerLayout;
  // A toolbar flipped below its node must not land on the node's prompt editor.
  const composerRect =
    composerLayout && composerNodeForLayout && !composerNodeForLayout.edit
      ? {
          left: composerLayout.left,
          top: composerLayout.top,
          width: composerLayout.width,
          height:
            'maxHeight' in composerLayout && typeof composerLayout.maxHeight === 'number'
              ? composerLayout.maxHeight
              : 412,
        }
      : undefined;
  const activeToolbarTop = (aboveTop: number, height: number) =>
    activeScreenRect
      ? nodeToolbarTop({ aboveTop, node: activeScreenRect, height, canvasHeight: size.height, avoid: composerRect })
      : Math.max(NODE_TOOLBAR_MIN_TOP, aboveTop);
  // The pin and upload controls have different heights. Align their centers
  // using the taller control and leave the title clear of both.
  const emptyControlsCenter = emptyControlsTop + mediaToolbarHeight / 2;
  const creationMenuWidth = menu?.toolbar ? 192 : 230;
  const menuSource =
    menu?.sources.length === 1 && !menu.context && !menu.toolbar
      ? project.nodes.find(node => node.id === menu.sources[0])
      : undefined;
  const contextMember = menu?.contextVariantMemberId
    ? project.nodes.find(node => node.id === menu.contextVariantMemberId)
    : undefined;
  const contextStackMember =
    contextMember?.stackId && project.nodes.some(node => node.id === contextMember.stackId && node.kind === 'stack')
      ? contextMember
      : undefined;
  const contextVariant =
    contextMember?.kind === 'image' && contextMember.assetId && project.assets[contextMember.assetId]?.kind === 'image'
      ? contextMember
      : undefined;
  const copySelectedNodes = (nodeIds: string[]) => {
    const snapshot = snapshotCanvasClipboard(project, nodeIds);
    clipboard.current = snapshot;
    clipboardSequence.current = undefined;
    nodeCopyPending.current = window.studio
      .copyCanvasNodes({ sourceProjectId: project.id, nodeIds })
      .then(info => {
        if (clipboard.current === snapshot) clipboardSequence.current = info.sequence;
        notify(menuCopy.nodesCopied(snapshot.nodes.length));
      })
      .catch(error => notify(String(error).replace(/^Error: /, '')));
  };
  // Markdown links the Agent chat already renders and the Agent can read the nodeId from.
  const copyNodeLinks = (nodeIds: string[]) => {
    const text = nodeIds
      .map(id => {
        const node = project.nodes.find(n => n.id === id)!;
        const label = (node.title || node.kind).replace(/[[\]]/g, '');
        return `[${label}](${canvasNodeLink(project.id, id)})`;
      })
      .join('\n');
    void window.studio.copyText(text).then(
      () => notify(menuCopy.nodeLinksCopied),
      () => notify(menuCopy.copyFailed),
    );
  };
  const pasteAt = (point: { x: number; y: number }) => {
    const projectId = latestProject.current.id;
    const epoch = pickerScope.current.epoch;
    const request = insertion.begin(false);
    if (!request) return;
    const folder = props.openFolderId;
    nodePastePending.current = nodePastePending.current.then(async () => {
      try {
        await nodeCopyPending.current;
        if (latestProject.current.id !== projectId || pickerScope.current.epoch !== epoch) return;
        if (folder !== latestViewFolder.current?.id) return;
        const pasted = await onPasteResource?.(point, request);
        if (pasted?.kind === 'imported') return;
        if (pasted?.kind === 'empty') return;
        const info = await window.studio.canvasClipboardInfo();
        if (!info || latestProject.current.id !== projectId || pickerScope.current.epoch !== epoch) return;
        const snapshot = clipboard.current;
        const current = await window.studio.loadProject();
        if (current.id !== projectId || latestProject.current.id !== projectId || pickerScope.current.epoch !== epoch)
          return;
        const hidden = resultBatchProjection(current).hidden;
        const occupied = [
          ...canvasFitBounds(
            current.nodes.filter(node => !hidden.has(node.id)),
            expandedStackIds,
          ),
          ...(activeResultPlacement?.cards ?? []),
        ];
        const local =
          info.sourceProjectId === projectId &&
          snapshot?.projectId === projectId &&
          clipboardSequence.current === info.sequence;
        let saved: Project | void;
        let nodeIds: string[];
        if (local) {
          if (folder !== latestViewFolder.current?.id) return;
          const result = pasteCanvasClipboard(current, snapshot, point, request.intent ? [] : occupied, locale);
          if (result.command.type === 'batch' && request.intent) result.command.insert = request.intent;
          saved = await dispatch(result.command);
          nodeIds = result.nodeIds;
        } else {
          const result = await window.studio.pasteCanvasNodes({
            projectId,
            sequence: info.sequence,
            point,
            occupied,
            insert: request.intent,
            parentId: folder,
          });
          saved = result.project;
          nodeIds = result.nodeIds;
        }
        if (
          saved &&
          !latestPicker.current &&
          pickerScope.current.epoch === epoch &&
          latestProject.current.id === projectId &&
          request.valid()
        ) {
          setSelection(nodeIds);
          request.reveal(saved.nodes.filter(n => nodeIds.includes(n.id)));
        }
      } catch (error) {
        notify(
          String(error)
            .replace(/^Error: /, '')
            .replace(/^Error invoking remote method '[^']+':\s*/, '')
            .replace(/^Error:\s*/, ''),
        );
      }
    });
  };
  const selectedContextNode = selection.length === 1 ? project.nodes.find(node => node.id === selection[0]) : undefined;
  const contextOpen = Boolean(menu?.context);
  useEffect(() => {
    if (!contextOpen) return;
    setContextCanPaste(false);
    void window.studio.canPasteClipboardResource().then(setContextCanPaste);
  }, [contextOpen]);
  const contextImageNode = menu?.contextVariantMemberId
    ? contextVariant
    : selectedContextNode &&
        effectiveMediaNode(project, selectedContextNode).kind === 'image' &&
        effectiveMediaNode(project, selectedContextNode).assetId
      ? selectedContextNode
      : undefined;
  const menuVisibleLeft = props.drawer ? (document.querySelector('.drawer')?.getBoundingClientRect().right ?? 380) : 0;
  // The canvas already lives in the flexed workspace beside the Agent panel.
  const menuVisibleRight = size.width;
  const toolbarVisibleLeft = Math.max(
    menuVisibleLeft,
    document.querySelector('.left-toolbar')?.getBoundingClientRect().right ?? 0,
  );
  const toolbarAvailableWidth = menuVisibleRight - toolbarVisibleLeft - 2 * NODE_TOOLBAR_GAP;
  let selectionToolbarStyle: { left: number; top: number; maxWidth: number } | undefined;
  if (selectionToolbarBounds) {
    const { x, y } = worldToScreen(selectionToolbarBounds, viewport);
    const { width, height, titleRise } = measuredToolbarSize;
    const nodeWidth = selectionToolbarBounds.width * viewport.zoom;
    const aboveTop = y - titleRise - height - NODE_TOOLBAR_GAP;
    const top = nodeToolbarTop({
      aboveTop,
      node: { left: x, top: y, width: nodeWidth, height: selectionToolbarBounds.height * viewport.zoom },
      height,
      canvasHeight: size.height,
    });
    selectionToolbarStyle = {
      left: nodeToolbarLeft({
        center: x + (showMultiSelection ? nodeWidth : width) / 2,
        width,
        minLeft: toolbarVisibleLeft,
        maxRight: menuVisibleRight,
      }),
      // A selection taller than the viewport may have no room above or
      // below. In that case keep the toolbar below the title band.
      top: Math.max(
        NODE_TOOLBAR_MIN_TOP,
        Math.min(
          top < y && top + height > y - titleRise ? y + NODE_TOOLBAR_GAP : top,
          size.height - height - NODE_TOOLBAR_GAP,
        ),
      ),
      maxWidth: toolbarAvailableWidth,
    };
  }
  const menuLeftOfSource = menuSource
    ? worldToScreen(menuSource, viewport).x - creationMenuWidth - 24 * viewport.zoom - 8
    : undefined;
  const creationMenuLeft =
    menu &&
    menuLeftOfSource !== undefined &&
    menu.x + creationMenuWidth > menuVisibleRight - 8 &&
    menuLeftOfSource >= menuVisibleLeft + 8
      ? menuLeftOfSource
      : menu
        ? Math.max(menuVisibleLeft + 8, Math.min(menu.x, menuVisibleRight - creationMenuWidth - 8))
        : 8;
  const stackContext = false;
  const showCreateItems = !stackContext && !(menu?.context && selectedContextNode?.kind === 'html');
  const creationMenuLabel = stackContext
    ? menuCopy.stackActions
    : menu?.sources.length
      ? menuCopy.generateFromReference
      : menuCopy.addNode;
  const createStickyFromMenu = () => createKindFromMenu('text', 'sticky');
  const createKindFromMenu = (kind: AddNodeDrawerKind, style?: 'sticky') => {
    if (!menu || creatingFromMenuRef.current) return;
    creatingFromMenuRef.current = true;
    setCreatingFromMenu(true);
    const requested = menu;
    void onCreate(
      kind,
      requested.world.x,
      requested.world.y,
      style ? [] : requested.sources,
      Boolean(requested.toolbar),
      style ? undefined : requested.sourceMemberId,
      style ? undefined : requested.sourceOutputIndex,
      style,
    )
      .then(created => {
        if (created) setMenu(current => (current === requested ? undefined : current));
      })
      .catch(error => notify(String(error).replace(/^Error: /, '')))
      .finally(() => {
        creatingFromMenuRef.current = false;
        setCreatingFromMenu(false);
      });
  };
  const minimapNodes = useMemo(
    () =>
      minimapProjection(
        nodes,
        hiddenNodes,
        expandedStackIds,
        activeResultBatch && activeResultPlacement
          ? { root: activeResultBatch.root, cards: activeResultPlacement.cards }
          : undefined,
      ),
    [nodes, hiddenNodes, expandedStackKey, activeResultBatch, activeResultPlacement],
  );
  // Entering a folder fits its contents; going back restores the board view the user left.
  const folderReturnViewport = useRef<Viewport>(undefined);
  const enterFolder = (id: string | undefined) => {
    if (id && !latestViewFolder.current) folderReturnViewport.current = latestViewport.current;
    setSelection([]);
    setOpenFolderId(id);
    if (!id && folderReturnViewport.current) {
      onViewport(folderReturnViewport.current);
      folderReturnViewport.current = undefined;
      return;
    }
    const visibleProject = withoutWorkFiles(latestProject.current);
    const shown = folderProjection(visibleProject.nodes, id);
    const visible = visibleProject.nodes.filter(node => !shown.hidden.has(node.id)).map(folderFootprint);
    if (visible.length) requestAnimationFrame(() => fitVisible(canvasFitBounds(visible, expandedStackIds), 100, 1));
  };
  useEffect(() => {
    folderReturnViewport.current = undefined;
  }, [project.id]);
  // The titlebar owns the slot after the project name; the open folder's path continues it.
  const [folderPathSlot, setFolderPathSlot] = useState<Element | null>(null);
  useEffect(() => setFolderPathSlot(document.querySelector('.titlebar-folder-slot')), [project.id]);
  const nodeAction: typeof onAction = (node, action, ...rest) =>
    action === 'open-folder' ? enterFolder(node.id) : mediaNodeAction(node, action, ...rest);
  // Current actions are independent of a retained scene's render snapshot.
  const sceneActions = useCommittedCallbacks({
    onStart: start,
    onFit: fitVisible,
    onDerive: derive,
    onChangeStack: changeStack,
    onPlace: resultPlacementFor,
    onBeginInput: beginInputConnect,
    onPickInput: pickInputReference,
    onToggleReference: toggleReference,
    onAction: nodeAction,
    onViewport,
    onSelection: setSelection,
    onNotify: notify,
    dispatch,
  });
  type RetainedShell = {
    node: CanvasNode;
    shell: ReactNode;
    identity: readonly unknown[];
    viewport: Viewport;
    placeholder: boolean | undefined;
    renderWebpage: boolean;
  };
  // Built lazily for painted skeletons and cached per node object, so an unchanged card keeps its
  // element identity (React skips it while panning an overview of thousands of skeletons) and a
  // replaced node's element is released. A map over every display node per commit leaked
  // ~1.4 MB per commit on a 5000-node canvas (11-13 stress).
  const skeletonCards = useRef(new WeakMap<CanvasNode, ReactNode>());
  const skeletonElement = (node: CanvasNode) => {
    let card = skeletonCards.current.get(node);
    if (!card) skeletonCards.current.set(node, (card = skeletonCard(node, sceneActions.onStart)));
    return card;
  };
  const retainedShells = useRef(new globalThis.Map<string, RetainedShell>());
  const cardSceneIdentity = [
    locale,
    props.agentEditingNodeId,
    project,
    canvasProject,
    nodes,
    displayNodes,
    selection,
    referencePicker,
    referenceBoxSelection,
    inputReferenceTargetId,
    inputReferenceSlot,
    inputReferenceSelection,
    expandedStackKey,
    expandedResultBatchId,
    revealedStackId,
    stackPreferences.collapsed,
    pickingReference,
    suspended,
    size,
    membersByStack,
    connectedOutputIndicesByNode,
    tasksByNode,
    shotCounts,
    resultBatches,
    activeResultPlacement,
    visualGroupFrames,
    active?.id,
    stackMediaRenderers,
    renderStackTools,
    results.unread,
    results.view,
    gesture.current?.type,
    gesture.current?.type === 'move' ? gesture.current.grabbedNodeId : undefined,
  ];
  // Camera translation and in-pinch residual scale only change culling; edge
  // geometry follows layout zoom, matching the CSS port/output spacing.
  const edgePaths = useMemo(
    () =>
      projectedEdges.map(({ edge, source: a, target: b, projected }) => {
        const { ax, ay, bx, by, dx, d } = edgeGeometry(edge, a, b, viewport.zoom);
        const element =
          viewport.zoom < 0.2 ? (
            <path key={edge.id} d={d} className='edge-line' style={{ pointerEvents: 'none' }} />
          ) : (
            <g
              key={edge.id}
              data-source-member-id={edge.sourceMemberId}
              data-source-output-index={edge.sourceOutputIndex}
            >
              <path
                d={d}
                className='edge-line'
                style={edge.storyRelation ? { stroke: '#c1c7aa', strokeDasharray: '7 4' } : undefined}
              />
              {edge.storyRelation && (
                <path
                  d={`M ${bx - 10} ${by - 5} L ${bx - 3} ${by} L ${bx - 10} ${by + 5}`}
                  fill='none'
                  stroke='#c1c7aa'
                  strokeWidth={2}
                  style={{ pointerEvents: 'none' }}
                />
              )}
              {edge.storyRelation && (
                <text
                  x={(ax + bx) / 2}
                  y={(ay + by) / 2 - 8}
                  textAnchor='middle'
                  fill='#d4ddc4'
                  fontSize={13}
                  style={{ paintOrder: 'stroke', stroke: '#141614', strokeWidth: 4, pointerEvents: 'none' }}
                >
                  {t(`canvasEdge.story.${edge.storyRelation}`)}
                </text>
              )}
              <path
                d={d}
                className='edge-hit'
                onDoubleClick={e => {
                  e.stopPropagation();
                  if (latestPicker.current) return;
                  if (projected) {
                    sceneActions.onNotify({ id: 'canvasEdge.editBatchReference' });
                    return;
                  }
                  try {
                    void sceneActions.dispatch(
                      b.kind === 'video' && edge.role !== 'derived' && videoFrameCount(b.config?.mode)
                        ? videoInputCommand(project, b.id, {
                            type: 'remove',
                            edgeId: edge.id,
                          })
                        : { type: 'delete_edges', ids: [edge.id] },
                    );
                  } catch (error) {
                    sceneActions.onNotify(String(error).replace(/^Error: /, ''));
                  }
                }}
              >
                <title>
                  {projected
                    ? t('canvasEdge.batchReference')
                    : t('canvasEdge.disconnect', {
                        label: edge.storyRelation
                          ? t(`canvasEdge.story.${edge.storyRelation}`)
                          : edge.sourceMemberId
                            ? t('reference.fixed', {
                                title: nodesById.get(edge.sourceMemberId)?.title ?? t('canvasEdge.versionUnavailable'),
                              })
                            : edge.sourceOutputIndex !== undefined
                              ? t('canvasEdge.output', { index: edge.sourceOutputIndex + 1 })
                              : t('canvasEdge.reference'),
                      })}
                </title>
              </path>
              {edge.sourceOutputIndex !== undefined && (
                <g className='edge-output-slot-label' transform={`translate(${(ax + bx) / 2}, ${(ay + by) / 2})`}>
                  <rect x={-25} y={-9} width={50} height={18} rx={9} />
                  <text textAnchor='middle' dominantBaseline='central'>
                    {t('canvasEdge.output', { index: edge.sourceOutputIndex + 1 })}
                  </text>
                </g>
              )}
            </g>
          );

        return { ax, ay, bx, by, dx, element };
      }),
    [projectedEdges, viewport.zoom, project, nodesById, sceneActions.dispatch, sceneActions.onNotify, t],
  );
  const generationNavigator =
    !pickingReference && !suspended && props.onLocate ? (
      <GenerationNavigator
        key={`generation-navigator:${project.id}`}
        project={project}
        unread={results.unread}
        onView={results.view}
        onLocate={props.onLocate}
        notify={notify}
      />
    ) : null;
  return (
    <PromptGenerationProvider project={project}>
      <div
        className={
          'canvas ' +
          (dragOver ? 'drag-over' : '') +
          (pickingReference ? ' reference-picker-active' : '') +
          (multiDerive ? ' canvas-multi-selection' : '') +
          (props.imageEditing ? ' canvas-image-editing' : '')
        }
        ref={ref}
        data-testid='canvas'
        data-compact-controls={size.width < 440 || undefined}
        tabIndex={-1}
        inert={suspended}
        aria-label={
          referencePicker ? '选择元素参考画布' : inputReferenceTargetId ? t('reference.chooseCanvas') : undefined
        }
        style={canvasBackgroundStyle(viewport)}
        onPointerDownCapture={e => {
          if (isCanvasInteractionBlocked(e.target)) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          // This portal is the dialog's own dismiss control, outside inert canvas.
          if (latestSuspended.current) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          // Finish the previous wheel frame before a new hit/drag gesture starts.
          flushSync(() => viewportInput.flush());
          if (!latestPicker.current && !latestInputReference.current) return;
          // These native buttons own their click; they are not node drag targets.
          if ((e.target as Element).closest('.input-reference-batch-outputs')) return;
          const id = (e.target as Element).closest(
            '[data-input-reference-node-id],[data-reference-node-id],[data-node-id]',
          );
          const nodeId =
            id?.getAttribute('data-input-reference-node-id') ??
            id?.getAttribute('data-reference-node-id') ??
            id?.getAttribute('data-node-id');
          if (nodeId)
            (latestPicker.current ? startReference : start)(
              e,
              latestProject.current.nodes.find(node => node.id === nodeId),
            );
        }}
        onClickCapture={e => {
          if (isCanvasInteractionBlocked(e.target)) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          if (latestSuspended.current) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          if ((e.target as Element).closest('.input-reference-batch-outputs')) return;
          if (
            (latestPicker.current || latestInputReference.current) &&
            (e.target as Element).closest('[data-node-id]')
          ) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        onDoubleClickCapture={e => {
          if (isCanvasInteractionBlocked(e.target)) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          if (
            latestPicker.current ||
            latestSuspended.current ||
            (latestInputReference.current && !(e.target as Element).closest('.node-composer'))
          ) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        onInputCapture={e => {
          if (
            (latestPicker.current || latestInputReference.current) &&
            (e.target as Element).closest('[data-node-id]')
          ) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        onChangeCapture={e => {
          if (
            (latestPicker.current || latestInputReference.current) &&
            (e.target as Element).closest('[data-node-id]')
          ) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        onPlayCapture={e => {
          if ((latestPicker.current || latestSuspended.current) && e.target instanceof HTMLMediaElement)
            e.target.pause();
        }}
        onCopyCapture={e => {
          if (latestPicker.current) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        onCutCapture={e => {
          if (latestPicker.current) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        onPasteCapture={e => {
          if (latestPicker.current || latestInputReference.current || latestSuspended.current) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          if (
            isEditing(e.target) ||
            document.querySelector('[role="dialog"]') ||
            (e.target instanceof Element &&
              e.target.closest('.agent-panel,.drawer,.node-composer,.popover,.pin-control,.pin-bar,.canvas-overlay'))
          )
            return;
          e.preventDefault();
          e.stopPropagation();
          pasteAt(screenToWorld(lastPointer.current, latestViewport.current));
        }}
        onDragStartCapture={e => {
          if (latestPicker.current) {
            e.preventDefault();
            e.stopPropagation();
          }
        }}
        onPointerDown={e => start(e)}
        onPointerMove={pointerMove}
        onPointerUp={end}
        onPointerCancel={e => {
          if (gesture.current?.pointerId === e.pointerId) cancelGesture();
        }}
        onLostPointerCapture={e => {
          if (gesture.current?.pointerId === e.pointerId) interruptGesture();
        }}
        onDoubleClick={e => {
          if (isCanvasInteractionBlocked(e.target)) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          if (
            e.button === 0 &&
            !pendingCommit.current &&
            !(e.target as Element).closest('.node,.canvas-overlay,.node-composer')
          )
            openMenu(localPoint(e));
        }}
        onContextMenu={e => {
          if (isCanvasInteractionBlocked(e.target)) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          if (
            latestPicker.current ||
            (latestInputReference.current && !(e.target as Element).closest('.node-composer')) ||
            latestSuspended.current
          ) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          const editable = (e.target as Element).closest('input,textarea,[contenteditable="true"]');
          // A sticky note's body is a textarea; only an active edit keeps the native text menu.
          if (editable && !(editable.matches('.sticky-text') && document.activeElement !== editable)) return;
          e.preventDefault();
          if (suppressContext.current || gesture.current?.moved) {
            suppressContext.current = false;
            return;
          }
          const targetId =
            (e.target as Element).closest('[data-node-id]')?.getAttribute('data-node-id') ?? contextNodeId.current;
          const ids = targetId && !selection.includes(targetId) ? [targetId] : selection;
          if (targetId) setSelection(ids);
          const stackMemberId = (e.target as Element).closest('[data-stack-member]')?.getAttribute('data-stack-member');
          const stackMember =
            targetId && stackMemberId
              ? latestProject.current.nodes.find(node => node.id === stackMemberId && node.stackId === targetId)
              : undefined;
          const variantCard = (e.target as Element).closest('[data-result-batch-card]');
          const variantIndex = variantCard ? Number(variantCard.getAttribute('data-result-batch-card')) : undefined;
          const contextVariantMemberId =
            stackMember?.id ??
            (targetId && variantIndex !== undefined && Number.isInteger(variantIndex)
              ? resultBatches.roots.get(targetId)?.members[variantIndex]?.id
              : undefined);
          if (!gesture.current || gesture.current.type === 'pan')
            openMenu(localPoint(e), ids, true, false, undefined, undefined, contextVariantMemberId);
        }}
        onDragOver={e => {
          e.preventDefault();
          if (latestPicker.current || latestInputReference.current || latestSuspended.current) {
            e.dataTransfer.dropEffect = 'none';
            return;
          }
          setDragOver(true);
        }}
        onDragLeave={e => {
          if (!ref.current?.contains(e.relatedTarget as Node)) setDragOver(false);
        }}
        onDrop={async e => {
          e.preventDefault();
          if (latestPicker.current || latestInputReference.current || latestSuspended.current) {
            e.stopPropagation();
            return;
          }
          setDragOver(false);
          const point = screenToWorld(localPoint(e), viewport);
          const files = [...e.dataTransfer.files];
          const paths = await Promise.all(files.map(file => Promise.resolve(window.studio.getPathForFile(file)))).catch(
            (error: Error) => {
              notify(error.message);
              return undefined;
            },
          );
          if (!paths) return;
          const dropped = files.map((file, index) => ({ file, path: paths[index] })).filter(item => item.path);
          const extension = (path: string) => (path.match(/\.[^.\\/]+$/)?.[0] ?? '').toLowerCase();
          const agentPaths = dropped
            .filter(item => agentFileExtensions.has(extension(item.path)))
            .map(item => item.path);
          const imports = dropped.filter(item => !agentFileExtensions.has(extension(item.path)));
          if (agentPaths.length && props.onAgentTask) {
            props.onAgentTask(agentFileTask(agentPaths), true);
            notify(`已交给 Agent：${agentPaths.map(path => path.split(/[\\/]/).at(-1) || path).join('、')}`);
          }
          if (imports.length) {
            let x = point.x;
            const ghosts = imports.map(({ file, path }) => {
              const width = ghostVideoExtensions.has(extension(path)) ? 356 : 200;
              const ghost = { id: uid(), name: file.name, size: file.size, x, y: point.y, width, height: 200 };
              x += width + 24;
              return ghost;
            });
            setImportGhosts(current => [...current, ...ghosts]);
            const ids = new Set<string>(ghosts.map(ghost => ghost.id));
            void onImport(
              imports.map(item => item.path),
              point,
            ).finally(() => setImportGhosts(current => current.filter(ghost => !ids.has(ghost.id))));
          }
        }}
      >
        {showMultiSelection && bounds && (
          <div
            className='multi-selection-bounds'
            aria-hidden='true'
            style={{
              left: worldToScreen(bounds, viewport).x,
              top: worldToScreen(bounds, viewport).y,
              width: bounds.width * viewport.zoom,
              height: bounds.height * viewport.zoom,
            }}
          />
        )}
        <div data-canvas-world='' className='canvas-camera' style={cameraStyle(viewport)}>
          <div className='canvas-world' style={worldVars(viewport)}>
            {visualGroupFrames
              .filter(frame => frame.extended)
              .map(frame => (
                <div
                  key={frame.groupId}
                  className='result-batch-group-frame'
                  data-result-batch-group-frame={frame.groupId}
                  style={{
                    left: frame.bounds.x,
                    top: frame.bounds.y,
                    width: frame.bounds.width,
                    height: frame.bounds.height,
                  }}
                  aria-hidden='true'
                />
              ))}
            {showEdges && (
              <svg className='edges'>
                <defs>
                  <marker id='edge-arrow' markerWidth='6' markerHeight='6' refX='5' refY='3' orient='auto'>
                    <path d='M0,0 L6,3 L0,6' fill='#656565' />
                  </marker>
                </defs>
                {edgePaths
                  .filter(path => canvasCurveVisible(path.ax, path.ay, path.bx, path.by, path.dx, viewport, size))
                  .map(path => path.element)}
              </svg>
            )}
            {importGhosts.map(ghost => (
              <div
                key={ghost.id}
                className='canvas-import-ghost'
                role='status'
                style={{ left: ghost.x, top: ghost.y, width: ghost.width, height: ghost.height }}
              >
                <LoaderCircle className='spin' size={20} aria-hidden='true' />
                <strong>{t('desktop.importingMedia')}</strong>
                <span>{ghost.name}</span>
                <small>{ghostSize(ghost.size)}</small>
              </div>
            ))}
            <CanvasCardScene
              projectId={project.id}
              viewport={viewport}
              displayNodes={displayNodes}
              size={size}
              selection={referencePicker ? referenceSelection : selection}
              pinned={
                referencePicker
                  ? []
                  : [
                      ...visualGroupFrames.map(frame => frame.groupId),
                      ...(expandedResultBatchId ? [expandedResultBatchId] : []),
                      ...(selectedMemberSlot ? [selectedMemberSlot.id] : []),
                      ...(gesture.current?.type === 'move' ? [gesture.current.grabbedNodeId] : []),
                    ]
              }
              activeIds={
                new Set([
                  ...(selection.length === 1 ? selection : []),
                  ...expandedStackIds,
                  ...(expandedResultBatchId ? [expandedResultBatchId] : []),
                  ...(gesture.current?.type === 'move' ? [gesture.current.grabbedNodeId] : []),
                ])
              }
              expandedStackIds={expandedStackIds}
              identity={cardSceneIdentity}
              preciseViewport={Boolean(pickingReference || displayNodes.some(node => node.kind === 'stack'))}
              render={({
                viewport,
                imageZoom,
                paintedNodes,
                skeletonNodes,
                visibleIds,
                webpagePreviewIds,
                placeholders,
              }) => {
                // Card handlers below share this callback's closure context. Both maps are cleared before
                // returning: otherwise each new shell pins the previous map, whose shells pin the one
                // before, retaining every past render (~0.2 MB per commit on 5000 nodes, 11-13 stress).
                let previousShells: Map<string, RetainedShell> | undefined = retainedShells.current;
                let nextShells: Map<string, RetainedShell> | undefined = new globalThis.Map<string, RetainedShell>();
                const scene = (
                  <>
                    {paintedNodes.map(node => {
                      const key = project.id + ':' + node.id;
                      const visible = visibleIds.has(node.id);
                      const renderWebpage = webpagePreviewIds.has(node.id);
                      const cached = previousShells!.get(key);
                      // A hidden card keeps its last visible element: the same reference lets
                      // React skip the subtree instead of rerendering it for every viewport.
                      // Reveal batches change visibility, not the already painted cards.
                      // Reuse their element trees as well as hidden trees. Exact viewport
                      // and all scene dependencies still invalidate screen-positioned UI.
                      const reuse =
                        cached?.node === node &&
                        (!visible ||
                          (cached.placeholder === placeholders.get(node.id) &&
                            cached.renderWebpage === renderWebpage &&
                            cached.viewport.x === viewport.x &&
                            cached.viewport.y === viewport.y &&
                            cached.viewport.zoom === viewport.zoom &&
                            cached.identity.length === cardSceneIdentity.length &&
                            cached.identity.every((value, index) => Object.is(value, cardSceneIdentity[index]))));
                      const shell = reuse ? (
                        cached.shell
                      ) : (
                        <div
                          className='canvas-node-shell'
                          data-unread-result={results.unread(node) || undefined}
                          data-result-batch-visual-group={
                            visualGroupFrames.some(frame => frame.groupId === node.id && frame.extended) || undefined
                          }
                          // Clicking a result card counts as viewing it; stack members are marked one by one in StackView.
                          onClickCapture={() => {
                            if (node.kind !== 'stack') results.view(node);
                          }}
                          onFocusCapture={event => {
                            if (
                              node.kind === 'text' &&
                              (event.target as Element).closest('.text-content,.text-editor,.sticky-text')
                            )
                              results.view(node);
                          }}
                          onPlayCapture={() => {
                            if (node.kind !== 'stack') results.view(node);
                          }}
                        >
                          <div
                            className='canvas-node-content'
                            inert={pickingReference}
                            aria-hidden={pickingReference ? true : undefined}
                          >
                            {placeholders.get(node.id) ? (
                              <article
                                className={`node canvas-node-placeholder${selection.includes(node.id) ? ' selected' : ''}`}
                                data-node-id={node.id}
                                data-node-placeholder='true'
                                aria-label={node.title}
                                style={{ left: node.x, top: node.y, width: node.width, height: node.height }}
                                onPointerDown={event => sceneActions.onStart(event, node)}
                                onDoubleClick={event => {
                                  event.stopPropagation();
                                  if (!pickingReference) sceneActions.onFit([node], 100, 1);
                                }}
                              >
                                <span>{node.title}</span>
                              </article>
                            ) : node.kind === 'stack' ? (
                              <StackCard
                                node={node}
                                members={membersByStack.get(node.id) ?? EMPTY_STACK_MEMBERS}
                                assets={project.assets}
                                tasks={project.tasks}
                                zoom={viewport.zoom}
                                viewportX={viewport.x}
                                viewportY={viewport.y}
                                viewportWidth={size.width}
                                viewportHeight={size.height}
                                selected={!referencePicker && selection.includes(node.id)}
                                onPointerDown={e => sceneActions.onStart(e, node)}
                                expanded={expandedStackIds.has(node.id)}
                                isUnread={results.unread}
                                onView={results.view}
                                selectedMemberIds={selection}
                                onSelectMember={member => {
                                  if (
                                    pickingReference ||
                                    latestSuspended.current ||
                                    pendingCommit.current ||
                                    gesture.current
                                  )
                                    return;
                                  setMenu(undefined);
                                  sceneActions.onSelection([member.id]);
                                }}
                                onConnect={e => sceneActions.onStart(e, node, 'connect')}
                                onConnectMember={(e, member) => sceneActions.onStart(e, node, 'connect', member.id)}
                                onInputConnect={e => sceneActions.onStart(e, node, 'connect-input')}
                                onSelectInput={() => sceneActions.onBeginInput(node)}
                                onDerive={() => sceneActions.onDerive(node)}
                                onDeriveMember={member => sceneActions.onDerive(node, member.id)}
                                onResize={e => sceneActions.onStart(e, node, 'resize')}
                                renderMedia={stackMediaRenderers.get(node.id)}
                                renderTools={renderStackTools}
                                onDownload={member => sceneActions.onAction(member, 'download')}
                                onPreview={member => sceneActions.onAction(member, 'preview')}
                                onDelete={member => {
                                  if (!pickingReference && !pendingCommit.current)
                                    sceneActions.onAction(member, 'delete');
                                }}
                                onCancelTask={task => {
                                  if (pickingReference || suspended || pendingCommit.current) return;
                                  void window.studio
                                    .cancelTask(task.id, project.id)
                                    .catch(error => sceneActions.onNotify(String(error).replace(/^Error: /, '')));
                                }}
                                onPrimary={member => {
                                  if (!pickingReference && !pendingCommit.current && !node.locked)
                                    void sceneActions.dispatch(selectPrimaryCommand(project, node.id, member.id));
                                }}
                                onOpen={() => {
                                  if (!pickingReference && !pendingCommit.current) {
                                    setMenu(undefined);
                                    if (node.stackInline) {
                                      const generatedBatch = node.stackOrigin === 'generated-batch';
                                      // Only generated batches open as a browser; manual stacks keep their editor.
                                      sceneActions.onSelection(generatedBatch ? [] : [node.id]);
                                      const opening = !expandedStackIds.has(node.id);
                                      if (
                                        revealedStackId === node.id &&
                                        stackPreferences.isCollapsed(node.id, generatedBatch)
                                      )
                                        setRevealedStackId(undefined);
                                      else stackPreferences.toggle(node.id, generatedBatch);
                                      if (opening) {
                                        const footprint = visibleSelectionBounds(node, project.nodes, node.id);
                                        const bounds = {
                                          x: node.x,
                                          y: node.y,
                                          width: footprint.width,
                                          height: footprint.height,
                                        };
                                        const frame = ref.current?.getBoundingClientRect();
                                        const panel = ref.current
                                          ?.closest('.workspace')
                                          ?.querySelector('.drawer:not(.history-panel-backdrop)')
                                          ?.getBoundingClientRect();
                                        const drawerRight =
                                          frame && panel
                                            ? Math.max(0, Math.min(size.width, panel.right - frame.left))
                                            : 0;
                                        const current = latestViewport.current;
                                        const next = panViewportToRevealBounds(bounds, current, {
                                          left: Math.max(64, drawerRight + 24),
                                          top: 64,
                                          right: size.width - 24,
                                          bottom: size.height - 64,
                                        });
                                        if (!next) sceneActions.onFit([bounds], 64, current.zoom);
                                        else if (next !== current) sceneActions.onViewport(next);
                                      }
                                    } else {
                                      sceneActions.onSelection([node.id]);
                                    }
                                  }
                                }}
                              />
                            ) : (
                              <NodeCard
                                agentEditing={props.agentEditingNodeId === node.id}
                                renderTextPreview={
                                  node.kind === 'html'
                                    ? renderWebpage
                                    : node.kind !== 'text' || cardIntersectsViewport(node, viewport, size)
                                }
                                onWebpageHeight={
                                  node.html
                                    ? (height, content, width) =>
                                        setWebpageHeights(current => {
                                          const old = current[node.id];
                                          if (
                                            old &&
                                            old.height === height &&
                                            old.content === content &&
                                            old.width === width
                                          )
                                            return current;
                                          return { ...current, [node.id]: { content, width, height } };
                                        })
                                    : undefined
                                }
                                shotStackCount={shotCounts.get(node.id) ?? 0}
                                onShotStack={() => void sceneActions.onChangeStack(undefined, node.id)}
                                projectId={project.id}
                                node={node}
                                resultBatch={resultBatches.roots.get(node.id)}
                                resultBatchAssets={
                                  resultBatches.roots.has(node.id)
                                    ? Object.fromEntries(
                                        resultBatches.roots
                                          .get(node.id)!
                                          .members.map(member => [member.assetId!, project.assets[member.assetId!]]),
                                      )
                                    : undefined
                                }
                                coverAsset={
                                  node.edit?.coverAssetId ? project.assets[node.edit.coverAssetId] : undefined
                                }
                                exportStale={node.edit ? editExportStale(project, node) : undefined}
                                folder={folderSummaries.get(node.id)}
                                resultBatchExpanded={expandedResultBatchId === node.id}
                                resultBatchCards={
                                  expandedResultBatchId === node.id ? activeResultPlacement?.cards : undefined
                                }
                                onToggleResultBatch={() => {
                                  if (pickingReference || pendingCommit.current || gesture.current) return;
                                  const batch = resultBatches.roots.get(node.id);
                                  if (!batch) return;
                                  if (expandedResultBatchId === node.id) {
                                    setExpandedResultBatchId(undefined);
                                    return;
                                  }
                                  try {
                                    const placement = sceneActions.onPlace(batch);
                                    const groupFrames = batchGroupFrames(batch.root, placement, nodes);
                                    const currentlyVisible = displayNodes
                                      .filter(other => {
                                        if (other.id === node.id || other.kind === 'group') return false;
                                        const position = worldToScreen(other, latestViewport.current);
                                        return (
                                          position.x < size.width &&
                                          position.x + other.width * latestViewport.current.zoom > 0 &&
                                          position.y < size.height &&
                                          position.y + other.height * latestViewport.current.zoom > 0
                                        );
                                      })
                                      .map(other => ({
                                        x: other.x,
                                        y: other.y,
                                        width: other.width,
                                        height: other.height,
                                      }));
                                    setExpandedResultBatchId(node.id);
                                    setMenu(undefined);
                                    // An expanded batch is a media browser, not an edit selection.
                                    // Keep the currently visible graph in view as the gallery opens.
                                    sceneActions.onSelection([]);
                                    sceneActions.onFit(
                                      [
                                        placement.bounds,
                                        ...groupFrames.filter(frame => frame.extended).map(frame => frame.bounds),
                                        ...currentlyVisible,
                                      ],
                                      70,
                                      1,
                                    );
                                  } catch (error) {
                                    sceneActions.onNotify(String(error).replace(/^Error: /, ''));
                                  }
                                }}
                                onSelectResultBatchPrimary={index => {
                                  if (pickingReference || pendingCommit.current || gesture.current) return;
                                  void (async () => {
                                    try {
                                      const fresh = latestProject.current;
                                      const command = selectBatchPrimaryCommand(fresh, node.id, index);
                                      await sceneActions.dispatch(command, {
                                        projectId: fresh.id,
                                        revision: fresh.revision,
                                      });
                                    } catch (error) {
                                      sceneActions.onNotify(String(error).replace(/^Error: /, ''));
                                    }
                                  })();
                                }}
                                onResultBatchAction={(index, action) => {
                                  const member = resultBatches.roots.get(node.id)?.members[index];
                                  if (member && !pickingReference) sceneActions.onAction(member, action);
                                }}
                                usedIn={usedIn.get(node.id)}
                                textActionsRef={
                                  active?.id === node.id && (node.kind === 'text' || node.kind === 'html')
                                    ? textActions
                                    : undefined
                                }
                                asset={
                                  (resultBatches.roots.get(node.id)?.primary.assetId ?? node.assetId)
                                    ? project.assets[
                                        (resultBatches.roots.get(node.id)?.primary.assetId ?? node.assetId)!
                                      ]
                                    : undefined
                                }
                                selected={!referencePicker && selection.includes(node.id)}
                                zoom={viewport.zoom}
                                liveViewportZoom
                                imageEdge={
                                  node.kind !== 'image'
                                    ? undefined
                                    : visibleIds.has(node.id)
                                      ? canvasImageEdge(node, imageZoom)
                                      : 512
                                }
                                connectedOutputIndices={connectedOutputIndicesByNode.get(node.id)}
                                task={tasksByNode.get(node.id)}
                                onPointerDown={e => sceneActions.onStart(e, node)}
                                onResize={e => sceneActions.onStart(e, node, 'resize')}
                                onConnect={(e, sourceOutputIndex) =>
                                  sceneActions.onStart(e, node, 'connect', undefined, sourceOutputIndex)
                                }
                                onInputConnect={e => sceneActions.onStart(e, node, 'connect-input')}
                                onSelectInput={() => sceneActions.onBeginInput(node)}
                                onDerive={sourceOutputIndex => {
                                  if (!latestPicker.current) sceneActions.onDerive(node, undefined, sourceOutputIndex);
                                }}
                                onAction={(action, time, png) => {
                                  if (!latestPicker.current) sceneActions.onAction(node, action, time, png);
                                }}
                                // Existing authorized drafts must still flush while the broker
                                // enters its pending phase. Inert/capture block new user edits.
                                dispatch={sceneActions.dispatch}
                              />
                            )}
                          </div>
                          {referencePicker && (
                            <div
                              className={
                                'reference-node-hit' +
                                (referenceSelection.includes(node.id) ? ' reference-node-selected' : '') +
                                (!referenceSelectable.has(node.id) ? ' reference-node-ineligible' : '')
                              }
                              data-reference-node-id={node.id}
                              role={referenceSelectable.has(node.id) ? 'checkbox' : undefined}
                              aria-label={
                                referenceSelectable.has(node.id)
                                  ? desktopMessage(locale, 'catalog.pickNode', { name: node.title })
                                  : undefined
                              }
                              aria-checked={
                                referenceSelectable.has(node.id) ? referenceSelection.includes(node.id) : undefined
                              }
                              aria-disabled={!referenceSelectable.has(node.id) || Boolean(referencePicker.pending)}
                              tabIndex={referenceSelectable.has(node.id) && !referencePicker.pending ? 0 : -1}
                              style={{
                                left: node.x,
                                top: node.y - 18 / viewport.zoom,
                                width: Math.max(
                                  node.width,
                                  visibleSelectionBounds(node, nodes, expandedStackIds, membersByStack).width,
                                ),
                                height:
                                  Math.max(
                                    node.height,
                                    visibleSelectionBounds(node, nodes, expandedStackIds, membersByStack).height,
                                  ) +
                                  18 / viewport.zoom,
                              }}
                              onClick={event => {
                                event.stopPropagation();
                                // Pointer clicks are acknowledged on pointerup; detail=0 is
                                // keyboard/assistive activation, which has no pointer gesture.
                                if (event.detail === 0) sceneActions.onToggleReference(node.id);
                              }}
                            >
                              {referenceSelectable.has(node.id) && (
                                <span className='reference-node-check' aria-hidden='true'>
                                  {referenceSelection.includes(node.id) ? '✓' : ''}
                                </span>
                              )}
                            </div>
                          )}
                          {inputReferenceTargetId && !referencePicker && (
                            <div
                              className={
                                'reference-node-hit' +
                                (inputReferenceSelected({
                                  nodeId: node.id,
                                  sourceOutputIndex: resultBatches.roots.get(node.id)?.primaryIndex,
                                })
                                  ? ' reference-node-selected'
                                  : '') +
                                (inputReferenceEligible.has(node.id) ? '' : ' reference-node-ineligible')
                              }
                              data-input-reference-node-id={node.id}
                              role='button'
                              aria-label={t('reference.addNamed', { title: node.title })}
                              aria-disabled={!inputReferenceEligible.has(node.id)}
                              aria-pressed={inputReferenceSelected({
                                nodeId: node.id,
                                sourceOutputIndex: resultBatches.roots.get(node.id)?.primaryIndex,
                              })}
                              tabIndex={inputReferenceEligible.has(node.id) ? 0 : -1}
                              style={{
                                left: node.x,
                                top: node.y - 18 / viewport.zoom,
                                width: Math.max(
                                  node.width,
                                  visibleSelectionBounds(node, nodes, expandedStackIds, membersByStack).width,
                                ),
                                height:
                                  Math.max(
                                    node.height,
                                    visibleSelectionBounds(node, nodes, expandedStackIds, membersByStack).height,
                                  ) +
                                  18 / viewport.zoom,
                              }}
                              onClick={event => {
                                event.stopPropagation();
                                if (event.detail === 0) void sceneActions.onPickInput(node.id);
                              }}
                              onKeyDown={event => {
                                if (!event.nativeEvent.isComposing && (event.key === 'Enter' || event.key === ' ')) {
                                  event.preventDefault();
                                  event.stopPropagation();
                                  if (!event.repeat) void sceneActions.onPickInput(node.id);
                                }
                              }}
                            >
                              {inputReferenceEligible.has(node.id) && inputReferenceSlot === undefined && (
                                <span className='reference-node-check'>
                                  {inputReferenceSelected({
                                    nodeId: node.id,
                                    sourceOutputIndex: resultBatches.roots.get(node.id)?.primaryIndex,
                                  })
                                    ? '✓'
                                    : ''}
                                </span>
                              )}
                            </div>
                          )}
                          {inputReferenceTargetId && !referencePicker && node.kind === 'stack' && (
                            <div
                              className='input-reference-stack-members'
                              role='group'
                              aria-label={t('stackUi.pinnedVersions', { title: node.title })}
                              style={{ left: node.x, top: node.y + node.height + 12 / viewport.zoom }}
                            >
                              {canvasProject.nodes
                                .filter(
                                  member =>
                                    member.stackId === node.id && member.assetId && project.assets[member.assetId],
                                )
                                .map((member, index) => (
                                  <button
                                    key={member.id}
                                    type='button'
                                    data-input-reference-node-id={member.id}
                                    aria-label={t('reference.fixed', { title: `${node.title} · ${member.title}` })}
                                    aria-pressed={inputReferenceSelected({ nodeId: member.id })}
                                    disabled={!inputReferenceEligible.has(member.id)}
                                    onClick={event => {
                                      event.stopPropagation();
                                      if (event.detail === 0) void sceneActions.onPickInput(member.id);
                                    }}
                                  >
                                    <span className='input-reference-stack-ordinal'>{index + 1}</span>
                                    <span className='input-reference-stack-title'>{member.title}</span>
                                    <span>
                                      {inputReferenceSelected({ nodeId: member.id })
                                        ? '✓'
                                        : inputReferenceEligible.has(member.id)
                                          ? '+'
                                          : inputSources.has(inputReferenceSourceKey(node.id, member.id))
                                            ? t('batch.alreadyAdded')
                                            : t('stackUi.unavailable')}
                                    </span>
                                  </button>
                                ))}
                            </div>
                          )}
                          {inputReferenceTargetId && !referencePicker && resultBatches.roots.has(node.id) && (
                            <div
                              className='input-reference-stack-members input-reference-batch-outputs canvas-overlay'
                              role='group'
                              aria-label={`${node.title} 的生成结果`}
                              style={{ left: node.x, top: node.y + node.height + 12 / viewport.zoom }}
                              onPointerDown={event => event.stopPropagation()}
                            >
                              {resultBatches.roots.get(node.id)!.members.map((member, index) => {
                                const eligible = Boolean(inputBatchEligible.get(node.id)?.has(index));
                                const selected = inputReferenceSelected({ nodeId: node.id, sourceOutputIndex: index });
                                const asset = member.assetId ? project.assets[member.assetId] : undefined;
                                return (
                                  <button
                                    key={member.id}
                                    type='button'
                                    data-input-reference-batch-output={`${node.id}:${index}`}
                                    aria-label={t('batch.fixedReference', { title: node.title, index: index + 1 })}
                                    aria-pressed={selected}
                                    disabled={!eligible}
                                    onClick={event => {
                                      event.stopPropagation();
                                      void sceneActions.onPickInput(node.id, index);
                                    }}
                                  >
                                    {asset && (
                                      <img
                                        className='input-reference-batch-thumb'
                                        src={resolveMediaUrl(asset.url)}
                                        alt=''
                                      />
                                    )}
                                    <span className='input-reference-stack-title'>
                                      {t(
                                        index === resultBatches.roots.get(node.id)!.primaryIndex
                                          ? 'batch.primaryImage'
                                          : 'batch.image',
                                        { index: index + 1 },
                                      )}
                                    </span>
                                    <span>{selected ? '✓' : eligible ? '+' : t('batch.alreadyAdded')}</span>
                                  </button>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      );
                      nextShells!.set(
                        key,
                        reuse
                          ? cached
                          : {
                              node,
                              shell,
                              identity: cardSceneIdentity,
                              viewport,
                              renderWebpage,
                              placeholder: placeholders.get(node.id),
                            },
                      );
                      return (
                        <Activity key={key} mode={visible ? 'visible' : 'hidden'}>
                          {shell}
                        </Activity>
                      );
                    })}
                    {skeletonNodes.map(skeletonElement)}
                  </>
                );
                retainedShells.current = nextShells;
                previousShells = nextShells = undefined;
                return scene;
              }}
            />
          </div>
        </div>
        {wire && (
          <svg className='wire-overlay'>
            <path
              d={
                'M' +
                wire.from.x +
                ',' +
                wire.from.y +
                ' C' +
                (wire.from.x + 60) +
                ',' +
                wire.from.y +
                ' ' +
                (wire.to.x - 60) +
                ',' +
                wire.to.y +
                ' ' +
                wire.to.x +
                ',' +
                wire.to.y
              }
            />
          </svg>
        )}
        <div ref={boxHost} aria-hidden='true' style={{ display: 'contents' }} />
        {!referencePicker &&
          (insertion.highlight || props.highlightedNodeId) &&
          (() => {
            const located = nodes.find(item => item.id === (insertion.highlight ?? props.highlightedNodeId));
            if (!located) return null;
            const batch = activeResultBatch?.members.findIndex(member => member.id === located.id) ?? -1;
            const card =
              batch >= 0 && activeResultBatch && activeResultPlacement
                ? batch === activeResultBatch.primaryIndex
                  ? activeResultBatch.root
                  : activeResultPlacement.cards[batch < activeResultBatch.primaryIndex ? batch : batch - 1]
                : undefined;
            const node = card
              ? { ...located, ...card }
              : located.stackId
                ? (nodes.find(item => item.id === located.stackId) ?? located)
                : located;
            const visible = visibleSelectionBounds(node, nodes, expandedStackIds, membersByStack);
            const position = worldToScreen(node, viewport);
            return (
              <div
                key={insertion.highlight ?? props.highlightToken}
                className='node-location-highlight'
                data-highlight-node-id={located.id}
                aria-hidden='true'
                style={{
                  borderRadius: `calc(var(--canvas-card-radius, 14px) * ${viewport.zoom} + 6px)`,
                  left: position.x - 6,
                  top: position.y - 6,
                  width: Math.max(node.width, visible.width) * viewport.zoom + 12,
                  height: Math.max(node.height, visible.height) * viewport.zoom + 12,
                }}
              />
            );
          })()}
        {!referencePicker && props.onLocate && <PinBar project={project} onLocate={props.onLocate} />}
        {!props.imageEditing && !referencePicker && active && activePosition && (
          <div
            data-canvas-overlay='ignore'
            className='selection-ui'
            style={{ display: activeControlsVisible ? undefined : 'none' }}
          >
            {hasUpload && (
              <button
                className='empty-node-upload canvas-overlay'
                style={{
                  left: Math.max(64, Math.min(size.width - 64, activePosition.x + (active.width * viewport.zoom) / 2)),
                  top: emptyControlsCenter,
                }}
                disabled={active.locked}
                onPointerDown={event => event.stopPropagation()}
                onKeyDown={event => event.stopPropagation()}
                onClick={() => onAction(active, 'upload')}
              >
                <Upload size={12} />
                {menuCopy.upload}
              </button>
            )}
            {active.assetId && active.kind !== 'text' && !active.stackId && (
              <NodeToolbar
                key={'toolbar:' + project.id + ':' + active.id}
                projectId={project.id}
                node={active}
                hasAudio={project.assets[active.assetId]?.hasAudio}
                left={activePosition.x + (active.width * viewport.zoom) / 2}
                minLeft={toolbarVisibleLeft}
                maxRight={menuVisibleRight}
                top={activeToolbarTop(mediaToolbarAboveTop, mediaToolbarHeight)}
                onAction={a => mediaNodeAction(active, a)}
                onReferenceToAgent={props.onReferenceToAgent ? () => props.onReferenceToAgent!([active.id]) : undefined}
                onPin={props.onPin ? color => props.onPin!(active.id, color) : undefined}
              />
            )}
            {hasTextToolbar && (
              <div
                ref={measuredToolbarRef}
                className='node-toolbar text-node-toolbar canvas-overlay'
                role='toolbar'
                aria-label={t(active.html ? 'canvasUi.webpageToolbar' : 'canvasUi.textToolbar')}
                style={{
                  left: nodeToolbarLeft({
                    center: activePosition.x + (active.width * viewport.zoom) / 2,
                    width: measuredToolbarSize.width,
                    minLeft: toolbarVisibleLeft,
                    maxRight: menuVisibleRight,
                  }),
                  top: active.html
                    ? Math.max(NODE_TOOLBAR_MIN_TOP, textToolbarAboveTop)
                    : activeToolbarTop(textToolbarAboveTop, measuredToolbarSize.height),
                  maxWidth: toolbarAvailableWidth,
                }}
                onPointerDown={event => event.stopPropagation()}
                onKeyDown={event => event.stopPropagation()}
              >
                {!active.html && <FavoriteButton node={active} onAction={action => onAction(active, action)} />}
                {props.onReferenceToAgent && (
                  <IconButton
                    label={t('nodeAction.referenceInChat')}
                    data-testid='node-reference-in-chat'
                    onClick={() => props.onReferenceToAgent!([active.id])}
                  >
                    <AtSign size={14} />
                  </IconButton>
                )}
                {props.onPin && (
                  <PinButton
                    key={project.id + ':' + active.id}
                    projectId={project.id}
                    node={active}
                    onChange={color => props.onPin!(active.id, color)}
                    disabled={active.locked}
                    iconOnly
                  />
                )}
                <IconButton
                  label={t('canvasUi.copyText')}
                  disabled={
                    active.html
                      ? !active.html.source
                      : Boolean(active.transcription && active.transcription.status !== 'complete')
                  }
                  onClick={() => {
                    const actions = textActions.current;
                    if (!actions) return;
                    void actions.copy().then(
                      () => notify(t('canvasUi.copySuccess')),
                      () => notify(t('canvasUi.copyFailed')),
                    );
                  }}
                >
                  <Copy size={14} />
                </IconButton>
                <IconButton
                  label={t(active.html ? 'nodeAction.openWebpage' : 'canvasUi.editText')}
                  disabled={
                    active.html
                      ? !active.html.source
                      : Boolean(active.transcription && active.transcription.status !== 'complete')
                  }
                  onClick={() => textActions.current?.open()}
                >
                  <Expand size={14} />
                </IconButton>
                {active.html && active.productionPlan && (
                  <IconButton label={t('productionPlan.edit')} onClick={() => onAction(active, 'production-plan')}>
                    <Clapperboard size={14} />
                  </IconButton>
                )}
                {active.html?.source && !suspended && (
                  <WebpageOutputActions
                    key={active.id}
                    project={project}
                    node={active}
                    notify={notify}
                    onOutput={props.onWebpageOutput}
                    capture={() => textActions.current!.captureWebpage()}
                  />
                )}
                {!active.html &&
                  !active.productionPlan &&
                  (!active.transcription || active.transcription.status === 'complete') && (
                    <TextGuidance
                      project={project}
                      source={active}
                      dispatch={dispatch}
                      select={setSelection}
                      notify={notify}
                      create={kind => onCreate(kind, active.x + active.width + 64, active.y + 100, [active.id])}
                    />
                  )}
                {!active.html && !active.productionPlan && !active.transcription && (
                  <StickyNoteControls node={active} projectId={project.id} dispatch={dispatch} />
                )}
              </div>
            )}
            {/* Nodes without a media toolbar (empty or generating image/video, edit, audio, playlist) still get a pin. */}
            {active.kind !== 'group' &&
              active.kind !== 'stack' &&
              active.kind !== 'text' &&
              active.kind !== 'html' &&
              !active.assetId &&
              props.onPin && (
                <div
                  className={
                    'node-pin-only canvas-overlay' +
                    (['image', 'video'].includes(active.kind) ? ' node-pin-only--beside-upload' : '')
                  }
                  style={
                    ['image', 'video'].includes(active.kind)
                      ? {
                          // Same row as the centred 上传 button, just to its left.
                          left: Math.max(
                            64,
                            Math.min(size.width - 64, activePosition.x + (active.width * viewport.zoom) / 2),
                          ),
                          top: emptyControlsCenter,
                        }
                      : {
                          left: Math.max(64, activePosition.x),
                          top: Math.max(55, activePosition.y - 64),
                        }
                  }
                  onPointerDown={event => event.stopPropagation()}
                >
                  <PinButton
                    key={project.id + ':' + active.id}
                    projectId={project.id}
                    node={active}
                    onChange={color => props.onPin!(active.id, color)}
                    disabled={active.locked}
                  />
                </div>
              )}
          </div>
        )}
        {composerLayout && composerNodeForLayout && !composerNodeForLayout.edit && (
          <div
            className='selection-ui'
            style={{ display: composerScreenBounds && intersectsCanvas(composerScreenBounds) ? undefined : 'none' }}
          >
            <NodeComposer
              key={'composer:' + project.id + ':' + composerNodeForLayout.id}
              node={composerNodeForLayout}
              compactStack={expandedComposerStack}
              onLocateReference={props.onLocate}
              project={project}
              dispatch={dispatch}
              notify={notify}
              onSettings={props.onSettings}
              onAddSubject={() => {
                if (pendingCommit.current || referencePicker) return;
                cancelGesture();
                setMenu(undefined);
                props.onAddSubject?.(composerNodeForLayout.id);
              }}
              referenceSelection={
                inputReferenceTargetId === composerNodeForLayout.id && inputReferenceSlot === undefined
                  ? {
                      count: inputReferenceSelection.length,
                      saving: inputReferenceSaving,
                      confirm: () => void commitInputReferences(inputReferenceSelection),
                      cancel: cancelInputReference,
                    }
                  : undefined
              }
              onStartReferencePick={slot => {
                if (pendingCommit.current || referencePicker) return;
                cancelGesture();
                setMenu(undefined);
                latestInputReference.current = composerNodeForLayout.id;
                latestInputSlot.current = slot;
                setInputReferenceSlot(slot);
                setInputReferenceSelection([]);
                setInputReferenceTargetId(composerNodeForLayout.id);
              }}
              style={
                expandedComposerStack
                  ? {
                      ...composerLayout,
                      height: Math.min(
                        200,
                        'maxHeight' in composerLayout && typeof composerLayout.maxHeight === 'number'
                          ? composerLayout.maxHeight
                          : 200,
                      ),
                      minHeight: Math.min(160, composerLayout.maxHeight),
                    }
                  : composerLayout
              }
            />
          </div>
        )}
        {showMultiSelection && bounds && (
          <button
            data-canvas-overlay='ignore'
            className='derive-button multi-derive-button canvas-overlay'
            aria-label={menuCopy.deriveNode}
            title={menuCopy.deriveNode}
            disabled={grouping || ungrouping || capturingTemplate}
            style={{
              left: worldToScreen({ x: bounds.x + bounds.width, y: bounds.y }, viewport).x + 18,
              top: worldToScreen({ x: bounds.x, y: bounds.y + bounds.height / 2 }, viewport).y,
            }}
            onPointerDown={e => e.stopPropagation()}
            onKeyDown={e => e.stopPropagation()}
            onClick={deriveSelection}
          >
            <Plus size={12} />
          </button>
        )}
        {selectionToolbarStyle && (
          <div
            ref={measuredToolbarRef}
            data-canvas-overlay='ignore'
            className='multi-actions canvas-overlay'
            style={selectionToolbarStyle}
            onPointerDown={e => e.stopPropagation()}
          >
            <span>{t('canvasUi.nodeCount', { count: selected.length })}</span>
            {props.onReferenceToAgent && (
              <IconButton
                label={t('nodeAction.referenceInChat')}
                data-testid='selection-reference-in-chat'
                onClick={() => props.onReferenceToAgent!([...latestSelection.current])}
              >
                <AtSign size={16} />
              </IconButton>
            )}
            <IconButton
              label={t('canvasUi.deleteSelection')}
              disabled={deletingNodes || grouping || ungrouping || capturingTemplate}
              onClick={() => {
                if (pendingCommit.current || gesture.current) return;
                void removeSelectedNodes([...latestSelection.current]);
              }}
            >
              <Trash2 size={16} />
            </IconButton>
            {selected.length > 1 && selected.every(node => ['image', 'video'].includes(node.kind)) && (
              <IconButton
                label={t('canvasUi.stackSelection')}
                disabled={grouping || ungrouping || selected.some(node => node.locked)}
                onClick={() => void changeStack()}
              >
                <Layers size={16} />
              </IconButton>
            )}
            {props.onDownload && canvasDownloadAssets(project, selection).length > 0 && (
              <IconButton
                label={props.downloading ? t('canvasUi.exporting') : t('canvasUi.downloadSelection')}
                disabled={props.downloading || grouping || ungrouping || capturingTemplate}
                onClick={() => {
                  if (pendingCommit.current || gesture.current) return;
                  void props.onDownload?.([...latestSelection.current]);
                }}
              >
                <Download size={16} />
              </IconButton>
            )}
            {selected.length === 1 && props.onPin && (
              <PinButton
                key={project.id + ':' + selected[0].id}
                projectId={project.id}
                node={selected[0]}
                onChange={color => props.onPin!(selected[0].id, color)}
                disabled={selected[0].locked || grouping || ungrouping || capturingTemplate}
              />
            )}
            {(selected.length > 1 || selected[0]?.kind === 'group') && (
              <IconButton
                label={selected.length === 1 ? t('canvasUi.arrangeGroup') : t('canvasUi.arrangeSelection')}
                disabled={arranging || grouping || ungrouping || selected.some(n => n.locked)}
                onClick={() => void arrangeSelected()}
              >
                <LayoutGrid size={16} />
              </IconButton>
            )}
            <IconButton
              label={desktopMessage(locale, 'catalog.groupNodes')}
              disabled={grouping || ungrouping || capturingTemplate || selected.length < 2}
              onClick={() => void groupSelection()}
            >
              <Group size={16} />
            </IconButton>
            {selected.length > 1 && selected.filter(node => node.kind === 'group').length === 1 && (
              <IconButton
                label={t('canvasUi.joinExisting')}
                className='group-join-button'
                disabled={grouping || ungrouping || capturingTemplate || selected.some(node => node.locked)}
                onClick={() => void groupSelection(selected.find(node => node.kind === 'group')!.id)}
              >
                <Link2 size={16} />
                <span>{t('canvasUi.join')}</span>
              </IconButton>
            )}
            {selected.filter(node => node.kind === 'group').length > 1 && (
              <Select
                size='sm'
                aria-label={t('canvasUi.joinExisting')}
                value=''
                placeholder={t('canvasUi.chooseGroup')}
                disabled={grouping || ungrouping || capturingTemplate || selected.length < 2}
                onChange={target => {
                  if (target) void groupSelection(target);
                }}
                options={[
                  { value: '', label: t('canvasUi.chooseGroup') },
                  ...selected
                    .filter(node => node.kind === 'group')
                    .map(node => ({ value: node.id, label: node.title })),
                ]}
              />
            )}
            {/* Folders are one level deep: no collecting inside an open folder or around a folder. */}
            {!viewFolder &&
              !selected.some(isFolder) &&
              (selected.length > 1 || (selected.length === 1 && selected[0].kind === 'group')) && (
                <IconButton
                  label={t('canvasUi.collectFolder')}
                  disabled={grouping || ungrouping || capturingTemplate || selected.some(node => node.locked)}
                  onClick={collectIntoFolder}
                >
                  <FolderInput size={16} />
                </IconButton>
              )}
            {selected.length === 1 && isFolder(selected[0]) && (
              <IconButton
                label={t('canvasUi.expandFolder')}
                disabled={grouping || ungrouping || capturingTemplate || selected[0].locked}
                onClick={() => unfoldFolder(selected[0].id)}
              >
                <FolderOpen size={16} />
              </IconButton>
            )}
            {selected.some(node => node.kind === 'group') && (
              <IconButton
                label={t('canvasUi.ungroup')}
                disabled={grouping || ungrouping || capturingTemplate}
                onClick={() => void ungroupSelection()}
              >
                <Ungroup size={16} />
              </IconButton>
            )}
            {!showMultiSelection && (
              <>
                <IconButton
                  label={desktopMessage(locale, 'catalog.saveAsTemplate')}
                  disabled={grouping || ungrouping || capturingTemplate}
                  onClick={() => void createTemplate()}
                >
                  <BookOpen size={16} />
                </IconButton>
              </>
            )}
            {props.onCreateEdit && selected.some(n => n.assetId || n.kind === 'group') && (
              <IconButton
                label={menuCopy.createEdit}
                disabled={grouping || ungrouping || capturingTemplate}
                onClick={() => toEdit('cut', selection)}
              >
                <Scissors size={16} />
              </IconButton>
            )}
            {props.onCreateEdit && selected.some(n => !n.edit && (n.assetId || n.kind === 'group')) && (
              <IconButton
                label={menuCopy.joinEdit}
                disabled={grouping || ungrouping || capturingTemplate}
                onClick={() => toEdit('add', selection)}
              >
                <Film size={16} />
              </IconButton>
            )}
            {!multiDerive && (
              <IconButton
                label={menuCopy.deriveNode}
                disabled={grouping || ungrouping || capturingTemplate}
                onClick={deriveSelection}
              >
                <Plus size={16} />
              </IconButton>
            )}
          </div>
        )}
        {!referencePicker && !nodes.length && (
          <EmptyCanvasGuide
            onCreate={kind => {
              const point = screenToWorld({ x: size.width / 2, y: size.height / 2 }, viewport);
              return onCreate(kind, point.x, point.y, [], true);
            }}
            onImport={() => onImport()}
            onAgentTask={props.onAgentTask}
            onCreateEdit={
              props.onCreateEmptyEdit &&
              (() => {
                const point = screenToWorld({ x: size.width / 2, y: size.height / 2 }, viewport);
                props.onCreateEmptyEdit?.(point.x, point.y, true);
              })
            }
          />
        )}
        {props.navigatorHost === undefined
          ? generationNavigator
          : props.navigatorHost && generationNavigator
            ? createPortal(generationNavigator, props.navigatorHost)
            : null}
        {!pickingReference && (
          <nav
            className='left-toolbar canvas-overlay'
            aria-label={menuCopy.canvasTools}
            onPointerDown={e => e.stopPropagation()}
          >
            {/* LibTV-style rail, trimmed to what a canvas session uses (user's call, 2026-12-05): edits, media, subjects and the
              favorites the node star fills, the asset library, adding a node; trash and settings icon-only at the bottom like LibTV's. Search stays first (user, 2026-12-06). */}
            <div className='canvas-layer-group' aria-label={t('canvasRail.thisCanvas')}>
              <IconButton
                label={desktopMessage(locale, 'nodeSearch.shortcut')}
                active={drawer === 'search'}
                onClick={() => onDrawer(drawer === 'search' ? null : 'search')}
              >
                <Search size={20} />
                <span className='canvas-rail-label'>{t('canvasRail.search')}</span>
              </IconButton>
              {props.onCreateEmptyEdit && (
                <IconButton
                  label={t('canvasRail.edits')}
                  active={drawer === 'edits'}
                  onClick={() => onDrawer(drawer === 'edits' ? null : 'edits')}
                >
                  <Scissors size={20} />
                  <span className='canvas-rail-label'>{t('canvasRail.edits')}</span>
                </IconButton>
              )}
            </div>
            <div className='canvas-layer-group' aria-label={t('canvasRail.resources')}>
              <IconButton
                label={desktopMessage(locale, 'history.panel')}
                active={drawer === 'assets'}
                onClick={() => onDrawer(drawer === 'assets' ? null : 'assets')}
              >
                <FolderOpen size={20} />
                <span className='canvas-rail-label'>{t('canvasRail.assets')}</span>
              </IconButton>
              <IconButton
                label={desktopMessage(locale, 'catalog.drawer.elements')}
                active={drawer === 'elements'}
                onClick={() => onDrawer(drawer === 'elements' ? null : 'elements')}
              >
                <Scan size={20} />
                <span className='canvas-rail-label'>{t('canvasRail.subjects')}</span>
              </IconButton>
              <IconButton
                label={t('videoFavorites.open')}
                active={favoritesOpen}
                onClick={() => onDrawer(favoritesOpen ? null : 'favorites')}
              >
                <Star size={20} />
                <span className='canvas-rail-label'>{t('canvasRail.favorites')}</span>
              </IconButton>
            </div>
            <div className='canvas-layer-group' aria-label={menuCopy.add}>
              <IconButton
                label={menuCopy.addNode}
                active={Boolean(menu?.toolbar)}
                className='create-button'
                data-popover-anchor='canvas-create'
                onClick={() => {
                  if (menu?.toolbar) {
                    setMenu(undefined);
                  } else {
                    if (drawer) void onDrawer(null);
                    openMenu({ x: 72, y: Math.max(8, size.height / 2 - 135) }, [], false, true);
                  }
                }}
              >
                <PlusSquare size={20} />
                <span className='canvas-rail-label'>{t('canvasRail.add')}</span>
              </IconButton>
            </div>
            <div className='canvas-layer-group canvas-rail-bottom' aria-label={t('canvasUi.viewportTools')}>
              <IconButton
                label={desktopMessage(locale, 'trash.panel')}
                active={drawer === 'trash'}
                onClick={() => onDrawer(drawer === 'trash' ? null : 'trash')}
              >
                <Trash2 size={20} />
              </IconButton>
              {props.onOpenSettings && (
                <IconButton label={t('canvasRail.settings')} onClick={props.onOpenSettings}>
                  <Settings2 size={20} />
                </IconButton>
              )}
            </div>
          </nav>
        )}
        {videoComparisonDialog && (
          <VideoComparisonDialog
            project={project}
            comparison={videoComparison}
            handle={videoComparisonHandle}
            onOpen={setVideoComparison}
            onClose={() => {
              setVideoComparisonDialog(false);
              setVideoComparison(undefined);
            }}
          />
        )}
        {editChooser && (
          <CanvasEditChooser
            assets={project.assets}
            projectId={project.id}
            edits={project.nodes.filter(
              node =>
                node.edit &&
                (editChooser.mode !== 'focus' || usedIn.get(editChooser.nodeIds[0])?.some(edit => edit.id === node.id)),
            )}
            mode={editChooser.mode}
            busy={addingEditMedia}
            onChoose={edit => void chooseEdit(edit)}
            onCreate={() => {
              props.onCreateEdit!(editChooser.nodeIds);
              setEditChooser(undefined);
            }}
            onClose={() => setEditChooser(undefined)}
          />
        )}
        {inputReferenceTargetId && !referencePicker && (
          <div
            className='input-reference-picker canvas-overlay'
            role='toolbar'
            aria-label={
              inputReferenceSlot === undefined
                ? t('reference.chooseCanvas')
                : t(inputReferenceSlot === 0 ? 'reference.chooseFirst' : 'reference.chooseLast')
            }
            onPointerDown={event => event.stopPropagation()}
          >
            <span>
              {inputReferenceSlot === undefined
                ? t('reference.selected', { count: inputReferenceSelection.length })
                : t(inputReferenceSlot === 0 ? 'reference.chooseFirst' : 'reference.chooseLast')}
            </span>
            <IconButton
              label={t('reference.locateNode')}
              onClick={() => {
                const target = latestProject.current.nodes.find(node => node.id === inputReferenceTargetId);
                if (target)
                  updateViewport({
                    ...latestViewport.current,
                    x: size.width / 2 - (target.x + target.width / 2) * latestViewport.current.zoom,
                    y: size.height / 2 - (target.y + target.height / 2) * latestViewport.current.zoom,
                  });
              }}
            >
              <LocateFixed size={15} />
            </IconButton>
            {inputReferenceSlot === undefined && (
              <button
                aria-label={t('reference.selectionDone')}
                disabled={inputReferenceSaving || !inputReferenceSelection.length}
                onClick={() => void commitInputReferences(inputReferenceSelection)}
              >
                {inputReferenceSaving ? t('reference.adding') : t('reference.confirm')}
              </button>
            )}
            <button aria-label={t('reference.leave')} disabled={inputReferenceSaving} onClick={cancelInputReference}>
              {t('desktop.cancel')}
            </button>
          </div>
        )}
        {referencePicker && (
          <div
            className='reference-picker-toolbar canvas-overlay'
            role='toolbar'
            aria-label={desktopMessage(locale, 'catalog.pickToolbar')}
            aria-busy={Boolean(referencePicker.pending)}
            onPointerDown={e => e.stopPropagation()}
          >
            <div className='reference-picker-heading'>
              <Scan size={17} />
              <strong>{desktopMessage(locale, 'catalog.pickToolbar')}</strong>
              <span aria-live='polite'>
                {desktopMessage(locale, 'catalog.pickCount', { count: referenceSelection.length })}
              </span>
            </div>
            <p>{desktopMessage(locale, 'catalog.pickGestureHelp')}</p>
            <div className='reference-picker-actions'>
              <button disabled={Boolean(referencePicker.pending)} onClick={cancelReferences}>
                {desktopMessage(locale, 'desktop.cancel')}
              </button>
              <button
                className='reference-picker-confirm'
                disabled={Boolean(referencePicker.pending)}
                onClick={confirmReferences}
              >
                {desktopMessage(locale, referencePicker.pending ? 'catalog.pickConfirming' : 'catalog.pickConfirm')}
              </button>
            </div>
            {referencePicker.error && (
              <p className='reference-picker-error' role='alert'>
                {referencePicker.error}
              </p>
            )}
          </div>
        )}
        {viewFolder &&
          folderPathSlot &&
          createPortal(
            <nav className='folder-breadcrumb' aria-label={t('canvasUi.folderPath')}>
              <ChevronRight size={12} aria-hidden='true' />
              {folderPath(project, viewFolder.id).map(owner => (
                <Fragment key={owner.id}>
                  <button
                    type='button'
                    title={owner.title}
                    data-folder-level={owner.id}
                    onClick={() => enterFolder(owner.id)}
                  >
                    <span>{owner.title}</span>
                  </button>
                  <ChevronRight size={12} aria-hidden='true' />
                </Fragment>
              ))}
              <strong aria-current='page' title={viewFolder.title}>
                <FolderOpen size={12} aria-hidden='true' />
                <span>{viewFolder.title}</span>
              </strong>
              <button
                type='button'
                className='folder-breadcrumb-exit'
                title={t('canvasUi.exitFolderHelp')}
                aria-label={t('canvasUi.exitFolder')}
                data-folder-level=''
                onClick={() => enterFolder(undefined)}
              >
                <ChevronLeft size={14} aria-hidden='true' />
              </button>
              {selection.length > 0 && (
                <button
                  type='button'
                  className='folder-breadcrumb-action'
                  disabled={grouping}
                  onClick={removeFromFolder}
                >
                  <FolderOutput size={12} />
                  {t('canvasUi.outOfFolderCount', { count: selection.length })}
                </button>
              )}
            </nav>,
            folderPathSlot,
          )}
        {showMinimap && nodes.length > 0 && (
          <Minimap
            nodes={minimapNodes}
            viewport={viewport}
            size={size}
            editor={composerRect}
            pending={!!insertion.pendingEditor && composerActive?.id === insertion.pendingEditor}
            blocked={justCreated?.blocked}
            onViewport={onViewport}
          />
        )}
        {favoritesOpen && !pickingReference && !suspended && (
          <VideoFavorites
            key={`favorites:${project.id}`}
            project={project}
            onNormalizeNames={async () => {
              const initial = latestProject.current;
              if (!(await flushProjectDrafts(initial.id))) return { id: 'videoFavorites.saveBeforeRename' };
              const fresh = await window.studio.loadProject();
              if (fresh.id !== initial.id || latestProject.current.id !== initial.id)
                return { id: 'videoFavorites.projectChanged' };
              const command = normalizeFavoriteVideoNamesCommand(fresh);
              if (command && !(await dispatch(command, { projectId: fresh.id, revision: fresh.revision })))
                return { id: 'videoFavorites.namesNotSaved' };
              return undefined;
            }}
            onPlaySequence={props.onPlayFavoriteSequence}
            onClose={() => onDrawer(null)}
            onPreview={node => onAction(node, 'preview')}
            onToggle={node => onAction(node, `favorite-${node.kind}`)}
            onLocate={async (node, signal) => {
              if (props.onLocate) {
                const accepted = await props.onLocate(node.id, undefined, signal);
                if (accepted && !signal.aborted) void onDrawer(null);
                return accepted;
              }
              const target = project.nodes.find(n => n.id === node.stackId) ?? node;
              setSelection([target.id]);
              fitVisible([target], 140);
              void onDrawer(null);
              return true;
            }}
          />
        )}
        {!pickingReference && !suspended && props.onLocate && resultIds.length > 0 && (
          <CanvasOverlay
            owner={insertion.registry}
            alignWithHeader
            className='canvas-new-results'
            onPointerDown={e => e.stopPropagation()}
            onDoubleClick={e => e.stopPropagation()}
          >
            <span role='status'>{resultNotice}</span>
            <button
              type='button'
              onClick={async () => {
                if (await props.onLocate?.(resultIds[0], undefined, undefined, resultIds)) acknowledge();
              }}
            >
              {t('canvasUi.viewBatch')}
            </button>
            <button type='button' aria-label={t('canvasUi.dismissNotice')} onClick={acknowledge}>
              ×
            </button>
          </CanvasOverlay>
        )}
        <div
          className='viewport-tools canvas-overlay'
          aria-label={t('canvasUi.viewportTools')}
          data-canvas-layer-group='viewport'
          onPointerDown={e => e.stopPropagation()}
        >
          {!pickingReference && (
            <IconButton
              label={arranging ? t('canvasUi.arranging') : t('canvasUi.arrange')}
              title={t('canvasUi.arrangeHint')}
              aria-keyshortcuts='Meta+3'
              disabled={arranging || !nodes.length || suspended}
              aria-busy={arranging}
              onClick={() => void arrangeCanvas()}
            >
              <LayoutGrid size={16} />
            </IconButton>
          )}
          <IconButton
            label={t('canvasUi.minimap')}
            active={showMinimap}
            aria-pressed={showMinimap}
            onClick={() => setShowMinimap(!showMinimap)}
          >
            <Map size={16} />
          </IconButton>
          <IconButton
            label={t('canvasUi.showEdges')}
            active={showEdges}
            aria-pressed={showEdges}
            onClick={() => setShowEdges(!showEdges)}
          >
            <Unlink size={15} />
          </IconButton>
          {!referencePicker && (
            <IconButton label={t('canvasUi.snap')} active={snap} aria-pressed={snap} onClick={() => setSnap(!snap)}>
              <Grid2X2 size={15} />
            </IconButton>
          )}
          {justCreated && (!justCreated.layout || justCreated.layout.partial) && (
            <IconButton
              label={t(justCreated.ids.length === 1 ? 'canvasUi.showNode' : 'canvasUi.showGroup')}
              onClick={() =>
                fitVisible(
                  nodes.filter(n => justCreated.ids.includes(n.id)),
                  48,
                  viewport.zoom,
                )
              }
            >
              <Scan size={15} />
            </IconButton>
          )}
          {onJumpBack && (
            <IconButton
              label={t('canvasUi.jumpBackShortcut')}
              title={t('canvasUi.jumpBackHint')}
              aria-keyshortcuts='Alt+Meta+ArrowLeft'
              onClick={onJumpBack}
            >
              <SkipBack size={15} />
            </IconButton>
          )}
          <IconButton label={desktopMessage(locale, 'catalog.fitCanvasShortcut')} onClick={fit}>
            <Scan size={16} />
          </IconButton>
          <div className='zoom-control'>
            <button
              className='zoom-value'
              type='button'
              aria-label={t('canvasUi.zoomSettings')}
              aria-expanded={zoomPopover}
              data-popover-anchor
              onClick={() => setZoomPopover(!zoomPopover)}
            >
              {Math.round(viewport.zoom * 100)}%
            </button>
            <input
              aria-label={t('canvasUi.canvasZoom')}
              type='range'
              min={MIN_ZOOM}
              max={MAX_ZOOM}
              step='.01'
              value={viewport.zoom}
              onChange={e =>
                onViewport(zoomAtPoint(viewport, { x: size.width / 2, y: size.height / 2 }, +e.target.value))
              }
            />
            {zoomPopover && (
              <Popover
                label={t('canvasUi.zoomSettings')}
                className='zoom-popover'
                onClose={() => setZoomPopover(false)}
              >
                <button
                  type='button'
                  onClick={() =>
                    onViewport(
                      zoomAtPoint(
                        viewport,
                        { x: size.width / 2, y: size.height / 2 },
                        Math.max(MIN_ZOOM, viewport.zoom * 0.8),
                      ),
                    )
                  }
                >
                  <Minus size={14} />
                  {t('canvasUi.zoomOut')}
                  <span>−</span>
                </button>
                <button
                  type='button'
                  onClick={() =>
                    onViewport(
                      zoomAtPoint(
                        viewport,
                        { x: size.width / 2, y: size.height / 2 },
                        Math.min(MAX_ZOOM, viewport.zoom * 1.25),
                      ),
                    )
                  }
                >
                  <Plus size={14} />
                  {t('canvasUi.zoomIn')}
                  <span>＋</span>
                </button>
                <button
                  type='button'
                  onClick={() => {
                    fit();
                    setZoomPopover(false);
                  }}
                >
                  <Scan size={14} />
                  {desktopMessage(locale, 'catalog.fitCanvas')}
                  <span>{modKey('1')}</span>
                </button>
                <button
                  type='button'
                  onClick={() => {
                    onViewport(zoomAtPoint(viewport, { x: size.width / 2, y: size.height / 2 }, 1));
                    setZoomPopover(false);
                  }}
                >
                  <LocateFixed size={14} />
                  {t('canvasUi.actualSize')}
                  <span>{modKey('2')}</span>
                </button>
              </Popover>
            )}
          </div>
          {!referencePicker && (
            <IconButton label={t('canvasUi.shortcutButton')} data-popover-anchor onClick={() => setHelp(!help)}>
              <CircleHelp size={16} />
            </IconButton>
          )}
          <ExternalAgentActivityLine />
        </div>
        {props.displayed !== false &&
          !props.suspended &&
          !referencePicker &&
          !nodes.length &&
          !agentOpen &&
          props.onAgentTask && <EmptyCanvasSuggestion key={project.id} onTask={props.onAgentTask} />}
        {!referencePicker && !agentOpen && !props.agentEntryInToolbar && (
          <button
            className='agent-fab canvas-overlay'
            aria-label={t('canvasUi.openAgent')}
            title={t('canvasUi.openAgent')}
            onPointerDown={e => e.stopPropagation()}
            onClick={onAgent}
          >
            <MessageCircle size={22} strokeWidth={1.7} aria-hidden='true' />
          </button>
        )}
        {!referencePicker && help && (
          <Popover
            label={t('desktop.canvasShortcuts')}
            className='shortcut-help canvas-overlay'
            onClose={() => setHelp(false)}
          >
            <strong>{t('desktop.canvasShortcuts')}</strong>
            {CANVAS_SHORTCUTS.map(([group, rows]) => (
              <section key={group}>
                <h3>{t(group)}</h3>
                <dl>
                  {rows
                    .filter(([action]) => action !== 'canvasUi.openEdit' || window.studio.platformFeatures.videoEditor)
                    .map(([action, ...keys], row) => (
                      <div key={`${action}:${row}`}>
                        <dt>{t(action)}</dt>
                        <dd>
                          {keys.map((key, index) =>
                            key === '+' || key === '/' ? (
                              <span key={index}>{key}</span>
                            ) : (
                              <kbd key={index} data-pointer={typeof key === 'string' ? undefined : ''}>
                                {typeof key === 'string' ? (
                                  key
                                ) : (
                                  <>
                                    {(() => {
                                      const Icon = POINTER_ICONS[key.label];
                                      return Icon && <Icon size={12} aria-hidden='true' />;
                                    })()}
                                    {t(key.label)}
                                  </>
                                )}
                              </kbd>
                            ),
                          )}
                        </dd>
                      </div>
                    ))}
                </dl>
              </section>
            ))}
          </Popover>
        )}
        {!referencePicker && menu?.toolbar && (
          <AddNodeDrawer
            menuCopy={menuCopy}
            busy={creatingFromMenu}
            onCreateSticky={createStickyFromMenu}
            onCreateKind={createKindFromMenu}
            onCreateEmptyEdit={
              props.onCreateEmptyEdit
                ? () => {
                    props.onCreateEmptyEdit?.(menu.world.x, menu.world.y, menu.toolbar);
                    setMenu(undefined);
                  }
                : undefined
            }
            onGenerateMusic={
              props.musicEnabled
                ? () => {
                    setMenu(undefined);
                    createKindFromMenu('audio');
                  }
                : undefined
            }
            onUpload={() => {
              void onImport(undefined, menu.toolbar ? undefined : menu.world);
              setMenu(undefined);
            }}
            onClose={() => setMenu(undefined)}
          />
        )}
        {!referencePicker && menu && !menu.toolbar && (
          <Popover className='context-menu-popover' label={creationMenuLabel} onClose={() => setMenu(undefined)}>
            <div
              data-canvas-overlay='ignore'
              className='create-menu canvas-overlay'
              aria-busy={creatingFromMenu}
              aria-label={creationMenuLabel}
              ref={element => {
                if (element)
                  element.style.top = `${Math.max(8, Math.min(menu.y, size.height - element.offsetHeight - 8))}px`;
              }}
              style={{
                left: creationMenuLeft,
                top: menu.y,
                maxHeight: size.height - 16,
              }}
              onPointerDown={e => e.stopPropagation()}
              role='group'
            >
              {menu.context && selection.length > 0 && (
                <>
                  {props.onReferenceToAgent && (
                    <button
                      disabled={creatingFromMenu}
                      data-testid='context-reference-in-chat'
                      onClick={() => {
                        props.onReferenceToAgent!(contextStackMember ? [contextStackMember.id] : [...selection]);
                        setMenu(undefined);
                      }}
                    >
                      <AtSign size={17} />
                      {t('nodeAction.referenceInChat')}
                    </button>
                  )}
                  {selectedContextNode?.html?.source && (
                    <button
                      onClick={() => {
                        onAction(selectedContextNode, 'open-webpage');
                        setMenu(undefined);
                      }}
                    >
                      <Play size={17} />
                      {t('nodeAction.openWebpage')}
                    </button>
                  )}
                  {props.onCreateEdit &&
                    (contextStackMember?.assetId ||
                      selected.some(node => !node.edit && (node.assetId || node.kind === 'group'))) && (
                      <>
                        <button
                          disabled={creatingFromMenu}
                          onClick={() => {
                            toEdit('cut', contextStackMember ? [contextStackMember.id] : selection);
                            setMenu(undefined);
                          }}
                        >
                          <Scissors size={17} />
                          {menuCopy.createEdit}
                        </button>
                        <button
                          disabled={creatingFromMenu}
                          onClick={() => {
                            toEdit('add', contextStackMember ? [contextStackMember.id] : selection);
                            setMenu(undefined);
                          }}
                        >
                          <Film size={17} />
                          {menuCopy.joinEdit}
                        </button>
                      </>
                    )}
                  {!contextStackMember && selection.length === 1 && (shotCounts.get(selection[0]) ?? 0) > 1 && (
                    <button
                      disabled={grouping || ungrouping || creatingFromMenu}
                      onClick={() => void changeStack(undefined, selection[0])}
                    >
                      <Layers size={17} />
                      {menuCopy.stackShotVideos}
                    </button>
                  )}
                  {contextImageNode && (
                    <button
                      disabled={creatingFromMenu}
                      onClick={() => {
                        onAction(contextImageNode, 'copy-image');
                        setMenu(undefined);
                      }}
                    >
                      <FileImage size={17} />
                      {contextVariant ? menuCopy.copyThisImage : menuCopy.copyImage}
                    </button>
                  )}
                  {contextVariant && (
                    <button
                      disabled={creatingFromMenu}
                      onClick={() => {
                        onAction(contextVariant, 'download-variant');
                        setMenu(undefined);
                      }}
                    >
                      <Download size={17} />
                      {menuCopy.downloadThisImage}
                    </button>
                  )}
                  {contextStackMember?.kind === 'video' &&
                    contextStackMember.assetId &&
                    project.assets[contextStackMember.assetId] && (
                      <button
                        disabled={creatingFromMenu}
                        onClick={() => {
                          onAction(contextStackMember, 'download-variant');
                          setMenu(undefined);
                        }}
                      >
                        <Download size={17} />
                        {menuCopy.downloadThisVideo}
                      </button>
                    )}
                  {contextStackMember ? (
                    <button
                      className='danger-item'
                      disabled={creatingFromMenu || deletingNodes}
                      onClick={() => {
                        onAction(contextStackMember, 'delete');
                        setMenu(undefined);
                      }}
                    >
                      <Trash2 size={17} />
                      {contextStackMember.kind === 'image'
                        ? menuCopy.deleteThisImage
                        : contextStackMember.kind === 'video'
                          ? menuCopy.deleteThisVideo
                          : menuCopy.deleteThisAsset}
                    </button>
                  ) : (
                    <>
                      {props.onShareSelection && (
                        <button
                          disabled={creatingFromMenu || deletingNodes}
                          onClick={() => {
                            setMenu(undefined);
                            props.onShareSelection?.(selection);
                          }}
                        >
                          <Share2 size={17} />
                          {selectedContextNode?.kind === 'group'
                            ? menuCopy.shareGroup
                            : menuCopy.shareNodes(selection.length)}
                        </button>
                      )}
                      {selectedContextNode?.kind === 'stack' && selection.length === 1 && (
                        <button
                          disabled={grouping || ungrouping || creatingFromMenu || deletingNodes}
                          onClick={() => void changeStack(selectedContextNode.id)}
                        >
                          <Layers size={17} />
                          {menuCopy.unstack}
                        </button>
                      )}
                      <button
                        disabled={creatingFromMenu}
                        onClick={() => {
                          copySelectedNodes(selection);
                          setMenu(undefined);
                        }}
                      >
                        <Copy size={17} />
                        {menuCopy.copy}
                        <span>{modKey('C')}</span>
                      </button>
                      <button
                        disabled={creatingFromMenu || !contextCanPaste}
                        onClick={() => {
                          pasteAt(menu.world);
                          setMenu(undefined);
                        }}
                      >
                        <Clipboard size={17} />
                        {menuCopy.paste}
                        <span>{modKey('V')}</span>
                      </button>
                      <button
                        disabled={creatingFromMenu || duplicatingNodes}
                        onClick={() => {
                          void duplicateSelection(selection).then(saved => {
                            if (saved) setMenu(undefined);
                          });
                        }}
                      >
                        <PlusSquare size={17} />
                        {duplicatingNodes ? menuCopy.duplicating : menuCopy.duplicate}
                        <span>{modKey('D')}</span>
                      </button>
                      <button
                        disabled={creatingFromMenu}
                        onClick={() => {
                          copyNodeLinks(selection);
                          setMenu(undefined);
                        }}
                      >
                        <Link2 size={17} />
                        {menuCopy.copyNodeLinks}
                      </button>
                      <button
                        className='danger-item'
                        disabled={
                          creatingFromMenu ||
                          deletingNodes ||
                          selection.every(id => latestProject.current.nodes.find(n => n.id === id)?.locked)
                        }
                        onClick={() => {
                          void removeSelectedNodes(selection).then(saved => {
                            if (saved) setMenu(undefined);
                          });
                        }}
                      >
                        <Trash2 size={17} />
                        {deletingNodes
                          ? menuCopy.deleting
                          : selectedContextNode?.kind === 'stack'
                            ? menuCopy.deleteStack
                            : menuCopy.deleteNode}
                        <span>{DEL_KEY}</span>
                      </button>
                    </>
                  )}
                  {showCreateItems && <div className='divider' />}
                </>
              )}
              {showCreateItems && (
                <small role={creatingFromMenu ? 'status' : undefined}>
                  {creatingFromMenu ? menuCopy.creatingNode : creationMenuLabel}
                </small>
              )}
              {showCreateItems && !menu.sources.length && (
                <button
                  autoFocus
                  disabled={creatingFromMenu}
                  onClick={createStickyFromMenu}
                  title={menuCopy.stickyHint}
                >
                  <BookOpen size={19} />
                  <strong>{menuCopy.sticky}</strong>
                </button>
              )}
              {(!showCreateItems
                ? []
                : (['text', 'image', 'video', 'audio', 'html'] as const).filter(
                    kind => kind !== 'html' || !menu.sources.length,
                  )
              ).map((kind, index) => (
                <button
                  key={kind}
                  title={menuCopy.kinds[kind].hint}
                  autoFocus={index === 0 && menu.sources.length > 0}
                  disabled={creatingFromMenu}
                  onClick={() => createKindFromMenu(kind)}
                >
                  <KindIcon kind={kind} size={19} />
                  <strong>{menu.sources.length ? menuCopy.kinds[kind].generate : menuCopy.kinds[kind].label}</strong>
                </button>
              ))}
              {showCreateItems && !menu.sources.length && props.onCreateEmptyEdit && (
                <button
                  disabled={creatingFromMenu}
                  onClick={() => {
                    props.onCreateEmptyEdit?.(menu.world.x, menu.world.y, menu.toolbar);
                    setMenu(undefined);
                  }}
                  title={menuCopy.emptyEditHint}
                >
                  <Scissors size={19} />
                  <strong>{menuCopy.emptyEdit}</strong>
                </button>
              )}
              {showCreateItems && menu.sources.length > 0 && props.onCreateEdit && (
                <button
                  disabled={creatingFromMenu}
                  onClick={() => {
                    try {
                      props.onCreateEdit!(
                        menu.sourceMemberId
                          ? [menu.sourceMemberId]
                          : menu.sources.map(id => editMediaNodeId(id, menu.sourceOutputIndex)),
                      );
                      setMenu(undefined);
                    } catch (error) {
                      notify(String(error).replace(/^Error: /, ''));
                    }
                  }}
                  title={menuCopy.editHint}
                >
                  <Clapperboard size={19} />
                  <strong>{menuCopy.edit}</strong>
                </button>
              )}
              {showCreateItems && !menu.sources.length && (
                <>
                  <small>{menuCopy.addAssets}</small>
                  {props.musicEnabled && (
                    <button
                      disabled={creatingFromMenu}
                      onClick={() => {
                        setMenu(undefined);
                        createKindFromMenu('audio');
                      }}
                      title={menuCopy.generateMusicHint}
                    >
                      <Music size={19} />
                      <strong>{menuCopy.generateMusic}</strong>
                    </button>
                  )}
                  <button
                    disabled={creatingFromMenu}
                    title={menuCopy.uploadHint}
                    onClick={() => {
                      void onImport(undefined, menu.toolbar ? undefined : menu.world);
                      setMenu(undefined);
                    }}
                  >
                    <Upload size={19} />
                    <strong>{menuCopy.upload}</strong>
                  </button>
                </>
              )}
            </div>
          </Popover>
        )}
        <CanvasAgentCursor target={props.agentCursor} nodes={project.nodes} viewport={viewport} />
        {!referencePicker && dragOver && (
          <div className='drop-mask'>
            <Upload size={30} />
            <span>{t('canvasUi.dropToImport')}</span>
          </div>
        )}
      </div>
    </PromptGenerationProvider>
  );
}

function FavoriteButton({ node, onAction }: { node: CanvasNode; onAction(action: string): void }) {
  const t = useDesktopMessage();
  const kind = node.kind;
  if (kind !== 'image' && kind !== 'video' && kind !== 'audio' && kind !== 'text') return null;
  if (!(kind === 'text' ? node.text?.trim() : node.assetId)) return null;
  const active = Boolean(
    { image: node.favoriteImage, video: node.favoriteVideo, audio: node.favoriteAudio, text: node.favoriteText }[kind],
  );
  return (
    <IconButton
      label={t(active ? `canvasUi.removeFavorite.${kind}` : `nodeAction.favorite.${kind}`)}
      active={active}
      aria-pressed={active}
      onClick={() => onAction(`favorite-${kind}`)}
    >
      <Star size={16} color={active ? '#f5cf52' : 'currentColor'} />
    </IconButton>
  );
}

const nodeActionIcons: Record<string, import('react').ComponentType<{ size?: number }>> = {
  crop: Crop,
  'colored-pencil': ColoredPencilIcon,
  'minimal-sketch': MinimalSketchIcon,
  doodle: DoodleIcon,
  trim: Crop,
  reframe_video: Proportions,
  person_cutout_video: Group,
  denoise: AudioLines,
  loudness: SlidersHorizontal,
  'trim-audio': Crop,
  resize: Scaling,
  transform: RotateCw,
  convert: Repeat2,
  cutout: Group,
  enhance: Sparkles,
  split: Grid2X2,
  element: UserRound,
  'create-edit': Scissors,
  'join-edit': Film,
  frame: ImageIcon,
  'frame-last': SkipForward,
  'extract-audio': Music,
  transcribe: Captions,
};

export function NodeToolbarContent({
  projectId,
  node,
  hasAudio,
  left,
  minLeft,
  maxRight,
  top,
  onAction,
  onReferenceToAgent,
  onPin,
}: {
  projectId: string;
  node: CanvasNode;
  hasAudio?: boolean;
  left: number;
  minLeft?: number;
  maxRight?: number;
  top: number;
  onAction: (action: string) => void;
  onReferenceToAgent?: () => void;
  onPin?: (color: string | null) => Promise<boolean>;
}) {
  const [more, setMore] = useState(false);
  const t = useDesktopMessage();
  const locale = useDesktopLanguage()?.locale ?? 'en';
  const catalog = node.edit
    ? []
    : nodeActions(
        {
          kind: node.kind,
          isUpload: node.mediaOrigin === 'upload',
          hasMedia: node.kind === 'text' ? Boolean(node.text?.trim()) : Boolean(node.assetId),
          hasAudio,
          locked: Boolean(node.locked),
          canPaste: false,
          features: window.studio?.platformFeatures,
        },
        locale,
      );
  const overflow = catalog.filter(action => action.group === 'overflow');
  const items: {
    label: string;
    action: string;
    icon: import('react').ComponentType<{ size?: number }>;
    disabledReason?: string;
  }[] = node.edit
    ? [
        { label: t('nodeAction.openEdit'), action: 'open-edit', icon: Film },
        { label: t('nodeAction.export'), action: 'export-edit', icon: HardDriveDownload },
        { label: t('nodeAction.duplicateEdit'), action: 'duplicate', icon: Copy },
        { label: t('nodeAction.delete'), action: 'delete', icon: Trash2 },
      ]
    : catalog
        .filter(action => action.group === 'primary')
        .map(action => ({
          label: action.label,
          action: action.id,
          icon: nodeActionIcons[action.id],
          disabledReason: action.disabledReason,
        }));
  // LibTV-style: the first tools show their names, the rest join the overflow under 「更多」.
  // When the canvas is narrower (e.g. Agent panel open), trim inline named items so toolbar controls never clip off-screen.
  const availableToolbarWidth = maxRight !== undefined && minLeft !== undefined ? maxRight - minLeft - 16 : undefined;
  const maxNamed =
    availableToolbarWidth !== undefined && availableToolbarWidth < 920 ? (availableToolbarWidth < 680 ? 1 : 2) : 4;
  // Loudness opens its own popover, so it always stays on the bar.
  const shown = items.filter((item, index) => index < maxNamed || item.action === 'loudness');
  const moreItems = [
    ...items
      .filter(item => !shown.includes(item))
      .map(item => ({ id: item.action, label: item.label, disabledReason: item.disabledReason, icon: item.icon })),
    ...overflow.map(action => ({
      id: action.id,
      label: action.label,
      disabledReason: action.disabledReason,
      icon: nodeActionIcons[action.id],
    })),
  ];
  const toolbarRef = useRef<HTMLDivElement>(null);
  const [toolbarWidth, setToolbarWidth] = useState(0);
  useLayoutEffect(() => {
    setToolbarWidth(toolbarRef.current!.offsetWidth);
  }, [node.id, node.kind, items.length, overflow.length, Boolean(onPin), locale]);
  return (
    <div
      ref={toolbarRef}
      className={
        'node-toolbar media-node-toolbar canvas-overlay' + (node.kind === 'video' ? ' video-node-toolbar' : '')
      }
      role='toolbar'
      aria-label={
        node.kind === 'image'
          ? t('nodeAction.imageToolbar')
          : node.kind === 'audio'
            ? t('nodeAction.audioToolbar')
            : t('nodeAction.videoToolbar')
      }
      style={{
        left:
          maxRight === undefined
            ? left
            : nodeToolbarLeft({ center: left, width: toolbarWidth, minLeft: minLeft!, maxRight }),
        top,
      }}
      onPointerDown={e => e.stopPropagation()}
    >
      <FavoriteButton node={node} onAction={onAction} />
      {onReferenceToAgent && (
        <IconButton
          label={t('nodeAction.referenceInChat')}
          data-testid='node-reference-in-chat'
          onClick={onReferenceToAgent}
        >
          <AtSign size={16} />
        </IconButton>
      )}
      {shown.map(item =>
        item.action === 'loudness' ? (
          <LoudnessPopover
            key={`${projectId}:${node.id}:loudness`}
            projectId={projectId}
            node={node}
            disabledReason={item.disabledReason}
          />
        ) : (
          <IconButton
            key={item.action}
            className='node-tool-named'
            label={item.label}
            title={item.disabledReason ?? ''}
            disabled={!!item.disabledReason}
            onClick={() => onAction(item.action)}
          >
            <item.icon size={16} />
            <span>{item.label}</span>
          </IconButton>
        ),
      )}
      {node.assetId && ['image', 'video', 'audio'].includes(node.kind) && (
        <IconButton
          label={node.kind === 'image' ? t('nodeAction.imageVersions') : t('nodeAction.mediaVersions')}
          onClick={() => onAction('media-versions')}
        >
          <History size={16} />
        </IconButton>
      )}
      {node.kind === 'image' && node.assetId && (
        <IconButton label={t('nodeAction.copyImage')} onClick={() => onAction('copy-image')}>
          <Copy size={16} />
        </IconButton>
      )}
      {moreItems.length > 0 && (
        <div className='relative'>
          <IconButton
            className='node-tool-named'
            label={t('nodeAction.more')}
            title=''
            active={more}
            data-popover-anchor
            onClick={() => setMore(!more)}
          >
            <span>{t('nodeAction.more')}</span>
            <ChevronDown size={14} />
          </IconButton>
          {more && (
            <Popover label={t('nodeAction.more')} className='media-more' onClose={() => setMore(false)}>
              {moreItems.map(({ id, label, disabledReason, icon: Icon }) => {
                return (
                  <button
                    key={id}
                    aria-label={label}
                    disabled={!!disabledReason}
                    title={disabledReason}
                    onClick={() => {
                      onAction(id);
                      setMore(false);
                    }}
                  >
                    <Icon size={14} />
                    {label}
                    <span>{id === 'split' ? '2×2 / 3×3 / 4×4' : ''}</span>
                  </button>
                );
              })}
            </Popover>
          )}
        </div>
      )}
      <i />
      {onPin && <PinButton projectId={projectId} node={node} onChange={onPin} disabled={node.locked} />}
      <i />
      <IconButton label={t('catalog.saveToLibrary')} onClick={() => onAction('library')}>
        <FolderPlus size={16} />
      </IconButton>
      {node.assetId && (
        <IconButton
          label={t('nodeAction.reveal')}
          title={t('nodeAction.reveal')}
          onClick={() => onAction('reveal-in-finder')}
        >
          <FolderOpen size={16} />
        </IconButton>
      )}
      {node.kind === 'video' ? (
        <button
          className='video-download-button'
          aria-label={t('nodeAction.downloadVideo')}
          title={t('nodeAction.downloadVideoHelp')}
          onClick={() => onAction('download')}
        >
          <Download size={16} />
          <span>{t('nodeAction.downloadVideo')}</span>
        </button>
      ) : (
        <IconButton label={t('nodeAction.downloadFile')} onClick={() => onAction('download')}>
          <Download size={16} />
        </IconButton>
      )}
      <IconButton label='全屏查看' onClick={() => onAction('preview')}>
        <Expand size={16} />
      </IconButton>
    </div>
  );
}

const MemoNodeToolbar = memo(NodeToolbarContent);

function NodeToolbar(props: ComponentProps<typeof NodeToolbarContent>) {
  return <MemoNodeToolbar {...useCommittedCallbacks(props)} />;
}

const minimapSize = { width: 160, height: 116 };

function Minimap({
  nodes,
  viewport,
  size,
  editor,
  pending,
  blocked,
  onViewport,
}: {
  nodes: CanvasNode[];
  viewport: Viewport;
  size: { width: number; height: number };
  editor?: { left: number; top: number; width: number; height: number };
  pending: boolean;
  blocked?: readonly PlacementRect[];
  onViewport: (v: Viewport) => void;
}) {
  const t = useDesktopMessage();
  const navigatingPointer = useRef<number | null>(null);
  const anchors = useRef<Partial<Record<MinimapCorner, HTMLSpanElement | null>>>({});
  const [side, setSide] = useState<MinimapCorner | undefined>('left');
  const { left: x, top: y, width: w, height: h } = editor ?? {};
  useLayoutEffect(() => {
    if (pending) return;
    if (x === undefined || y === undefined || w === undefined || h === undefined) {
      setSide('left');
      return;
    }
    // These three empty siblings share the SVG's positioning rules. Measuring
    // them doesn't move the live map or depend on its previous corner.
    const corners = minimapCorners.map(side => {
      const slot = anchors.current[side]!;
      return {
        side,
        rect: { x: slot.offsetLeft, y: slot.offsetTop, width: slot.offsetWidth, height: slot.offsetHeight },
      };
    });
    setSide(minimapSideForComposer({ x, y, width: w, height: h }, corners, blocked));
  }, [pending, x, y, w, h, blocked, size.width, size.height]);
  const bounds = useMemo(
    () =>
      selectionBounds(nodes) ?? {
        x: 0,
        y: 0,
        width: 600,
        height: 400,
      },
    [nodes],
  );
  const view = {
    x: -viewport.x / viewport.zoom,
    y: -viewport.y / viewport.zoom,
    width: size.width / viewport.zoom,
    height: size.height / viewport.zoom,
  };
  const left = Math.min(bounds.x - 80, view.x),
    top = Math.min(bounds.y - 80, view.y);
  const width = Math.max(bounds.x + bounds.width + 80, view.x + view.width) - left,
    height = Math.max(bounds.y + bounds.height + 80, view.y + view.height) - top;
  const scale = Math.min(152 / width, 106 / height);
  // World coordinates under one group transform: panning moves the group, not every rect.
  const footprintUnit = Math.max((bounds.width + 160) / 152, (bounds.height + 160) / 106);
  const footprints = useMemo(
    () =>
      nodes.map(n => (
        <rect
          key={n.id}
          data-minimap-node-id={n.id}
          x={n.x}
          y={n.y}
          width={Math.max(2 * footprintUnit, n.width)}
          height={Math.max(2 * footprintUnit, n.height)}
          fill={nodePins(n)[0] ?? '#45454c'}
          rx={footprintUnit}
        />
      )),
    [nodes, footprintUnit],
  );
  const navigate = (event: ReactPointerEvent<SVGSVGElement>) => {
    event.stopPropagation();
    const rect = event.currentTarget.getBoundingClientRect();
    const x = (Math.max(4, Math.min(rect.width - 4, event.clientX - rect.left)) - 4) / scale + left,
      y = (Math.max(4, Math.min(rect.height - 4, event.clientY - rect.top)) - 4) / scale + top;
    onViewport({
      ...viewport,
      x: size.width / 2 - x * viewport.zoom,
      y: size.height / 2 - y * viewport.zoom,
    });
  };
  const stop = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (navigatingPointer.current !== event.pointerId) return;
    event.stopPropagation();
    navigatingPointer.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const start = (event: ReactPointerEvent<SVGSVGElement>) => {
    event.stopPropagation();
    if (event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    navigatingPointer.current = event.pointerId;
    event.currentTarget.setPointerCapture(event.pointerId);
    navigate(event);
  };
  const move = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (navigatingPointer.current !== event.pointerId) return;
    if (!(event.buttons & 1)) {
      stop(event);
      return;
    }
    navigate(event);
  };
  return (
    <>
      {minimapCorners.map(corner => (
        <span
          key={corner}
          ref={el => {
            anchors.current[corner] = el;
          }}
          aria-hidden='true'
          data-minimap-slot={corner}
          data-canvas-overlay='ignore'
          style={minimapSize}
        />
      ))}
      <svg
        role='img'
        style={side ? undefined : { visibility: 'hidden' }}
        aria-label={t('canvasUi.minimapNavigate')}
        data-canvas-overlay='prefer'
        className={
          'minimap canvas-overlay' +
          (side === 'right' ? ' minimap-right' : side === 'top-right' ? ' minimap-top-right' : '')
        }
        width={minimapSize.width}
        height={minimapSize.height}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={stop}
        onPointerCancel={stop}
        onLostPointerCapture={stop}
      >
        <g transform={`translate(4 4) scale(${scale}) translate(${-left} ${-top})`}>{footprints}</g>
        <rect
          x={(view.x - left) * scale + 4}
          y={(view.y - top) * scale + 4}
          width={view.width * scale}
          height={view.height * scale}
          fill='#ffffff03'
          stroke='#a7a7b233'
        />
      </svg>
    </>
  );
}
