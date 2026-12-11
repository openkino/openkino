/**
 * OpenKino native next-step actions: a reply ending with a fenced ```openkino-actions JSON string array
 * renders one-click action buttons under the reply; clicking sends the label as the user's next message.
 */

const ACTIONS_AT_END = /(^|\n)(`{3,}|~{3,})openkino-actions[ \t]*\r?\n([\s\S]*?)\r?\n\2[ \t]*\s*$/i;
const OPEN_ACTIONS_AT_END = /(^|\n)(`{3,}|~{3,})openkino-actions\b[^\n]*(?:\r?\n[\s\S]*)?$/i;

function parseActionOptions(jsonSource: string): string[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonSource.trim());
  } catch {
    return [];
  }
  const list = Array.isArray(parsed)
    ? parsed
    : parsed && typeof parsed === "object" && Array.isArray((parsed as { options?: unknown }).options)
      ? (parsed as { options: unknown[] }).options
      : [];
  return list
    .filter((entry): entry is string => typeof entry === "string")
    .map((entry) => entry.trim())
    .filter(Boolean);
}

export function splitReplyChoices(text: string): { body: string; options: string[] } {
  const match = ACTIONS_AT_END.exec(text);
  if (!match) {
    // While a reply streams, hide an unfinished trailing openkino-actions fence until it closes.
    const open = OPEN_ACTIONS_AT_END.exec(text);
    if (open) {
      const cut = open.index + (open[1]?.length ?? 0);
      return { body: text.slice(0, cut).trimEnd(), options: [] };
    }
    return { body: text, options: [] };
  }
  const options = parseActionOptions(match[3]!);
  if (!options.length) return { body: text, options: [] };
  const cut = match.index + (match[1]?.length ?? 0);
  return { body: text.slice(0, cut).trimEnd(), options };
}
