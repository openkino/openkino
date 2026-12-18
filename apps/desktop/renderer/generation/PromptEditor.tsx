import { WebpageIcon } from '../canvas/WebpageIcon';
import { resolveMediaUrl } from '../../../../packages/shared/media/media-url';
import {
  forwardRef,
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  Fragment,
  type FocusEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { Popover } from '../canvas/ui';
import { SkipBack, SkipForward, Play, Image, Video, Music, Type, Layers, Group, ListVideo, Box } from 'lucide-react';
import type { GenerationReference, NodeKind, Project } from '../../../../packages/shared/ipc/types';
import {
  normalizePromptDocument,
  promptDocumentText,
  resolvePromptReferences,
  type PromptDocument,
  type PromptPart,
} from '../../../../packages/shared/media/prompt-document';
import {
  clampPromptSelection,
  promptOrdinalRuns,
  promptDeletionSelection,
  promptLength,
  promptMentionQuery,
  promptCanvasMentionPlacement,
  promptReferenceCandidates,
  promptNodeKindMessages,
  promptSelectionDocument,
  promptSelectionText,
  replacePromptSelection,
  type PromptMentionQuery,
  type PromptSelection,
} from './prompt-editor-model';
import './prompt-editor.css';
import { HoverPreviewBody, hoverMedia, hoverPreviewPosition, type HoverMedia } from './reference-hover-preview';
import { resultBatchForRoot } from '../../../../packages/shared/domain/result-batch';
import { referencePreviewPosition } from './reference-preview';
import type { ReferenceReplacement } from '../../../../packages/shared/domain/replace-reference';
import './reference-strip.css';
import { useDesktopMessage, useDesktopLanguage } from '../shared-ui/desktop-language';
import { useVideoPoster } from '../canvas/use-video-poster';

const mentionFilters = [
  ['all', 'nodeSearch.kind.all'],
  ['image', 'desktop.image'],
  ['video', 'desktop.video'],
  ['audio', 'desktop.audio'],
  ['text', 'desktop.text'],
  ['favorites', 'reference.favorites'],
] as const;

function VideoMentionThumbnail({ id, url, frame = 'first' }: { id: string; url: string; frame?: 'first' | 'last' }) {
  const t = useDesktopMessage();
  const poster = useVideoPoster(id, url, frame);
  return poster.url ? (
    <img
      src={resolveMediaUrl(poster.url)}
      alt={frame === 'last' ? t('reference.posterLast') : t('reference.posterFirst')}
      draggable={false}
    />
  ) : (
    <span
      className='prompt-reference-option-icon'
      title={poster.status === 'failed' ? t('reference.frameFailed') : t('reference.frameLoading')}
      aria-hidden='true'
    >
      …
    </span>
  );
}

export type PromptEditorMenu = {
  count: number;
  selectedIndex: number;
  onHighlight(index: number): void;
  onSelect(index: number): void;
  onClose(): void;
};
export type PromptEditorHandle = {
  insertReference(reference: GenerationReference, label: string): boolean;
  focus(): void;
  openMentions(): void;
  /** Reads IME-owned DOM without ending composition or notifying onChange. */
  getDocument(): PromptDocument;
  getElement(): HTMLDivElement | null;
};
type Props = {
  value: PromptDocument;
  project: Project;
  references: readonly GenerationReference[];
  menu?: PromptEditorMenu;
  /** Double click on an @ reference pans the canvas to its source node. */
  onLocateReference?: (nodeId: string) => Promise<boolean>;
  referenceModel?: string;
  canvasElements?: boolean;
  ariaLabel?: string;
  ariaDescribedBy?: string;
  className?: string;
  disabled?: boolean;
  mentionReferences?: readonly GenerationReference[];
  /** Why some canvas material is not offered in the @ menu right now. */
  mentionNotice?: string;
  onConnectReference?(
    reference: GenerationReference,
    frame?: 'first' | 'last',
    replacement?: ReferenceReplacement,
  ): Promise<GenerationReference | undefined>;
  placeholder: string;
  onChange(document: PromptDocument): void;
  onFocus?(event: FocusEvent<HTMLDivElement>): void;
  onBlur?(event: FocusEvent<HTMLDivElement>): void;
  onPasteFiles?(files: File[]): void;
  serializeClipboard?(document: PromptDocument): string;
  parseClipboard?(text: string): PromptDocument | undefined;
  /** Invoked only when the editor has no text and no active menu owns the key. */
  onEmptyArrowUp?(): void;
  onSubmit(): void;
  submitOnEnter?: boolean;
  onCompositionChange?(active: boolean): void;
  onReferencePendingChange?(active: boolean): void;
  onError?(message: string): void;
};
const kindIcons = {
  image: Image,
  video: Video,
  audio: Music,
  text: Type,
  html: WebpageIcon,
  stack: Layers,
  group: Group,
  playlist: ListVideo,
  three: Box,
};

function NodeKindIcon({ kind }: { kind: NodeKind }) {
  const Icon = kindIcons[kind];
  return <Icon size={16} aria-hidden='true' />;
}

type Snapshot = { document: PromptDocument; selection: PromptSelection };
type Mention = PromptMentionQuery & {
  key: string;
  left: number;
  top?: number;
  bottom?: number;
  width: number;
  maxHeight: number;
};

/** Flat typed data is authoritative. The editable DOM is a transient input
 * surface, never HTML storage or clipboard authority. Browser IME alone owns
 * its DOM between compositionstart/end; ordinary edits use our atom history. */
export const PromptEditor = forwardRef<PromptEditorHandle, Props>(function PromptEditor(props, api) {
  const t = useDesktopMessage();
  const locale = useDesktopLanguage()?.locale ?? 'en';
  const mentionLabel = t(props.canvasElements ? 'reference.canvasElements' : 'reference.promptReferences');
  const element = useRef<HTMLDivElement>(null);
  const kindIconTemplates = useRef<HTMLSpanElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const listId = useId();
  const [mention, setMention] = useState<Mention>();
  const [mentionFilter, setMentionFilter] = useState('all');
  const [showAllCandidates, setShowAllCandidates] = useState(false);
  const [imagePreview, setImagePreview] = useState<{
    media: HoverMedia;
    left: number;
    top: number;
    width: number;
    height: number;
  }>();
  useEffect(() => {
    const close = () => setImagePreview(undefined);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    window.addEventListener('keydown', close, true);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
      window.removeEventListener('keydown', close, true);
    };
  }, []);
  // Draft autosaves recreate reference/document objects without changing the
  // hovered input. Close only when their actual contents or model change.
  const previewIdentity = JSON.stringify([props.project.id, props.value, props.references, props.referenceModel]);
  useLayoutEffect(() => setImagePreview(undefined), [previewIdentity]);
  const mentionRef = useRef<Mention | undefined>(undefined);
  const replacement = useRef<{ partId: string; signature: string } | undefined>(undefined);
  const dismissedMention = useRef<string | undefined>(undefined);
  const [activeIndex, setActiveIndex] = useState(0);
  const latest = useRef(props);
  latest.current = props;
  const documentRef = useRef(props.value);
  const selectionRef = useRef<PromptSelection>({
    anchor: promptLength(props.value),
    focus: promptLength(props.value),
  });
  const knownChips = useRef(new Map<Node, PromptPart>());
  const terminalBreak = useRef<HTMLBRElement | null>(null);
  const rendered = useRef('');
  const composing = useRef(false);
  const chipClick = useRef<number | undefined>(undefined);
  const compositionStart = useRef<Snapshot | undefined>(undefined);
  const past = useRef<Snapshot[]>([]),
    future = useRef<Snapshot[]>([]);
  const grouping = useRef<{ kind: string; time: number; caret: number } | undefined>(undefined);
  const nativeBefore = useRef<Snapshot | undefined>(undefined);
  const signature = (value: PromptDocument) => JSON.stringify(value);
  const mediaSignature = () => {
    // The Agent composer references every canvas node, so look nodes up by id rather than scanning.
    const nodes = latest.current.canvasElements
      ? new Map(latest.current.project.nodes.map(node => [node.id, node]))
      : undefined;
    return (
      JSON.stringify(
        latest.current.references.map(reference => [
          reference,
          reference.assetId ? latest.current.project.assets[reference.assetId]?.url : null,
          nodes
            ? (() => {
                const node = nodes.get(reference.sourceNodeId);
                return node ? [node.kind, node.title] : null;
              })()
            : undefined,
        ]),
      ) +
      String(Boolean(latest.current.canvasElements)) +
      (latest.current.referenceModel ?? '')
    );
  };
  const closeMention = (dismiss = false) => {
    replacement.current = undefined;
    setImagePreview(undefined);
    if (dismiss) dismissedMention.current = mentionRef.current?.key;
    mentionRef.current = undefined;
    setMention(undefined);
  };
  const updateMention = () => {
    const root = element.current;
    if (replacement.current?.signature !== signature(documentRef.current)) replacement.current = undefined;
    let query = promptMentionQuery(documentRef.current, selectionRef.current, latest.current.canvasElements);
    // Complete positional notation is already literal prompt text. Enter must
    // not replace it with a named, identity-bound reference from the picker.
    if (!latest.current.canvasElements && query && /^(Image|Video|Audio)[1-9]\d*(?![A-Za-z0-9_])/.test(query.query))
      query = undefined;
    if (replacement.current) {
      let offset = 0;
      for (const part of documentRef.current.parts) {
        if (part.type === 'reference' && part.id === replacement.current.partId) {
          query = { query: '', start: offset, end: offset + 1 };
          break;
        }
        offset += part.type === 'text' ? part.text.length : 1;
      }
    }
    if (!query) dismissedMention.current = undefined;
    if (!root || latest.current.disabled || document.activeElement !== root || composing.current || !query) {
      if (mentionRef.current) closeMention();
      return;
    }
    const key = JSON.stringify(query);
    if (dismissedMention.current === key) {
      if (mentionRef.current) closeMention();
      return;
    }
    dismissedMention.current = undefined;
    const selection = window.getSelection();
    const replacementChip =
      replacement.current &&
      [...knownChips.current].find(
        ([, part]) => part.type === 'reference' && part.id === replacement.current?.partId,
      )?.[0];
    const rect =
      replacementChip instanceof HTMLElement
        ? replacementChip.getBoundingClientRect()
        : selection?.rangeCount
          ? selection.getRangeAt(0).getBoundingClientRect()
          : root.getBoundingClientRect();
    const anchor = rect.height > 0 ? rect : root.getBoundingClientRect();
    const width = Math.min(420, Math.max(80, window.innerWidth - 16));
    const below = window.innerHeight - anchor.bottom - 12;
    const above = anchor.top - 12;
    const upwards = below < 160 && above > below;
    const maxHeight = Math.min(360, Math.max(48, upwards ? above : below));
    const next: Mention = latest.current.canvasElements
      ? {
          ...query,
          key,
          ...promptCanvasMentionPlacement(root.getBoundingClientRect(), {
            width: window.innerWidth,
            height: window.innerHeight,
          }),
        }
      : {
          ...query,
          key,
          width,
          left: Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8)),
          top: Math.max(
            8,
            Math.min(upwards ? anchor.top - maxHeight - 4 : anchor.bottom + 4, window.innerHeight - maxHeight - 8),
          ),
          maxHeight,
        };
    if (mentionRef.current?.key !== key) setActiveIndex(0);
    if (mentionRef.current?.key !== key) setShowAllCandidates(false);
    if (JSON.stringify(mentionRef.current) !== JSON.stringify(next)) {
      mentionRef.current = next;
      setMention(next);
    }
  };

  const domLength = (node: Node): number => {
    if (node === terminalBreak.current) return 0;
    if (knownChips.current.has(node)) return 1;
    if (node.nodeType === Node.TEXT_NODE) return node.textContent?.length ?? 0;
    if (node instanceof HTMLBRElement) return 1;
    return [...node.childNodes].reduce((length, child) => length + domLength(child), 0);
  };
  const pointOffset = (target: Node, offset: number): number => {
    let total = 0,
      found = false;
    const walk = (node: Node) => {
      if (found) return;
      if (node !== element.current && node instanceof HTMLElement && /^(DIV|P)$/.test(node.tagName) && total > 0)
        total++;
      if (node === target) {
        if (node.nodeType === Node.TEXT_NODE) total += Math.min(offset, domLength(node));
        else [...node.childNodes].slice(0, offset).forEach(walk);
        found = true;
      } else if (knownChips.current.has(node)) {
        if (node.contains(target)) {
          total += offset > 0 ? 1 : 0;
          found = true;
        } else total++;
      } else if (node.nodeType === Node.TEXT_NODE || node instanceof HTMLBRElement) total += domLength(node);
      else [...node.childNodes].forEach(walk);
    };
    if (element.current) walk(element.current);
    return total;
  };
  const rememberSelection = () => {
    const selection = window.getSelection(),
      root = element.current;
    if (
      root &&
      selection?.anchorNode &&
      selection.focusNode &&
      root.contains(selection.anchorNode) &&
      root.contains(selection.focusNode)
    )
      selectionRef.current = {
        anchor: pointOffset(selection.anchorNode, selection.anchorOffset),
        focus: pointOffset(selection.focusNode, selection.focusOffset),
      };
    updateMention();
  };
  const restoreSelection = (focus = false) => {
    const root = element.current;
    if (!root) return;
    selectionRef.current = clampPromptSelection(documentRef.current, selectionRef.current);
    const point = (wanted: number): [Node, number] => {
      if (
        terminalBreak.current &&
        root.lastChild === terminalBreak.current &&
        wanted === promptLength(documentRef.current)
      )
        return [root, root.childNodes.length - 1];
      let offset = 0;
      for (let index = 0; index < root.childNodes.length; index++) {
        const node = root.childNodes[index],
          length = domLength(node);
        if (wanted <= offset + length) {
          if (node.nodeType === Node.TEXT_NODE) return [node, Math.max(0, wanted - offset)];
          if (!knownChips.current.has(node) && node.firstChild?.nodeType === Node.TEXT_NODE)
            return [node.firstChild, Math.max(0, wanted - offset)];
          return [root, index + (wanted > offset ? 1 : 0)];
        }
        offset += length;
      }
      return [root, root.childNodes.length];
    };
    if (focus) root.focus({ preventScroll: true });
    const selection = window.getSelection();
    const [anchor, anchorOffset] = point(selectionRef.current.anchor),
      [end, endOffset] = point(selectionRef.current.focus);
    selection?.setBaseAndExtent(anchor, anchorOffset, end, endOffset);
    const caret = document.createRange();
    caret.setStart(end, endOffset);
    caret.collapse(true);
    let caretRect = caret.getBoundingClientRect();
    if (
      caretRect.height <= 0 &&
      terminalBreak.current &&
      end === root &&
      root.childNodes[endOffset] === terminalBreak.current
    )
      caretRect = terminalBreak.current.getBoundingClientRect();
    if (caretRect.height <= 0 || root.clientHeight <= 0) return;
    const top = root.getBoundingClientRect().top + root.clientTop,
      bottom = top + root.clientHeight;
    // Reveal the actual focus edge, including reverse selections, inside this
    // editor only. Scrolling an ancestor would move the anchored canvas UI.
    if (caretRect.top < top) root.scrollTop += caretRect.top - top;
    else if (caretRect.bottom > bottom) root.scrollTop += caretRect.bottom - bottom;
  };
  // Hover shows the referenced media; double click pans the canvas to its node.
  const attachReferenceHover = (element: HTMLElement, reference: GenerationReference, title: string) => {
    const project = latest.current.project;
    const source = project.nodes.find(node => node.id === reference.sourceNodeId);
    const media = hoverMedia(
      source,
      reference.assetId ? project.assets[reference.assetId] : undefined,
      title,
      reference.text,
    );
    if (media) {
      element.onpointerenter = event => {
        if (event.buttons || event.pointerType === 'touch') return;
        setImagePreview({ media, ...hoverPreviewPosition(media, element.getBoundingClientRect()) });
      };
      element.onpointerleave = () => setImagePreview(undefined);
      const down = element.onpointerdown;
      element.onpointerdown = event => {
        setImagePreview(undefined);
        down?.call(element, event);
      };
    }
    element.ondblclick = event => {
      const locate = latest.current.onLocateReference;
      if (!locate) return;
      event.preventDefault();
      event.stopPropagation();
      clearTimeout(chipClick.current);
      setImagePreview(undefined);
      const snapshot = latest.current.project;
      const id =
        reference.sourceMemberId ??
        (reference.sourceOutputIndex !== undefined
          ? resultBatchForRoot(snapshot, reference.sourceNodeId)?.members[reference.sourceOutputIndex]?.id
          : reference.sourceNodeId);
      if (id && snapshot.nodes.some(node => node.id === id)) void locate(id);
    };
  };
  const renderDocument = (focus = false) => {
    const root = element.current;
    if (!root || composing.current) return;
    const ownedFocus = root === document.activeElement;
    const fragment = document.createDocumentFragment();
    const chips = new Map<Node, PromptPart>();
    const resolutions = resolvePromptReferences(documentRef.current, latest.current.references);
    for (const part of documentRef.current.parts) {
      if (part.type === 'text') {
        const runs = latest.current.canvasElements
          ? [{ text: part.text }]
          : promptOrdinalRuns(
              part.text,
              latest.current.project,
              latest.current.references,
              { model: latest.current.referenceModel, prompt: promptDocumentText(documentRef.current) },
              locale,
            );
        for (const run of runs) {
          if ('token' in run && run.token) {
            const capsule = document.createElement('span');
            capsule.className = 'prompt-ordinal-capsule';
            capsule.dataset.promptOrdinal = run.token;
            capsule.dataset.unresolved = String(!run.candidate);
            capsule.textContent = run.text;
            capsule.title = run.candidate
              ? `${run.token} · ${run.candidate.alias} · ${run.candidate.label}`
              : t('reference.missingOrdinal', { token: run.token });
            if (run.candidate)
              attachReferenceHover(capsule, run.candidate.reference, `${run.token} · ${run.candidate.label}`);
            if (run.candidate?.thumbnail) {
              const url = run.candidate.thumbnail;
              const thumbnail = document.createElement('img');
              thumbnail.src = resolveMediaUrl(url);
              thumbnail.alt = '';
              thumbnail.draggable = false;
              thumbnail.contentEditable = 'false';
              thumbnail.setAttribute('aria-hidden', 'true');
              thumbnail.onerror = () => thumbnail.remove();
              // Text remains the first DOM child so caret offsets and copied
              // prompt text stay identical. CSS places the decoration first.
              capsule.append(thumbnail);
            }
            fragment.append(capsule);
            continue;
          }
          for (const text of run.text.split(/(@)/).filter(Boolean)) {
            if (text === '@') {
              const marker = document.createElement('span');
              marker.className = 'prompt-at-marker';
              marker.textContent = text;
              fragment.append(marker);
            } else fragment.append(document.createTextNode(text));
          }
        }
        continue;
      }
      const chip = document.createElement('span');
      chip.className = 'prompt-reference-chip';
      chip.contentEditable = 'false';
      chip.draggable = false;
      const marker = document.createElement('span');
      marker.className = 'prompt-at-marker';
      marker.textContent = '@';
      marker.setAttribute('aria-hidden', 'true');
      chip.append(marker);
      chip.dataset.promptReference = part.id;
      chip.setAttribute('role', 'img');
      const resolution = resolutions.find(item => item.partId === part.id);
      const reference = resolution?.status === 'resolved' ? resolution.reference : undefined;
      const asset = reference?.assetId ? latest.current.project.assets[reference.assetId] : undefined;
      const source = reference && latest.current.project.nodes.find(node => node.id === reference.sourceNodeId);
      const unresolved =
        !reference ||
        (latest.current.canvasElements
          ? !source
          : typeof reference.text === 'string'
            ? !reference.text.trim()
            : !asset);
      chip.dataset.unresolved = String(unresolved);
      chip.setAttribute('aria-label', t(unresolved ? 'reference.unresolved' : 'reference.chip', { label: part.label }));
      // Only our app-owned local image scheme is usable here. No video decoder
      // or URL from pasted markup/part labels can become a thumbnail request.
      if (asset?.kind === 'image' && asset.url === `studio-media://asset/${encodeURIComponent(asset.id)}`) {
        const image = document.createElement('img');
        image.src = resolveMediaUrl(asset.url);
        image.alt = '';
        image.draggable = false;
        chip.append(image);
      } else {
        const icon = document.createElement('span');
        icon.className = 'prompt-reference-icon';
        icon.textContent = unresolved ? '?' : asset?.kind === 'video' ? '▷' : '▧';
        icon.setAttribute('aria-hidden', 'true');
        if (latest.current.canvasElements && source && !unresolved) {
          const template = kindIconTemplates.current?.querySelector(`[data-node-kind-icon="${source.kind}"] svg`);
          if (template) icon.replaceChildren(template.cloneNode(true));
        }
        chip.append(icon);
      }
      const label = document.createElement('span');
      label.textContent = part.label;
      chip.append(label);
      chips.set(chip, part);
      if (reference && !unresolved) attachReferenceHover(chip, reference, part.label);
      {
        chip.title = latest.current.canvasElements
          ? t('reference.agentChipHelp', {
              current: unresolved
                ? t('reference.expired')
                : source!.title.trim() || t(promptNodeKindMessages[source!.kind]),
              label: part.label,
              id: part.type === 'reference' ? part.sourceNodeId : t('reference.missingIdentity'),
            })
          : unresolved
            ? t('reference.reselectUnavailable')
            : t('reference.reselect');
        chip.style.cursor = 'pointer';
        chip.onpointerdown = event => {
          setImagePreview(undefined);
          event.preventDefault();
          event.stopPropagation();
        };
        chip.onclick = event => {
          event.preventDefault();
          event.stopPropagation();
          clearTimeout(chipClick.current);
          if (event.detail > 1 && latest.current.onLocateReference) return;
          if (latest.current.onLocateReference && reference && !unresolved) {
            chipClick.current = window.setTimeout(reselect, 250);
            return;
          }
          reselect();
        };
        const reselect = () => {
          if (composing.current || latest.current.disabled) return;
          replacement.current = { partId: part.id, signature: signature(documentRef.current) };
          dismissedMention.current = undefined;
          setMentionFilter('all');
          root.focus({ preventScroll: true });
          updateMention();
        };
      }
      fragment.append(chip);
    }
    const lastPart = documentRef.current.parts.at(-1);
    terminalBreak.current =
      lastPart?.type === 'text' && lastPart.text.endsWith('\n') ? document.createElement('br') : null;
    // Materialize the final empty line without adding another logical newline.
    if (terminalBreak.current) fragment.append(terminalBreak.current);
    knownChips.current = chips;
    root.replaceChildren(fragment);
    rendered.current = signature(documentRef.current) + mediaSignature() + locale;
    if (focus || ownedFocus) restoreSelection(focus);
    updateMention();
  };
  const readDocument = (root = element.current): PromptDocument => {
    const parts: PromptPart[] = [];
    let length = 0;
    const walk = (node: Node) => {
      if (node === terminalBreak.current) return;
      const chip = knownChips.current.get(node);
      if (chip) {
        parts.push(chip);
        length++;
        return;
      }
      if (node.nodeType === Node.TEXT_NODE) {
        parts.push({ type: 'text', text: node.textContent ?? '' });
        length += node.textContent?.length ?? 0;
        return;
      }
      if (node instanceof HTMLBRElement) {
        parts.push({ type: 'text', text: '\n' });
        length++;
        return;
      }
      // Browser line wrappers are reduced to plain newlines. Unknown markup
      // cannot create an authoritative reference, even with copied data attrs.
      if (node instanceof HTMLElement && /^(DIV|P)$/.test(node.tagName) && length) {
        parts.push({ type: 'text', text: '\n' });
        length++;
      }
      [...node.childNodes].forEach(walk);
    };
    [...(root?.childNodes ?? [])].forEach(walk);
    return normalizePromptDocument({ version: 1, parts });
  };
  const error = () => latest.current.onError?.(t('reference.draftInvalid'));
  const commit = (next: PromptDocument, selection: PromptSelection, kind: string, before?: Snapshot, focus = true) => {
    try {
      next = normalizePromptDocument(next);
    } catch {
      error();
      renderDocument();
      return false;
    }
    if (signature(next) === signature(documentRef.current)) {
      selectionRef.current = selection;
      renderDocument(focus);
      return true;
    }
    const previous = before ?? {
      document: documentRef.current,
      selection: selectionRef.current,
    };
    const now = Date.now();
    const grouped =
      kind === 'typing' &&
      grouping.current?.kind === kind &&
      now - grouping.current.time < 1000 &&
      previous.selection.anchor === previous.selection.focus &&
      previous.selection.anchor === grouping.current.caret;
    if (!grouped) {
      past.current.push(previous);
      if (past.current.length > 100) past.current.shift();
    }
    future.current = [];
    documentRef.current = next;
    selectionRef.current = clampPromptSelection(next, selection);
    grouping.current = { kind, time: now, caret: selectionRef.current.focus };
    renderDocument(focus);
    latest.current.onChange(next);
    return true;
  };
  const replace = (parts: PromptPart[], kind: string, selection = selectionRef.current) => {
    if (latest.current.disabled) return false;
    try {
      const next = replacePromptSelection(documentRef.current, selection, parts);
      return commit(next.document, next.selection, kind);
    } catch {
      error();
      return false;
    }
  };
  const unfiltered = mention
    ? promptReferenceCandidates(
        props.project,
        props.canvasElements ? props.references : (props.mentionReferences ?? props.references),
        mention.query,
        props.canvasElements,
        locale,
      )
    : [];
  const kindOrder = [...new Set(unfiltered.map(candidate => candidate.kind))];
  const candidates = mention
    ? unfiltered
        .filter(candidate => {
          if (mentionFilter === 'all') return true;
          const source = props.project.nodes.find(node => node.id === candidate.reference.sourceNodeId);
          if (mentionFilter === 'favorites')
            return (
              source?.favoriteVideo === true ||
              source?.favoriteImage === true ||
              source?.favoriteAudio === true ||
              source?.favoriteText === true
            );
          if (props.canvasElements) return candidate.kind === mentionFilter;
          return (props.project.assets[candidate.reference.assetId ?? '']?.kind ?? source?.kind) === mentionFilter;
        })
        .sort((a, b) => {
          // Agent rows are grouped by kind; groups keep the order their first node appears in.
          if (!props.canvasElements) return 0;
          return kindOrder.indexOf(a.kind) - kindOrder.indexOf(b.kind);
        })
        .flatMap(candidate => {
          if (
            props.canvasElements ||
            !props.onConnectReference ||
            props.project.assets[candidate.reference.assetId ?? '']?.kind !== 'video'
          )
            return [{ ...candidate, sourceLabel: candidate.label, frame: undefined as 'first' | 'last' | undefined }];
          return [
            {
              ...candidate,
              sourceLabel: candidate.label,
              label: `${candidate.label} · ${t('reference.firstFrame')}`,
              frame: 'first' as const,
            },
            {
              ...candidate,
              sourceLabel: candidate.label,
              label: `${candidate.label} · ${t('reference.lastFrame')}`,
              frame: 'last' as const,
            },
            {
              ...candidate,
              sourceLabel: candidate.label,
              label: `${candidate.label} · ${t('reference.fullVideo')}`,
              frame: undefined,
            },
          ];
        })
    : [];
  const selectedIndex = Math.min(activeIndex, Math.max(0, candidates.length - 1));
  const visibleCandidates = showAllCandidates ? candidates : candidates.slice(0, 8);
  const choosingReference = useRef(false);
  const chooseReference = async (candidate: (typeof candidates)[number]) => {
    setImagePreview(undefined);
    const query = mentionRef.current;
    if (!query || composing.current || choosingReference.current || latest.current.disabled) return;
    // Recheck live slots before inserting; removed inputs cannot acquire a chip.
    const current = promptReferenceCandidates(
      latest.current.project,
      latest.current.canvasElements
        ? latest.current.references
        : (latest.current.mentionReferences ?? latest.current.references),
      query.query,
      latest.current.canvasElements,
      locale,
    ).find(
      item =>
        item.reference.edgeId === candidate.reference.edgeId &&
        item.reference.sourceNodeId === candidate.reference.sourceNodeId,
    );
    if (!current) return;
    let { reference } = current;
    const label = candidate.label;
    const before = signature(documentRef.current);
    const replaced =
      replacement.current &&
      documentRef.current.parts.find(p => p.type !== 'text' && p.id === replacement.current?.partId);
    const replacing = replaced && replaced.type !== 'text' ? { part: replaced, label } : undefined;
    if (
      !latest.current.canvasElements &&
      (candidate.frame ||
        (replacing && latest.current.onConnectReference) ||
        !latest.current.references.some(item => item.edgeId === reference.edgeId))
    ) {
      choosingReference.current = true;
      latest.current.onReferencePendingChange?.(true);
      try {
        const connected = await latest.current.onConnectReference?.(reference, candidate.frame, replacing);
        if (!connected) return;
        reference = connected;
        if (replacing && latest.current.onConnectReference) {
          closeMention();
          return;
        }
        // Do not replace a changed query or overwrite typing during native save.
        if (!element.current || signature(documentRef.current) !== before || mentionRef.current?.key !== query.key)
          return;
      } catch (cause) {
        latest.current.onError?.(String(cause));
        return;
      } finally {
        choosingReference.current = false;
        latest.current.onReferencePendingChange?.(false);
      }
    }
    replace(
      [
        {
          type: 'reference',
          id: crypto.randomUUID(),
          edgeId: reference.edgeId,
          sourceNodeId: reference.sourceNodeId,
          label: label.slice(0, 200),
        },
      ],
      'reference',
      { anchor: query.start, focus: query.end },
    );
    closeMention();
  };
  const undo = (redo = false) => {
    if (composing.current || latest.current.disabled) return;
    const source = redo ? future.current : past.current,
      destination = redo ? past.current : future.current;
    const next = source.pop();
    if (!next) return;
    destination.push({
      document: documentRef.current,
      selection: selectionRef.current,
    });
    documentRef.current = next.document;
    selectionRef.current = next.selection;
    grouping.current = undefined;
    renderDocument(true);
    latest.current.onChange(next.document);
  };
  const acceptInput = (kind = 'input', before?: Snapshot, focus = false, root = element.current) => {
    try {
      const next = readDocument(root);
      rememberSelection();
      commit(next, selectionRef.current, kind, before, focus);
    } catch {
      error();
      renderDocument();
    }
  };
  const finishComposition = (focus = false, root = element.current) => {
    if (!composing.current) return;
    composing.current = false;
    // First make browser-owned text dirty against its original base. Only then
    // may the draft hook apply remote updates queued during composition.
    acceptInput('composition', compositionStart.current, focus, root);
    latest.current.onCompositionChange?.(false);
    compositionStart.current = undefined;
  };
  const operations = useRef({
    rememberSelection,
    acceptInput,
    finishComposition,
    replace,
    undo,
    closeMention,
    updateMention,
    readDocument,
  });
  operations.current = {
    rememberSelection,
    acceptInput,
    finishComposition,
    replace,
    undo,
    closeMention,
    updateMention,
    readDocument,
  };
  useImperativeHandle(
    api,
    () => ({
      focus() {
        if (!latest.current.disabled) element.current?.focus({ preventScroll: true });
      },
      openMentions() {
        if (latest.current.disabled || composing.current) return;
        element.current?.focus({ preventScroll: true });
        operations.current.rememberSelection();
        const caret = Math.min(selectionRef.current.anchor, selectionRef.current.focus);
        const before = promptSelectionText(documentRef.current, { anchor: Math.max(0, caret - 1), focus: caret });
        const separator = latest.current.canvasElements && /[A-Za-z0-9_.%+-]$/.test(before) ? ' ' : '';
        operations.current.replace([{ type: 'text', text: `${separator}@` }], 'mention');
      },
      getElement() {
        return element.current;
      },
      getDocument() {
        return element.current ? operations.current.readDocument() : normalizePromptDocument(documentRef.current);
      },
      insertReference(reference, label) {
        if (latest.current.disabled) return false;
        if (composing.current) {
          latest.current.onError?.(t('reference.ime'));
          return false;
        }
        // Trust only the exact currently connected slot, not a stale callback or label.
        if (
          (latest.current.canvasElements &&
            !latest.current.project.nodes.some(node => node.id === reference.sourceNodeId)) ||
          !latest.current.references.some(
            item => item.edgeId === reference.edgeId && item.sourceNodeId === reference.sourceNodeId,
          )
        )
          return false;
        return operations.current.replace(
          [
            {
              type: 'reference',
              id: crypto.randomUUID(),
              edgeId: reference.edgeId,
              sourceNodeId: reference.sourceNodeId,
              label: label.slice(0, 200),
            },
          ],
          'reference',
        );
      },
    }),
    [t],
  );
  useLayoutEffect(() => {
    if (composing.current) return;
    if (signature(props.value) !== signature(documentRef.current)) {
      const atEnd =
        selectionRef.current.anchor === promptLength(documentRef.current) &&
        selectionRef.current.focus === selectionRef.current.anchor;
      documentRef.current = props.value;
      past.current = [];
      future.current = [];
      grouping.current = undefined;
      const end = promptLength(props.value);
      selectionRef.current = atEnd
        ? { anchor: end, focus: end }
        : clampPromptSelection(props.value, selectionRef.current);
    }
    if (rendered.current !== signature(documentRef.current) + mediaSignature() + locale) renderDocument();
    updateMention();
  });
  useEffect(() => {
    if (!mention) return;
    const ownResizer = props.canvasElements
      ? element.current?.closest('.agent-panel')?.querySelector<HTMLElement>('.agent-panel-resizer')
      : undefined;
    ownResizer?.setAttribute('data-popover-anchor', 'true');
    const preventEscapeDefault = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.isComposing) event.preventDefault();
    };
    const reposition = () => {
      operations.current.updateMention();
      const shell = document.querySelector<HTMLElement>('.prompt-reference-options-shell');
      if (shell) {
        shell.style.left = `${mention.left}px`;
        shell.style.top = mention.top === undefined ? '' : `${mention.top}px`;
        shell.style.bottom = mention.bottom === undefined ? '' : `${mention.bottom}px`;
        shell.style.width = `${mention.width}px`;
        shell.style.maxHeight = `${mention.maxHeight}px`;
      }
    };
    reposition();
    document.addEventListener('keydown', preventEscapeDefault, true);
    window.addEventListener('resize', reposition);
    document.addEventListener('scroll', reposition, true);
    const observer =
      props.canvasElements && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(reposition) : undefined;
    if (element.current) observer?.observe(element.current);
    return () => {
      ownResizer?.removeAttribute('data-popover-anchor');
      document.removeEventListener('keydown', preventEscapeDefault, true);
      window.removeEventListener('resize', reposition);
      document.removeEventListener('scroll', reposition, true);
      observer?.disconnect();
    };
  }, [Boolean(mention), props.canvasElements]);
  useLayoutEffect(() => {
    const root = list.current;
    const option = root?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!root || !option) return;
    if (option.offsetTop < root.scrollTop) root.scrollTop = option.offsetTop;
    else if (option.offsetTop + option.offsetHeight > root.scrollTop + root.clientHeight)
      root.scrollTop = option.offsetTop + option.offsetHeight - root.clientHeight;
  }, [mention?.key, selectedIndex]);
  useLayoutEffect(() => {
    const root = element.current!;
    const selectionChanged = () => operations.current.rememberSelection();
    const start = () => {
      if (latest.current.disabled) return;
      operations.current.rememberSelection();
      compositionStart.current = {
        document: documentRef.current,
        selection: selectionRef.current,
      };
      composing.current = true;
      operations.current.closeMention();
      grouping.current = undefined;
      latest.current.onCompositionChange?.(true);
    };
    const end = () => operations.current.finishComposition();
    const input = () => {
      if (latest.current.disabled) return;
      if (!composing.current) operations.current.acceptInput('input', nativeBefore.current);
      nativeBefore.current = undefined;
    };
    const before = (event: InputEvent) => {
      if (latest.current.disabled) {
        event.preventDefault();
        return;
      }
      if (composing.current || event.isComposing || !event.cancelable) return;
      operations.current.rememberSelection();
      nativeBefore.current = {
        document: documentRef.current,
        selection: selectionRef.current,
      };
      const type = event.inputType;
      if (['insertText', 'insertReplacementText', 'insertParagraph', 'insertLineBreak'].includes(type)) {
        event.preventDefault();
        operations.current.replace(
          [
            {
              type: 'text',
              text: /Paragraph|LineBreak/.test(type) ? '\n' : (event.data ?? ''),
            },
          ],
          type === 'insertText' ? 'typing' : 'input',
        );
      } else if (['deleteContentBackward', 'deleteContentForward'].includes(type)) {
        event.preventDefault();
        operations.current.replace(
          [],
          'delete',
          promptDeletionSelection(documentRef.current, selectionRef.current, type === 'deleteContentBackward'),
        );
      } else if (type === 'historyUndo' || type === 'historyRedo') {
        event.preventDefault();
        operations.current.undo(type === 'historyRedo');
      } else if (type.startsWith('format') || type === 'insertFromDrop') event.preventDefault();
      if (event.defaultPrevented) nativeBefore.current = undefined;
    };
    document.addEventListener('selectionchange', selectionChanged);
    root.addEventListener('compositionstart', start);
    root.addEventListener('compositionend', end);
    root.addEventListener('beforeinput', before);
    root.addEventListener('input', input);
    return () => {
      operations.current.finishComposition(false, root);
      document.removeEventListener('selectionchange', selectionChanged);
      root.removeEventListener('compositionstart', start);
      root.removeEventListener('compositionend', end);
      root.removeEventListener('beforeinput', before);
      root.removeEventListener('input', input);
    };
  }, []);
  return (
    <>
      {props.canvasElements && (
        <span ref={kindIconTemplates} hidden aria-hidden='true'>
          {(Object.keys(kindIcons) as NodeKind[]).map(kind => (
            <span key={kind} data-node-kind-icon={kind}>
              <NodeKindIcon kind={kind} />
            </span>
          ))}
        </span>
      )}
      <div
        ref={element}
        className={['prompt-editor', props.className].filter(Boolean).join(' ')}
        role='textbox'
        aria-label={props.ariaLabel ?? t('reference.prompt')}
        aria-describedby={props.ariaDescribedBy}
        aria-disabled={props.disabled || undefined}
        aria-multiline='true'
        aria-autocomplete='list'
        aria-expanded={Boolean(mention)}
        aria-controls={mention ? listId : undefined}
        aria-activedescendant={mention && candidates.length ? `${listId}-${selectedIndex}` : undefined}
        contentEditable={!props.disabled}
        tabIndex={props.disabled ? -1 : 0}
        suppressContentEditableWarning
        spellCheck={false}
        data-placeholder={props.placeholder}
        onBlur={event => {
          finishComposition();
          closeMention();
          props.onBlur?.(event);
        }}
        onFocus={event => {
          updateMention();
          props.onFocus?.(event);
        }}
        onPointerUp={rememberSelection}
        onKeyUp={rememberSelection}
        onKeyDown={event => {
          event.stopPropagation();
          if (props.disabled) {
            event.preventDefault();
            return;
          }
          if (composing.current || event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
          rememberSelection();
          const mod = event.metaKey || event.ctrlKey;
          const activeMenu: PromptEditorMenu | undefined = mention
            ? {
                count: candidates.length,
                selectedIndex,
                onHighlight: setActiveIndex,
                onSelect: index => void chooseReference(candidates[index]),
                onClose: () => closeMention(true),
              }
            : props.menu;
          if (activeMenu && event.key === 'Escape') {
            event.preventDefault();
            activeMenu.onClose();
          } else if (
            activeMenu &&
            !mod &&
            !event.altKey &&
            !event.shiftKey &&
            ['ArrowUp', 'ArrowDown', 'Enter', 'Tab'].includes(event.key) &&
            (!mention || !props.canvasElements || activeMenu.count > 0 || !['Enter', 'Tab'].includes(event.key))
          ) {
            event.preventDefault();
            if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
              if (activeMenu.count)
                activeMenu.onHighlight(
                  (activeMenu.selectedIndex + (event.key === 'ArrowUp' ? -1 : 1) + activeMenu.count) % activeMenu.count,
                );
            } else if (!event.repeat && activeMenu.count > 0) activeMenu.onSelect(activeMenu.selectedIndex);
          } else if (
            event.key === 'ArrowUp' &&
            props.onEmptyArrowUp &&
            !mod &&
            !event.altKey &&
            !event.shiftKey &&
            !event.repeat &&
            !promptDocumentText(readDocument())
          ) {
            event.preventDefault();
            props.onEmptyArrowUp();
          } else if (mod && event.key.toLowerCase() === 'z') {
            event.preventDefault();
            undo(event.shiftKey);
          } else if (mod && event.key.toLowerCase() === 'y') {
            event.preventDefault();
            undo(true);
          } else if (event.key === 'Enter' && !event.shiftKey && !event.altKey && (mod || props.submitOnEnter)) {
            event.preventDefault();
            if (!event.repeat) props.onSubmit();
          } else if (!mod && !event.altKey && ['Backspace', 'Delete'].includes(event.key)) {
            event.preventDefault();
            replace(
              [],
              'delete',
              promptDeletionSelection(documentRef.current, selectionRef.current, event.key === 'Backspace'),
            );
          }
        }}
        onPaste={event => {
          event.preventDefault();
          event.stopPropagation();
          if (props.disabled) return;
          const files = Array.from(event.clipboardData.files);
          if (files.length && props.onPasteFiles) {
            props.onPasteFiles(files);
            return;
          }
          if (composing.current) return;
          rememberSelection();
          const text = event.clipboardData.getData('text/plain');
          if (!text) {
            props.onError?.(t('reference.pastePlain'));
            return;
          }
          try {
            const parsed = props.parseClipboard?.(text.replace(/\r\n?/g, '\n'));
            if (parsed) {
              const next = normalizePromptDocument(parsed);
              replace(
                next.parts.map(part => (part.type === 'text' ? part : { ...part, id: crypto.randomUUID() })),
                'paste',
              );
              return;
            }
          } catch {
            props.onError?.(t('reference.pasteInvalid'));
            return;
          }
          replace(
            [
              {
                type: 'text',
                text: text.replace(/\r\n?/g, '\n'),
              },
            ],
            'paste',
          );
        }}
        onCopy={event => {
          rememberSelection();
          event.preventDefault();
          event.stopPropagation();
          try {
            const current = composing.current ? readDocument() : documentRef.current;
            event.clipboardData.setData(
              'text/plain',
              props.serializeClipboard?.(promptSelectionDocument(current, selectionRef.current)) ??
                promptSelectionText(current, selectionRef.current),
            );
          } catch {
            props.onError?.(t('reference.copyFailed'));
          }
        }}
        onCut={event => {
          rememberSelection();
          event.preventDefault();
          event.stopPropagation();
          try {
            const current = composing.current ? readDocument() : documentRef.current;
            event.clipboardData.setData(
              'text/plain',
              props.serializeClipboard?.(promptSelectionDocument(current, selectionRef.current)) ??
                promptSelectionText(current, selectionRef.current),
            );
          } catch {
            props.onError?.(t('reference.cutFailed'));
            return;
          }
          if (!composing.current) replace([], 'cut');
        }}
        onDragStart={event => {
          event.preventDefault();
          event.stopPropagation();
        }}
        onDragOver={event => {
          event.preventDefault();
          if (props.canvasElements && event.dataTransfer?.types.includes('Files')) return;
          event.stopPropagation();
        }}
        onDrop={event => {
          event.preventDefault();
          if (props.canvasElements && event.dataTransfer?.types.includes('Files')) return;
          event.stopPropagation();
        }}
      />
      {imagePreview &&
        createPortal(
          <div
            role='tooltip'
            className='reference-strip-preview'
            style={{
              left: imagePreview.left,
              top: imagePreview.top,
              width: imagePreview.width,
              height: imagePreview.height,
            }}
          >
            <HoverPreviewBody media={imagePreview.media} onError={() => setImagePreview(undefined)} />
          </div>,
          document.body,
        )}
      {mention &&
        createPortal(
          <Popover
            label={mentionLabel}
            className='prompt-reference-options prompt-reference-options-shell'
            onClose={() => operations.current.closeMention(true)}
          >
            <div
              ref={list}
              className={`prompt-reference-content${props.canvasElements ? ' prompt-reference-content-agent prompt-reference-options-agent' : ''}`}
              style={{
                left: mention.left,
                top: mention.top,
                bottom: mention.bottom,
                width: mention.width,
                maxHeight: mention.maxHeight,
              }}
              onPointerDown={event => {
                event.preventDefault();
                event.stopPropagation();
              }}
              onMouseDown={event => event.preventDefault()}
            >
              {!props.canvasElements && (
                <div className='prompt-reference-filters' role='group' aria-label={t('reference.filter')}>
                  {mentionFilters.map(([value, label]) => (
                    <button
                      type='button'
                      key={value}
                      aria-pressed={mentionFilter === value}
                      onClick={event => {
                        event.stopPropagation();
                        setMentionFilter(value);
                        setActiveIndex(0);
                        setImagePreview(undefined);
                      }}
                    >
                      {t(label)}
                    </button>
                  ))}
                </div>
              )}
              {props.mentionNotice && (
                <div className='prompt-reference-options-notice' role='note'>
                  {props.mentionNotice}
                </div>
              )}
              <div
                id={listId}
                role='listbox'
                data-testid={props.canvasElements ? 'agent-mention-menu' : undefined}
                aria-label={mentionLabel}
              >
                {candidates.length ? (
                  visibleCandidates.map((candidate, index) => (
                    <Fragment key={`${candidate.reference.edgeId}-${candidate.frame ?? 'whole'}`}>
                      {props.canvasElements && candidate.kind !== candidates[index - 1]?.kind && (
                        <div className='prompt-reference-group' role='presentation'>
                          {t(promptNodeKindMessages[candidate.kind])} (
                          {candidates.filter(item => item.kind === candidate.kind).length})
                        </div>
                      )}
                      <button
                        id={`${listId}-${index}`}
                        type='button'
                        role='option'
                        aria-selected={index === selectedIndex}
                        tabIndex={-1}
                        onMouseMove={() => setActiveIndex(index)}
                        onPointerOver={event => {
                          if (event.pointerType !== 'mouse' || !(event.target instanceof HTMLImageElement)) return;
                          const image = event.target;
                          const asset = props.project.assets[candidate.reference.assetId ?? ''];
                          const video = !candidate.frame && asset?.kind === 'video';
                          setImagePreview({
                            media: {
                              kind: video ? 'video' : 'image',
                              url: video ? resolveMediaUrl(asset.url) : image.currentSrc || image.src,
                              title: candidate.label,
                            },
                            ...referencePreviewPosition(image.getBoundingClientRect(), {
                              width: window.innerWidth,
                              height: window.innerHeight,
                            }),
                          });
                        }}
                        onPointerOut={event => {
                          if (event.target instanceof HTMLImageElement) setImagePreview(undefined);
                        }}
                        onPointerLeave={() => setImagePreview(undefined)}
                        onPointerDown={() => setImagePreview(undefined)}
                        onClick={event => {
                          event.stopPropagation();
                          void chooseReference(candidate);
                        }}
                      >
                        {candidate.frame ||
                        props.project.assets[candidate.reference.assetId ?? '']?.kind === 'video' ? (
                          <VideoMentionThumbnail
                            id={candidate.reference.assetId!}
                            url={props.project.assets[candidate.reference.assetId!].url}
                            frame={candidate.frame ?? 'first'}
                          />
                        ) : candidate.thumbnail ? (
                          <img src={candidate.thumbnail} alt='' draggable={false} />
                        ) : (
                          <span className='prompt-reference-option-icon' aria-hidden='true'>
                            {props.canvasElements ? (
                              <NodeKindIcon kind={candidate.kind} />
                            ) : candidate.kind === 'video' ? (
                              '▷'
                            ) : candidate.kind === 'audio' ? (
                              '♫'
                            ) : (
                              '▧'
                            )}
                          </span>
                        )}
                        <span className='prompt-reference-option-title'>
                          <span className='prompt-reference-option-name' title={candidate.sourceLabel}>
                            {candidate.sourceLabel}
                          </span>
                          {!props.canvasElements &&
                            (candidate.frame ||
                              props.project.assets[candidate.reference.assetId ?? '']?.kind === 'video') && (
                              <span className='prompt-reference-type-mark'>
                                {t(
                                  candidate.frame === 'first'
                                    ? 'reference.firstFrame'
                                    : candidate.frame === 'last'
                                      ? 'reference.lastFrame'
                                      : 'reference.fullVideo',
                                )}
                                {candidate.frame === 'first' ? (
                                  <SkipBack size={14} />
                                ) : candidate.frame === 'last' ? (
                                  <SkipForward size={14} />
                                ) : (
                                  <Play size={14} />
                                )}
                              </span>
                            )}
                        </span>
                        {!props.canvasElements && (
                          <span className='prompt-reference-option-alias'>{candidate.alias}</span>
                        )}
                      </button>
                    </Fragment>
                  ))
                ) : (
                  <div className='prompt-reference-options-empty'>
                    {props.canvasElements ? t('reference.noElements') : t('reference.noMedia')}
                  </div>
                )}
                {candidates.length > 8 && !showAllCandidates && (
                  <button
                    type='button'
                    className='prompt-reference-more'
                    onMouseDown={event => event.preventDefault()}
                    onClick={() => setShowAllCandidates(true)}
                  >
                    {t('reference.more', { count: candidates.length - 8 })}
                  </button>
                )}
              </div>
            </div>
          </Popover>,
          document.body,
        )}
    </>
  );
});
