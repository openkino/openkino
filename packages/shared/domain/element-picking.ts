import type { CanvasNode, Project } from "../ipc/types";
import { effectiveMediaNode } from "../media/media-slot";
import { CANVAS_TEXT_MAX_BYTES } from "./canvas-text-limit";

export const ELEMENT_SELECTION_MAX_NODES = 10_000;

/** Only copied element content, never native paths, task state, or credentials. */
export type ElementSelectionNode =
  | Readonly<{
      nodeId: string;
      kind: "image" | "video" | "audio";
      title: string;
      assetId: string;
    }>
  | Readonly<{
      nodeId: string;
      kind: "text";
      title: string;
      text: string;
    }>;

export interface ElementSelectionSnapshot {
  readonly projectId: string;
  /** Explicit click order; neither groups nor dependencies are expanded. */
  readonly nodeIds: readonly string[];
  readonly nodes: readonly ElementSelectionNode[];
  /** Canonical semantic data, not a cryptographic signature or authorization. */
  readonly fingerprint: string;
}

const safeId = (value: unknown): value is string =>
  typeof value === "string" &&
  /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,159}$/.test(value) &&
  !["constructor", "prototype", "__proto__"].includes(value);
const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const boundedText = (value: unknown, limit: number): value is string =>
  typeof value === "string" && value.length <= limit;
const mediaKind = (value: unknown): value is "image" | "video" | "audio" =>
  value === "image" || value === "video" || value === "audio";
const invalidSelection = () =>
  new Error("请选择 1–10000 个不重复且有效的画布节点。");
const invalidSnapshot = () =>
  new Error("元素选择快照无效，请重新选择画布内容。");

function projectNodes(project: Project): Map<string, CanvasNode> {
  if (
    !project ||
    !safeId(project.id) ||
    !Array.isArray(project.nodes) ||
    project.nodes.length > ELEMENT_SELECTION_MAX_NODES ||
    !record(project.assets)
  )
    throw new Error("当前画布数据无效，无法选择元素引用。");
  const nodes = new Map<string, CanvasNode>();
  for (const node of project.nodes) {
    if (!record(node) || !safeId(node.id) || nodes.has(node.id))
      throw new Error("当前画布节点身份无效，无法选择元素引用。");
    nodes.set(node.id, node);
  }
  return nodes;
}

function contentOf(
  node: CanvasNode,
  project: Project,
): ElementSelectionNode | undefined {
  if(node.stackId) return;
  node=effectiveMediaNode(project,node);
  if (!boundedText(node.title, 1_000)) return;
  if (node.kind === "text") {
    const text = node.text === undefined ? "" : node.text;
    if (!boundedText(text, CANVAS_TEXT_MAX_BYTES)) return;
    return Object.freeze({
      nodeId: node.id,
      kind: node.kind,
      title: node.title,
      text,
    });
  }
  if (
    !mediaKind(node.kind) ||
    !safeId(node.assetId) ||
    !Object.hasOwn(project.assets, node.assetId)
  )
    return;
  const asset = project.assets[node.assetId];
  if (!record(asset) || asset.id !== node.assetId || asset.kind !== node.kind)
    return;
  return Object.freeze({
    nodeId: node.id,
    kind: node.kind,
    title: node.title,
    assetId: node.assetId,
  });
}

/** Ready means a kind-matching persisted asset binding, not a file-system probe.
 * A generating node with a previous asset remains readable. If generation later
 * replaces that binding, verification fails rather than picking the new output.
 */
export function elementSelectionCandidates(
  project: Project,
): readonly ElementSelectionNode[] {
  return Object.freeze(
    [...projectNodes(project).values()].flatMap((node) => {
      const content = contentOf(node, project);
      return content ? [content] : [];
    }),
  );
}

function checkedIds(nodeIds: readonly string[]): string[] {
  if (
    !Array.isArray(nodeIds) ||
    !nodeIds.length ||
    nodeIds.length > ELEMENT_SELECTION_MAX_NODES
  )
    throw invalidSelection();
  const ids: string[] = [],
    seen = new Set<string>();
  // Iteration (not Array.every) also rejects sparse arrays.
  for (const id of nodeIds) {
    if (!safeId(id) || seen.has(id)) throw invalidSelection();
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

function fingerprint(
  projectId: string,
  nodes: readonly ElementSelectionNode[],
): string {
  return JSON.stringify({ projectId, nodes });
}

/** Capture exactly the selected contents without changing the source project.
 * Call at the moment of selection, not after an asynchronous confirmation read.
 * Keep an existing baseline for nodes that remain selected when adding another.
 */
export function captureElementSelection(
  project: Project,
  nodeIds: readonly string[],
): ElementSelectionSnapshot {
  const ids = checkedIds(nodeIds),
    byId = projectNodes(project),
    nodes = ids.map((id) => {
      const node = byId.get(id),
        content = node && contentOf(node, project);
      if (!content)
        throw new Error(
          "所选节点已删除、素材尚未就绪或类型不匹配，请重新选择；分组不会自动展开。",
        );
      return content;
    });
  return Object.freeze({
    projectId: project.id,
    nodeIds: Object.freeze(ids),
    nodes: Object.freeze(nodes),
    fingerprint: fingerprint(project.id, nodes),
  });
}

function checkedSnapshot(
  snapshot: ElementSelectionSnapshot,
): ElementSelectionNode[] {
  if (
    !record(snapshot) ||
    Object.keys(snapshot).sort().join(",") !==
      "fingerprint,nodeIds,nodes,projectId" ||
    !safeId(snapshot.projectId) ||
    typeof snapshot.fingerprint !== "string"
  )
    throw invalidSnapshot();
  const ids = checkedIds(snapshot.nodeIds);
  if (!Array.isArray(snapshot.nodes) || snapshot.nodes.length !== ids.length)
    throw invalidSnapshot();
  const canonical: ElementSelectionNode[] = [];
  for (let index = 0; index < ids.length; index++) {
    const node = snapshot.nodes[index];
    if (
      !record(node) ||
      node.nodeId !== ids[index] ||
      !boundedText(node.title, 1_000)
    )
      throw invalidSnapshot();
    if (node.kind === "text") {
      if (
        Object.keys(node).sort().join(",") !== "kind,nodeId,text,title" ||
        !boundedText(node.text, CANVAS_TEXT_MAX_BYTES)
      )
        throw invalidSnapshot();
      canonical.push({
        nodeId: node.nodeId,
        kind: node.kind,
        title: node.title,
        text: node.text,
      });
    } else {
      if (
        Object.keys(node).sort().join(",") !== "assetId,kind,nodeId,title" ||
        !mediaKind(node.kind) ||
        !safeId(node.assetId)
      )
        throw invalidSnapshot();
      canonical.push({
        nodeId: node.nodeId,
        kind: node.kind,
        title: node.title,
        assetId: node.assetId,
      });
    }
  }
  if (snapshot.fingerprint !== fingerprint(snapshot.projectId, canonical))
    throw invalidSnapshot();
  return canonical;
}

/** Update click order in one project scan, retaining the original semantic
 * baseline of every still-selected node. Only a deselect followed by reselect
 * explicitly accepts revised content. An empty selection clears the snapshot.
 * Retained nodes may already be stale: confirmation must still call verify.
 */
export function updateElementSelection(
  previous: ElementSelectionSnapshot | undefined,
  project: Project,
  nodeIds: readonly string[],
): ElementSelectionSnapshot | undefined {
  const retained = new Map(
    previous
      ? checkedSnapshot(previous).map((node) => [node.nodeId, node])
      : [],
  );
  if (previous && previous.projectId !== project?.id)
    throw new Error("当前项目已切换，请重新选择元素引用。");
  if (!Array.isArray(nodeIds)) throw invalidSelection();
  const ids = nodeIds.length ? checkedIds(nodeIds) : [],
    byId = projectNodes(project);
  if (!ids.length) return;
  const nodes = ids.map((id) => {
    const original = retained.get(id);
    if (original) return Object.freeze(original);
    const node = byId.get(id),
      content = node && contentOf(node, project);
    if (!content)
      throw new Error("新增选择的节点无法引用，请重新选择就绪的媒体或文字。");
    return content;
  });
  return Object.freeze({
    projectId: project.id,
    nodeIds: Object.freeze(ids),
    nodes: Object.freeze(nodes),
    fingerprint: fingerprint(project.id, nodes),
  });
}

/** Verify against the latest native project (and, separately, visible renderer
 * state if it contains unsaved edits). Returns frozen ordered semantic content.
 * On success the caller can pass fresh + [...snapshot.nodeIds] to the existing
 * appendElementCanvas helper, which owns reference IDs and media deduplication.
 * Geometry, viewport, locks, prompts, task progress and unrelated changes are
 * intentionally not selection content. Immutable native asset IDs are relied on
 * instead of copying native asset paths or metadata into the snapshot.
 */
export function verifyElementSelection(
  snapshot: ElementSelectionSnapshot,
  fresh: Project,
): readonly ElementSelectionNode[] {
  checkedSnapshot(snapshot);
  if (snapshot.projectId !== fresh?.id)
    throw new Error("当前项目已切换，请重新选择元素引用。");
  const current = captureElementSelection(fresh, snapshot.nodeIds);
  if (snapshot.fingerprint !== current.fingerprint)
    throw new Error(
      "所选节点的标题、文字、类型或素材已变化，请重新选择后确认。",
    );
  return current.nodes;
}
