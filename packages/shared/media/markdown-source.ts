export const MARKDOWN_ACTIONS = ['h1', 'h2', 'h3', 'bold', 'italic', 'bullet', 'ordered', 'rule'] as const;
export type MarkdownAction = (typeof MARKDOWN_ACTIONS)[number];

/** Bound parser work by both characters and lines. This is a view window only. */
export function markdownPreviewEnd(text: string, start: number, maxChars: number, maxLines: number): number {
  let end = Math.min(text.length, start + maxChars),
    cursor = start;
  for (let line = 0; line < maxLines; line++) {
    const newline = text.indexOf('\n', cursor);
    if (newline < 0 || newline >= end) break;
    cursor = newline + 1;
    if (line === maxLines - 1) return cursor;
  }
  if (end < text.length) {
    const newline = text.lastIndexOf('\n', end - 1);
    if (newline >= start) end = newline + 1;
    else if (text.charCodeAt(end) >= 0xdc00 && text.charCodeAt(end) <= 0xdfff) end--;
  }
  return end;
}

/** Source editing only. Native textarea selection offsets are UTF-16, like String.slice. */
export function formatMarkdownSource(text: string, start: number, end: number, action: MarkdownAction) {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start || end > text.length)
    throw Error('无效文本选区');
  if (!MARKDOWN_ACTIONS.includes(action)) throw Error('无效格式操作');
  let from = start,
    to = end,
    replacement: string;
  if (action === 'bold' || action === 'italic') {
    const marker = action === 'bold' ? '**' : '*';
    const selected = text.slice(start, end) || (action === 'bold' ? '粗体' : '斜体');
    replacement = marker + selected + marker;
    return {
      text: text.slice(0, from) + replacement + text.slice(to),
      start: from + marker.length,
      end: from + marker.length + selected.length,
    };
  }
  if (action === 'rule') {
    const before = text.slice(0, start),
      after = text.slice(end);
    replacement = `${before && !before.endsWith('\n\n') ? (before.endsWith('\n') ? '\n' : '\n\n') : ''}---\n\n`;
    return {
      text: before + replacement + after,
      start: before.length + replacement.length,
      end: before.length + replacement.length,
    };
  }
  from = start === 0 ? 0 : text.lastIndexOf('\n', start - 1) + 1;
  // A selection ending at the next line's start must not format that next line.
  const last = end > start && text[end - 1] === '\n' ? end - 1 : end;
  const newline = text.indexOf('\n', last);
  to = newline === -1 ? text.length : newline;
  replacement = text
    .slice(from, to)
    .split('\n')
    .map((line, index) => {
      if (action === 'bullet') return `- ${line.replace(/^\s*(?:[-*+] |\d+\. )/, '')}`;
      if (action === 'ordered') return `${index + 1}. ${line.replace(/^\s*(?:[-*+] |\d+\. )/, '')}`;
      return `${'#'.repeat(Number(action.slice(1)))} ${line.replace(/^#{1,6}\s+/, '')}`;
    })
    .join('\n');
  return { text: text.slice(0, from) + replacement + text.slice(to), start: from, end: from + replacement.length };
}
