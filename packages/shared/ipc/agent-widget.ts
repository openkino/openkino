/**
 * Reply forms, in the tag syntax OpenKino's widget-forms Skill teaches: the agent writes `<widget>…</widget>` (and `<choices/>`) in its
 * reply text; the panel renders the fields and the user's submit becomes their next message. Fields: form-single,
 * form-multi, form-text, form-number, form-textarea, form-files and the block form-visual with visual-option cards.
 * Cards name canvas nodes (`node-id`) or project assets (`asset-id`).
 */

export interface WidgetOption { value: string; label: string; }
export interface WidgetVisualOption { value: string; name: string; media?: string; nodeId?: string; assetId?: string; }
interface FieldBase { id: string; label: string; required: boolean; }
export type WidgetField =
  | FieldBase & { kind: "single" | "multi"; options: WidgetOption[]; allowOther: boolean; defaultValue?: string; otherLabel?: string; otherPlaceholder?: string }
  | FieldBase & { kind: "text"; placeholder: string; defaultValue: string; url: boolean }
  | FieldBase & { kind: "textarea"; placeholder: string; defaultValue: string; rows: number }
  | FieldBase & { kind: "number"; min?: number; max?: number; step: number; defaultValue?: number; unit: string }
  | FieldBase & { kind: "files"; accept: string; multiple: boolean }
  | FieldBase & { kind: "visual"; options: WidgetVisualOption[]; multiple: boolean; readonly: boolean };
export interface ReplyWidget { title?: string; submitLabel?: string; fields: WidgetField[]; }
export type ReplySegment = { type: "text"; text: string } | { type: "widget"; widget: ReplyWidget; raw: string };

// A tag's attributes, with quoted values taken whole so a ">" inside one does not end the tag.
export const ATTRS = String.raw`((?:[^>"']|"[^"]*"|'[^']*')*?)`;

const ENTITIES: Record<string, string> = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", "#39": "'" };
const decode = (value: string) => value.replace(/&(amp|quot|apos|lt|gt|#39);/g, (_, name: string) => ENTITIES[name]!);

export function parseAttributes(source: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const match of source.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[match[1]!.toLowerCase()] = decode(match[2] ?? match[3] ?? "");
  return attrs;
}

const parseBool = (value: string | undefined, fallback: boolean) => (value === undefined ? fallback : value === "" || value === "true");
const parseNumber = (value: string | undefined) => (value === undefined || value.trim() === "" || !Number.isFinite(Number(value)) ? undefined : Number(value));

/** Options are a JSON string array or a comma list; "value|Label" separates the answer from what is shown. */
export function parseOptionList(raw: string | undefined): string[] {
  const value = raw?.trim() ?? "";
  if (!value) return [];
  if (value.startsWith("[")) {
    try {
      const parsed: unknown = JSON.parse(value);
      return Array.isArray(parsed) ? parsed.filter((option): option is string => typeof option === "string").map(option => option.trim()).filter(Boolean) : [];
    } catch { return []; }
  }
  return value.split(",").map(option => option.trim()).filter(Boolean);
}
const toOption = (entry: string): WidgetOption => {
  const bar = entry.indexOf("|");
  return bar < 0 ? { value: entry, label: entry } : { value: entry.slice(0, bar).trim(), label: entry.slice(bar + 1).trim() };
};

function parseField(tag: string, attrs: Record<string, string>, body: string): WidgetField | undefined {
  const base = { id: attrs.id || tag, label: attrs.label ?? attrs.question ?? "", required: parseBool(attrs.required, false) };
  switch (tag) {
    case "form-single":
    case "form-multi":
      return { ...base, kind: tag === "form-single" ? "single" : "multi", options: parseOptionList(attrs.options).map(toOption), allowOther: parseBool(attrs.allow_other, true), defaultValue: attrs.default, otherLabel: attrs.other_label, otherPlaceholder: attrs.other_placeholder };
    case "form-text":
      return { ...base, kind: "text", placeholder: attrs.placeholder ?? (attrs.type === "url" ? "https://" : ""), defaultValue: attrs.default ?? "", url: attrs.type === "url" };
    case "form-textarea": {
      const defaultValue = attrs.default ?? attrs["default-value"] ?? "";
      const prefilled = defaultValue ? Math.min(12, Math.max(3, defaultValue.split(/\r\n?|\n/).length)) : 3;
      return { ...base, kind: "textarea", placeholder: attrs.placeholder ?? "", defaultValue, rows: parseNumber(attrs.rows) ?? prefilled };
    }
    case "form-number":
      return { ...base, kind: "number", min: parseNumber(attrs.min), max: parseNumber(attrs.max), step: parseNumber(attrs.step) ?? 1, defaultValue: parseNumber(attrs.default), unit: attrs.unit ?? "" };
    case "form-files":
      return { ...base, kind: "files", accept: attrs.accept ?? "", multiple: parseBool(attrs.multiple, false) };
    case "form-visual": {
      const options = [...body.matchAll(new RegExp(String.raw`<visual-option\b${ATTRS}\/?>`, "gi"))].map(match => {
        const option = parseAttributes(match[1]!);
        const nodeId = option["node-id"], assetId = option["asset-id"];
        return { value: option.value || nodeId || assetId || option.name || "", name: option.name ?? "", media: option.media, nodeId, assetId };
      }).filter(option => option.value);
      return { ...base, kind: "visual", options, multiple: parseBool(attrs.multiple, false), readonly: parseBool(attrs.readonly, false) };
    }
    default:
      return undefined;
  }
}

export function parseWidget(attributes: string, inner: string): ReplyWidget {
  const attrs = parseAttributes(attributes);
  const fields: WidgetField[] = [];
  for (const match of inner.matchAll(new RegExp(String.raw`<(form-visual)\b${ATTRS}>([\s\S]*?)<\/form-visual>|<(form-[a-z]+)\b${ATTRS}\/?>`, "gi"))) {
    const field = match[1] ? parseField("form-visual", parseAttributes(match[2]!), match[3]!) : parseField(match[4]!.toLowerCase(), parseAttributes(match[5]!), "");
    if (field) fields.push(field);
  }
  return { title: attrs.title, submitLabel: attrs.submit_label, fields };
}

const WIDGET = new RegExp(String.raw`<widget\b${ATTRS}>([\s\S]*?)<\/widget>`, "gi");

/** Fenced code blocks (an unclosed one runs to the end): markup inside them is an example, not a form. */
export function fencedRanges(text: string): Array<[number, number]> {
  return [...text.matchAll(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^\1[ \t]*$|(?![\s\S]))/gm)].map(match => [match.index!, match.index! + match[0].length]);
}
export const insideFence = (ranges: Array<[number, number]>, index: number) => ranges.some(([start, end]) => index >= start && index < end);

/** Splits reply text into markdown and complete widgets. Text after the last widget keeps an unfinished one hidden. */
export function splitReplyWidgets(text: string): ReplySegment[] {
  const segments: ReplySegment[] = [];
  let last = 0;
  const fences = fencedRanges(text);
  for (const match of text.matchAll(WIDGET)) {
    if (insideFence(fences, match.index!)) continue;
    if (match.index! > last) segments.push({ type: "text", text: text.slice(last, match.index) });
    const widget = parseWidget(match[1]!, match[2]!);
    // A widget with no field the panel knows stays visible as text rather than vanishing.
    segments.push(widget.fields.length ? { type: "widget", widget, raw: match[0] } : { type: "text", text: match[0].replace(/</g, "&lt;") });
    last = match.index! + match[0].length;
  }
  // While a reply streams, a widget arrives over many chunks; until it closes nothing of it is shown.
  let rest = text.slice(last);
  const open = rest.search(/<widget\b/i);
  if (open >= 0 && !insideFence(fences, last + open)) rest = rest.slice(0, open);
  if (rest.trim()) segments.push({ type: "text", text: rest });
  return segments;
}

export type WidgetValue = string | string[] | undefined;

/** A field's answer as the user's message shows it: option labels, card names, the typed text. */
export function answerText(field: WidgetField, value: WidgetValue): string {
  if (value === undefined) return "";
  const values = Array.isArray(value) ? value : [value];
  if (field.kind === "single" || field.kind === "multi") return values.map(item => field.options.find(option => option.value === item)?.label ?? item).filter(Boolean).join(", ");
  if (field.kind === "visual") return values.map(item => { const option = field.options.find(entry => entry.value === item); return option?.name || item; }).filter(Boolean).join(", ");
  return values.join(", ").trim();
}

/** The answer message: one "标签：值" line per answered question. */
export function formatWidgetAnswers(answers: Array<{ label: string; value: string }>): string {
  return answers.filter(answer => answer.value.trim()).map(answer => {
    const label = answer.label.trim().replace(/(?:[:：]\s*)+$/u, "").trim();
    return label ? `${label}：${answer.value}` : answer.value;
  }).join("\n");
}
