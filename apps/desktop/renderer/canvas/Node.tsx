import { resolveMediaUrl } from '../../../../packages/shared/media/media-url';
import { isLocalCliProvider, localCliOf } from '../../../../packages/shared/media/local-cli-media';
import { useTextSettings } from './TextSettings';
import { localTextCliOf } from '../../../../packages/shared/models/text-models';
import { openkinoCatalog } from '../../../../packages/shared/models/openkino-catalog';
import { openkinoModelSpec } from '../../../../packages/shared/models/openkino-models';
import { desktopMessage, type DesktopMessage } from '../../../../packages/shared/i18n/desktop-i18n';
import { productionPlanText } from '../../../../packages/shared/domain/production-plan';
import { useDesktopCopy, useDesktopLanguage, useDesktopMessage } from '../shared-ui/desktop-language';
import { desktopNodeComposerCopy } from '../../../../packages/shared/i18n/desktop-node-composer-copy';
import {
  generationSubmissionFailure,
  generationSubmissionMessage,
  generationSubmissionStage,
} from '../../../../packages/shared/models/generation-submission';
import { generationStageLabel } from '../../../../packages/shared/models/generation-stage';
import { useCommittedCallbacks } from './use-committed-callbacks';
import { sunoModeParameters } from '../../../../packages/shared/models/suno-parameters';
import { HostedParameterFields } from './HostedParameterFields';
import { AudioNodePlayer } from '../media/AudioNodePlayer';
import { PromptGenerationStatus } from '../generation/PromptGenerationStatus';
import { Popover } from './ui';
import { Select } from '../shared-ui/Select';
import {
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useInsertionEffect,
  useMemo,
  useRef,
  useState,
  memo,
  Fragment,
} from 'react';
import type { ComponentProps, CSSProperties, PointerEvent, Ref } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowUp,
  Check,
  ChevronDown,
  Clapperboard,
  Download,
  Star,
  Scissors,
  ImagePlus,
  LoaderCircle,
  Maximize,
  Minimize2,
  Pause,
  Pencil,
  Play,
  Plus,
  SlidersHorizontal,
  Square,
  Volume2,
  VolumeX,
  Folder as FolderIcon,
} from 'lucide-react';
import type {
  CanvasNode,
  Command,
  GenerationConfig,
  GenerationReference,
  GenerationTask,
  MediaAsset,
  Project,
} from '../../../../packages/shared/ipc/types';
import { defaultConfig } from '../../../../packages/shared/domain/domain';
import { modelParameterFields } from '../../../../packages/shared/ipc/platform-generation';
import type { GenerationSetupIntent } from '../../../../packages/shared/models/generation-ui';
import { MOCK_PROVIDER_ENABLED, mockProviderIssue } from '../../../../packages/shared/models/mock-provider';
import { createGenerationCopy } from '../../../../packages/shared/models/generate-new-node';
import { canDismissSlot } from '../../../../packages/shared/domain/generation-slots';
import { activeTasksForMediaNode } from '../../../../packages/shared/domain/slot-tasks';
import { imageModelSelection } from '../../../../packages/shared/media/image-generation-settings';
import { imageResolutionLabel, imageResolutionDescription } from '../../../../packages/shared/media/image-resolution';
import { obsoleteReferenceEdges } from '../../../../packages/shared/domain/obsolete-references';
import { selfMediaReference } from '../../../../packages/shared/domain/self-media-reference';
import { findFrameReference } from '../../../../packages/shared/media/frame-reference';
import { favoriteSummary } from '../../../../packages/shared/domain/favorite-title';
import { replaceReferenceCommand } from '../../../../packages/shared/domain/replace-reference';
import { derivedMediaCommand } from '../../../../packages/shared/media/media-edits';
import { applyCommand } from '../../../../packages/shared/domain/domain';
import { nodePins, pinColorMessage } from '../../../../packages/shared/domain/pins';
import { supportsTextReferences } from '../../../../packages/shared/models/generation-prompt';
import {
  GENERATION_MODELS,
  generationFingerprint,
  generationModel,
  generationPreflightFailure,
  videoModeRatios,
} from '../../../../packages/shared/models/generation-ui';
import { configuredGeneration, rememberGeneration } from '../generation/generation-preferences';
import {
  usesVideoEditing,
  videoEditingConfig,
  videoEditingUsesSourceDuration,
} from '../../../../packages/shared/media/video-editing-config';
import { orderedReferences, canvasMentionReferences } from '../../../../packages/shared/domain/references';
import { explainGenerationQuote, type QuoteExplanation } from '../../../../packages/shared/models/quote-explanation';
import {
  videoFrameCount,
  videoInputCommand,
  videoInputModeError,
} from '../../../../packages/shared/media/video-inputs';
import { ReferenceStrip } from '../generation/ReferenceStrip';
import { GenerationVendorIcon } from '../generation/generation-vendor-icons';
import {
  groupGenerationModels,
  modelDisplayName,
  modelRoute,
  modelVendor,
  modelCapabilityChips,
  modelInputBlocker,
} from '../../../../packages/shared/models/generation-model-groups';
import { PromptEditor, type PromptEditorHandle } from '../generation/PromptEditor';
import { countPromptCharacters, hasDanglingPromptMention } from '../generation/prompt-editor-model';
import { usePromptDraft } from './use-prompt-draft';
import { MediaVersions } from '../media/MediaVersions';
import {
  hasPromptReferences,
  supportsPromptProviderReferences,
  normalizePromptDocument,
  promptDocumentText,
  promptDocumentsEqual,
  resolvePromptReferences,
} from '../../../../packages/shared/media/prompt-document';
import { captureDisplayedFrame, type VisibleFrame } from '../editor/video-frame';
import { useVideoPoster } from './use-video-poster';
import { canvasVideoRetention } from './canvas-video-retention';
import { canvasImagePreviewURL } from '../../../../packages/shared/domain/canvas-image-preview';
import type { EditMediaPreview } from '../../../../packages/shared/ipc/video-editor';
import { canvasImageSrc, stableCardZoom, type CanvasImageEdge } from './canvas-camera';
import { useHoverVideoMuted } from './use-hover-video-muted';
import { DurationInput } from '../shared-ui/DurationInput';
import { PlaybackSpeed } from './PlaybackSpeed';
import { GenerationProgress } from '../generation/GenerationProgress';
import { beginGenerationPreparation, useGenerationPreparation } from '../generation/generation-preparation';
import { GenerationError } from '../generation/GenerationError';
import '../editor/video-poster.css';
import { registerProjectDraft } from './draft-registry';
import { useNodeDraft } from './use-node-draft';
import { useTextDocumentDraft } from './use-text-document-draft';
import { CanvasHtmlCard } from './CanvasHtmlCard';
import { TextMarkdown, TextDocumentPreview } from './TextMarkdown';
import { formatMarkdownSource, type MarkdownAction } from '../../../../packages/shared/media/markdown-source';
import { textAppearance, TEXT_FONT_SIZES, TEXT_THEMES } from '../../../../packages/shared/media/text-appearance';
import { TextAppearanceControls } from './TextAppearanceControls';
import type { Dispatch } from '../App';
import type { ResultBatch } from '../../../../packages/shared/domain/result-batch';
import type { BatchRect } from './result-batch-placement';
import { IconButton, seconds } from './ui';
import { PreviewCloseButton } from './PreviewCloseButton';
import { KindIcon, nodeKindMessages } from './canvas-card/parts';
import { cardTitleStyle } from './canvas-card/title-style';
import './result-batch.css';
import { NOTE_COLORS } from '../../../../packages/shared/domain/sticky-notes';
import './sticky-notes.css';
import '../editor/multitrack-editor.css';
import { GenerationPromptPreview } from '../generation/GenerationPromptPreview';
import { useExternalAgentNodeActivity } from '../agent-chat/ExternalAgentActivity';

export interface NodeTextActions {
  open(): void;
  copy(): Promise<void>;
  captureWebpage(): ReturnType<typeof window.studio.captureCanvasHtmlCard>;
}

function NodeCardContent({
  projectId,
  node,
  asset,
  selected,
  zoom,
  liveViewportZoom = false,
  imageEdge,
  renderTextPreview = true,
  onWebpageHeight,
  task,
  agentEditing,
  connectedOutputIndices,
  resultBatch,
  resultBatchAssets,
  coverAsset,
  exportStale,
  folder,
  resultBatchExpanded = false,
  resultBatchCards,
  onToggleResultBatch,
  onSelectResultBatchPrimary,
  onResultBatchAction,
  dispatch,
  onPointerDown,
  onResize,
  onConnect,
  onInputConnect,
  onSelectInput,
  onDerive,
  onAction,
  textActionsRef,
  shotStackCount = 0,
  onShotStack,
  usedIn,
}: {
  projectId: string;
  node: CanvasNode;
  asset?: MediaAsset;
  selected: boolean;
  zoom: number;
  /** Canvas supplies continuous decoration scales through inherited CSS. */
  liveViewportZoom?: boolean;
  /** Image derivative chosen by the canvas once zoom settles; absent shows the original. */
  imageEdge?: CanvasImageEdge;
  /** Offscreen retained editor owners must not parse Markdown card previews. */
  renderTextPreview?: boolean;
  onWebpageHeight?: (height: number, content: string, width: number) => void;
  task?: GenerationTask;
  agentEditing?: boolean;
  connectedOutputIndices?: ReadonlySet<number>;
  resultBatch?: ResultBatch;
  resultBatchAssets?: Project['assets'];
  coverAsset?: MediaAsset;
  /** The export playing on an edit card predates the current timeline. */
  exportStale?: boolean;
  /** Present when this group is a closed folder drawn as a card. */
  folder?: FolderSummary;
  resultBatchExpanded?: boolean;
  resultBatchCards?: BatchRect[];
  onToggleResultBatch?: () => void;
  onSelectResultBatchPrimary?: (index: number) => void;
  onResultBatchAction?: (index: number, action: 'download-variant' | 'preview-variant') => void;
  dispatch: Dispatch;
  onPointerDown: (e: PointerEvent) => void;
  onResize: (e: PointerEvent) => void;
  onConnect: (e: PointerEvent, sourceOutputIndex?: number) => void;
  onInputConnect?: (e: PointerEvent) => void;
  onSelectInput?: () => void;
  onDerive: (sourceOutputIndex?: number) => void;
  onAction: (action: string, time?: number, png?: Uint8Array) => void;
  textActionsRef?: Ref<NodeTextActions>;
  shotStackCount?: number;
  onShotStack?: () => void;
  /** Edit nodes whose timeline uses this node's media. */
  usedIn?: ReadonlyArray<{ id: string; title: string }>;
  /** A 3D node's saved versions (one per Agent pass) and rendered films. */
}) {
  const t = useDesktopMessage();
  const locale = useDesktopLanguage()?.locale ?? 'en';
  const busy = task && ['running', 'queued'].includes(task.status);
  const [placeholderClearError, setPlaceholderClearError] = useState('');
  const agentActivity = useExternalAgentNodeActivity(projectId, node.id);
  // Placeholder status only describes an empty slot; generation progress takes over once submitted.
  const placeholder =
    node.agentStatus && !busy
      ? {
          text: node.agentStatus.text,
          needsUser: node.agentStatus.needsUser === true,
          interrupted:
            !node.agentStatus.needsUser &&
            (!agentActivity.connected || Date.now() - Date.parse(node.agentStatus.updatedAt) > 10 * 60_000),
        }
      : undefined;
  const preparing = useGenerationPreparation(projectId, node.id);
  const batchToggle = useRef<HTMLButtonElement>(null);
  const futureOutputCount = node.kind === 'image' ? Math.max(1, node.config?.count ?? 1) : 1;
  const textDraft = useTextDocumentDraft(projectId, node, dispatch);
  const titleDraft = useNodeDraft(projectId, node, 'title', dispatch);
  const text = textDraft.value;
  const transcription = node.transcription;
  const canEditText = !transcription || transcription.status === 'complete';
  const appearance = textAppearance(node);
  const documentStyle = {
    '--text-document-bg': TEXT_THEMES[appearance.theme].background,
    '--text-document-font-size': `${TEXT_FONT_SIZES[appearance.fontSize]}px`,
  } as CSSProperties;
  const pins = nodePins(node);
  const [editing, setEditing] = useState(false);
  const card = useRef<HTMLElement>(null);
  // The open document covers the canvas only (like the editor), so the Agent
  // panel beside it stays usable; App is told which node the user is viewing.
  const [documentHost, setDocumentHost] = useState<Element | null>(null);
  useLayoutEffect(() => {
    if (!editing) return;
    setDocumentHost(card.current!.closest('.workspace'));
    onAction('document-open');
    return () => onAction('document-close');
  }, [editing]);
  const [textPreview, setTextPreview] = useState(false),
    [formattingText, setFormattingText] = useState(false);
  const [textPreviewPage, setTextPreviewPage] = useState(0);
  // A Markdown document opens rendered; "编辑源码" switches to the source.
  useEffect(() => {
    if (editing) setTextPreview(node.textFormat === 'markdown');
  }, [editing]);
  const formattingTextRef = useRef(false);
  type FormatEdit = {
    before: string;
    after: string;
    beforeFormat: 'plain' | 'markdown';
    afterFormat: 'plain' | 'markdown';
  };
  const formatHistory = useRef<FormatEdit[]>([]),
    formatRedo = useRef<FormatEdit[]>([]);
  const previewScroll = useRef(0),
    previewElement = useRef<HTMLDivElement>(null);
  const sourceScroll = useRef(0);
  useImperativeHandle(
    textActionsRef,
    () => ({
      open: () => {
        if (node.html) onAction('open-webpage');
        else if (node.productionPlan) onAction('production-plan');
        else if (canEditText) setEditing(true);
      },
      copy: async () => {
        if (!node.html) return window.studio.copyText(text);
        const guest = card.current?.querySelector<Electron.WebviewTag>('webview');
        if (!guest) throw new Error('网页正文尚未载入');
        await window.studio.copyText(await guest.executeJavaScript('document.body.innerText'));
      },
      captureWebpage: async () => {
        const guest = card.current?.querySelector<Electron.WebviewTag>('webview');
        if (!guest) throw new Error('网页正文尚未载入');
        return window.studio.captureCanvasHtmlCard({ projectId, nodeId: node.id, guestId: guest.getWebContentsId() });
      },
    }),
    [text, canEditText, node.html, node.id, projectId],
  );
  const [closingText, setClosingText] = useState(false);
  const closingTextRef = useRef(false),
    composingText = useRef(false),
    documentDialog = useRef<HTMLElement>(null),
    textEditor = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (!editing || !documentHost) return;
    const previous = document.activeElement;
    const editor = textEditor.current!;
    const focusTarget = node.textFormat === 'markdown' ? documentDialog.current! : editor;
    focusTarget.focus({ preventScroll: true });
    editor.scrollTop = sourceScroll.current;
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, [editing, documentHost]);
  const closeText = async () => {
    if (closingTextRef.current || composingText.current || formattingTextRef.current) return;
    closingTextRef.current = true;
    setClosingText(true);
    try {
      if (await textDraft.flush()) setEditing(false);
    } finally {
      closingTextRef.current = false;
      setClosingText(false);
    }
  };
  const editTextFormat = async (action: MarkdownAction | 'plain' | 'markdown') => {
    if (composingText.current || formattingTextRef.current || node.locked || busy) return;
    const editor = textEditor.current;
    if (!editor) return;
    const before = editor.value,
      start = editor.selectionStart,
      end = editor.selectionEnd,
      scroll = editor.scrollTop;
    sourceScroll.current = scroll;
    formattingTextRef.current = true;
    setFormattingText(true);
    try {
      if (!(await textDraft.flush()) || editor.value !== before) return;
      const conversion = action === 'plain' || action === 'markdown';
      const next = conversion ? { text: before, start, end } : formatMarkdownSource(before, start, end, action);
      const nextFormat = conversion ? action : textDraft.format;
      formatHistory.current.push({ before, after: next.text, beforeFormat: textDraft.format, afterFormat: nextFormat });
      if (formatHistory.current.length > 20) formatHistory.current.shift();
      formatRedo.current = [];
      if (conversion) textDraft.changeFormat(action);
      else textDraft.change(next.text);
      await textDraft.flush();
      requestAnimationFrame(() => {
        if (!editor.isConnected || editor.hidden) return;
        editor.focus({ preventScroll: true });
        editor.setSelectionRange(next.start, next.end);
        editor.scrollTop = scroll;
      });
    } finally {
      formattingTextRef.current = false;
      setFormattingText(false);
    }
  };
  useLayoutEffect(() => {
    if (textPreview && previewElement.current) previewElement.current.scrollTop = previewScroll.current;
  }, [textPreview]);
  const videoSource = asset?.kind === 'video' && !node.edit;
  const usedLabel = usedIn?.length ? t('nodeCard.usedIn', { edits: usedIn.map(edit => edit.title).join('、') }) : '';
  const editLink = usedIn?.length ? (
    <button
      type='button'
      className='node-used-in'
      title={usedLabel}
      aria-label={usedLabel}
      onPointerDown={event => event.stopPropagation()}
      onDoubleClick={event => event.stopPropagation()}
      onKeyDown={event => event.stopPropagation()}
      onKeyUp={event => event.stopPropagation()}
      onClick={event => {
        event.stopPropagation();
        onAction('focus-used-edit');
      }}
    >
      <Scissors size={11} />
      <span className='used-edit-name'>{t('nodeCard.usedIn', { edits: usedIn[0].title })}</span>
      <span className='used-edit-count' hidden={usedIn.length === 1}>
        {usedIn.length}
      </span>
    </button>
  ) : null;
  const titleStyle = cardTitleStyle(zoom, node.width, liveViewportZoom, Boolean(folder));
  const kindLabel = node.textStyle === 'sticky' ? t('desktop.canvas.menu.sticky') : t(nodeKindMessages[node.kind]);
  return (
    <article
      ref={card}
      className={
        'node node-' +
        node.kind +
        (node.kind === 'text' && node.textStyle === 'sticky' ? ' node-sticky' : '') +
        (node.collapsed ? ' text-collapsed' : '') +
        (asset && ['image', 'video'].includes(asset.kind) ? ' media-framed' : '') +
        (selected ? ' selected' : '') +
        (folder ? ' node-folder' : '') +
        (node.parentId ? ' grouped-node' : '') +
        (zoom < 0.4 ? ' overview-node' : '') +
        (resultBatch ? ' result-batch-root' : '') +
        (resultBatchExpanded ? ' batch-expanded' : '')
      }
      data-node-id={node.id}
      data-working={busy || agentEditing || undefined}
      data-agent-touched={agentActivity.touched || undefined}
      data-agent-placeholder={
        placeholder && !asset
          ? placeholder.interrupted
            ? 'interrupted'
            : placeholder.needsUser
              ? 'needs-user'
              : 'active'
          : undefined
      }
      tabIndex={-1}
      style={
        {
          left: node.x,
          top: node.y,
          width: node.width,
          height: node.height,
          '--canvas-card-width': `${node.width}px`,
          '--node-zoom': liveViewportZoom ? 'var(--canvas-node-zoom)' : zoom,
          '--note-color': NOTE_COLORS[node.noteColor ?? 'yellow'],
          ...documentStyle,
          '--node-port-scale': liveViewportZoom ? 'var(--canvas-node-port-scale)' : Math.min(2, 1 / zoom),
          '--batch-control-scale': liveViewportZoom
            ? 'var(--canvas-batch-control-scale)'
            : Math.min(5, 1 / Math.max(0.05, zoom)),
        } as CSSProperties
      }
      onPointerDown={onPointerDown}
    >
      {!node.edit && (!task || !['failed', 'interrupted'].includes(task.status)) ? (
        <PromptGenerationStatus node={node} assetId={asset?.id ?? node.assetId} selected={selected} />
      ) : null}
      <div className='node-title' style={titleStyle}>
        {folder ? (
          <span className='node-type-badge type-folder' title={t('nodeCard.folder')}>
            <FolderIcon size={14} />
            <b>{t('nodeCard.folder')}</b>
          </span>
        ) : node.edit ? (
          <span className='node-type-badge type-edit' title={t('nodeCard.type', { kind: t('desktop.edit') })}>
            <Scissors size={14} />
            <b>{t('desktop.edit')}</b>
          </span>
        ) : (
          <span className={`node-type-badge type-${node.kind}`} title={t('nodeCard.type', { kind: kindLabel })}>
            <KindIcon kind={node.kind} size={14} />
            <b>{kindLabel}</b>
            {task?.batchSlot &&
              node.assetId &&
              task.status === 'succeeded' &&
              task.resultAssetIds.includes(node.assetId) && (
                <b>
                  {task.batchSlot.ordinal}/{task.batchSlot.count}
                </b>
              )}
          </span>
        )}
        {selected ? (
          <input
            aria-label={t('nodeCard.title')}
            value={titleDraft.value}
            maxLength={1000}
            onChange={e => titleDraft.change(e.target.value)}
            onBlur={() => void titleDraft.flush()}
            onKeyDown={e => {
              if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
              if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                e.currentTarget.closest<HTMLElement>('[data-node-id]')?.focus({ preventScroll: true });
              }
              if (e.key === 'Enter') e.currentTarget.blur();
            }}
          />
        ) : (
          <>
            <span className='node-name' title={node.title}>
              {node.title}
            </span>
            <Pencil size={10} className='node-title-edit' aria-hidden='true' />
          </>
        )}
        {pins.length > 0 && (
          <span className='node-pin-dots' aria-label={t('nodeCard.pins')}>
            {pins.map(color => {
              const label = pinColorMessage(color);
              return (
                <span key={color} className='pin-dot' style={{ background: color }} title={t(label.id, label.values)} />
              );
            })}
          </span>
        )}
        {asset && <Check size={10} className='asset-ready' />}
        {videoSource && editLink}
      </div>
      {titleDraft.conflict ? (
        <button className='node-error' onClick={titleDraft.reload}>
          {titleDraft.reloadFailed ? t('nodeCard.titleReloadFailed') : t('nodeCard.titleChanged')}
        </button>
      ) : titleDraft.failed ? (
        <button className='node-error' onClick={() => void titleDraft.flush()}>
          {t('nodeCard.titleNotSaved')}
        </button>
      ) : null}
      {resultBatch && !resultBatchExpanded && <span className='result-batch-layer' aria-hidden='true' />}
      <div
        className='node-body'
        onDoubleClick={e => {
          e.stopPropagation();
          if (folder) return onAction('open-folder');
          if (node.html) return onAction('open-webpage');
          if (node.productionPlan) onAction('production-plan');
          else if (node.kind === 'text' && node.textStyle !== 'sticky' && canEditText) setEditing(true);
          // Pointer capture retargets the dblclick to the body, so enter sticky
          // editing from here rather than from the textarea itself.
          else if (node.kind === 'text')
            e.currentTarget.querySelector<HTMLTextAreaElement>('textarea.sticky-text')?.focus();
          if (node.edit) onAction('open-edit');
          // Saved code drafts are editable workbench documents.  Double-click
          // must enter that workbench even when a rendered asset is available;
          // only browser-backed drafts use the 3D/browser variant.
          else if (asset && ['image', 'video', 'audio'].includes(node.kind)) onAction('preview');
        }}
      >
        {folder && <FolderCardBody folder={folder} />}
        {node.html &&
          (node.html.source ? (
            <CanvasHtmlCard projectId={projectId} node={node} live={renderTextPreview} onHeight={onWebpageHeight} />
          ) : (
            <div className='text-content'>在 Agent 对话中 @ 这张网页并描述要展示的内容。</div>
          ))}
        {resultBatch && (
          <div
            className='result-batch-root-actions'
            onPointerDown={event => event.stopPropagation()}
            onDoubleClick={event => event.stopPropagation()}
          >
            {resultBatchExpanded && (
              <button
                type='button'
                aria-label={t('batch.downloadPrimary')}
                title={t('batch.downloadPrimary')}
                onClick={event => {
                  event.stopPropagation();
                  onResultBatchAction?.(resultBatch.primaryIndex, 'download-variant');
                }}
              >
                <Download size={14} aria-hidden='true' />
              </button>
            )}
            <button
              ref={batchToggle}
              type='button'
              className='result-batch-toggle'
              data-result-batch-toggle={node.id}
              aria-expanded={resultBatchExpanded}
              aria-label={t(resultBatchExpanded ? 'batch.collapse' : 'batch.expand', {
                count: resultBatch.members.length,
              })}
              onClick={event => {
                event.stopPropagation();
                onToggleResultBatch?.();
              }}
            >
              {resultBatchExpanded
                ? t('desktop.collapse')
                : t('batch.imageCount', { count: resultBatch.members.length })}
            </button>
          </div>
        )}
        {node.productionPlan && !node.html && (
          <button
            onPointerDown={event => event.stopPropagation()}
            onClick={event => {
              event.stopPropagation();
              onAction('production-plan');
            }}
          >
            {t('productionPlan.open', { count: node.productionPlan.shots.length })}
          </button>
        )}
        {transcription?.status === 'running' && (
          <div className='text-content' role='status'>
            {t('textDocument.transcribing')}
          </div>
        )}
        {transcription?.status === 'cancelled' && (
          <div className='text-content' role='status'>
            {t('textDocument.transcriptionCancelled')}
          </div>
        )}
        {transcription?.status === 'failed' && (
          <div className='text-content' role='alert'>
            {t('textDocument.transcriptionFailed', { error: transcription.error })}
          </div>
        )}
        {node.kind === 'text' &&
          canEditText &&
          (busy && !text.trim() ? (
            <div
              className='text-loading'
              role='status'
              aria-label={t(
                MOCK_PROVIDER_ENABLED && task?.config.provider === 'mock'
                  ? 'textDocument.simulating'
                  : 'textDocument.generating',
              )}
            >
              <span />
              <span />
            </div>
          ) : node.textStyle === 'sticky' ? (
            <textarea
              className='sticky-text'
              aria-label={t('textDocument.noteBody')}
              value={text}
              readOnly={node.locked || Boolean(busy)}
              placeholder={t('textDocument.notePlaceholder')}
              spellCheck={false}
              onDoubleClick={e => {
                e.stopPropagation();
                e.currentTarget.focus();
              }}
              onKeyDown={e => e.stopPropagation()}
              onChange={e => textDraft.change(e.target.value)}
              onCompositionStart={() => textDraft.composition(true)}
              onCompositionEnd={event => {
                textDraft.change(event.currentTarget.value);
                textDraft.composition(false);
              }}
              onBlur={() => void textDraft.flush()}
            />
          ) : (
            <div
              className='text-content'
              role='region'
              aria-label={t('textDocument.cardBody')}
              tabIndex={0}
              onPointerDown={e => {
                const el = e.currentTarget,
                  bounds = el.getBoundingClientRect();
                // Let the native scrollbar drag without starting a node drag.
                const actualZoom = liveViewportZoom
                  ? Number(getComputedStyle(el).getPropertyValue('--node-zoom')) || zoom
                  : zoom;
                if (el.offsetWidth > 0 && e.clientX >= bounds.right - (el.offsetWidth - el.clientWidth) * actualZoom)
                  e.stopPropagation();
              }}
              onKeyDown={e => e.stopPropagation()}
            >
              {node.productionPlan ? (
                productionPlanText(node.productionPlan, locale)
              ) : textDraft.format === 'markdown' && text ? (
                renderTextPreview ? (
                  <TextMarkdown text={text} compact />
                ) : null
              ) : (
                text || t('textDocument.cardPlaceholder')
              )}
            </div>
          ))}
        {node.kind === 'text' && textDraft.conflict && (
          <button
            className='node-error'
            onClick={() => {
              void textDraft.reload();
              setEditing(true);
            }}
          >
            {t('textDocument.cardConflict')}
          </button>
        )}
        {node.kind === 'text' && node.textStyle === 'sticky' && textDraft.failed && !textDraft.conflict && (
          <button className='node-error' onClick={() => void textDraft.flush()}>
            {t('textDocument.noteRetry')}
          </button>
        )}
        {asset?.kind === 'image' && (
          <CanvasNodeImage
            src={canvasImageSrc(asset, imageEdge, canvasImagePreviewURL)}
            originalSrc={resolveMediaUrl(asset.url)}
            title={node.title}
            eager={!!liveViewportZoom}
          />
        )}
        {node.edit && (
          <EditNodeBody
            projectId={projectId}
            node={node}
            asset={asset}
            coverAsset={coverAsset}
            exportStale={exportStale}
            selected={selected}
            onAction={onAction}
          />
        )}
        {!videoSource && editLink}
        {asset?.kind === 'video' && !node.edit && (
          <VideoPlayer
            key={`${asset.id}:${asset.url}`}
            asset={asset}
            selected={selected}
            favorite={node.favoriteVideo}
            favoriteLabel={favoriteSummary(node.title)}
            shotStackCount={shotStackCount}
            onShotStack={onShotStack}
            onPreview={() => onAction('preview')}
            onCapture={frame => onAction('frame-current', frame.time, frame.png)}
          />
        )}
        {node.mediaOrigin === 'upload' && asset && node.kind === 'image' && (
          <button
            type='button'
            className='node-media-replace'
            aria-label={t('nodeAction.replace')}
            disabled={busy || node.locked}
            onPointerDown={event => event.stopPropagation()}
            onKeyDown={event => {
              if (!(event.metaKey || event.ctrlKey) || !['z', 'y'].includes(event.key.toLowerCase()))
                event.stopPropagation();
            }}
            onKeyUp={event => event.stopPropagation()}
            onDoubleClick={event => event.stopPropagation()}
            onClick={event => {
              event.stopPropagation();
              onAction('replace');
            }}
          >
            {t('nodeAction.replaceShort')}
          </button>
        )}
        {asset?.kind === 'audio' && (
          <AudioNodePlayer
            key={asset.id}
            asset={asset}
            compact={zoom < 0.4 || node.width * zoom < 160 || node.height * zoom < 100}
          />
        )}
        {node.kind === 'playlist' && (
          <div className='playlist-card'>
            <Clapperboard size={27} />
            <strong>播放列表</strong>
          </div>
        )}
        {!asset && !node.edit && !['text', 'playlist', 'group'].includes(node.kind) && (
          <div
            className='empty-media'
            data-agent-placeholder={
              placeholder
                ? placeholder.interrupted
                  ? 'interrupted'
                  : placeholder.needsUser
                    ? 'needs-user'
                    : 'active'
                : undefined
            }
          >
            {busy ? <LoaderCircle className='spin' size={25} /> : <KindIcon kind={node.kind} size={40} />}
            {busy && <GenerationProgress {...task} />}
            {placeholder && <PromptGenerationStatus node={node} placeholder={placeholder} />}
            {(placeholder?.interrupted || placeholder?.needsUser) && (
              <button
                type='button'
                className='agent-placeholder-clear'
                title='只隐藏 Agent 留下的这条提示，不影响提示词和参考'
                onPointerDown={event => event.stopPropagation()}
                onClick={() => {
                  setPlaceholderClearError('');
                  void dispatch(
                    { type: 'patch_node', id: node.id, patch: { agentStatus: null } as unknown as Partial<CanvasNode> },
                    { projectId },
                  ).catch(error =>
                    setPlaceholderClearError(`关闭提示失败，请重试：${String(error).replace(/^Error: /, '')}`),
                  );
                }}
              >
                关闭提示
              </button>
            )}
            {placeholderClearError && <span role='alert'>{placeholderClearError}</span>}
          </div>
        )}
        {asset?.source === 'mock' && (
          <span className='mock-label'>{MOCK_PROVIDER_ENABLED ? 'MOCK' : '历史测试素材'}</span>
        )}
        {preparing && !busy && (
          <div className='regenerating' role='status' aria-label={t('generation.card.preparing')}>
            <span className='regenerating-heading'>
              <LoaderCircle className='spin' size={16} />
              {t(preparing.stage)}
            </span>
          </div>
        )}
        {busy && (asset || (node.kind === 'text' && text.trim())) && (
          // One status line; the kept-result note lives in the tooltip.
          <div
            className='regenerating'
            title={t('generation.card.keptResult')}
            aria-label={t('generation.card.regenerating')}
          >
            <LoaderCircle className='spin' size={16} />
            <GenerationProgress {...task} />
          </div>
        )}
        {task?.batchSlot && !node.assetId && !preparing && (
          <div
            className='generation-slot'
            onPointerDown={event => event.stopPropagation()}
            onDoubleClick={event => event.stopPropagation()}
          >
            <span>{t('canvasUi.slotNumber', { ordinal: task.batchSlot.ordinal, count: task.batchSlot.count })}</span>
            {task.jobPhase === 'submit_unknown' ? (
              <span>{t('canvasUi.verifySlot')}</span>
            ) : (
              canDismissSlot(task, node) && (
                <button
                  type='button'
                  disabled={node.locked}
                  title={t('canvasUi.clearSlotHint')}
                  onClick={event => {
                    event.stopPropagation();
                    void dispatch({ type: 'dismiss_failed_slot', taskId: task.id, nodeId: node.id }, { projectId });
                  }}
                >
                  {t('canvasUi.clearSlot')}
                </button>
              )
            )}
          </div>
        )}
        {task &&
          !preparing &&
          task.jobPhase !== 'submit_unknown' &&
          (['failed', 'interrupted'].includes(task.status) || (task.missingLastFrame && task.providerRequestId)) && (
            <GenerationError key={task.id} projectId={projectId} node={node} task={task} badge />
          )}
      </div>
      {resultBatch && resultBatchExpanded && resultBatchCards && (
        <div
          className='result-batch-gallery'
          role='group'
          aria-label={t('batch.results', { count: resultBatch.members.length })}
          onKeyDown={event => {
            if (event.key !== 'Escape') return;
            event.preventDefault();
            event.stopPropagation();
            onToggleResultBatch?.();
            requestAnimationFrame(() => batchToggle.current?.focus({ preventScroll: true }));
          }}
        >
          {resultBatch.members.map((member, index) => {
            if (index === resultBatch.primaryIndex) return null;
            const position = resultBatchCards[index < resultBatch.primaryIndex ? index : index - 1];
            const variant = member.assetId ? resultBatchAssets?.[member.assetId] : undefined;
            if (!position || !variant) return null;
            return (
              <div
                key={member.id}
                className='result-batch-card'
                data-result-batch-card={index}
                style={{
                  left: position.x - node.x,
                  top: position.y - node.y,
                  width: position.width,
                  height: position.height,
                }}
                onPointerDown={event => event.stopPropagation()}
                onDoubleClick={event => {
                  event.stopPropagation();
                  onResultBatchAction?.(index, 'preview-variant');
                }}
              >
                <img
                  src={resolveMediaUrl(variant.url)}
                  alt={t('batch.namedImage', { title: node.title, index: index + 1 })}
                  draggable={false}
                />
                <PromptGenerationStatus node={member} />
                {variant.source === 'mock' && (
                  <span className='mock-label'>{MOCK_PROVIDER_ENABLED ? 'MOCK' : '历史测试素材'}</span>
                )}
                <span className='result-batch-number'>
                  {index + 1}/{resultBatch.members.length}
                </span>
                <div
                  className='result-batch-actions'
                  onPointerDown={event => event.stopPropagation()}
                  onDoubleClick={event => event.stopPropagation()}
                >
                  <button
                    type='button'
                    aria-label={t('nodeAction.downloadImageVersion')}
                    title={t('nodeAction.downloadImageVersion')}
                    onClick={event => {
                      event.stopPropagation();
                      onResultBatchAction?.(index, 'download-variant');
                    }}
                  >
                    <Download size={14} aria-hidden='true' />
                  </button>
                  <button
                    type='button'
                    aria-label={t('batch.setPrimary')}
                    title={t('batch.setPrimary')}
                    onClick={event => {
                      event.stopPropagation();
                      onSelectResultBatchPrimary?.(index);
                    }}
                  >
                    <Star size={14} aria-hidden='true' />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {node.kind !== 'group' && node.kind !== 'html' && (
        <>
          <button
            className={'output-handle node-port' + (futureOutputCount > 1 ? ' future-output-primary' : '')}
            title={t(
              futureOutputCount > 1
                ? asset
                  ? 'canvasPort.resultHelp'
                  : 'canvasPort.primaryHelp'
                : 'canvasPort.outputHelp',
            )}
            aria-label={t(
              futureOutputCount > 1 ? (asset ? 'canvasPort.result' : 'canvasPort.primary') : 'canvasPort.output',
            )}
            onPointerDown={e => onConnect(e)}
            onKeyDown={e => e.stopPropagation()}
            onClick={e => {
              e.stopPropagation();
              if (e.detail === 0) onDerive();
            }}
          >
            <Plus size={15} />
          </button>
          {futureOutputCount > 1 &&
            Array.from({ length: futureOutputCount }, (_, index) => (
              <button
                key={index}
                className={
                  'output-handle node-port future-output-handle' +
                  (connectedOutputIndices?.has(index) ? ' has-output-connection' : '')
                }
                style={{
                  right: liveViewportZoom
                    ? 'calc(-23px - var(--canvas-output-spacing))'
                    : -(23 + 28 / Math.max(zoom, 0.5)),
                  top: liveViewportZoom
                    ? `calc(50% + ${index - (futureOutputCount - 1) / 2} * var(--canvas-output-spacing))`
                    : `calc(50% + ${((index - (futureOutputCount - 1) / 2) * 28) / Math.max(zoom, 0.5)}px)`,
                }}
                data-source-output-index={index}
                title={t('canvasPort.futureHelp', { index: index + 1, count: futureOutputCount })}
                aria-label={t('canvasPort.future', { index: index + 1, count: futureOutputCount })}
                onPointerDown={e => onConnect(e, index)}
                onKeyDown={e => e.stopPropagation()}
                onClick={e => {
                  e.stopPropagation();
                  if (e.detail === 0) onDerive(index);
                }}
              >
                {index + 1}
              </button>
            ))}
          <button
            className='derive-button node-port'
            title={t('canvasPort.inputHelp')}
            aria-label={t('canvasPort.input')}
            onPointerDown={onInputConnect}
            onKeyDown={e => e.stopPropagation()}
            onClick={e => {
              e.stopPropagation();
              if (e.detail === 0) onSelectInput?.();
            }}
          >
            <Plus size={17} />
          </button>
        </>
      )}
      {selected && !folder && (
        <div className='resize-handle' role='button' aria-label={t('canvasPort.resizeNode')} onPointerDown={onResize} />
      )}
      {node.kind === 'text' &&
        editing &&
        documentHost &&
        createPortal(
          <section
            ref={documentDialog}
            className='text-document-editor'
            style={documentStyle}
            role='dialog'
            tabIndex={-1}
            aria-label={t('textDocument.dialog')}
            onPointerDown={event => event.stopPropagation()}
            onClick={event => event.stopPropagation()}
            onDoubleClick={event => event.stopPropagation()}
            onWheel={event => event.stopPropagation()}
            onKeyDown={event => {
              event.stopPropagation();
              if (event.nativeEvent.isComposing || composingText.current || event.keyCode === 229) return;
              if (event.key === 'Escape') {
                event.preventDefault();
                if (event.target === textEditor.current) {
                  if (textDraft.format === 'markdown') setTextPreview(true);
                  event.currentTarget.focus();
                } else void closeText();
                return;
              }
              if (event.key === 'Tab') {
                const controls = [
                    ...event.currentTarget.querySelectorAll<HTMLElement>(
                      "button:not(:disabled),textarea,select:not(:disabled),[tabindex='0']",
                    ),
                  ].filter(control => !control.closest('[hidden]')),
                  first = controls[0],
                  last = controls.at(-1);
                if (event.shiftKey && document.activeElement === first) {
                  event.preventDefault();
                  last?.focus();
                } else if (!event.shiftKey && document.activeElement === last) {
                  event.preventDefault();
                  first?.focus();
                }
              }
              const undoKey = event.key.toLowerCase();
              if (
                (event.metaKey || event.ctrlKey) &&
                (undoKey === 'z' || (!event.shiftKey && !event.altKey && undoKey === 'y')) &&
                !node.locked &&
                !busy &&
                !formattingTextRef.current
              ) {
                const redo = undoKey === 'y' || event.shiftKey;
                const edits = redo ? formatRedo.current : formatHistory.current;
                const edit = edits.at(-1);
                if (
                  edit &&
                  text === (redo ? edit.before : edit.after) &&
                  textDraft.format === (redo ? edit.beforeFormat : edit.afterFormat)
                ) {
                  event.preventDefault();
                  edits.pop();
                  (redo ? formatHistory.current : formatRedo.current).push(edit);
                  textDraft.change(redo ? edit.after : edit.before);
                  textDraft.changeFormat(redo ? edit.afterFormat : edit.beforeFormat);
                  void textDraft.flush();
                }
              }
            }}
          >
            <PreviewCloseButton
              label={t('textDocument.saveReturn')}
              busy={closingText}
              disabled={closingText || formattingText}
              onClick={() => void closeText()}
            />
            <div className='text-document-toolbar' role='toolbar' aria-label={t('textDocument.toolbar')}>
              <TextAppearanceControls node={node} projectId={projectId} dispatch={dispatch} />
              {!transcription && (
                <label>
                  {t('textDocument.format')}
                  <Select
                    size='sm'
                    aria-label={t('textDocument.formatLabel')}
                    value={textDraft.format}
                    disabled={closingText || formattingText || node.locked || Boolean(busy)}
                    onChange={next => void editTextFormat(next as 'plain' | 'markdown')}
                    options={[
                      { value: 'plain', label: t('textDocument.plainText') },
                      { value: 'markdown', label: 'Markdown' },
                    ]}
                  />
                </label>
              )}
              {textDraft.format === 'markdown' && (
                <>
                  <button
                    type='button'
                    aria-pressed={textPreview}
                    disabled={closingText || formattingText}
                    onClick={() => {
                      if (!composingText.current) setTextPreview(!textPreview);
                    }}
                  >
                    {t(textPreview ? 'textDocument.editSource' : 'textDocument.preview')}
                  </button>
                  {!textPreview &&
                    (
                      [
                        ['h1', 'H1'],
                        ['h2', 'H2'],
                        ['h3', 'H3'],
                        ['bold', t('textDocument.bold')],
                        ['italic', t('textDocument.italic')],
                        ['bullet', t('textDocument.bulletList')],
                        ['ordered', t('textDocument.numberedList')],
                        ['rule', t('textDocument.divider')],
                      ] as const
                    ).map(([action, label]) => (
                      <button
                        key={action}
                        type='button'
                        disabled={closingText || formattingText || node.locked || Boolean(busy)}
                        onPointerDown={event => event.preventDefault()}
                        onClick={() => void editTextFormat(action)}
                      >
                        {label}
                      </button>
                    ))}
                </>
              )}
              <small>
                {transcription?.status === 'complete'
                  ? transcription.parts
                    ? t('textDocument.transcriptionParts', {
                        engines: [...new Set(transcription.parts.map(part => part.engine))].join(' / '),
                        count: transcription.parts.length,
                      })
                    : t('textDocument.transcriptionSource', {
                        engine: t(
                          transcription.engine === 'cloud' ? 'textDocument.cloud' : 'textDocument.localWhisper',
                        ),
                      })
                  : t(textDraft.format === 'plain' ? 'textDocument.plainHint' : 'textDocument.markdownHint')}
              </small>
              {transcription?.status === 'complete' && transcription.parts && (
                <details className='text-transcription-parts'>
                  <summary tabIndex={0}>{t('textDocument.transcriptionEngineDetails')}</summary>
                  <ul>
                    {transcription.parts.map(part => (
                      <li key={part.start}>
                        {t('textDocument.transcriptionPart', {
                          start: part.start / 1000,
                          end: part.end / 1000,
                          engine: part.engine,
                        })}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
            <textarea
              ref={textEditor}
              aria-label={t('textDocument.editorBody')}
              value={text}
              hidden={textPreview && textDraft.format === 'markdown'}
              readOnly={closingText || formattingText || node.locked || Boolean(busy)}
              spellCheck={false}
              placeholder={t('textDocument.editorPlaceholder')}
              onChange={event => {
                formatRedo.current = [];
                textDraft.change(event.target.value);
              }}
              onScroll={event => {
                sourceScroll.current = event.currentTarget.scrollTop;
              }}
              onCompositionStart={() => {
                composingText.current = true;
                textDraft.composition(true);
              }}
              onCompositionEnd={event => {
                textDraft.change(event.currentTarget.value);
                composingText.current = false;
                textDraft.composition(false);
              }}
            />
            {textPreview && textDraft.format === 'markdown' && (
              <div
                ref={previewElement}
                className='text-document-preview'
                role='region'
                tabIndex={0}
                aria-label={t('textDocument.previewLabel')}
                onScroll={event => {
                  previewScroll.current = event.currentTarget.scrollTop;
                }}
              >
                <TextDocumentPreview text={text} page={textPreviewPage} onPageChange={setTextPreviewPage} />
              </div>
            )}
            {(textDraft.conflict || textDraft.failed) && (
              <div className='text-document-error' role='alert'>
                {textDraft.conflict ? (
                  <>
                    {t('textDocument.conflict')}
                    {textDraft.reloadFailed && t('textDocument.reloadFailed')}
                    <button onClick={textDraft.reload}>{t('textDocument.reload')}</button>
                  </>
                ) : (
                  <>
                    {t('textDocument.saveFailed')}
                    <button disabled={closingText} onClick={() => void closeText()}>
                      {t('textDocument.retrySaveReturn')}
                    </button>
                  </>
                )}
              </div>
            )}
          </section>,
          documentHost,
        )}
    </article>
  );
}

const MemoNodeCard = memo(NodeCardContent, (previous, next) => {
  const keys = Object.keys(next) as Array<keyof NodeCardProps>;
  return (
    Object.keys(previous).length === keys.length &&
    keys.every(key => {
      if (Object.is(previous[key], next[key])) return true;
      if (key === 'resultBatchAssets') {
        const before = previous.resultBatchAssets,
          after = next.resultBatchAssets;
        return Boolean(
          before &&
          after &&
          Object.keys(before).length === Object.keys(after).length &&
          Object.keys(after).every(id => before[id] === after[id]),
        );
      }
      if (key === 'resultBatch') {
        const before = previous.resultBatch,
          after = next.resultBatch;
        return Boolean(
          before &&
          after &&
          before.task === after.task &&
          before.root === after.root &&
          before.primaryIndex === after.primaryIndex &&
          before.members.length === after.members.length &&
          before.members.every((member, index) => member === after.members[index]),
        );
      }
      return false;
    })
  );
});

export type FolderSummary = { count: number; covers: string[]; running: number; failed: number };

/** A closed folder: what it holds at a glance; double-click goes inside. */
function FolderCardBody({ folder }: { folder: FolderSummary }) {
  return (
    <div className='folder-card-body'>
      <div className='folder-card-covers' data-count={Math.min(3, folder.covers.length)}>
        {folder.covers.length ? (
          folder.covers.slice(0, 3).map(src => <img key={src} src={src} alt='' draggable={false} />)
        ) : (
          <FolderIcon size={48} />
        )}
        <span className='folder-card-count' aria-label={`${folder.count} 项`}>
          <FolderIcon size={22} aria-hidden='true' />
          {folder.count}
        </span>
      </div>
      <div className='folder-card-meta'>
        <span>{folder.count} 项 · 双击打开</span>
        {folder.running > 0 && <span className='folder-card-running'>{folder.running} 个生成中</span>}
        {folder.failed > 0 && <span className='folder-card-failed'>{folder.failed} 个失败</span>}
      </div>
    </div>
  );
}

type EditPreviews = { previews: EditMediaPreview[]; error?: string };

/** Read the timeline's preview media and refresh when the bound edit changes. */
export function useEditMediaPreviews(
  projectId: string,
  node: CanvasNode,
  enabled = true,
): EditPreviews & { loading: boolean } {
  const binding = `${projectId}:${node.id}:${node.edit!.projectId}`;
  const [media, setMedia] = useState<{ binding: string } & EditPreviews>();
  useEffect(() => {
    if (!enabled) return;
    let active = true,
      revision = 0;
    const load = () => {
      const current = ++revision;
      void window.studio.videoEditor!({ action: 'media_previews', projectId, nodeId: node.id }).then(
        previews => {
          if (active && current === revision) setMedia({ binding, previews: previews as EditMediaPreview[] });
        },
        error => {
          if (active && current === revision)
            setMedia({ binding, previews: [], error: String(error instanceof Error ? error.message : error) });
        },
      );
    };
    const remove = window.studio.onEditNodeEvent!(event => {
      if (event.type === 'media_changed' && event.projectId === projectId && event.nodeId === node.id) load();
    });
    load();
    return () => {
      active = false;
      remove();
    };
  }, [binding, enabled, projectId, node.id]);
  return media?.binding === binding
    ? { previews: media.previews, error: media.error, loading: false }
    : { previews: [], loading: enabled };
}

export function EditMediaStack({
  previews,
  coverAsset,
  loading,
}: {
  previews: EditMediaPreview[];
  coverAsset?: MediaAsset;
  loading: boolean;
}) {
  const t = useDesktopMessage();
  if (loading) return <div className='edit-cover-skeleton' aria-label={t('canvas.editChooser.loadingMedia')} />;
  if (previews.length)
    return (
      <div className='edit-node-media-stack folder-card-covers' data-count={previews.length}>
        {previews.map(preview => (
          <img
            key={preview.assetId}
            data-asset-id={preview.assetId}
            src={resolveMediaUrl(preview.src)}
            alt=''
            draggable={false}
          />
        ))}
      </div>
    );
  return coverAsset?.kind === 'image' ? (
    <img src={resolveMediaUrl(coverAsset.url)} alt='' draggable={false} />
  ) : (
    <Clapperboard size={30} />
  );
}

/** Older exports stay on their own output nodes when the timeline has changed. */
function EditNodeBody({
  projectId,
  node,
  asset,
  coverAsset,
  exportStale,
  selected,
  onAction,
}: {
  projectId: string;
  node: CanvasNode;
  asset?: MediaAsset;
  coverAsset?: MediaAsset;
  exportStale?: boolean;
  selected: boolean;
  onAction: NodeCardProps['onAction'];
}) {
  const edit = node.edit!;
  const playingExport = asset?.kind === 'video' && !exportStale;
  const copy = useDesktopCopy();
  const { previews, error: previewError, loading } = useEditMediaPreviews(projectId, node, !playingExport);
  const seconds = edit.summary?.durationSeconds ?? 0;
  const length = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;
  return (
    <div className='edit-node-body'>
      <div
        className='edit-node-cover'
        onDoubleClick={event => {
          event.stopPropagation();
          onAction('open-edit');
        }}
      >
        {playingExport ? (
          <VideoPlayer
            key={`${asset.id}:${asset.url}`}
            asset={asset}
            selected={selected}
            onPreview={() => onAction('preview')}
            onCapture={frame => onAction('frame-current', frame.time, frame.png)}
          />
        ) : (
          <EditMediaStack previews={previews} coverAsset={coverAsset} loading={loading} />
        )}
        {!asset && <span className='edit-node-unexported'>{copy.noExport}</span>}
        {asset && exportStale && (
          <div className='edit-node-outdated'>
            <span>{copy.exportOutdatedHint}</span>
            <button
              type='button'
              onPointerDown={event => event.stopPropagation()}
              onClick={event => {
                event.stopPropagation();
                onAction('open-edit');
              }}
            >
              {copy.openEdit}
            </button>
          </div>
        )}
        {edit.coverError && (
          <span className='edit-node-cover-error'>
            {copy.coverFailed}: {edit.coverError}
          </span>
        )}
        {previewError && (
          <span className='edit-node-cover-error'>
            {copy.mediaPreviewFailed}
            {copy.costSeparator}
            {previewError.replace(/^Error: /, '').replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}
          </span>
        )}
      </div>
      <div className='edit-node-meta'>
        <strong>
          <Scissors size={13} />
          {node.title}
        </strong>
        <span>
          {`${length} · ${copy.editClips(edit.summary?.clips ?? 0)} · `}
          {!asset ? (
            copy.noExport
          ) : exportStale ? (
            <em className='edit-node-stale' title={copy.exportOutdated}>
              {copy.exportOutdatedBadge}
            </em>
          ) : (
            copy.exported
          )}
        </span>
      </div>
    </div>
  );
}

type NodeCardProps = ComponentProps<typeof NodeCardContent>;
const cardEvents = [
  'dispatch',
  'onPointerDown',
  'onResize',
  'onConnect',
  'onInputConnect',
  'onSelectInput',
  'onDerive',
  'onAction',
  'onToggleResultBatch',
  'onSelectResultBatchPrimary',
  'onResultBatchAction',
  'onShotStack',
  'onWebpageHeight',
] as const;

/** Keep media/drafts out of parent-only pan renders, with fresh committed actions. */
export function NodeCard(props: NodeCardProps) {
  const committed = useRef(props);
  useLayoutEffect(() => {
    committed.current = props;
  });
  const handlers = useRef<Partial<NodeCardProps>>(undefined);
  if (!handlers.current) {
    const events: Record<string, unknown> = {};
    for (const key of cardEvents)
      events[key] = (...args: never[]) => {
        // Card event keys have different callback signatures; widen for the generic rest call.
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
        const handler = committed.current[key] as ((...args: never[]) => unknown) | undefined;
        return handler?.(...args);
      };
    handlers.current = events;
  }
  const stable = { ...props };
  if (props.liveViewportZoom) stable.zoom = stableCardZoom(props);
  for (const key of cardEvents) {
    // Preserve optional-callback absence, which some controls use as a gate.
    Object.assign(stable, { [key]: props[key] ? handlers.current[key] : undefined });
  }
  return <MemoNodeCard {...stable} />;
}

function VideoPlayerContent({
  shotStackCount = 0,
  onShotStack,
  asset,
  selected,
  favorite = false,
  favoriteLabel,
  onPreview,
  onCapture,
}: {
  asset: MediaAsset;
  selected: boolean;
  favorite?: boolean;
  favoriteLabel?: string;
  shotStackCount?: number;
  onShotStack?: () => void;
  onPreview: () => void;
  onCapture: (frame: VisibleFrame) => void;
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const [activatedSource, setActivatedSource] = useState<string>();
  const sourceKey = `${asset.id}:${asset.url}`;
  const playback = useMemo(
    () => ({
      video: undefined as HTMLVideoElement | undefined,
      started: false,
      resumeTime: undefined as number | undefined,
      released: false,
      disposed: false,
    }),
    [sourceKey],
  );
  // Insertion-effect disposal runs on deletion/source changes, not Activity
  // hiding. A hidden player's retained DOM must keep its source for reuse.
  useInsertionEffect(
    () => () => {
      playback.disposed = true;
      canvasVideoRetention.cancel(playback);
      const video = playback.video;
      if (!video) return;
      video.pause();
      video.removeAttribute('src');
      video.load();
    },
    [playback],
  );
  const activated = activatedSource === sourceKey;
  const locale = useDesktopLanguage()?.locale ?? 'en';
  const poster = useVideoPoster(asset.id, asset.url, 'cover');
  const [hasFrame, setHasFrame] = useState(false);
  const [captureError, setCaptureError] = useState('');
  const [capturing, setCapturing] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [scrubbing, setScrubbing] = useState(false);
  const [playing, setPlaying] = useState(false),
    [current, setCurrent] = useState(0),
    [duration, setDuration] = useState(asset.duration ?? 0);
  const [muted, setMuted] = useHoverVideoMuted();
  const resetSource = useRef<{ key: string; duration: number | undefined }>(undefined);
  useEffect(() => {
    const video = ref.current;
    if (!activated || !video) return;
    canvasVideoRetention.cancel(playback);
    playback.video = video;
    if (playback.released) {
      playback.released = false;
      setHasFrame(false);
      video.src = resolveMediaUrl(asset.url);
      video.preload = 'metadata';
      video.load();
    }
    // Only the explicit activation starts playback. Revealing a hidden card
    // leaves it paused instead of replaying a previously activated source.
    if (!playback.started) {
      playback.started = true;
      void video.play().catch(() => {});
    } else setPlaying(false);
    return () => {
      video.pause();
      if (playback.disposed) return;
      canvasVideoRetention.retain(playback, () => {
        playback.resumeTime ??= video.currentTime;
        playback.released = true;
        video.removeAttribute('src');
        video.load();
      });
    };
  }, [activated, sourceKey, playback]);
  useEffect(() => {
    if (resetSource.current?.key === sourceKey && resetSource.current.duration === asset.duration) return;
    resetSource.current = { key: sourceKey, duration: asset.duration };
    setHasFrame(false);
    setCurrent(0);
    setPlaying(false);
    setDuration(asset.duration ?? 0);
  }, [sourceKey, asset.duration]);
  useEffect(() => {
    if (!selected) {
      ref.current?.pause();
      setPlaying(false);
    }
  }, [selected]);
  const play = async () => {
    if (!activated) {
      setActivatedSource(sourceKey);
      return;
    }
    if (playing) ref.current?.pause();
    else await ref.current?.play().catch(() => {});
  };
  return (
    <div
      className='video-player'
      data-selected={selected}
      data-favorite={favorite}
      onClick={() => {
        if (!activated) void play();
      }}
      onPointerEnter={event => {
        if (event.pointerType === 'mouse' && event.buttons === 0) {
          setHovered(true);
        }
      }}
      onPointerLeave={event => {
        if (event.pointerType === 'mouse') {
          setHovered(false);
          ref.current?.pause();
        }
      }}
    >
      {activated ? (
        <video
          key={sourceKey}
          crossOrigin='anonymous'
          ref={ref}
          className='node-media'
          src={resolveMediaUrl(asset.url)}
          poster={poster.url}
          muted={muted}
          playsInline
          preload='none'
          onLoadedData={() => setHasFrame(true)}
          onLoadedMetadata={e => {
            const video = e.currentTarget;
            setDuration(video.duration);
            if (playback.resumeTime !== undefined) {
              video.currentTime = Number.isFinite(video.duration)
                ? Math.min(playback.resumeTime, video.duration)
                : playback.resumeTime;
              playback.resumeTime = undefined;
              video.preload = 'none';
            }
          }}
          onTimeUpdate={e => setCurrent(e.currentTarget.currentTime)}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
        />
      ) : (
        poster.url && (
          <img
            className='node-media'
            src={poster.url}
            alt={desktopMessage(locale, 'canvas.video.posterAlt')}
            decoding='async'
            draggable={false}
          />
        )
      )}
      {!hasFrame && poster.status !== 'ready' && (
        <div className='video-poster-status' data-failed={poster.status === 'failed'} role='status'>
          <Clapperboard size={24} aria-hidden='true' />
          <span>
            {desktopMessage(
              locale,
              poster.status === 'failed' ? 'canvas.video.posterMissing' : 'canvas.video.posterLoading',
            )}
          </span>
          {(poster.status === 'failed' || poster.isRetry) && (
            <button
              className='video-poster-retry'
              disabled={poster.status === 'loading' || poster.retrySeconds > 0}
              title={desktopMessage(locale, 'canvas.video.posterRetryHint')}
              onPointerDown={event => event.stopPropagation()}
              onDoubleClick={event => event.stopPropagation()}
              onKeyDown={event => event.stopPropagation()}
              onClick={event => {
                event.stopPropagation();
                poster.retry();
              }}
            >
              {poster.status === 'loading'
                ? desktopMessage(locale, 'canvas.video.posterRetrying')
                : poster.retrySeconds > 0
                  ? desktopMessage(locale, 'canvas.video.posterRetryWait', {
                      seconds: poster.retrySeconds.toLocaleString(locale),
                    })
                  : desktopMessage(locale, 'canvas.video.posterRetry')}
            </button>
          )}
        </div>
      )}
      {favoriteLabel && shotStackCount > 1 && onShotStack && (
        <button
          className='video-shot-label'
          title={desktopMessage(locale, 'canvas.video.stackShots')}
          aria-label={desktopMessage(locale, 'canvas.video.stackShotsNamed', { name: favoriteLabel })}
          onPointerDown={event => event.stopPropagation()}
          onDoubleClick={event => event.stopPropagation()}
          onClick={event => {
            event.stopPropagation();
            onShotStack();
          }}
        >
          {favoriteLabel} ·{' '}
          {desktopMessage(locale, 'canvas.video.shotCount', { count: shotStackCount.toLocaleString(locale) })} ▱
        </button>
      )}
      <div
        className='video-top'
        onPointerDown={event => event.stopPropagation()}
        onClick={event => event.stopPropagation()}
        onDoubleClick={event => event.stopPropagation()}
        onKeyDown={event => event.stopPropagation()}
      >
        <IconButton
          label={desktopMessage(locale, muted ? 'desktop.media.preview.unmute' : 'desktop.media.preview.mute')}
          aria-pressed={!muted}
          onClick={() => {
            if (ref.current) ref.current.muted = !muted;
            setMuted(!muted);
          }}
        >
          {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
        </IconButton>
      </div>
      {(selected || hovered || scrubbing) && (
        <>
          <div
            className='video-controls'
            onPointerDown={e => e.stopPropagation()}
            onClick={e => e.stopPropagation()}
            onDoubleClick={e => e.stopPropagation()}
            onKeyDown={e => e.stopPropagation()}
          >
            <IconButton
              label={desktopMessage(locale, playing ? 'desktop.media.preview.pause' : 'canvas.video.play')}
              data-video-playback
              onClick={play}
            >
              {playing ? <Pause size={15} /> : <Play size={15} />}
            </IconButton>
            <span>{seconds(current)}</span>
            <input
              type='range'
              aria-label={desktopMessage(locale, 'desktop.media.preview.videoProgress')}
              onPointerDown={e => {
                e.stopPropagation();
                setScrubbing(true);
                e.currentTarget.setPointerCapture?.(e.pointerId);
              }}
              onPointerUp={() => setScrubbing(false)}
              onPointerCancel={() => setScrubbing(false)}
              onLostPointerCapture={() => setScrubbing(false)}
              min={0}
              max={duration || 1}
              step='.01'
              disabled={!activated || !Number.isFinite(duration) || duration <= 0}
              value={Math.min(current, duration || 1)}
              onChange={e => {
                if (ref.current) {
                  ref.current.currentTime = +e.target.value;
                  setCurrent(+e.target.value);
                }
              }}
            />
            <span>{seconds(duration)}</span>
            {selected && (
              <>
                <PlaybackSpeed player={ref} />
                <IconButton
                  data-video-action='capture'
                  label={desktopMessage(locale, 'canvas.video.capture')}
                  disabled={capturing || !hasFrame}
                  onClick={async () => {
                    setCapturing(true);
                    setCaptureError('');
                    try {
                      onCapture(await captureDisplayedFrame(ref.current));
                    } catch (error) {
                      setCaptureError(String(error));
                    } finally {
                      setCapturing(false);
                    }
                  }}
                >
                  <ImagePlus size={14} />
                </IconButton>
                <IconButton
                  data-video-action='preview'
                  label={desktopMessage(locale, 'canvas.video.preview')}
                  onClick={onPreview}
                >
                  <Maximize size={14} />
                </IconButton>
              </>
            )}
          </div>
        </>
      )}
      {captureError && (
        <div className='node-error' role='alert'>
          {captureError}
        </div>
      )}
    </div>
  );
}

const MemoVideoPlayer = memo(VideoPlayerContent);
export function VideoPlayer(props: ComponentProps<typeof VideoPlayerContent>) {
  return <MemoVideoPlayer {...useCommittedCallbacks(props)} />;
}

export function NodeComposer(props: ComponentProps<typeof LocalNodeComposer>) {
  return <LocalNodeComposer {...props} />;
}

function LocalNodeComposer({
  node,
  compactStack = false,
  project,
  dispatch,
  style,
  notify,
  onSettings,
  onStartReferencePick,
  onAddSubject,
  onLocateReference,
  referenceSelection,
}: {
  node: CanvasNode;
  compactStack?: boolean;
  project: Project;
  dispatch: Dispatch;
  style: CSSProperties;
  notify: (message: string | DesktopMessage) => void;
  onSettings: (intent?: GenerationSetupIntent) => void;
  onStartReferencePick?: (slot?: 0 | 1) => void;
  onAddSubject?: () => void;
  onLocateReference?: (nodeId: string) => Promise<boolean>;
  referenceSelection?: {
    count: number;
    saving: boolean;
    confirm: () => void;
    cancel: () => void;
  };
}) {
  const copy = useDesktopCopy();
  const locale = useDesktopLanguage()?.locale ?? 'en';
  const composerCopy = desktopNodeComposerCopy(locale);
  const t = useDesktopMessage();
  const [expanded, setExpanded] = useState(true);
  const [largeEditor, setLargeEditor] = useState(false);
  const [canCollapse, setCanCollapse] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const promptDraft = usePromptDraft(project.id, node, dispatch);
  const prompt = promptDraft.prompt;
  const promptEditor = useRef<PromptEditorHandle>(null);
  const [storedConfig, setConfig] = useState<GenerationConfig>(node.config ?? defaultConfig(node.kind));
  const config = videoEditingConfig(project, node.id, storedConfig);
  const inputReferences = orderedReferences(project, node.id);
  const [specOpen, setSpecOpen] = useState(false),
    [modelOpen, setModelOpen] = useState(false);
  useLayoutEffect(() => {
    if (!modelOpen && !specOpen) return;
    const position = () => {
      const menu = panel.current?.querySelector<HTMLElement>(modelOpen ? '.model-menu' : '.spec-menu');
      const trigger = menu?.parentElement?.querySelector<HTMLElement>('button');
      if (!menu || !trigger) return;
      const rect = trigger.getBoundingClientRect();
      // Keep menus clear of the window title band and the bottom canvas controls.
      const margin = 12,
        gap = 8,
        topInset = 56,
        bottomInset = 12;
      const below = Math.max(0, window.innerHeight - rect.bottom - bottomInset - gap);
      const above = Math.max(0, rect.top - topInset - gap);
      const naturalHeight = menu.scrollHeight || 420;
      const flip = specOpen
        ? above >= naturalHeight || above > below
        : below < Math.min(naturalHeight, 320) && above > below;
      const available = Math.max(180, flip ? above : below);
      const menuWidth = menu.offsetWidth || (specOpen ? 368 : 292);
      const preferredLeft = specOpen ? rect.left + rect.width / 2 - menuWidth / 2 : rect.left;
      const left = Math.max(margin, Math.min(preferredLeft, window.innerWidth - menuWidth - margin));
      Object.assign(menu.style, {
        position: 'fixed',
        zIndex: '100',
        overflowX: 'hidden',
        overflowY: 'auto',
        maxHeight: `${Math.round(available)}px`,
        right: 'auto',
        left: `${Math.round(left)}px`,
        top: flip ? 'auto' : `${Math.round(rect.bottom + gap)}px`,
        bottom: flip ? `${Math.round(window.innerHeight - rect.top + gap)}px` : 'auto',
      });
    };
    position();
    const menu = panel.current?.querySelector<HTMLElement>(modelOpen ? '.model-menu' : '.spec-menu');
    const observer = typeof ResizeObserver !== 'undefined' && menu ? new ResizeObserver(position) : undefined;
    if (menu) observer?.observe(menu);
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
    };
  });
  useEffect(() => {
    if (!modelOpen) return;
    const dismissEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setModelOpen(false);
    };
    document.addEventListener('keydown', dismissEscape, true);
    return () => document.removeEventListener('keydown', dismissEscape, true);
  }, [modelOpen]);
  const specContainer = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!specOpen) return;
    const dismissOutside = (event: globalThis.PointerEvent) => {
      if ((event.target as Element).closest('[data-popover-anchor]')) return;
      if (event.target instanceof globalThis.Node && !specContainer.current?.contains(event.target)) setSpecOpen(false);
    };
    const dismissEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setSpecOpen(false);
    };
    document.addEventListener('pointerdown', dismissOutside, true);
    document.addEventListener('keydown', dismissEscape, true);
    return () => {
      document.removeEventListener('pointerdown', dismissOutside, true);
      document.removeEventListener('keydown', dismissEscape, true);
    };
  }, [specOpen]);
  const [localSubmitting, setSubmitting] = useState(false);
  const promptCharacterCount = useMemo(() => countPromptCharacters(prompt), [prompt]);
  const preparation = useGenerationPreparation(project.id, node.id);
  const submitting = localSubmitting || Boolean(preparation);
  const submissionPending = useRef(false);
  const [referencePending, setReferencePending] = useState(false);
  const referencePendingRef = useRef(false);
  const legacyMockIssue = node.kind === 'text' ? undefined : mockProviderIssue(config.provider, locale);
  const textSettings = useTextSettings(
    project,
    node,
    config,
    prompt,
    inputReferences,
    locale,
    dispatch,
    modelOpen,
    () => setModelOpen(true),
  );
  const isMock = MOCK_PROVIDER_ENABLED && config.provider === 'mock';
  const preset = config.provider !== 'mock' ? generationModel(node.kind, config.model, config.mode) : undefined;
  const supportedPreset = preset?.provider === config.provider ? preset : undefined;
  const nodeTasks = [...project.tasks].reverse().filter(t => t.nodeId === node.id || t.resultNodeId === node.id);
  const activeTasks = activeTasksForMediaNode(project, node);
  const task = nodeTasks.find(t => ['queued', 'running'].includes(t.status)) ?? nodeTasks[0];
  const busy = submitting || Boolean(preparation) || activeTasks.length > 0;
  const incoming = orderedReferences(project, node.id);
  const hasGenerationPrompt = Boolean(
    prompt.trim() ||
    (config.model === 'openkino/seedance-2.5' && Boolean(config.parameters?.draft_task_id)) ||
    (supportedPreset &&
      'allowEmptyPromptWithMedia' in supportedPreset &&
      Boolean(supportedPreset.allowEmptyPromptWithMedia) &&
      (!('allowEmptyPromptModes' in supportedPreset) ||
        !Array.isArray(supportedPreset.allowEmptyPromptModes) ||
        supportedPreset.allowEmptyPromptModes.includes(config.mode)) &&
      incoming.some(r => r.assetId)) ||
    (config.model === 'openkino/suno' && config.mode === '歌词成曲' && config.parameters?.instrumental === true) ||
    (config.model.startsWith('openkino/nano-banana-3') &&
      (config.parameters?.task === 'upscale' ||
        config.parameters?.task === 'svg' ||
        config.parameters?.output_format === 'svg') &&
      incoming.some(r => r.assetId)) ||
    (config.model === 'openkino/seedream-5.5' &&
      config.parameters?.layer_decomposition === true &&
      incoming.some(r => r.assetId)) ||
    (config.provider !== 'mock' &&
      supportsTextReferences(config.model) &&
      incoming.some(reference => reference.text?.trim())),
  );
  const referenceImageCount = incoming.filter(
    reference => reference.assetId && project.assets[reference.assetId]?.kind === 'image',
  ).length;
  const viduHasFrames = config.model === 'openkino/vidu-q3-pro' && referenceImageCount > 0;
  const minimaxH3Spec = openkinoModelSpec(config.model);
  const frameModeOmitsRatio =
    viduHasFrames ||
    ((config.model === 'openkino/minimax-h3' || config.model === 'openkino/minimax-h3-max') &&
      config.mode === '首尾帧' &&
      referenceImageCount > 0);
  const frameCount = node.kind === 'video' ? videoFrameCount(config.mode) : 0;
  // Frame modes cannot take another image once every frame slot is filled;
  // say so in the @ menu instead of failing on pick.
  const frameImageLimitReached =
    frameCount > 0 &&
    incoming.filter(reference => reference.role === 'first-frame' || reference.role === 'last-frame').length >=
      frameCount;
  const mentionReferences = canvasMentionReferences(project, node.id).filter(
    reference =>
      !frameImageLimitReached ||
      incoming.some(item => item.edgeId === reference.edgeId) ||
      !['image', 'video'].includes(project.assets[reference.assetId ?? '']?.kind ?? ''),
  );
  const mentionNotice = frameImageLimitReached
    ? t('reference.frameLimit', { mode: composerCopy.option(config.mode), count: frameCount })
    : undefined;
  const danglingMention = hasDanglingPromptMention(promptDraft.document);
  const richPrompt = hasPromptReferences(promptDraft.document);
  const missingPromptReference = resolvePromptReferences(promptDraft.document, incoming).some(
    item =>
      item.status === 'unresolved' ||
      (typeof item.reference.text === 'string'
        ? !item.reference.text.trim()
        : !item.reference.assetId || !project.assets[item.reference.assetId]),
  );
  const promptReferenceError = missingPromptReference
    ? t('reference.promptMissing')
    : richPrompt && !supportsPromptProviderReferences(config.provider, config.model)
      ? t('reference.unsupportedPrompt')
      : '';
  const modelInputError =
    supportedPreset && !promptReferenceError
      ? generationPreflightFailure(locale, node.kind, config, prompt, incoming, project.assets, promptDraft.document)
      : undefined;
  useLayoutEffect(() => {
    // Native Text and media composers expand naturally with their content.
    // Measure actual wrapping/chips, not newline count; verify pixels in the app.
    const collapsible = (panel.current?.querySelector<HTMLElement>('.prompt-editor')?.scrollHeight ?? 0) > 100;
    setCanCollapse(collapsible);
    if (!collapsible) setExpanded(true);
  }, [node.kind, prompt, promptDraft.storedDocument, style.width, incoming.length]);
  useEffect(() => {
    setConfig(node.config ?? defaultConfig(node.kind));
  }, [node.config, node.kind]);
  const save = async (next: GenerationConfig) => {
    try {
      if (next.model === 'openkino/suno' && next.mode !== config.mode && next.parameters)
        next = { ...next, parameters: sunoModeParameters(next.mode, next.parameters) };
      const modePreset = node.kind === 'video' ? generationModel('video', next.model, next.mode) : undefined;
      const ratios: readonly string[] | undefined =
        node.kind === 'video' ? (videoModeRatios(next.model, next.mode) ?? modePreset?.ratios) : undefined;
      if (ratios && next.mode !== config.mode && !ratios.includes(next.ratio)) next = { ...next, ratio: ratios[0] };
      const modeDurations: readonly number[] | undefined = modePreset?.durations;
      if (
        node.kind === 'video' &&
        next.mode !== config.mode &&
        !usesVideoEditing(next) &&
        modeDurations?.length &&
        !modeDurations.includes(next.duration)
      ) {
        const sorted = [...modeDurations].sort((a, b) => a - b);
        next = {
          ...next,
          duration: sorted.reduce(
            (best, candidate) =>
              Math.abs(candidate - next.duration) < Math.abs(best - next.duration) ? candidate : best,
            sorted[0],
          ),
        };
      }
      if (node.kind === 'video') next = videoEditingConfig(project, node.id, next);
      if (node.kind === 'image' && (next.model !== config.model || next.provider !== config.provider))
        next = imageModelSelection(config, next, generationModel('image', next.model));
      const isVideoModelSwitch =
        node.kind === 'video' && (next.model !== config.model || next.provider !== config.provider);
      const canRewriteVideoInputs =
        node.kind === 'video' &&
        next.mode !== config.mode &&
        (!isVideoModelSwitch || videoInputModeError(project, node.id, next.mode, next) === undefined);
      const command = canRewriteVideoInputs
        ? videoInputCommand(project, node.id, { type: 'mode', config: next })
        : {
            type: 'patch_node' as const,
            id: node.id,
            ...(node.kind === 'image' ? { expectedConfig: node.config ?? null } : {}),
            patch: { config: next },
          };
      const saved = await dispatch(command, {
        projectId: project.id,
        ...(node.kind === 'image' ? {} : { revision: project.revision }),
      });
      if (saved) {
        const savedConfig = saved.nodes.find(item => item.id === node.id)!.config!;
        setConfig(savedConfig);
        rememberGeneration(node.kind, savedConfig);
      }
    } catch (error) {
      notify(String(error).replace(/^Error: /, ''));
    }
  };
  // Signed out is a normal state: browsing and editing stay quiet; generating asks for login.
  const platformMessage = (error: unknown) => {
    const message = String(error)
      .replace(/^Error:\s*/, '')
      .replace(/^Error invoking remote method '[^']+':\s*/, '')
      .replace(/^(?:(?:Error|GenerationNotSubmittedError):\s*)+/, '')
      .trim();
    if (/^请先登录 OpenKino 账号[。.]?$/.test(message)) return copy.signInToOpenKinoAccount;
    return message;
  };
  const [loginError, setLoginError] = useState('');
  // A rejected submission stays visible in the editor; toasts alone vanish.
  const [submitError, setSubmitError] = useState<
    ReturnType<typeof generationSubmissionFailure> & { paidAttempted: boolean }
  >();
  const [loginPending, setLoginPending] = useState(false);
  const [deviceLogin, setDeviceLogin] =
    useState<import('../../../../packages/shared/ipc/platform').PlatformResult['deviceLogin']>();
  const submitInputKey = `${node.id}\n${prompt}\n${JSON.stringify(config)}\n${JSON.stringify(incoming)}`;
  useEffect(() => setSubmitError(undefined), [submitInputKey]);
  const cloudQuoteEnabled = config.provider === 'openkino' && Boolean(supportedPreset);
  // Saved prompt edits only re-quote when the price depends on them: an empty prompt is rejected,
  // and character-priced models (voiceover) bill by prompt length.
  const charPriced = openkinoCatalog().data.some(
    m => `openkino/${m.id}` === config.model && m.credits_per_1k_chars !== undefined,
  );
  const quoteKey = JSON.stringify([
    project.id,
    node.id,
    node.kind,
    config,
    incoming.map(({ edgeId, assetId, role }) => [edgeId, assetId, role]),
    charPriced ? (node.prompt ?? '').trim() : !(node.prompt ?? '').trim(),
  ]);
  const [cloudQuote, setCloudQuote] = useState<{
    key: string;
    value: number | string;
    explanation?: QuoteExplanation;
  }>();
  const quoteLoading = locale === 'zh-CN' ? '报价中…' : 'Getting quote…';
  useEffect(() => {
    if (!cloudQuoteEnabled) return;
    let active = true;
    const timer = setTimeout(() => {
      void window.studio.quoteGeneration(project.id, node.id).then(
        quote => {
          if (active)
            setCloudQuote({
              key: quoteKey,
              value: quote!.credits,
              explanation: explainGenerationQuote(quote!, node.kind, config, locale),
            });
        },
        error => {
          if (active)
            setCloudQuote({ key: quoteKey, value: platformMessage(generationSubmissionFailure(error).message) });
        },
      );
    }, 350);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [cloudQuoteEnabled, quoteKey]);
  const quoteValue = cloudQuote?.key === quoteKey ? cloudQuote.value : quoteLoading;
  const quoteExplanation = cloudQuote?.key === quoteKey ? cloudQuote.explanation : undefined;
  const quoteText =
    typeof quoteValue === 'number'
      ? `≈ ${quoteValue} ${locale === 'zh-CN' ? '积分' : 'credits'}${quoteExplanation?.short ? ` · ${quoteExplanation.short}` : ''}`
      : quoteValue;

  const login = async () => {
    if (loginPending) return;
    setLoginPending(true);
    setLoginError('');
    try {
      const result = await window.studio.platformAuth({ action: 'google-start' });
      if (!result.authenticated && !result.deviceLogin)
        throw Error(
          locale === 'zh-CN' ? '登录暂时不可用，请重试' : 'Sign-in is temporarily unavailable. Please try again.',
        );
      setDeviceLogin(result.deviceLogin);
    } catch (error) {
      setLoginError(platformMessage(error));
    } finally {
      setLoginPending(false);
    }
  };
  useEffect(() => {
    if (!deviceLogin) return;
    let active = true,
      polling = false;
    const timer = setInterval(() => {
      if (polling) return;
      polling = true;
      if (Date.now() >= deviceLogin.expiresAt) {
        setDeviceLogin(undefined);
        setLoginError(locale === 'zh-CN' ? '登录已过期，请重新登录' : 'Sign-in expired. Please sign in again.');
        polling = false;
        return;
      }
      void window.studio
        .platformAuth({ action: 'google-poll' })
        .then(result => {
          if (!active) return;
          if (result.authenticated) {
            setDeviceLogin(undefined);
          } else if (result.deviceLogin) setDeviceLogin(result.deviceLogin);
        })
        .catch(error => {
          if (active) {
            setDeviceLogin(undefined);
            setLoginError(platformMessage(error));
          }
        })
        .finally(() => {
          polling = false;
        });
    }, deviceLogin.intervalMs);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [deviceLogin]);
  const removeReference = async (reference: GenerationReference) => {
    if (!(await promptDraft.flush())) {
      notify(t('reference.removeUnsaved'));
      return;
    }
    const current = await window.studio.loadProject();
    const target = current.nodes.find(item => item.id === node.id);
    if (
      current.id !== project.id ||
      !target ||
      !orderedReferences(current, node.id).some(
        item => item.edgeId === reference.edgeId && item.sourceNodeId === reference.sourceNodeId,
      )
    )
      return;
    const commands: Command[] = [
      target.kind === 'video' && videoFrameCount(target.config?.mode)
        ? videoInputCommand(current, node.id, {
            type: 'remove',
            edgeId: reference.edgeId,
          })
        : { type: 'delete_edges', ids: [reference.edgeId] },
    ];
    const document = target.promptDocument;
    if (document) {
      const parts = document.parts.filter(
        part =>
          part.type !== 'reference' || part.edgeId !== reference.edgeId || part.sourceNodeId !== reference.sourceNodeId,
      );
      if (parts.length !== document.parts.length) {
        const next = normalizePromptDocument({ version: 1, parts });
        // Removing a reference slot removes its mentions together; Undo restores both.
        commands.push({
          type: 'set_node_prompt',
          nodeId: node.id,
          prompt: promptDocumentText(next),
          promptDocument: hasPromptReferences(next) ? next : null,
          expected: {
            prompt: target.prompt ?? null,
            promptDocument: document,
          },
        });
      }
    }
    return dispatch({ type: 'batch', commands }, { projectId: current.id, revision: current.revision });
  };
  const submit = async (toNewNode = false) => {
    if (textSettings.block) return;
    if (legacyMockIssue) {
      notify(legacyMockIssue);
      return;
    }
    if (
      !hasGenerationPrompt ||
      modelInputError ||
      (busy && node.kind !== 'image') ||
      submissionPending.current ||
      preparation ||
      referencePendingRef.current ||
      (config.provider !== 'mock' && !supportedPreset)
    )
      return;
    if (promptReferenceError) {
      notify(promptReferenceError);
      return;
    }
    if (danglingMention) {
      notify({ id: 'reference.unselectedMention' });
      return;
    }
    const approvedReferences = JSON.stringify(incoming);
    const preparing = beginGenerationPreparation(project.id, node.id);
    if (!preparing) return;
    submissionPending.current = true;
    setSubmitting(true);
    setSubmitError(undefined);
    let paidRequestAttempted = false;
    try {
      if (!(await promptDraft.flush())) {
        notify({ id: 'composer.admission.promptNotSaved' });
        return;
      }
      preparing.stage('desktop.checkingInputs');
      let current = await window.studio.loadProject();
      const live = current.nodes.find(item => item.id === node.id);
      const concurrentImage = live?.kind === 'image' && activeTasksForMediaNode(current, live).length > 0;
      if (live && live.kind !== 'image' && activeTasksForMediaNode(current, live).length) {
        notify({ id: 'composer.admission.slotBusy' });
        return;
      }
      if (
        current.id !== project.id ||
        !live ||
        (live.prompt ?? '') !== prompt ||
        !promptDocumentsEqual(live.promptDocument, promptDraft.storedDocument) ||
        JSON.stringify(live.config ?? (live.kind === 'text' ? defaultConfig('text') : undefined)) !==
          JSON.stringify(config) ||
        JSON.stringify(orderedReferences(current, live.id)) !== approvedReferences
      ) {
        notify({ id: 'composer.admission.inputsChanged' });
        return;
      }
      if (live.kind === 'text' && !live.config) {
        const initialized = await dispatch(
          { type: 'patch_node', id: live.id, patch: { config } },
          { projectId: current.id, revision: current.revision },
        );
        if (!initialized) {
          notify({ id: 'composer.admission.configNotSaved' });
          return;
        }
      }
      if (obsoleteReferenceEdges(current, live.id, live.promptDocument).length) {
        const cleaned = await dispatch(
          {
            type: 'set_node_prompt',
            nodeId: live.id,
            prompt: live.prompt ?? '',
            promptDocument: live.promptDocument ?? null,
            expected: { prompt: live.prompt ?? null, promptDocument: live.promptDocument ?? null },
          },
          { projectId: current.id, revision: current.revision },
        );
        if (!cleaned || obsoleteReferenceEdges(cleaned, live.id, live.promptDocument).length) {
          notify({ id: 'composer.admission.referencesNotSaved' });
          return;
        }
        current = cleaned;
      }
      let targetId = node.id;
      const repeatVideo = live.kind === 'video' && Boolean(live.assetId) && Boolean(live.stackId);
      const repeatStackImage = live.kind === 'image' && Boolean(live.assetId) && Boolean(live.stackId);
      if (!toNewNode && ((live.assetId && live.stackId) || concurrentImage) && window.studio.generateVariant) {
        const paid = config.provider !== 'mock';
        const fingerprint = generationFingerprint(current, live.id);
        if (paid && !fingerprint) {
          notify({ id: 'composer.admission.inputsUnverified' });
          return;
        }
        if (paid) {
          paidRequestAttempted = true;
          preparing.stage(
            generationSubmissionStage(live.kind, config, (await window.studio.getGenerationApprovals()).video),
          );
          await window.studio.generateVariant(live.id, true, project.id, fingerprint);
        } else await window.studio.generateVariant(live.id, false, project.id);
        return;
      }
      if (toNewNode || repeatVideo || repeatStackImage || concurrentImage) {
        const copy = createGenerationCopy(current, node.id, (repeatVideo || repeatStackImage) && !toNewNode);
        const saved = await dispatch(copy.command, { projectId: current.id, revision: current.revision });
        if (!saved) {
          notify({ id: 'composer.admission.nodeNotSaved' });
          return;
        }
        targetId = copy.nodeIds[0];
        current = saved;
      }
      const paid = config.provider !== 'mock';
      preparing.stage(
        generationSubmissionStage(live.kind, config, (await window.studio.getGenerationApprovals()).video),
      );
      const fingerprint = generationFingerprint(current, targetId);
      if (paid && !fingerprint) {
        notify({ id: 'composer.admission.inputsUnverified' });
        return;
      }
      if (paid) {
        paidRequestAttempted = true;
        await window.studio.generate(targetId, true, project.id, fingerprint);
      } else await window.studio.generate(targetId, false, project.id);
    } catch (e) {
      if (node.kind === 'text' && /TEXT_ADMISSION_/.test(String(e))) {
        textSettings.fail(e);
        return;
      }
      const failure = generationSubmissionFailure(e);
      setSubmitError({ ...failure, paidAttempted: paidRequestAttempted });
      if (!failure.cancelled) notify(generationSubmissionMessage(e, paidRequestAttempted, locale));
    } finally {
      preparing.finish();
      submissionPending.current = false;
      setSubmitting(false);
    }
  };
  const catalogLabel = supportedPreset ? modelDisplayName(supportedPreset.label) : config.model;
  const modelLabel = isMock
    ? node.kind === 'video'
      ? 'Mock Video'
      : node.kind === 'audio'
        ? 'Mock Audio'
        : node.kind === 'text'
          ? 'Mock Text'
          : 'Mock Image'
    : supportedPreset
      ? composerCopy.modelName(catalogLabel) + (config.provider === 'local_cli' ? ` · ${composerCopy.local}` : '')
      : composerCopy.changeModel;
  const triggerVendor = supportedPreset && modelVendor(config.model, supportedPreset.label);
  const billingSummary = cloudQuoteEnabled ? quoteText : undefined;
  // A pristine composer (no prompt, no references) shows no blocker; send stays disabled with its reason.
  const inputIssue = prompt.trim() || incoming.length ? promptReferenceError || modelInputError?.message : undefined;
  const missingReference = Boolean(
    inputIssue &&
    /至少|缺少|需要.*(?:图|视频|音频|参考)|首帧|尾帧|不可用的引用|引用.*(?:丢失|补齐|未生成)/.test(inputIssue),
  );
  const disabledReason =
    textSettings.block ||
    legacyMockIssue ||
    (submitting
      ? copy.preparingGeneration
      : referencePending
        ? copy.savingReferences
        : inputIssue ||
          (!hasGenerationPrompt
            ? copy.enterPrompt
            : config.provider !== 'mock' && !supportedPreset
              ? t('composer.admission.modelUnavailable')
              : ''));
  return (
    <div
      ref={panel}
      data-canvas-overlay='ignore'
      className='node-composer canvas-overlay'
      data-expanded={expanded}
      data-large-editor={largeEditor || undefined}
      data-height-constrained={
        (!largeEditor && typeof style.maxHeight === 'number' && style.maxHeight < 200) || undefined
      }
      data-kind={node.kind}
      data-stack-compact={compactStack || undefined}
      data-frame-mode={frameCount > 0 || undefined}
      style={
        largeEditor
          ? {
              ...style,
              position: 'fixed',
              left: 8,
              right: 8,
              top: 40,
              bottom: 8,
              width: 'auto',
              height: 'auto',
              minHeight: 0,
              maxHeight: 'none',
              transform: 'none',
              zIndex: 80,
            }
          : style
      }
      onPointerDown={e => e.stopPropagation()}
    >
      <div className='references'>
        {!frameCount && node.kind !== 'text' && (
          <button
            type='button'
            className='subject-add'
            aria-label={copy.addSubject}
            title={desktopMessage(locale, 'catalog.openSubjectLibrary')}
            disabled={
              (busy && node.kind !== 'image') ||
              submitting ||
              referencePending ||
              Boolean(referenceSelection) ||
              !onAddSubject
            }
            onClick={onAddSubject}
          >
            <Plus size={15} />
            <span>{copy.addSubject}</span>
          </button>
        )}
        <ReferenceStrip
          project={project}
          nodeId={node.id}
          dispatch={dispatch}
          notify={notify}
          disabled={(busy && node.kind !== 'image') || submitting}
          onPendingChange={value => {
            referencePendingRef.current = value;
            setReferencePending(value);
          }}
          onActivateReference={(reference, label) => {
            promptEditor.current?.insertReference(reference, label);
          }}
          onLocateReference={onLocateReference}
          onRemove={removeReference}
          frameSlots={
            frameCount
              ? {
                  count: frameCount,
                  onAdd: slot => onStartReferencePick?.(slot),
                  onSwap: () =>
                    dispatch(videoInputCommand(project, node.id, { type: 'swap' }), {
                      projectId: project.id,
                      revision: project.revision,
                    }),
                }
              : undefined
          }
        />
        {!frameCount && (
          <IconButton
            label={desktopMessage(locale, 'desktop.node.composer.addReference')}
            className='reference-add'
            disabled={
              (busy && node.kind !== 'image') ||
              submitting ||
              referencePending ||
              !onStartReferencePick ||
              Boolean(referenceSelection)
            }
            onClick={() => onStartReferencePick?.()}
          >
            <Plus size={16} />
          </IconButton>
        )}
        {node.kind === 'image' && referenceImageCount > 0 && (
          <span className='reference-count'>
            {desktopMessage(locale, 'desktop.node.composer.referenceImageCount', { count: referenceImageCount })}
          </span>
        )}
        <button
          type='button'
          className='composer-expand composer-enlarge'
          aria-label={desktopMessage(
            locale,
            largeEditor ? 'desktop.node.composer.closeLargePrompt' : 'desktop.node.composer.openLargePrompt',
          )}
          title={desktopMessage(
            locale,
            largeEditor ? 'desktop.node.composer.exitFullScreenPrompt' : 'desktop.node.composer.fullScreenPrompt',
          )}
          aria-pressed={largeEditor}
          onPointerDown={event => event.preventDefault()}
          onClick={() => {
            setLargeEditor(value => !value);
            setExpanded(true);
          }}
        >
          {largeEditor ? <Minimize2 size={16} /> : <Maximize size={16} />}
          <span>
            {desktopMessage(
              locale,
              largeEditor ? 'desktop.node.composer.exitFullScreenPrompt' : 'desktop.node.composer.fullScreenPrompt',
            )}
          </span>
        </button>
        {canCollapse && !largeEditor && (
          <button
            type='button'
            className='composer-expand'
            aria-label={desktopMessage(
              locale,
              expanded ? 'desktop.node.composer.collapsePrompt' : 'desktop.node.composer.expandPrompt',
            )}
            aria-expanded={expanded}
            onClick={() => setExpanded(value => !value)}
          >
            {expanded ? <Minimize2 size={12} /> : <Maximize size={12} />}
          </button>
        )}
      </div>
      {referenceSelection && (
        <div
          className='composer-reference-confirm'
          role='toolbar'
          aria-label={desktopMessage(locale, 'desktop.node.composer.selectionToolbar')}
        >
          <span role='status'>
            {desktopMessage(locale, 'desktop.node.composer.selectedMedia', { count: referenceSelection.count })}
          </span>
          <button type='button' disabled={referenceSelection.saving} onClick={referenceSelection.cancel}>
            {desktopMessage(locale, 'desktop.cancel')}
          </button>
          <button
            type='button'
            className='composer-reference-confirm-primary'
            disabled={referenceSelection.saving || !referenceSelection.count}
            onClick={referenceSelection.confirm}
          >
            {referenceSelection.saving
              ? desktopMessage(locale, 'desktop.node.composer.addingReferences')
              : desktopMessage(locale, 'desktop.node.composer.confirmReferences', { count: referenceSelection.count })}
          </button>
        </div>
      )}
      <div className='composer-content'>
        <div className='composer-prompt-meta'>
          <MediaVersions
            project={project}
            node={node}
            draft={prompt}
            dispatch={dispatch}
            fillPrompt={document => promptDraft.change(document)}
            notify={notify}
          />
          <PromptGenerationStatus node={node} compact />
          {promptCharacterCount > 0 && (
            <output
              className='composer-prompt-count'
              aria-label={desktopMessage(locale, 'desktop.node.composer.promptCharacterCount')}
              title={desktopMessage(locale, 'desktop.node.composer.promptCharacterCountHelp')}
            >
              {desktopMessage(locale, 'desktop.node.composer.promptCharacters', { count: promptCharacterCount })}
            </output>
          )}
        </div>
        <PromptEditor
          referenceModel={config.model}
          ref={promptEditor}
          submitOnEnter={node.kind === 'text'}
          placeholder={
            node.kind === 'video'
              ? copy.videoPrompt
              : node.kind === 'audio'
                ? desktopMessage(locale, 'desktop.node.composer.audioPrompt')
                : node.kind === 'text'
                  ? desktopMessage(locale, 'desktop.node.composer.textPrompt')
                  : desktopMessage(locale, 'desktop.node.composer.imagePrompt')
          }
          value={promptDraft.document}
          project={project}
          references={incoming}
          mentionReferences={mentionReferences}
          mentionNotice={mentionNotice}
          onLocateReference={onLocateReference}
          onConnectReference={async (reference, frame, replacement) => {
            if (!(await promptDraft.flush())) throw new Error(t('reference.draftUnsaved'));
            const current = await window.studio.loadProject();
            if (current.id !== project.id) throw new Error(t('reference.canvasChanged'));
            const target = current.nodes.find(item => item.id === node.id);
            if (!target) throw new Error(t('reference.targetMissing'));
            const liveCandidate = canvasMentionReferences(current, node.id).find(
              item =>
                item.edgeId === reference.edgeId &&
                item.sourceNodeId === reference.sourceNodeId &&
                item.sourceMemberId === reference.sourceMemberId &&
                item.sourceOutputIndex === reference.sourceOutputIndex &&
                item.assetId === reference.assetId &&
                item.text === reference.text,
            );
            if (!liveCandidate) throw new Error(t('reference.sourceChanged'));
            const commitReference = async (
              base: Project,
              commands: Command[],
              sourceId: string,
              sourceMemberId?: string,
              sourceOutputIndex?: number,
            ) => {
              const staged = applyCommand(base, { type: 'batch', commands });
              const next = orderedReferences(staged, node.id).find(
                item =>
                  item.sourceNodeId === sourceId &&
                  item.sourceMemberId === sourceMemberId &&
                  item.sourceOutputIndex === sourceOutputIndex,
              );
              if (!next) throw new Error(t('reference.connectFailed'));
              const command = replacement
                ? replaceReferenceCommand(base, node.id, replacement, next, commands)
                : { type: 'batch' as const, commands };
              const saved = await dispatch(command, { projectId: base.id, revision: base.revision });
              return saved && orderedReferences(saved, node.id).find(item => item.edgeId === next.edgeId);
            };
            if (frame) {
              referencePendingRef.current = true;
              setReferencePending(true);
              const finish = registerProjectDraft(
                project.id,
                `reference-frame:${crypto.randomUUID()}`,
                async () => false,
              );
              try {
                const source = current.nodes.find(item => item.id === reference.sourceNodeId);
                const asset = reference.assetId
                  ? current.assets[reference.assetId]
                  : source?.assetId
                    ? current.assets[source.assetId]
                    : undefined;
                if (!source || !asset || asset.kind !== 'video') throw new Error(t('reference.videoChanged'));
                if (frame === 'last' && (!asset.duration || !Number.isFinite(asset.duration)))
                  throw new Error(t('reference.durationUnknown'));
                const reusable = findFrameReference(current, asset.id, frame);
                const result = reusable?.assetId
                  ? current.assets[reusable.assetId]
                  : await window.studio.captureFrame(asset.id, frame === 'first' ? 0 : asset.duration!, current.id);
                const fresh = await window.studio.loadProject();
                const reuse = findFrameReference(fresh, asset.id, frame);
                const command: Command = reuse
                  ? { type: 'batch', commands: [] }
                  : derivedMediaCommand(
                      fresh,
                      { projectId: current.id, nodeId: source.id, assetId: asset.id },
                      result,
                      t(frame === 'first' ? 'reference.first' : 'reference.last'),
                    );
                if (command.type !== 'batch') throw new Error(t('reference.frameCreateFailed'));
                const created = command.commands.find(item => item.type === 'create_node');
                const frameNode = reuse ?? (created?.type === 'create_node' ? created.node : undefined);
                if (!frameNode) throw new Error(t('reference.frameCreateFailed'));
                if (!reuse) {
                  const previousId = frameNode.id;
                  frameNode.id = `frame-ref-${frame}-${crypto.randomUUID()}`;
                  for (const item of command.commands)
                    if (item.type === 'connect' && item.edge.target === previousId) item.edge.target = frameNode.id;
                }
                const staged = applyCommand(fresh, command);
                const alreadyConnected = orderedReferences(staged, node.id).find(
                  item => item.sourceNodeId === frameNode.id,
                );
                if (alreadyConnected)
                  return replacement ? await commitReference(fresh, [], frameNode.id) : alreadyConnected;
                const liveTarget = staged.nodes.find(item => item.id === node.id);
                if (!liveTarget) throw new Error(t('reference.targetRemoved'));
                const connect: Command =
                  liveTarget.kind === 'video' && videoFrameCount(liveTarget.config?.mode)
                    ? videoInputCommand(staged, node.id, { type: 'add', sourceId: frameNode.id })
                    : {
                        type: 'connect',
                        edge: { id: crypto.randomUUID(), source: frameNode.id, target: node.id, role: 'reference' },
                      };
                return await commitReference(fresh, [...command.commands, connect], frameNode.id);
              } finally {
                finish();
                referencePendingRef.current = false;
                setReferencePending(false);
              }
            }
            const existing = orderedReferences(current, node.id).find(
              item =>
                item.edgeId === reference.edgeId ||
                (item.sourceNodeId === reference.sourceNodeId &&
                  item.sourceMemberId === reference.sourceMemberId &&
                  item.sourceOutputIndex === reference.sourceOutputIndex),
            );
            if (existing)
              return replacement
                ? commitReference(
                    current,
                    [],
                    existing.sourceNodeId,
                    existing.sourceMemberId,
                    existing.sourceOutputIndex,
                  )
                : existing;
            const snapshot =
              reference.sourceNodeId === node.id ? selfMediaReference(current, node.id, reference.assetId) : undefined;
            const sourceId = snapshot?.node.id ?? reference.sourceNodeId;
            const sourceOutputIndex = snapshot ? undefined : reference.sourceOutputIndex;
            const basis = snapshot ? applyCommand(current, snapshot.command) : current;
            const connect: Command =
              target.kind === 'video' && videoFrameCount(target.config?.mode)
                ? videoInputCommand(basis, node.id, {
                    type: 'add',
                    sourceId,
                    sourceMemberId: reference.sourceMemberId,
                    sourceOutputIndex,
                  })
                : {
                    type: 'connect',
                    edge: {
                      id: crypto.randomUUID(),
                      source: sourceId,
                      target: node.id,
                      role: 'reference',
                      ...(reference.sourceMemberId ? { sourceMemberId: reference.sourceMemberId } : {}),
                      ...(sourceOutputIndex !== undefined ? { sourceOutputIndex } : {}),
                    },
                  };
            return commitReference(
              current,
              snapshot ? [snapshot.command, connect] : [connect],
              sourceId,
              reference.sourceMemberId,
              sourceOutputIndex,
            );
          }}
          onChange={promptDraft.change}
          onCompositionChange={promptDraft.composition}
          onReferencePendingChange={active => {
            referencePendingRef.current = active;
            setReferencePending(active);
          }}
          onError={notify}
          onBlur={() => {
            void promptDraft.flush();
          }}
          onSubmit={() => {
            void submit();
          }}
        />
        {promptDraft.conflict && (
          <p className='composer-error'>
            提示词已被其他操作修改，当前草稿未覆盖它。
            {promptDraft.reloadFailed && '读取最新提示词失败，请重试。'}
            <button onClick={promptDraft.reload}>载入画布最新内容</button>
          </p>
        )}
        {!legacyMockIssue && ['image', 'video', 'audio'].includes(node.kind) && (
          <GenerationPromptPreview
            project={project}
            node={{ ...node, prompt, promptDocument: promptDraft.storedDocument, config }}
          />
        )}
        {legacyMockIssue && (
          <div className='composer-blocker' role='status'>
            <span>{legacyMockIssue}</span>
            <button type='button' onClick={() => setModelOpen(true)}>
              {locale === 'en' ? 'Choose model' : '选择模型'}
            </button>
          </div>
        )}
        {node.kind !== 'text' && config.provider !== 'mock' && !supportedPreset && (
          <p className='composer-error'>
            {t('composer.admission.modelUnavailable')}
            <button onClick={() => setModelOpen(true)}>{composerCopy.changeModel}</button>
          </p>
        )}
      </div>
      <div className='composer-actions'>
        {submitError && !busy && (
          <section
            className='generation-error-panel compact'
            role='alert'
            aria-label={copy.generationResult}
            onPointerDown={e => e.stopPropagation()}
          >
            <div className='generation-error-actions'>
              <strong>{submitError.notSubmitted ? copy.notCharged : copy.submissionUnconfirmed}</strong>
              <button type='button' onClick={() => setSubmitError(undefined)}>
                {copy.done}
              </button>
            </div>
            {!submitError.notSubmitted && submitError.paidAttempted && (
              <p className='generation-error-headline'>{copy.submissionUnknown}</p>
            )}
            <p
              className='generation-error-headline'
              title={submitError.cancelled ? copy.videoCancelled : submitError.message}
            >
              {submitError.cancelled ? copy.videoCancelled : submitError.message}
            </p>
          </section>
        )}
        {!submitError && task?.error && !busy && (
          <GenerationError
            compact
            projectId={project.id}
            node={node}
            task={task}
            onAction={action => {
              if (action === 'login') void login();
              else if (action === 'references') onStartReferencePick?.();
              else if (
                action === 'settings' &&
                (node.kind === 'image' || node.kind === 'video' || node.kind === 'audio')
              )
                onSettings({ kind: node.kind, model: config.model });
              else onSettings();
            }}
          />
        )}
        {textSettings.view}
        {node.kind !== 'text' && !legacyMockIssue && inputIssue && (
          <div className='composer-blocker' role='status'>
            <span>{inputIssue}</span>
            {missingReference ? (
              <button
                type='button'
                disabled={!onStartReferencePick || referencePending || Boolean(referenceSelection)}
                onClick={() =>
                  onStartReferencePick?.(
                    frameCount
                      ? frameCount > 1 && incoming.some(reference => reference.role === 'first-frame')
                        ? 1
                        : 0
                      : undefined,
                  )
                }
              >
                {composerCopy.pickReference}
              </button>
            ) : (
              <button
                type='button'
                onClick={() => {
                  setSpecOpen(true);
                  setModelOpen(false);
                }}
              >
                {copy.checkGenerationSettings}
              </button>
            )}
          </div>
        )}
        {loginError && <p role='alert'>{loginError}</p>}
        {deviceLogin && (
          <div className='composer-login-status' role='status'>
            {copy.confirmBrowserCode(deviceLogin.userCode)}
            <button
              type='button'
              onClick={() =>
                void window.studio
                  .copyText(deviceLogin.verificationUrl)
                  .then(() => notify(copy.copiedSignInLink))
                  .catch(error => notify(platformMessage(error)))
              }
            >
              {copy.copySignInLink}
            </button>
            <button
              type='button'
              onClick={() =>
                void window.studio
                  .platformAuth({ action: 'google-cancel' })
                  .then(() => setDeviceLogin(undefined))
                  .catch(error => setLoginError(platformMessage(error)))
              }
            >
              {copy.cancelSignIn}
            </button>
          </div>
        )}
        {billingSummary && (
          <div className='generation-billing' role='note' title={quoteExplanation?.detail ?? billingSummary}>
            {billingSummary}
          </div>
        )}
        <div className='composer-footer'>
          <div className='relative'>
            <button
              className='model-trigger'
              data-popover-anchor='true'
              onClick={() => {
                setModelOpen(!modelOpen);
                setSpecOpen(false);
              }}
            >
              {triggerVendor ? (
                <GenerationVendorIcon vendor={triggerVendor.key} size={14} />
              ) : (
                <span className='model-glyph'>✦</span>
              )}
              <span className='model-trigger-label'>{modelLabel}</span>
              <ChevronDown size={10} />
            </button>
            {modelOpen && (
              <Popover label={copy.generationModel} className='model-menu' onClose={() => setModelOpen(false)}>
                <small>{copy.generationModel}</small>

                {groupGenerationModels(
                  [
                    ...GENERATION_MODELS.filter(item => !isLocalCliProvider(item.provider)),
                    ...GENERATION_MODELS.filter(item => isLocalCliProvider(item.provider)),
                  ].filter(item => item.kind === node.kind),
                ).map(({ group, items }) => (
                  <Fragment key={group}>
                    <small className='model-group-title'>{composerCopy.modelGroup(group)}</small>
                    {[...items]
                      .sort(
                        (a, b) =>
                          Number(Boolean(modelInputBlocker(a, inputReferences, project.assets))) -
                          Number(Boolean(modelInputBlocker(b, inputReferences, project.assets))),
                      )
                      .map(item => {
                        const vendor = modelVendor(item.id, item.label);
                        const route = modelRoute(item.provider, item.id);
                        const selected = supportedPreset?.id === item.id;
                        const choice =
                          node.kind === 'text'
                            ? { ...defaultConfig('text'), provider: item.provider, model: item.id }
                            : undefined;
                        const eligible = choice ? textSettings.evaluate(choice) : undefined;
                        const blockedReason = eligible
                          ? undefined
                          : modelInputBlocker(item, inputReferences, project.assets);
                        const chips = modelCapabilityChips(item);
                        return (
                          <button
                            key={item.id}
                            className={
                              [selected ? 'selected' : '', blockedReason ? 'blocked' : ''].filter(Boolean).join(' ') ||
                              undefined
                            }
                            role='menuitemradio'
                            aria-checked={selected}
                            title={eligible?.message || composerCopy.modelName(item.label)}
                            disabled={eligible ? !eligible.selectable : false}
                            data-model-id={item.id}
                            data-model-group={group}
                            data-vendor={vendor?.key}
                            onClick={async () => {
                              setModelOpen(false);
                              if (choice) {
                                textSettings.choose(choice);
                                return;
                              }
                              try {
                                const settings = await window.studio.getSettings();
                                if (item.provider === 'local_cli') {
                                  const status = await window.studio.localCliMediaStatus(
                                    localCliOf(item.id)?.cli ?? localTextCliOf(item.id) ?? 'codex',
                                  );
                                  if (!status.available) {
                                    notify(status.detail);
                                    return;
                                  }
                                }
                                let next =
                                  node.kind === 'text'
                                    ? { ...defaultConfig('text'), provider: item.provider, model: item.id }
                                    : configuredGeneration(node.kind, {
                                        ...settings,
                                        provider: 'openkino',
                                        ...(node.kind === 'audio'
                                          ? { audioModel: item.id }
                                          : node.kind === 'video'
                                            ? { videoModel: item.id }
                                            : { imageModel: item.id }),
                                      });
                                // Switching models keeps compatible settings from the previous model and
                                // resets/clamps mode, ratio, resolution, duration and count to valid bounds.
                                const preset =
                                  node.kind === 'text' ? undefined : generationModel(node.kind, next.model);
                                if (preset) {
                                  const modes: readonly string[] = preset.modes;
                                  if (node.kind === 'video') {
                                    const frames = project.edges.filter(
                                      edge =>
                                        edge.target === node.id &&
                                        (edge.role === 'first-frame' || edge.role === 'last-frame'),
                                    ).length;
                                    if (modes.includes(config.mode)) next = { ...next, mode: config.mode };
                                    else if (frames === 2 && modes.includes('首尾帧'))
                                      next = { ...next, mode: '首尾帧' };
                                    else if (frames === 1 && modes.includes('首帧')) next = { ...next, mode: '首帧' };
                                    else if (!modes.includes(next.mode) && modes.length)
                                      next = { ...next, mode: modes[0] };
                                  } else if (modes.includes(config.mode)) {
                                    next = { ...next, mode: config.mode };
                                  } else if (!modes.includes(next.mode) && modes.length) {
                                    next = { ...next, mode: modes[0] };
                                  }
                                  const ratios: readonly string[] =
                                    (node.kind === 'video' ? videoModeRatios(next.model, next.mode) : undefined) ??
                                    preset.ratios;
                                  if (ratios.length) {
                                    if (ratios.includes(config.ratio)) next = { ...next, ratio: config.ratio };
                                    else if (!ratios.includes(next.ratio)) next = { ...next, ratio: ratios[0] };
                                  }
                                  const resolutions: readonly string[] = preset.resolutions;
                                  if (resolutions.length) {
                                    if (resolutions.includes(config.resolution))
                                      next = { ...next, resolution: config.resolution };
                                    else if (!resolutions.includes(next.resolution))
                                      next = { ...next, resolution: resolutions[0] };
                                  }
                                  const durations: readonly number[] = preset.durations;
                                  if (node.kind === 'video' && durations.length) {
                                    if (durations.includes(config.duration))
                                      next = { ...next, duration: config.duration };
                                    else {
                                      const sorted = [...durations].sort((a, b) => a - b);
                                      const clamped = sorted.reduce(
                                        (best, candidate) =>
                                          Math.abs(candidate - config.duration) < Math.abs(best - config.duration)
                                            ? candidate
                                            : best,
                                        sorted[0],
                                      );
                                      next = { ...next, duration: clamped };
                                    }
                                  } else if (durations.length && !durations.includes(next.duration)) {
                                    next = { ...next, duration: durations[0] };
                                  }
                                  const counts: readonly number[] = preset.counts;
                                  if (counts.length) {
                                    if (counts.includes(config.count)) next = { ...next, count: config.count };
                                    else if (!counts.includes(next.count)) next = { ...next, count: counts[0] };
                                  }
                                }
                                await save(next);
                                void window.studio.trackEvent?.('generation_model_selected', {
                                  kind: node.kind,
                                  model: next.model,
                                  provider: next.provider,
                                });
                              } catch (error) {
                                notify(String(error));
                              }
                            }}
                          >
                            {vendor ? (
                              <GenerationVendorIcon vendor={vendor.key} />
                            ) : (
                              <i className='vendor-icon' aria-hidden='true' />
                            )}
                            <span className='model-row-content'>
                              <span className='model-row-main'>
                                <b className='model-name'>{composerCopy.modelName(modelDisplayName(item.label))}</b>
                                {route && <em className='model-route'>{composerCopy.localRoute(route)}</em>}
                                {selected && <Check size={13} />}
                              </span>
                              {(chips.resolution ||
                                chips.duration ||
                                chips.audio ||
                                eligible?.message ||
                                blockedReason) && (
                                <span className='model-chips'>
                                  {chips.resolution && <span>{chips.resolution}</span>}
                                  {chips.duration && <span>{chips.duration}</span>}
                                  {chips.audio && <Volume2 size={11} aria-label={composerCopy.withAudio} />}
                                  {eligible?.message && <span>{eligible.message}</span>}{' '}
                                  {blockedReason && <span>{composerCopy.inputBlock(blockedReason)}</span>}
                                </span>
                              )}
                            </span>
                          </button>
                        );
                      })}
                  </Fragment>
                ))}
                <hr className='model-menu-divider' />
                {MOCK_PROVIDER_ENABLED && (
                  <button
                    onClick={() => {
                      const next = defaultConfig(node.kind, false);
                      if (node.kind === 'text') {
                        setModelOpen(false);
                        textSettings.choose(next);
                        return;
                      }
                      void save(next);
                      void window.studio.trackEvent?.('generation_model_selected', {
                        kind: node.kind,
                        model: next.model,
                        provider: next.provider,
                      });
                      setModelOpen(false);
                    }}
                  >
                    {locale === 'en' ? 'Mock · Local simulation' : 'Mock · 本地模拟'}
                    {config.provider === 'mock' && <Check size={13} />}
                  </button>
                )}
                <button
                  onClick={async () => {
                    setModelOpen(false);
                    try {
                      const settings = await window.studio.getSettings();
                      const defaultModelId =
                        node.kind === 'text'
                          ? (settings.textModel ?? defaultConfig('text', true).model)
                          : node.kind === 'audio'
                            ? (settings.audioModel ?? defaultConfig('audio').model)
                            : node.kind === 'video'
                              ? settings.videoModel
                              : settings.imageModel;
                      if (node.kind === 'text') {
                        textSettings.choose(configuredGeneration('text', { ...settings, provider: 'openkino' }));
                        return;
                      }
                      const configured = generationModel(node.kind, defaultModelId);
                      if (configured?.provider === 'local_cli') {
                        const cli = localCliOf(configured.id)?.cli ?? 'codex';
                        const status = await window.studio.localCliMediaStatus(cli);
                        if (!status.available) {
                          notify(status.detail);
                          return;
                        }
                      }
                      await save(
                        configuredGeneration(node.kind, {
                          ...settings,
                          provider: 'openkino',
                        }),
                      );
                    } catch (e) {
                      notify(String(e));
                    }
                  }}
                >
                  {composerCopy.useDefault}
                </button>
                <button
                  onClick={() => {
                    onSettings();
                    setModelOpen(false);
                  }}
                >
                  {composerCopy.configureModel}
                  <SlidersHorizontal size={13} />
                </button>
                <p>
                  {node.kind === 'text'
                    ? MOCK_PROVIDER_ENABLED && isMock
                      ? locale === 'en'
                        ? 'Mock returns sample text without calling a model.'
                        : 'Mock 返回固定示例文本，不调用真实模型。'
                      : composerCopy.localTextHint
                    : composerCopy.providerTerms}
                </p>
              </Popover>
            )}
          </div>
          {node.kind !== 'text' && (
            <div className='relative' ref={specContainer}>
              <button
                className='spec-trigger'
                data-popover-anchor='true'
                disabled={!isMock && !supportedPreset}
                onClick={() => {
                  setSpecOpen(!specOpen);
                  setModelOpen(false);
                }}
              >
                {node.kind === 'audio' ? (
                  composerCopy.option(config.mode)
                ) : (
                  <>
                    {node.kind === 'video' && !catalogLabel.includes(config.mode)
                      ? composerCopy.option(config.mode) + ' · '
                      : ''}
                    {frameModeOmitsRatio ||
                    (frameCount &&
                      ((!videoModeRatios(config.model, config.mode) && config.provider !== 'openkino') ||
                        config.ratio === '原图' ||
                        config.ratio === 'adaptive') &&
                      incoming.some(reference => reference.role === 'first-frame' || reference.role === 'last-frame'))
                      ? composerCopy.adaptive
                      : isLocalCliProvider(config.provider) && config.ratio === 'auto'
                        ? composerCopy.autoRatio
                        : composerCopy.option(config.ratio)}{' '}
                    · {composerCopy.option(config.resolution)}
                    {node.kind === 'video' &&
                      ` · ${videoEditingUsesSourceDuration(config) ? composerCopy.sourceDuration : config.duration === -1 ? (locale === 'zh-CN' ? '自动' : 'Auto') : config.duration + 's'}`}
                  </>
                )}
                <ChevronDown size={10} />
              </button>
              {specOpen && (isMock || supportedPreset) && (
                <Popover label={copy.generationSettings} className='spec-menu' onClose={() => setSpecOpen(false)}>
                  <small>{copy.generationSettings}</small>
                  {node.kind === 'video' && (
                    <div className='spec-section'>
                      <div className='spec-section-head'>
                        <span>{composerCopy.generationMode}</span>
                      </div>
                      <div className='video-mode-options'>
                        {(supportedPreset?.modes ?? ['首尾帧', '全能参考']).map(mode => {
                          const error = videoInputModeError(project, node.id, mode);
                          return (
                            <button
                              key={mode}
                              type='button'
                              aria-pressed={config.mode === mode}
                              disabled={busy || referencePending || Boolean(error)}
                              title={error && composerCopy.inputBlock(error)}
                              onClick={() => void save({ ...config, mode })}
                            >
                              {composerCopy.option(mode)}
                              {config.mode === mode && <Check size={12} />}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}
                  {node.kind === 'audio' && (
                    <>
                      <div className='spec-section'>
                        <div className='spec-section-head'>
                          <span>
                            {/heygen-voice|elevenlabs-v4|eleven-v4|minimax-speech|speech-2.8/.test(config.model)
                              ? composerCopy.voice
                              : composerCopy.mode}
                          </span>
                        </div>
                        <div className='video-mode-options'>
                          {(supportedPreset?.modes ?? ['歌词成曲', '描述成曲']).map(mode => (
                            <button
                              key={mode}
                              type='button'
                              aria-pressed={config.mode === mode}
                              disabled={busy || referencePending}
                              onClick={() => void save({ ...config, mode })}
                            >
                              {composerCopy.option(mode)}
                              {config.mode === mode && <Check size={12} />}
                            </button>
                          ))}
                        </div>
                      </div>
                      {config.provider === 'openkino' && supportedPreset && supportedPreset.resolutions.length > 1 && (
                        <label className='generation-resolution-field'>
                          {composerCopy.hostedLabel('输出格式', 'output_format')}
                          <Select
                            size='sm'
                            aria-label={composerCopy.hostedLabel('输出格式', 'output_format')}
                            value={config.resolution}
                            onChange={next => save({ ...config, resolution: next })}
                            options={supportedPreset.resolutions.map(r => ({
                              value: r,
                              label: composerCopy.option(r),
                            }))}
                          />
                        </label>
                      )}
                    </>
                  )}
                  {node.kind !== 'audio' && (
                    <>
                      {!frameModeOmitsRatio && (
                        <>
                          <div className='spec-section'>
                            <div className='spec-section-head'>
                              <span>{composerCopy.aspectRatio}</span>
                            </div>
                            <div className='ratio-options'>
                              {(usesVideoEditing(config)
                                ? config.provider === 'openkino' && supportedPreset?.ratios.length
                                  ? supportedPreset.ratios
                                  : ['auto']
                                : (supportedPreset?.ratios ?? ['1:1', '16:9', '9:16', '4:3', '3:4', '3:2', '2:3'])
                              ).map(ratio => {
                                const ratioDims = (() => {
                                  const m = /^(\d+):(\d+)$/.exec(ratio);
                                  if (!m) return null;
                                  const rw = Number(m[1]),
                                    rh = Number(m[2]);
                                  const max = 14;
                                  return rw >= rh
                                    ? { width: max, height: Math.max(6, Math.round((max * rh) / rw)) }
                                    : { width: Math.max(6, Math.round((max * rw) / rh)), height: max };
                                })();
                                return (
                                  <button
                                    key={ratio}
                                    type='button'
                                    className={config.ratio === ratio ? 'chosen' : ''}
                                    onClick={() => save({ ...config, ratio })}
                                  >
                                    <span className='ratio-glyph' aria-hidden='true'>
                                      {ratioDims ? (
                                        <i className='ratio-glyph-box' style={ratioDims} />
                                      ) : (
                                        <i className='ratio-glyph-box is-auto' />
                                      )}
                                    </span>
                                    <span className='ratio-label'>{composerCopy.option(ratio)}</span>
                                  </button>
                                );
                              })}
                            </div>
                          </div>
                        </>
                      )}
                      {!(supportedPreset?.resolutions.length === 1 && supportedPreset.resolutions[0] === 'auto') &&
                        (() => {
                          const resolutionOptions = (
                            supportedPreset?.resolutions ??
                            (node.kind === 'video' ? ['480p', '720p', '1080p'] : ['1K', '2K', '4K'])
                          ).map(r => ({
                            value: r,
                            label:
                              node.kind === 'image' ? imageResolutionLabel(config, r, locale) : composerCopy.option(r),
                          }));
                          const useSegmented =
                            resolutionOptions.length <= 5 && resolutionOptions.every(opt => opt.label.length <= 12);
                          return useSegmented ? (
                            <div className='spec-section'>
                              <div className='spec-section-head'>
                                <span>{composerCopy.resolution}</span>
                              </div>
                              <div
                                className='spec-segmented'
                                role='radiogroup'
                                aria-label={composerCopy.resolutionControl}
                              >
                                {resolutionOptions.map(opt => (
                                  <button
                                    key={opt.value}
                                    type='button'
                                    role='radio'
                                    aria-checked={config.resolution === opt.value}
                                    className={config.resolution === opt.value ? 'chosen' : ''}
                                    onClick={() => save({ ...config, resolution: opt.value })}
                                  >
                                    {opt.label}
                                  </button>
                                ))}
                              </div>
                            </div>
                          ) : (
                            <label className='generation-resolution-field'>
                              {composerCopy.resolution}
                              <Select
                                size='sm'
                                aria-label={composerCopy.resolutionControl}
                                value={config.resolution}
                                onChange={next => save({ ...config, resolution: next })}
                                options={resolutionOptions}
                              />
                            </label>
                          );
                        })()}
                    </>
                  )}
                  {node.kind === 'image' && (
                    <p className='spec-hint' aria-label={t('image.resolution.details')}>
                      {imageResolutionDescription(config, locale)}
                    </p>
                  )}
                  {(node.kind === 'video' || (node.kind === 'audio' && supportedPreset?.durations.some(d => d > 0))) &&
                    !videoEditingUsesSourceDuration(config) && (
                      <div className='spec-section spec-duration-section'>
                        <div className='spec-section-head'>
                          <span>{composerCopy.duration}</span>
                          <span className='spec-section-value'>
                            {config.duration === -1 ? (locale === 'zh-CN' ? '自动' : 'Auto') : `${config.duration}s`}
                          </span>
                        </div>
                        <DurationInput
                          value={config.duration}
                          allowed={supportedPreset?.durations ?? [5, 10, 15]}
                          onChange={duration => void save({ ...config, duration })}
                        />
                      </div>
                    )}
                  {node.kind === 'video' && videoEditingUsesSourceDuration(config) && (
                    <p className='spec-hint'>{composerCopy.editingDuration}</p>
                  )}
                  {config.provider === 'openkino' && (
                    <HostedParameterFields
                      model={config.model}
                      mode={config.mode}
                      fields={modelParameterFields(config.model)}
                      value={config.parameters ?? {}}
                      disabled={busy}
                      onChange={parameters => save({ ...config, parameters })}
                    />
                  )}
                  <p className='spec-hint'>
                    {MOCK_PROVIDER_ENABLED && isMock
                      ? locale === 'en'
                        ? 'Mock uses fixed test media. Check the media info for its actual properties.'
                        : 'Mock 输出为固定测试素材；实际规格以素材信息为准。'
                      : node.kind === 'audio'
                        ? composerCopy.audioSettingsHint
                        : node.kind === 'image' && supportedPreset
                          ? localCliOf(config.model)
                            ? composerCopy.localImageHint(composerCopy.localRoute(localCliOf(config.model)!.label))
                            : composerCopy.imageHint(
                                composerCopy.modelName(supportedPreset.label),
                                supportedPreset.references === 'none',
                                supportedPreset.resolutions.map(r => composerCopy.option(r)).join('/'),
                              )
                          : config.provider === 'local_cli'
                            ? composerCopy.localVideoHint(
                                composerCopy.localRoute(localCliOf(config.model)?.label ?? `${composerCopy.local} CLI`),
                              )
                            : usesVideoEditing(config)
                              ? composerCopy.editingHint
                              : supportedPreset?.references === 'multimodal'
                                ? minimaxH3Spec?.freeImageRefs
                                  ? locale === 'en'
                                    ? `Native audio included · Up to ${minimaxH3Spec.maxImages} images (first ${minimaxH3Spec.freeImageRefs} free), ${minimaxH3Spec.maxVideos} videos, ${minimaxH3Spec.maxAudios} audio clips.`
                                    : `默认含原生音频 · 支持最多 ${minimaxH3Spec.maxImages} 张参考图（前 ${minimaxH3Spec.freeImageRefs} 张免费）、${minimaxH3Spec.maxVideos} 段视频与 ${minimaxH3Spec.maxAudios} 段音频。`
                                  : composerCopy.multimodalHint
                                : supportedPreset?.kind === 'video'
                                  ? composerCopy.openkinoVideoHint
                                  : ''}
                  </p>
                </Popover>
              )}
            </div>
          )}
          <span className='composer-spacer' />
          {node.stackId && activeTasks.length > 0 && (
            <span className='composer-task-status' role='status'>
              {t('generation.card.activeTasks', { count: activeTasks.length })}
            </span>
          )}
          <Select
            className='variation-count'
            size='sm'
            align='end'
            stopPropagation
            aria-label={composerCopy.outputCount}
            disabled={!isMock && !supportedPreset}
            value={String(config.count)}
            onChange={next => save({ ...config, count: +next })}
            options={(node.kind === 'text' || node.kind === 'audio'
              ? [1]
              : (supportedPreset?.counts ?? [1, 2, 3, 4])
            ).map(n => ({ value: String(n), label: `${n}×` }))}
          />
          {!busy && (node.kind === 'video' || node.kind === 'image' || node.kind === 'audio') && isMock && (
            <span className='generation-cost'>0</span>
          )}
          {(node.kind === 'image' || node.kind === 'video' || node.kind === 'audio') && (
            <button
              className='generate-new-node'
              title={disabledReason || copy.generateNewNodeHint}
              aria-label={
                disabledReason
                  ? t('reference.disabledAction', { action: copy.generateNewNode, reason: disabledReason })
                  : copy.generateNewNode
              }
              disabled={(busy && node.kind !== 'image') || Boolean(disabledReason)}
              onClick={() => void submit(true)}
            >
              <Plus size={15} /> {copy.generateNewNode}
            </button>
          )}
          {activeTasks.length > 0 && node.kind !== 'image' && node.stackId ? (
            <button
              className='generate-button cancel'
              disabled
              aria-label={t('generation.card.activeTasks', { count: activeTasks.length })}
              title={t('generation.card.expandSlot')}
            >
              <LoaderCircle size={16} className='spin' />
            </button>
          ) : activeTasks.length > 0 && node.kind !== 'image' ? (
            <button
              className='generate-button cancel'
              title={t('generation.card.stop')}
              aria-label={t('generation.card.stop')}
              onClick={() => task && window.studio.cancelTask(task.id, project.id).catch(e => notify(String(e)))}
            >
              <Square size={14} />
            </button>
          ) : (
            <button
              className='generate-button'
              disabled={Boolean(disabledReason)}
              title={
                disabledReason ||
                (node.kind === 'text'
                  ? copy.generateTextShortcut
                  : (node.kind === 'video' || node.kind === 'image' || node.kind === 'audio') &&
                      node.assetId &&
                      !node.stackId &&
                      config.count === 1
                    ? copy.generateUpdateShortcut
                    : `${copy.generate} ${window.studio?.platformFeatures?.macChrome === false ? 'Ctrl+Enter' : '⌘Enter'}`)
              }
              aria-label={
                disabledReason
                  ? t('reference.disabledAction', { action: copy.generate, reason: disabledReason })
                  : copy.generate
              }
              aria-busy={submitting || Boolean(preparation) || undefined}
              onClick={() => void submit()}
            >
              {isMock && node.kind !== 'video' && node.kind !== 'image' && <span>0</span>}
              {submitting || preparation ? <LoaderCircle size={20} className='spin' /> : <ArrowUp size={20} />}
            </button>
          )}
        </div>
        {preparation && (
          <div className='composer-submission-status' role='status'>
            <LoaderCircle size={13} className='spin' />
            {t(preparation.stage)}
          </div>
        )}
        {node.kind === 'image' && activeTasks.length > 0 && (
          <div className='composer-image-tasks' aria-label={t('generation.card.imageTasks')} role='status'>
            {activeTasks.map(active => (
              <div key={active.id} className='composer-image-task'>
                <LoaderCircle size={12} className='spin' />
                <span>{generationModel('image', active.config.model)?.label ?? active.config.model}</span>
                <span title={t('history.progress.hint')}>
                  {active.stage
                    ? generationStageLabel(locale, active.stage)
                    : t(active.status === 'queued' ? 'generation.card.queued' : 'generation.card.running')}
                </span>
                <button
                  aria-label={t('generation.card.stopImageTask', { id: active.id })}
                  title={t('generation.card.stop')}
                  onClick={() => window.studio.cancelTask(active.id, project.id).catch(error => notify(String(error)))}
                >
                  <Square size={12} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** Re-sourcing a painted <img> blanks it until the new source decodes (about 0.3s for a 4K original), and
 * decoding a detached Image first does not prevent that. A new resolution tier therefore mounts as its own
 * element over the painted one, decodes, fades in, and then becomes the base; a painted element is never
 * re-sourced, so the card never shows empty. */
function CanvasNodeImage({
  src,
  originalSrc,
  title,
  eager,
}: {
  src: string;
  originalSrc: string;
  title: string;
  eager: boolean;
}) {
  const [base, setBase] = useState(src);
  const [ready, setReady] = useState<string>();
  useEffect(() => {
    if (src === base || ready !== src) return;
    const timer = setTimeout(() => setBase(src), 160);
    return () => clearTimeout(timer);
  }, [src, base, ready]);
  return (
    <>
      {(src === base ? [base] : [base, src]).map(layer => (
        <img
          key={layer}
          className={layer === base ? 'node-media' : 'node-media node-media-incoming'}
          data-ready={(layer !== base && ready === layer) || undefined}
          // Canvas culling already bounds mounted media, including a screen
          // margin. Browser lazy loading would leave that margin undecoded
          // and flash a blank cover when a horizontal pan reveals it.
          loading={eager ? 'eager' : 'lazy'}
          decoding='async'
          draggable={false}
          src={layer}
          alt={layer === base ? title : ''}
          aria-hidden={layer === base ? undefined : true}
          onLoad={
            layer === base
              ? undefined
              : e => {
                  void e.currentTarget.decode().then(() => setReady(layer));
                }
          }
          onError={e => {
            if (
              e.currentTarget.src.startsWith(
                new URL(resolveMediaUrl('studio-media://image-preview/'), document.baseURI).href.split('?')[0],
              )
            ) {
              e.currentTarget.src = originalSrc;
              return;
            }
            e.currentTarget.classList.add('media-failed');
            e.currentTarget.alt = '素材读取失败 · ' + title;
          }}
        />
      ))}
    </>
  );
}
