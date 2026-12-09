import type { CanvasNode, Project } from "../ipc/types";
import { resultBatchForRoot } from "./result-batch";

export interface CanvasClipboard {
  projectId: string;
  nodes: CanvasNode[];
  edges: Project["edges"];
}

export function expandGroupSelection(
  nodes: CanvasNode[],
  ids: string[],
): string[] {
  const available = new Set(nodes.map(node => node.id));
  const selected = new Set(ids.filter(id => available.has(id)));
  let changed = true;
  while (changed) {
    changed = false;
    for (const node of nodes)
      if (
        ((node.parentId && selected.has(node.parentId)) ||
          (node.stackId && selected.has(node.stackId))) &&
        !selected.has(node.id)
      ) {
        selected.add(node.id);
        changed = true;
      }
  }
  return [...selected];
}

export function snapshotCanvasClipboard(
  project: Project,
  ids: string[],
): CanvasClipboard {
  const selected = new Set(expandGroupSelection(project.nodes, ids));
  const nodes = project.nodes
    .filter((node) => selected.has(node.id))
    .map((node) => {
      const copy = structuredClone(node);
      if (selected.size === 1) {
        const batch = resultBatchForRoot(project, node.id);
        if (batch) {
          copy.assetId = batch.primary.assetId;
          delete copy.batchPrimaryIndex;
        }
      }
      if (copy.parentId && !selected.has(copy.parentId)) delete copy.parentId;
      if (copy.stackId && !selected.has(copy.stackId)) delete copy.stackId;
      return copy;
    });
  return {
    projectId: project.id,
    nodes,
    edges: structuredClone(
      project.edges.filter(
        (edge) => selected.has(edge.source) && selected.has(edge.target),
      ),
    ),
  };
}
