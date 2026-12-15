import { effectiveMediaNode } from "../media/media-slot";
import { orderedReferences } from "./references";
import type { CanvasNode, Project } from "../ipc/types";
import { canvasMoveMembers } from "./canvas-layout";

export function canvasNodeAncestors(project: Project, node: CanvasNode) {
  const result: { id: string; locked?: boolean }[] = [];
  const byId = new Map(project.nodes.map(n => [n.id, n]));
  const seen = new Set<string>(),
    visiting = new Set<string>();
  const visit = (current: CanvasNode) => {
    if (visiting.has(current.id)) throw new Error("节点分组或堆叠关系无效");
    if (seen.has(current.id)) return;
    visiting.add(current.id);
    result.push({ id: current.id, locked: current.locked });
    for (const id of [current.parentId, current.stackId]) {
      const parent = id ? byId.get(id) : undefined;
      if (parent) visit(parent);
    }
    visiting.delete(current.id);
    seen.add(current.id);
  };
  visit(node);
  return result;
}

/** Always pass the exact committed snapshot when sealing an operation output. */
export function canvasNodeSnapshot(project: Project, node: CanvasNode) {
  const { annotation: _annotation, ...editableNode } = node;
  return {
    node: editableNode,
    displayAssetId: effectiveMediaNode(project, node).assetId,
    references: orderedReferences(project, node.id),
    ancestors: canvasNodeAncestors(project, node),
    ...(node.kind === "stack" || node.kind === "group"
      ? {
          members: canvasMoveMembers(project, node)
            .filter(member => member.id !== node.id)
            .map(({ id, x, y, parentId, stackId, locked }) => ({ id, x, y, parentId, stackId, locked })),
        }
      : {}),
  };
}
