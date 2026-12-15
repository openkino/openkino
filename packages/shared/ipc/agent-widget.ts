/**
 * OpenKino native reply forms: fenced ```openkino-form JSON blocks inside assistant replies.
 * The Agent panel renders each structured field and turns the user's submission into their next message.
 * Field types: radio, checkbox, input, multiline, number, upload, gallery.
 */

export interface WidgetOption {
  value: string;
  label: string;
}
export interface WidgetVisualOption {
  value: string;
  name: string;
  media?: string;
  nodeId?: string;
  assetId?: string;
}
interface FieldBase {
  id: string;
  label: string;
  required: boolean;
}
export type WidgetField =
  | (FieldBase & {
      kind: "single" | "multi";
      options: WidgetOption[];
      allowOther: boolean;
      defaultValue?: string;
      otherLabel?: string;
      otherPlaceholder?: string;
    })
  | (FieldBase & { kind: "text"; placeholder: string; defaultValue: string; url: boolean })
  | (FieldBase & { kind: "textarea"; placeholder: string; defaultValue: string; rows: number })
  | (FieldBase & { kind: "number"; min?: number; max?: number; step: number; defaultValue?: number; unit: string })
  | (FieldBase & { kind: "files"; accept: string; multiple: boolean })
  | (FieldBase & { kind: "visual"; options: WidgetVisualOption[]; multiple: boolean; readonly: boolean });
export interface ReplyWidget {
  title?: string;
  submitLabel?: string;
  fields: WidgetField[];
}
export type ReplySegment = { type: "text"; text: string } | { type: "widget"; widget: ReplyWidget; raw: string };

const FORM_FENCE = /(^|\n)(`{3,}|~{3,})openkino-form[ \t]*\r?\n([\s\S]*?)\r?\n\2[ \t]*(?=\r?\n|$)/gi;
const OPEN_FORM_FENCE = /(^|\n)(`{3,}|~{3,})openkino-form\b/i;

function asString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function asFiniteNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
  return undefined;
}

function parseChoiceOptions(raw: unknown): WidgetOption[] {
  if (!Array.isArray(raw)) return [];
  const out: WidgetOption[] = [];
  for (const entry of raw) {
    if (typeof entry === "string") {
      const trimmed = entry.trim();
      if (trimmed) out.push({ value: trimmed, label: trimmed });
      continue;
    }
    if (entry && typeof entry === "object") {
      const rec = entry as Record<string, unknown>;
      const value = asString(rec.value)?.trim() ?? asString(rec.id)?.trim() ?? asString(rec.label)?.trim() ?? "";
      const label = asString(rec.label)?.trim() ?? value;
      if (value) out.push({ value, label });
    }
  }
  return out;
}

function parseGalleryItems(raw: unknown): WidgetVisualOption[] {
  if (!Array.isArray(raw)) return [];
  const out: WidgetVisualOption[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== "object") continue;
    const rec = entry as Record<string, unknown>;
    const nodeId = asString(rec.nodeId)?.trim();
    const assetId = asString(rec.assetId)?.trim();
    const name = asString(rec.label)?.trim() ?? asString(rec.name)?.trim() ?? "";
    const media = asString(rec.src)?.trim() ?? asString(rec.media)?.trim();
    const value = asString(rec.value)?.trim() || nodeId || assetId || name;
    if (value) out.push({ value, name, media, nodeId, assetId });
  }
  return out;
}

function parseField(raw: unknown): WidgetField | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const rec = raw as Record<string, unknown>;
  const type = asString(rec.type)?.trim().toLowerCase();
  if (!type) return undefined;
  const base: FieldBase = {
    id: asString(rec.id)?.trim() || type,
    label: asString(rec.label)?.trim() ?? asString(rec.question)?.trim() ?? "",
    required: rec.required === true,
  };
  switch (type) {
    case "radio":
    case "checkbox":
      return {
        ...base,
        kind: type === "radio" ? "single" : "multi",
        options: parseChoiceOptions(rec.options),
        allowOther: rec.allowCustom !== false,
        defaultValue: asString(rec.default),
        otherLabel: asString(rec.customLabel),
        otherPlaceholder: asString(rec.customPlaceholder),
      };
    case "input": {
      const isUrl = asString(rec.format)?.toLowerCase() === "url";
      return {
        ...base,
        kind: "text",
        placeholder: asString(rec.placeholder) ?? (isUrl ? "https://" : ""),
        defaultValue: asString(rec.default) ?? "",
        url: isUrl,
      };
    }
    case "multiline": {
      const defaultValue = asString(rec.default) ?? "";
      const prefilled = defaultValue ? Math.min(12, Math.max(3, defaultValue.split(/\r\n?|\n/).length)) : 3;
      return {
        ...base,
        kind: "textarea",
        placeholder: asString(rec.placeholder) ?? "",
        defaultValue,
        rows: asFiniteNumber(rec.rows) ?? prefilled,
      };
    }
    case "number":
      return {
        ...base,
        kind: "number",
        min: asFiniteNumber(rec.min),
        max: asFiniteNumber(rec.max),
        step: asFiniteNumber(rec.step) ?? 1,
        defaultValue: asFiniteNumber(rec.default),
        unit: asString(rec.unit) ?? "",
      };
    case "upload":
      return {
        ...base,
        kind: "files",
        accept: asString(rec.accept) ?? "",
        multiple: rec.multiple === true,
      };
    case "gallery":
      return {
        ...base,
        kind: "visual",
        options: parseGalleryItems(rec.items),
        multiple: rec.multiple === true,
        readonly: rec.readonly === true,
      };
    default:
      return undefined;
  }
}

export function parseOpenKinoForm(jsonSource: string): ReplyWidget | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonSource);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const rec = parsed as Record<string, unknown>;
  const rawFields = Array.isArray(rec.fields) ? rec.fields : [];
  const fields: WidgetField[] = [];
  for (const item of rawFields) {
    const field = parseField(item);
    if (field) fields.push(field);
  }
  if (!fields.length) return null;
  return {
    title: asString(rec.title)?.trim(),
    submitLabel: asString(rec.submitLabel)?.trim(),
    fields,
  };
}

export function hasReplyWidget(text: string): boolean {
  return OPEN_FORM_FENCE.test(text);
}

/** Splits reply text into markdown and complete OpenKino form blocks. An unfinished trailing block stays hidden while streaming. */
export function splitReplyWidgets(text: string): ReplySegment[] {
  const segments: ReplySegment[] = [];
  let last = 0;
  for (const match of text.matchAll(FORM_FENCE)) {
    const leadingNewline = match[1] ?? "";
    const start = match.index! + leadingNewline.length;
    const rawBlock = match[0].slice(leadingNewline.length);
    if (start > last) segments.push({ type: "text", text: text.slice(last, start) });
    const widget = parseOpenKinoForm(match[3]!);
    segments.push(widget ? { type: "widget", widget, raw: rawBlock } : { type: "text", text: rawBlock });
    last = match.index! + match[0].length;
  }
  // While a reply streams, hide an unfinished openkino-form fence until it closes.
  let rest = text.slice(last);
  const open = OPEN_FORM_FENCE.exec(rest);
  if (open) {
    const cut = open.index + (open[1]?.length ?? 0);
    rest = rest.slice(0, cut);
  }
  if (rest.trim()) segments.push({ type: "text", text: rest });
  return segments;
}

export type WidgetValue = string | string[] | undefined;

/** A field's answer as the user's message shows it: option labels, card names, the typed text. */
export function answerText(field: WidgetField, value: WidgetValue): string {
  if (value === undefined) return "";
  const values = Array.isArray(value) ? value : [value];
  if (field.kind === "single" || field.kind === "multi")
    return values
      .map(item => field.options.find(option => option.value === item)?.label ?? item)
      .filter(Boolean)
      .join(", ");
  if (field.kind === "visual")
    return values
      .map(item => {
        const option = field.options.find(entry => entry.value === item);
        return option?.name || item;
      })
      .filter(Boolean)
      .join(", ");
  return values.join(", ").trim();
}

/** The answer message: one "标签：值" line per answered question. */
export function formatWidgetAnswers(answers: Array<{ label: string; value: string }>): string {
  return answers
    .filter(answer => answer.value.trim())
    .map(answer => {
      const label = answer.label
        .trim()
        .replace(/(?:[:：]\s*)+$/u, "")
        .trim();
      return label ? `${label}：${answer.value}` : answer.value;
    })
    .join("\n");
}
