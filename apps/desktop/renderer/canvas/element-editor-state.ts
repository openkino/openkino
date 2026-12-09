import { elementReferences } from "../../../../packages/shared/domain/catalog-records";
import type {
  ElementRecord,
  ElementReference,
  MediaAsset,
  Project,
} from "../../../../packages/shared/ipc/types";
import { CANVAS_TEXT_MAX_BYTES } from "../../../../packages/shared/domain/canvas-text-limit";

export const ELEMENT_EDITOR_LIMITS = {
  name: 512,
  description: 100_000,
  references: 10_000,
  title: 1_000,
  text: CANVAS_TEXT_MAX_BYTES,
} as const;
export function withElementReferences(
  element: ElementRecord,
  references: ElementReference[],
): ElementRecord {
  return {
    ...structuredClone(element),
    references: structuredClone(references),
    assetIds: [
      ...new Set(
        references.flatMap((ref) =>
          ref.kind === "media" ? [ref.assetId] : [],
        ),
      ),
    ],
  };
}
export function createElementDraft(initial: ElementRecord): ElementRecord {
  return withElementReferences(initial, elementReferences(initial));
}
export function elementDraftIsDirty(
  initial: ElementRecord,
  draft: ElementRecord,
): boolean {
  return (
    JSON.stringify(createElementDraft(initial)) !==
    JSON.stringify(createElementDraft(draft))
  );
}
export function elementCanvasCandidates(project: Project) {
  return project.nodes.filter(
    (node) =>
      node.kind === "text" ||
      (["image", "video", "audio"].includes(node.kind) &&
        node.assetId &&
        project.assets[node.assetId]?.kind === node.kind),
  );
}
function append(element: ElementRecord, additions: ElementReference[]) {
  const references = [...elementReferences(element), ...additions];
  if (references.length > ELEMENT_EDITOR_LIMITS.references)
    throw new Error("元素引用超过 10000 项上限。");
  if (new Set(references.map((ref) => ref.id)).size !== references.length)
    throw new Error("引用标识重复，请重试。");
  return withElementReferences(element, references);
}
export function appendElementMedia(
  element: ElementRecord,
  assets: MediaAsset[],
  newId: () => string,
): ElementRecord {
  if (assets.some((asset) => !["image", "video", "audio"].includes(asset.kind)))
    throw new Error("元素仅支持图片、视频、音频和文本引用。");
  const seen = new Set(element.assetIds);
  const additions: ElementReference[] = [];
  for (const asset of assets) {
    if (seen.has(asset.id)) continue;
    seen.add(asset.id);
    additions.push({ id: newId(), kind: "media", assetId: asset.id });
  }
  return append(element, additions);
}
/** Selection is only committed by the picker confirmation, never by opening the editor. */
export function appendElementCanvas(
  element: ElementRecord,
  project: Project,
  nodeIds: string[],
  newId: () => string,
): ElementRecord {
  const candidates = new Map(
    elementCanvasCandidates(project).map((node) => [node.id, node]),
  );
  if (
    new Set(nodeIds).size !== nodeIds.length ||
    nodeIds.some((id) => !candidates.has(id))
  )
    throw new Error("部分画布节点已删除或素材尚未就绪，请重新选择。");
  // Deduplicate against the canonical reference list, including legacy records.
  // Build one batch so every selected node does not clone all preceding refs.
  const seen = new Set(
    elementReferences(element).flatMap((ref) =>
      ref.kind === "media" ? [ref.assetId] : [],
    ),
  );
  const additions: ElementReference[] = [];
  for (const id of nodeIds) {
    const node = candidates.get(id)!;
    if (node.kind === "text")
      additions.push({
        id: newId(),
        kind: "text",
        title: node.title,
        text: node.text ?? "",
      });
    else if (!seen.has(node.assetId!)) {
      seen.add(node.assetId!);
      additions.push({ id: newId(), kind: "media", assetId: node.assetId! });
    }
  }
  return append(element, additions);
}
export function moveElementReference(
  element: ElementRecord,
  id: string,
  direction: -1 | 1,
): ElementRecord {
  const refs = elementReferences(element),
    index = refs.findIndex((ref) => ref.id === id),
    target = index + direction;
  if (index < 0) throw new Error("引用已不存在。");
  if (target < 0 || target >= refs.length) return createElementDraft(element);
  [refs[index], refs[target]] = [refs[target], refs[index]];
  return withElementReferences(element, refs);
}
export function removeElementReference(
  element: ElementRecord,
  id: string,
): ElementRecord {
  return withElementReferences(
    element,
    elementReferences(element).filter((ref) => ref.id !== id),
  );
}
export function editElementText(
  element: ElementRecord,
  id: string,
  patch: { title?: string; text?: string },
): ElementRecord {
  const refs = elementReferences(element),
    index = refs.findIndex((ref) => ref.id === id);
  if (index < 0 || refs[index].kind !== "text")
    throw new Error("只能编辑文本引用。");
  refs[index] = { ...refs[index], ...patch } as ElementReference;
  return withElementReferences(element, refs);
}
export function addElementText(
  element: ElementRecord,
  newId: () => string,
  title: string,
): ElementRecord {
  return append(element, [
    { id: newId(), kind: "text", title, text: "" },
  ]);
}
export class ElementSaveError extends Error {
  constructor(readonly messageId: `catalog.elementValidation.${"name" | "description" | "references" | "missingMedia" | "text"}`) {
    super(messageId);
  }
}

export function prepareElementSave(
  element: ElementRecord,
  assets: Record<string, MediaAsset>,
): ElementRecord {
  const next = createElementDraft(element);
  next.name = next.name.trim();
  if (!next.name || next.name.length > ELEMENT_EDITOR_LIMITS.name)
    throw new ElementSaveError("catalog.elementValidation.name");
  if (next.description.length > ELEMENT_EDITOR_LIMITS.description)
    throw new ElementSaveError("catalog.elementValidation.description");
  const refs = elementReferences(next);
  if (
    refs.length > ELEMENT_EDITOR_LIMITS.references ||
    new Set(refs.map((ref) => ref.id)).size !== refs.length
  )
    throw new ElementSaveError("catalog.elementValidation.references");
  for (const ref of refs) {
    if (ref.kind === "media") {
      if (
        !assets[ref.assetId] ||
        !["image", "video", "audio"].includes(assets[ref.assetId].kind)
      )
        throw new ElementSaveError("catalog.elementValidation.missingMedia");
    } else if (
      ref.title.length > ELEMENT_EDITOR_LIMITS.title ||
      ref.text.length > ELEMENT_EDITOR_LIMITS.text
    )
      throw new ElementSaveError("catalog.elementValidation.text");
  }
  return next;
}

/** Synchronous per-editor operation gate; stale results never attach to another edit. */
export class ElementEditorSession {
  private active = true;
  private valid = true;
  private operation?: symbol;
  constructor(
    readonly projectId: string,
    readonly elementId: string,
  ) {}
  observe(projectId: string, elementId: string): boolean {
    if (projectId !== this.projectId || elementId !== this.elementId)
      this.valid = false;
    return this.active && this.valid;
  }
  get pending() {
    return this.operation !== undefined;
  }
  get mounted() {
    return this.active;
  }
  begin(): symbol | undefined {
    if (!this.active || !this.valid || this.pending) return;
    return (this.operation = Symbol("element-operation"));
  }
  accepts(token: symbol): boolean {
    return this.active && this.valid && this.operation === token;
  }
  finish(token: symbol): boolean {
    const accepted = this.accepts(token);
    if (this.operation === token) this.operation = undefined;
    return accepted;
  }
  mount() {
    this.active = true;
  }
  dispose() {
    this.active = false;
    this.operation = undefined;
  }
}
