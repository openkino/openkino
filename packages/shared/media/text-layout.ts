import { markdownPreviewEnd } from './markdown-source';
import { TEXT_FONT_SIZES, textAppearance } from './text-appearance';
import type { CanvasNode } from '../ipc/types';

/** Text documents read like an article column: fixed width, height follows content. */
export const DOCUMENT_TEXT_WIDTH = 640;
export const COLLAPSED_TEXT_HEIGHT = 112;
/** Very long documents keep an internal scroll area beyond this height. */
const MAX_DOCUMENT_HEIGHT = 4800;
/** .node-text .node-body: 19px padding + 1px border on each side. */
const BODY_INSET = 40;
/** Thin scrollbar gutter reserved by .text-content. */
const GUTTER = 12;
/** The card shows a bounded Markdown excerpt (src/TextMarkdown.tsx compact). */
const EXCERPT_CHARS = 12_000,
  EXCERPT_LINES = 80;

/** Bounded automatic height; long notes retain an internal scroll area. */
export function noteHeight(text: string, width = 240) {
  const columns = Math.max(4, (width - 40) / 15);
  const lines = text
    .split('\n')
    .reduce(
      (sum, line) =>
        sum + Math.max(1, Math.ceil([...line].reduce((n, c) => n + (c.charCodeAt(0) > 255 ? 1 : 0.58), 0) / columns)),
      0,
    );
  return Math.min(640, Math.max(220, Math.ceil(lines * 25 + 48)));
}

function textUnits(line: string) {
  let units = 0;
  for (const char of line) units += char.charCodeAt(0) > 255 ? 1 : 0.58;
  return units;
}

function wrapped(line: string, fontSize: number, width: number) {
  return Math.max(1, Math.ceil((textUnits(line) * fontSize) / Math.max(fontSize * 4, width)));
}

function markdownHeight(source: string, fs: number, width: number) {
  const lines = source.split('\n');
  let height = 0,
    fence = false,
    gap = 0;
  // Adjacent block margins collapse to the larger one.
  const block = (top: number, body: number, bottom: number) => {
    height += (height ? Math.max(gap, top) : 0) + body;
    gap = bottom;
  };
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index],
      trimmed = line.trim();
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
      if (fence) {
        fence = false;
        continue;
      }
      fence = true;
      let count = 0;
      while (index + 1 < lines.length && !/^\s*(```|~~~)/.test(lines[index + 1])) {
        index++;
        count++;
      }
      block(0, Math.max(1, count) * fs * 0.9 * 1.65 + 24, fs);
      continue;
    }
    if (!trimmed) continue;
    const heading = /^(#{1,6})\s/.exec(trimmed);
    if (heading) {
      const size = fs * ([1.65, 1.4, 1.2][heading[1].length - 1] ?? 1);
      block(size * 1.3, wrapped(trimmed.slice(heading[0].length), size, width) * size * 1.4, size * 0.6);
      continue;
    }
    if (/^([-*_])(\s*\1){2,}$/.test(trimmed)) {
      block(fs * 1.5, 1, fs * 1.5);
      continue;
    }
    if (trimmed.startsWith('|')) {
      let rows = 0;
      while (index < lines.length && lines[index].trim().startsWith('|')) {
        if (!/^\|?[\s:|-]+\|?$/.test(lines[index].trim())) {
          const cells = lines[index].split('|').filter(Boolean);
          const cellWidth = width / Math.max(1, cells.length) - 18;
          rows += Math.max(...cells.map(cell => wrapped(cell.trim(), fs * 0.95, cellWidth))) * fs * 0.95 * 1.55 + 11;
        }
        index++;
      }
      index--;
      block(fs * 0.6, rows, fs * 1.2);
      continue;
    }
    const list = /^\s*([-*+]|\d+[.)])\s/.exec(line);
    if (list) {
      let body = 0;
      while (index < lines.length && /^\s*([-*+]|\d+[.)])\s/.test(lines[index])) {
        body += wrapped(lines[index].trim(), fs, width - fs * 1.7) * fs * 1.7;
        index++;
      }
      index--;
      block(fs * 0.6, body, fs);
      continue;
    }
    let body = 0;
    while (
      index < lines.length &&
      lines[index].trim() &&
      !/^\s*(#{1,6}\s|\||```|~~~|([-*+]|\d+[.)])\s)/.test(lines[index])
    ) {
      const quote = lines[index].trim().startsWith('>');
      body += wrapped(lines[index].replace(/^\s*(>\s?)+/, ''), fs, width - (quote ? fs : 0)) * fs * 1.7;
      index++;
    }
    index--;
    block(fs, body, fs);
  }
  return height;
}

/** Canonical card height for a text node; the command reducer is its only writer. */
export function textNodeHeight(
  node: Pick<CanvasNode, 'text' | 'width' | 'textStyle' | 'textFormat' | 'textAppearance' | 'collapsed'>,
) {
  const text = node.text ?? '';
  if (node.textStyle === 'sticky') return noteHeight(text, node.width);
  if (node.collapsed) return COLLAPSED_TEXT_HEIGHT;
  const fs = TEXT_FONT_SIZES[textAppearance(node).fontSize],
    width = node.width - BODY_INSET - GUTTER;
  let content: number;
  if (node.textFormat === 'markdown' && text) {
    const end = markdownPreviewEnd(text, 0, EXCERPT_CHARS, EXCERPT_LINES);
    content = markdownHeight(text.slice(0, end), fs, width) + (end < text.length ? fs * 2.7 : 0);
  } else {
    content = (text || '双击编辑文本').split('\n').reduce((sum, line) => sum + wrapped(line, fs, width), 0) * fs * 1.7;
  }
  // One spare line so estimation error rarely shows a scrollbar.
  return Math.round(Math.min(MAX_DOCUMENT_HEIGHT, Math.max(COLLAPSED_TEXT_HEIGHT, content + BODY_INSET + fs * 1.7)));
}
