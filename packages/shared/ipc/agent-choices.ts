import { ATTRS, fencedRanges, insideFence, parseAttributes, parseOptionList } from "./agent-widget";

/**
 * Reply choices, as the agent writes them: a reply that ends with `<choices options='["A","B"]'/>` offers one
 * text-label next-step decision. The panel shows the options as buttons under the reply; a click sends the label as the
 * user's next message, and any next message dismisses them. The markup works the same for every agent (Claude Code,
 * Codex, OpenKino cloud) because it is plain reply text, unlike a provider's own question tool, whose form is gone
 * once the turn that asked it ends.
 */
const CHOICES_AT_END = new RegExp(String.raw`<choices\b${ATTRS}\/>\s*$`);

export function splitReplyChoices(text: string): { body: string; options: string[] } {
  const match = CHOICES_AT_END.exec(text);
  if (!match || insideFence(fencedRanges(text), match.index)) {
    // While a reply streams, the tag arrives a few characters at a time; an unfinished one is not shown as text.
    const open = text.lastIndexOf("<choices");
    const unfinished = open >= 0 && !text.slice(open).includes("/>") && !insideFence(fencedRanges(text), open);
    return { body: unfinished ? text.slice(0, open).trimEnd() : text, options: [] };
  }
  const options = parseOptionList(parseAttributes(match[1]!).options);
  // A tag without usable options stays visible as text rather than vanishing, so the agent's mistake shows.
  if (!options.length) return { body: text, options: [] };
  return { body: text.slice(0, match.index).trimEnd(), options };
}
