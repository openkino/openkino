import type { CanvasNode, GenerationTask, Project, PromptSnapshot } from "../ipc/types";
import { normalizePromptDocument, remapPromptDocument } from "./prompt-document";

export type PromptGenerationState = "clean" | "pending" | "modified-running" | "running" | "unknown";
export type PromptSources = Map<string, PromptSnapshot | null> & { localEditAssetIds?: ReadonlySet<string> };

/** Same result ownership and newest-active-task rule for UI and public reads. */
export function indexActivePromptTasks(tasks: readonly GenerationTask[]): Map<string, GenerationTask> {
  const active = new Map<string, GenerationTask>();
  for (const task of tasks) {
    if (!["queued", "running"].includes(task.status)) continue;
    for (const id of new Set([task.resultNodeId ?? task.nodeId, ...(task.resultNodeIds ?? [])])) {
      if (id && (!active.has(id) || active.get(id)!.createdAt < task.createdAt)) active.set(id, task);
    }
  }
  return active;
}

/** Persisted document only; renderer-local unsaved drafts are not available here.
 * No prompt strings, filesystem paths or invented generation receipts returned. */
export function readPromptGenerationStatus(
  node: CanvasNode,
  sources: PromptSources,
  active?: GenerationTask,
  displayedAssetId = node.assetId,
) {
  const applicable = ["image", "video"].includes(node.kind);
  const source = nodePromptSource(node, sources, displayedAssetId);
  const localEdit = Boolean(displayedAssetId && sources.localEditAssetIds?.has(displayedAssetId));
  return {
    state: promptGenerationState(node, sources, undefined, active, displayedAssetId),
    scope: "persisted" as const,
    includesUnsavedDraft: false,
    applicable: Boolean(applicable),
    displayedAssetId: displayedAssetId ?? null,
    activeTaskId: applicable ? (active?.id ?? null) : null,
    generationEvidence: source === null ? ("conflicting" as const) : source ? ("known" as const) : ("unknown" as const),
    localEdit,
    hasLocalPromptBaseline: localEdit && node.promptEditOrigin?.assetId === displayedAssetId,
  };
}

/** Authored meaning only: do not reuse the payment/approval fingerprint. */
export function promptComparisonKey(value: {
  prompt?: string | null;
  promptDocument?: PromptSnapshot["promptDocument"] | null;
}): string {
  const lf = (s: string) => s.replace(/\r\n/g, "\n");
  const parts = value.promptDocument ? normalizePromptDocument(value.promptDocument).parts : [];
  if (!parts.some(part => part.type !== "text")) return JSON.stringify([lf(value.prompt ?? "")]);
  return JSON.stringify(
    parts.map(part =>
      part.type === "text"
        ? ["text", lf(part.text)]
        : part.type === "reference"
          ? ["reference", part.edgeId, part.sourceNodeId, lf(part.label)]
          : ["unresolved-reference", lf(part.label)],
    ),
  );
}

export function promptSnapshot(node: {
  prompt?: string;
  promptDocument?: PromptSnapshot["promptDocument"];
}): PromptSnapshot {
  return {
    prompt: node.prompt ?? "",
    ...(node.promptDocument ? { promptDocument: structuredClone(node.promptDocument) } : {}),
  };
}

/** Index once per project update, including legacy results whose task belongs to
 * a different node after copying/restoring. Conflicting receipts stay unknown. */
export function indexPromptSources(
  project: Pick<Project, "assets" | "tasks"> & Partial<Pick<Project, "nodes" | "edges">>,
): PromptSources {
  const sources: PromptSources = new Map();
  // Local edit ancestry is evidence of an edit, never an invented generation
  // prompt. Keep it separate so conflicting/unknown generation receipts survive.
  sources.localEditAssetIds = new Set(
    Object.values(project.assets)
      .filter(asset => asset.source === "edit" && asset.sourceAssetId && project.assets[asset.sourceAssetId])
      .map(asset => asset.id),
  );
  const nodes = new Map(project.nodes?.map(node => [node.id, node]));
  const edgesByTarget = new Map<string, NonNullable<typeof project.edges>>();
  for (const edge of project.edges ?? []) {
    const edges = edgesByTarget.get(edge.target) ?? [];
    edges.push(edge);
    edgesByTarget.set(edge.target, edges);
  }
  const add = (id: string, value: PromptSnapshot) => {
    const previous = sources.get(id);
    if (previous === null) return;
    sources.set(id, previous && promptComparisonKey(previous) !== promptComparisonKey(value) ? null : value);
  };
  for (const asset of Object.values(project.assets)) {
    if (asset.generationPrompt) add(asset.id, asset.generationPrompt);
  }
  for (const task of project.tasks) {
    if (task.status !== "succeeded" || !["image", "video"].includes(task.kind)) continue;
    for (const id of task.resultAssetIds) if (project.assets[id]) add(id, task);
    // Legacy result nodes were given new input edge IDs. Project the frozen
    // input only where a result receipt proves this node belongs to the task.
    if (task.promptDocument && task.inputReferences && project.nodes && project.edges) {
      for (const nodeId of [task.resultNodeId, ...(task.resultNodeIds ?? [])]) {
        if (!nodeId || nodeId === task.nodeId) continue;
        const node = nodes.get(nodeId);
        if (!node?.assetId || !task.resultAssetIds.includes(node.assetId)) continue;
        const edgeMap = new Map<string, string>(),
          nodeMap = new Map<string, string>();
        for (const ref of task.inputReferences) {
          const edges = (edgesByTarget.get(nodeId) ?? []).filter(
            edge =>
              edge.source === ref.sourceNodeId &&
              edge.role === ref.role &&
              edge.sourceMemberId === ref.sourceMemberId &&
              edge.sourceOutputIndex === ref.sourceOutputIndex,
          );
          if (edges.length === 1) {
            edgeMap.set(ref.edgeId, edges[0].id);
            nodeMap.set(ref.sourceNodeId, ref.sourceNodeId);
          }
        }
        if (task.promptDocument.parts.every(part => part.type !== "reference" || edgeMap.has(part.edgeId)))
          add(`${node.assetId}\0${nodeId}`, {
            prompt: task.prompt,
            promptDocument: remapPromptDocument(task.promptDocument, nodeMap, edgeMap),
          });
      }
    }
  }
  return sources;
}

export function nodePromptSource(
  node: CanvasNode,
  sources: PromptSources,
  assetId = node.assetId,
): PromptSnapshot | null | undefined {
  if (!assetId) return undefined;
  // Conflicting asset receipts override all node-local projections.
  if (sources.get(assetId) === null) return null;
  if (node.promptResultOrigin?.assetId === assetId) return node.promptResultOrigin;
  const key = `${assetId}\0${node.id}`;
  return sources.has(key) ? sources.get(key) : sources.get(assetId);
}

export function promptGenerationState(
  node: CanvasNode,
  sources: PromptSources,
  draft: PromptSnapshot = promptSnapshot(node),
  active?: GenerationTask,
  displayedAssetId = node.assetId,
  editOrigin = node.promptEditOrigin,
): PromptGenerationState {
  // Edit outputs come from a known edit node render, not a prompt receipt.
  if (!["image", "video"].includes(node.kind) || node.editOutput) return "clean";
  const source = nodePromptSource(node, sources, displayedAssetId);
  // Upload origin describes how the node was created, not all future media.
  if (node.mediaOrigin === "upload" && source === undefined && !active) return "clean";
  const current = promptComparisonKey(draft);
  if (active && ["queued", "running"].includes(active.status))
    return current === promptComparisonKey(active) ? "running" : "modified-running";
  if (!displayedAssetId) return draft.prompt.trim() ? "pending" : "clean";
  if (source === undefined && sources.localEditAssetIds?.has(displayedAssetId)) {
    // A local edit may inherit a nonempty prompt as an editable starting point.
    // Its creation baseline is not a receipt claiming AI generated this image.
    const baseline = editOrigin?.assetId === displayedAssetId ? editOrigin : { prompt: "" };
    return current === promptComparisonKey(baseline) ? "clean" : "pending";
  }
  if (source) return current === promptComparisonKey(source) ? "clean" : "pending";
  if (editOrigin?.assetId === displayedAssetId && current !== promptComparisonKey(editOrigin)) return "pending";
  return "unknown";
}

/** Shared create command only: record authored state when attaching a saved
 * local edit. Never infer this baseline from an already persisted legacy node. */
export function retainLocalEditPromptOrigin(project: Project, node: CanvasNode): void {
  if (!["image", "video"].includes(node.kind) || !node.assetId || node.promptEditOrigin) return;
  const asset = project.assets[node.assetId];
  if (asset?.source !== "edit" || !asset.sourceAssetId || !project.assets[asset.sourceAssetId]) return;
  node.promptEditOrigin = { assetId: node.assetId, ...promptSnapshot(node) };
}

/** Called only inside validated project commands. Never invent a generation
 * baseline from an already edited legacy node on initial project load. */
export function retainPromptEditOrigin(project: Project, before: CanvasNode, after: CanvasNode): void {
  if (
    !["image", "video"].includes(before.kind) ||
    before.mediaOrigin === "upload" ||
    !before.assetId ||
    promptComparisonKey(before) === promptComparisonKey(after)
  )
    return;
  if (before.promptEditOrigin?.assetId === before.assetId) return;
  if (nodePromptSource(before, indexPromptSources(project))) return;
  after.promptEditOrigin = { assetId: before.assetId, ...promptSnapshot(before) };
}
