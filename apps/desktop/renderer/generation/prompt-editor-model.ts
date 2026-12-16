import {
  normalizePromptDocument,
  type PromptDocument,
  type PromptPart,
} from '../../../../packages/shared/media/prompt-document';
import type { DesktopLocale } from '../../../../packages/shared/ipc/desktop-language';
import { desktopMessage, type DesktopMessage } from '../../../../packages/shared/i18n/desktop-i18n';
import type { GenerationReference, NodeKind, Project } from '../../../../packages/shared/ipc/types';
import { promptMediaSlots, promptOrdinals } from '../../../../packages/shared/media/prompt-ordinals';

export type PromptSelection = { anchor: number; focus: number };
export type PromptMentionQuery = { start: number; end: number; query: string };
export type PromptReferenceCandidate = {
  reference: GenerationReference;
  label: string;
  alias: string;
  kind: NodeKind;
  thumbnail?: string;
  shortId?: string;
};

export const promptNodeKindMessages: Record<NodeKind, DesktopMessage['id']> = {
  image: 'desktop.image',
  video: 'desktop.video',
  audio: 'desktop.audio',
  text: 'desktop.text',
  html: 'reference.kind.html',
  playlist: 'reference.kind.playlist',
  group: 'reference.kind.group',
  stack: 'reference.kind.stack',
};

/** Count authored, user-perceived characters, including whitespace and literal
 * reference tokens. Thumbnail decorations and provider context are excluded. */
/** A standalone "@" left in prompt text means a reference pick never landed. */
export function hasDanglingPromptMention(document: PromptDocument): boolean {
  return document.parts.some(part => part.type === 'text' && /(?:^|\s)[@＠](?=\s|$)/u.test(part.text));
}

export function countPromptCharacters(text: string): number {
  let count = 0;
  for (const _ of new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)) count++;
  return count;
}

/** Positional notation stays authored text. Decoration never creates a bound
 * reference atom or rewrites the provider prompt. Count only connected inputs. */
export function promptOrdinalRuns(
  text: string,
  project: Project,
  references: readonly GenerationReference[],
  context?: { model?: string; prompt: string },
  locale?: DesktopLocale,
): { text: string; token?: string; candidate?: PromptReferenceCandidate }[] {
  const candidates = promptReferenceCandidates(project, references, '', false, locale);
  const slots = promptMediaSlots(references, project.assets, context?.model, context?.prompt ?? text);
  const runs: { text: string; token?: string; candidate?: PromptReferenceCandidate }[] = [];
  let offset = 0;
  for (const match of promptOrdinals(text)) {
    const start = match.index;
    if (start > offset) runs.push({ text: text.slice(offset, start) });
    const slot = slots[match.kind][match.ordinal - 1];
    const candidate = slot && candidates.find(item => item.reference === slot);
    runs.push({ text: match.token, token: match.token, candidate });
    offset = start + match.token.length;
  }
  if (offset < text.length) runs.push({ text: text.slice(offset) });
  return runs;
}

/** Anchor the menu's lower border, so short lists remain adjacent to the editor. */
export function promptCanvasMentionPlacement(
  editor: { top: number; left: number; width: number },
  viewport: { width: number; height: number },
) {
  const width = Math.max(0, Math.min(280, editor.width, viewport.width - 16));
  const lowerEdge = Math.min(viewport.height - 8, Math.max(56, editor.top - 8));
  return {
    left: Math.max(8, Math.min(editor.left, viewport.width - width - 8)),
    bottom: viewport.height - lowerEdge,
    width,
    maxHeight: Math.max(0, Math.min(360, lowerEdge - 8)),
  };
}

/** Search only the text run before the caret; reference chips remain atoms. */
export function promptMentionQuery(
  document: PromptDocument,
  selection: PromptSelection,
  canvasElements = false,
): PromptMentionQuery | undefined {
  const safe = clampPromptSelection(document, selection);
  if (safe.anchor !== safe.focus) return;
  let offset = 0;
  for (const part of document.parts) {
    const length = part.type === 'text' ? part.text.length : 1;
    if (part.type === 'text' && safe.focus >= offset && safe.focus <= offset + length) {
      const before = part.text.slice(0, safe.focus - offset);
      // Accept both ASCII "@" and full-width "＠" produced by Chinese IMEs.
      const start = Math.max(before.lastIndexOf('@'), before.lastIndexOf('＠'));
      if (start < 0) return;
      // Agent messages often contain email addresses; typing one must not turn
      // its domain into a selected node. Chinese inline mentions remain valid.
      if (canvasElements && start > 0 && /[A-Za-z0-9_.%+-]/.test(before[start - 1])) return;
      const query = before.slice(start + 1);
      if (/\s/.test(query) || query.length > 200) return;
      return { start: offset + start, end: safe.focus, query };
    }
    offset += length;
  }
  return undefined;
}

/** The shortest tail, from 8 characters up, that no other id shares. */
function uniqueSuffixLengths(ids: readonly string[]) {
  const lengths = new Map<string, number>();
  let pending = ids;
  for (let length = 8; pending.length; length++) {
    const tails = new Map<string, number>();
    for (const id of ids) tails.set(id.slice(-length), (tails.get(id.slice(-length)) ?? 0) + 1);
    pending = pending.filter(id => {
      if (length < id.length && tails.get(id.slice(-length))! > 1) return true;
      lengths.set(id, Math.min(length, id.length));
      return false;
    });
  }
  return lengths;
}

export function promptReferenceCandidates(
  project: Project,
  references: readonly GenerationReference[],
  query: string,
  canvasElements = false,
  locale: DesktopLocale = 'zh-CN',
): PromptReferenceCandidate[] {
  const t = (id: DesktopMessage['id'], values?: Record<string, unknown>) => desktopMessage(locale, id, values);
  const counts = { image: 0, video: 0, audio: 0, text: 0 };
  const needle = query.toLocaleLowerCase();
  // Indexed once: the Agent menu lists every canvas node, so per-reference scans are quadratic.
  const nodes = new Map(project.nodes.map(node => [node.id, node]));
  const shortIds = canvasElements ? uniqueSuffixLengths(project.nodes.map(node => node.id)) : undefined;
  return references.flatMap<PromptReferenceCandidate>(reference => {
    const source = nodes.get(reference.sourceNodeId);
    if (!source) return [];
    const asset = reference.assetId ? project.assets[reference.assetId] : undefined;
    const thumbnail =
      asset?.kind === 'image' && asset.url === `studio-media://asset/${encodeURIComponent(asset.id)}`
        ? resolveMediaUrl(asset.url)
        : undefined;
    if (canvasElements) {
      // Agent tokens have a bounded, single-line label; identity remains the node ID.
      const label =
        source.title
          .replace(/[\x00-\x1f\x7f]/g, ' ')
          .trim()
          .slice(0, 200)
          .replace(/[\uD800-\uDFFF]/gu, '\uFFFD') || t(promptNodeKindMessages[source.kind]);
      if (needle && !label.toLocaleLowerCase().includes(needle) && !source.id.toLocaleLowerCase().includes(needle))
        return [];
      return [
        {
          reference,
          label,
          alias: t(promptNodeKindMessages[source.kind]),
          kind: source.kind,
          thumbnail,
          shortId: source.id.slice(-shortIds!.get(source.id)!),
        },
      ];
    }
    const kind =
      typeof reference.text === 'string'
        ? reference.text.trim()
          ? 'text'
          : undefined
        : asset?.kind === 'image' || asset?.kind === 'video' || asset?.kind === 'audio'
          ? asset.kind
          : undefined;
    if (!kind) return [];
    const ordinal = ++counts[kind];
    const alias = t(`reference.alias.${kind}`, { ordinal });
    const member = reference.sourceMemberId
      ? project.nodes.find(node => node.id === reference.sourceMemberId && node.stackId === source.id)
      : undefined;
    const label =
      reference.sourceOutputIndex !== undefined
        ? t('reference.output', {
            title: source.title.trim() || t('desktop.image'),
            index: reference.sourceOutputIndex + 1,
          })
        : member
          ? `${source.title.trim() || t('reference.kind.stack')} · ${member.title.trim() || asset?.name.trim() || alias}`
          : source.title.trim() || asset?.name.trim() || alias;
    if (
      needle &&
      (/^\d+$/.test(needle)
        ? String(ordinal) !== needle
        : !label.toLocaleLowerCase().includes(needle) && !alias.toLocaleLowerCase().replace(/\s/g, '').includes(needle))
    )
      return [];
    return [
      {
        reference,
        label,
        alias,
        kind,
        thumbnail,
      },
    ];
  });
}

export const promptLength = (document: PromptDocument) =>
  document.parts.reduce((length, part) => length + (part.type === 'text' ? part.text.length : 1), 0);
export const clampPromptSelection = (document: PromptDocument, selection: PromptSelection): PromptSelection => {
  const length = promptLength(document);
  return {
    anchor: Math.max(0, Math.min(length, selection.anchor)),
    focus: Math.max(0, Math.min(length, selection.focus)),
  };
};

function slice(document: PromptDocument, start: number, end: number): PromptPart[] {
  let offset = 0;
  return document.parts.flatMap<PromptPart>(part => {
    const size = part.type === 'text' ? part.text.length : 1;
    const from = Math.max(0, start - offset),
      to = Math.min(size, end - offset);
    offset += size;
    if (from >= to) return [];
    return part.type === 'text' ? [{ type: 'text' as const, text: part.text.slice(from, to) }] : [part];
  });
}

export function replacePromptSelection(document: PromptDocument, selection: PromptSelection, parts: PromptPart[]) {
  const safe = clampPromptSelection(document, selection);
  const start = Math.min(safe.anchor, safe.focus),
    end = Math.max(safe.anchor, safe.focus);
  const next = normalizePromptDocument({
    version: 1,
    parts: [...slice(document, 0, start), ...parts, ...slice(document, end, promptLength(document))],
  });
  const caret = start + promptLength({ version: 1, parts });
  return { document: next, selection: { anchor: caret, focus: caret } };
}
/** Mentions are one atom; text deletion uses graphemes, not half a surrogate/ZWJ sequence. */
export function promptDeletionSelection(
  document: PromptDocument,
  selection: PromptSelection,
  backward: boolean,
): PromptSelection {
  const safe = clampPromptSelection(document, selection);
  if (safe.anchor !== safe.focus) return safe;
  const stops = [0];
  let offset = 0;
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  for (const part of document.parts) {
    if (part.type === 'text') {
      for (const item of segmenter.segment(part.text)) stops.push(offset + item.index + item.segment.length);
      offset += part.text.length;
    } else stops.push(++offset);
  }
  return backward
    ? {
        anchor: [...stops].reverse().find(stop => stop < safe.focus) ?? 0,
        focus: safe.focus,
      }
    : {
        anchor: safe.anchor,
        focus: stops.find(stop => stop > safe.focus) ?? offset,
      };
}

export function promptSelectionText(document: PromptDocument, selection: PromptSelection): string {
  return promptSelectionDocument(document, selection)
    .parts.map(part => (part.type === 'text' ? part.text : `@${part.label}`))
    .join('');
}

/** Clipboard serializers receive only the selected atoms, never the full draft. */
export function promptSelectionDocument(document: PromptDocument, selection: PromptSelection): PromptDocument {
  const safe = clampPromptSelection(document, selection);
  return normalizePromptDocument({
    version: 1,
    parts: slice(document, Math.min(safe.anchor, safe.focus), Math.max(safe.anchor, safe.focus)),
  });
}
import { resolveMediaUrl } from '../../../../packages/shared/media/media-url';
