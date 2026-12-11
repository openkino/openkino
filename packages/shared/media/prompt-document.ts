import { PromptIssue } from "./prompt-issue";
import type { GenerationReference } from "../ipc/types";
import { parseByokModelId } from "../ipc/byok";
import { isLocalTextModel } from "../models/text-models";
import { localCliOf } from "./local-cli-media";
import {
  isFalVeoGrokVideo,
  falGptImageFamily,
  FAL_DEFAULT_IMAGE_MODEL,
  FAL_SEEDANCE_25_GLOBAL_REFERENCE_MODEL,
  FAL_GPT_IMAGE_EDIT_MODEL,
  FAL_SEEDANCE_25_REFERENCE_MODEL,
  FAL_SEEDANCE_REFERENCE_MODEL,
} from "../models/fal-models";

/** Flat data only. Labels are readable fallback text, never binding authority. */
export type PromptPart =
  | { type: "text"; text: string }
  | {
      type: "reference";
      id: string;
      edgeId: string;
      sourceNodeId: string;
      label: string;
    }
  | { type: "unresolved-reference"; id: string; label: string };
export interface PromptDocument {
  version: 1;
  parts: PromptPart[];
}
export type PromptMentionResolution = {
  partId: string;
  label: string;
} & (
  | { status: "resolved"; reference: GenerationReference; position: number }
  | { status: "unresolved"; issue: "promptIssue.foreignReference" | "promptIssue.changedReference" }
);

const fail = (): never => {
  throw new PromptIssue("promptIssue.documentInvalid");
};
const object = (value: unknown, fields: string[]): Record<string, unknown> => {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(value)) ||
    Object.keys(value).some((key) => !fields.includes(key))
  )
    return fail();
  return value as Record<string, unknown>;
};
const text = (value: unknown, limit: number): value is string =>
  typeof value === "string" && value.length <= limit && !value.includes("\0");
const id = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,159}$/.test(value) &&
  !["constructor", "prototype", "__proto__"].includes(value);

export function assertPromptDocument(
  value: unknown,
): asserts value is PromptDocument {
  const document = object(value, ["version", "parts"]);
  if (
    document.version !== 1 ||
    !Array.isArray(document.parts) ||
    Object.getPrototypeOf(document.parts) !== Array.prototype
  )
    fail();
  const ids = new Set<string>();
  for (const raw of document.parts as unknown[]) {
    const part = object(raw, [
      "type",
      "text",
      "id",
      "edgeId",
      "sourceNodeId",
      "label",
    ]);
    if (part.type === "text") {
      object(part, ["type", "text"]);
      if (!text(part.text, Infinity)) fail();
    } else {
      if (part.type === "reference") {
        object(part, ["type", "id", "edgeId", "sourceNodeId", "label"]);
        if (!id(part.edgeId) || !id(part.sourceNodeId)) fail();
      } else if (part.type === "unresolved-reference") {
        object(part, ["type", "id", "label"]);
      } else fail();
      if (!id(part.id) || !text(part.label, 200) || ids.has(part.id)) fail();
      ids.add(part.id as string);
    }
  }
}

/** Canonical object key order and adjacent text runs, without changing labels. */
export function normalizePromptDocument(value: PromptDocument): PromptDocument {
  assertPromptDocument(value);
  const parts: PromptPart[] = [];
  for (const part of value.parts) {
    if (part.type === "text") {
      if (!part.text) continue;
      const previous = parts.at(-1);
      if (previous?.type === "text") previous.text += part.text;
      else parts.push({ type: "text", text: part.text });
    } else if (part.type === "reference")
      parts.push({
        type: "reference",
        id: part.id,
        edgeId: part.edgeId,
        sourceNodeId: part.sourceNodeId,
        label: part.label,
      });
    else
      parts.push({
        type: "unresolved-reference",
        id: part.id,
        label: part.label,
      });
  }
  return { version: 1, parts };
}

export function promptDocumentFromText(value: string): PromptDocument {
  return normalizePromptDocument({
    version: 1,
    parts: [{ type: "text", text: value }],
  });
}

export function promptDocumentText(document: PromptDocument): string {
  assertPromptDocument(document);
  return document.parts
    .map((part) => (part.type === "text" ? part.text : part.label))
    .join("");
}

export function hasPromptReferences(document?: PromptDocument): boolean {
  if (document === undefined) return false;
  assertPromptDocument(document);
  return document.parts.some((part) => part.type !== "text");
}

/** Resolve against live ordered slots OR a task's immutable slots, never both.
 * A resolved slot may await its upstream asset during group planning. Actual
 * execution must additionally require that mentioned asset to exist. */
export function resolvePromptReferences(
  document: PromptDocument | undefined,
  references: readonly GenerationReference[],
): PromptMentionResolution[] {
  if (document === undefined) return [];
  assertPromptDocument(document);
  const slots = new Map<
    string,
    { reference: GenerationReference; position: number }
  >();
  const ambiguous = new Set<string>();
  references.forEach((reference, index) => {
    if (slots.has(reference.edgeId)) ambiguous.add(reference.edgeId);
    slots.set(reference.edgeId, { reference, position: index + 1 });
  });
  return document.parts.flatMap((part): PromptMentionResolution[] => {
    if (part.type === "text") return [];
    const base = { partId: part.id, label: part.label };
    if (part.type === "unresolved-reference")
      return [
        {
          ...base,
          status: "unresolved",
          issue: "promptIssue.foreignReference",
        },
      ];
    const slot = slots.get(part.edgeId);
    if (
      !slot ||
      ambiguous.has(part.edgeId) ||
      slot.reference.sourceNodeId !== part.sourceNodeId
    )
      return [
        {
          ...base,
          status: "unresolved",
          issue: "promptIssue.changedReference",
        },
      ];
    return [
      {
        ...base,
        status: "resolved",
        reference: { ...slot.reference },
        position: slot.position,
      },
    ];
  });
}

/** Full clone remaps both namespaces. Missing external input becomes visibly
 * unresolved; its old IDs must never bind an unrelated destination object. */
export function remapPromptDocument(
  document: PromptDocument,
  nodeIds: ReadonlyMap<string, string>,
  edgeIds: ReadonlyMap<string, string>,
): PromptDocument {
  assertPromptDocument(document);
  return normalizePromptDocument({
    version: 1,
    parts: document.parts.map((part): PromptPart => {
      if (part.type !== "reference") return { ...part };
      const sourceNodeId = nodeIds.get(part.sourceNodeId),
        edgeId = edgeIds.get(part.edgeId);
      return sourceNodeId && edgeId
        ? { ...part, sourceNodeId, edgeId }
        : { type: "unresolved-reference", id: part.id, label: part.label };
    }),
  });
}

export function promptDocumentsEqual(
  a?: PromptDocument,
  b?: PromptDocument,
): boolean {
  return (
    JSON.stringify(a === undefined ? null : normalizePromptDocument(a)) ===
    JSON.stringify(b === undefined ? null : normalizePromptDocument(b))
  );
}

/** GPT Image 2 / 2.5 have an explicit plain-prompt/ordered-image adapter. Other real
 * models must define their own binding contract before accepting rich mentions. */
export function supportsPromptProviderReferences(
  provider: "mock" | "fal" | "vertex" | "byteplus" | "local_cli" | "xai" | "byok",
  model?: string,
): boolean {
  return (
    (provider === 'fal' && (Boolean(model?.startsWith('openkino-cloud/'))||model==='kling/v4/reference-to-video' || isFalVeoGrokVideo(model ?? ""))) ||
    provider === "byok" ||
    Boolean(model && parseByokModelId(model)) ||
    provider === "mock" ||
    isLocalTextModel(model ?? "") ||
    Boolean(model && localCliOf(model)) ||
    Boolean(falGptImageFamily(model)) ||
    model === FAL_SEEDANCE_25_GLOBAL_REFERENCE_MODEL ||
    model === "byteplus/seedance-2.5/reference-to-video" ||
    model === "google/gemini-3-pro-image" ||
    model === "google/gemini-nano-banana-2.1" ||
    model === "google/gemini-4-argon" ||
    model === FAL_SEEDANCE_25_REFERENCE_MODEL ||
    model === FAL_SEEDANCE_REFERENCE_MODEL ||
    model === FAL_DEFAULT_IMAGE_MODEL ||
    model === FAL_GPT_IMAGE_EDIT_MODEL
    || model === "fal-ai/flux-2-pro"
    || model === "fal-ai/flux-2-pro/edit"
    || model === "fal-ai/flux/schnell"
  );
}

export function assertPromptProviderSupport(
  provider: "mock" | "fal" | "vertex" | "byteplus" | "local_cli" | "xai" | "byok",
  document?: PromptDocument,
  model?: string,
): void {
  if (
    hasPromptReferences(document) &&
    !supportsPromptProviderReferences(provider, model)
  )
    throw new PromptIssue("promptIssue.unsupportedRich");
}
