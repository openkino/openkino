import { applyCommand, assertProject } from "./domain";
import { assertReferenceInputsUnchanged } from "./references";
import type { CanvasNode, Command, Project } from "../ipc/types";

export interface UngroupingPlan {
  command: Command;
  /** Only explicitly selected group containers are removed. */
  groupIds: string[];
  /** Selected nodes and all descendants used for lock/acknowledgement checks. */
  memberIds: string[];
  /** Surviving selected nodes and exposed immediate children, in document order. */
  selectionIds: string[];
}

/** Absolute coordinates do not change. Detach surviving children before deleting
 * containers so the normal delete command cannot discard their parent mapping.
 */
export function createUngroupingCommand(
  project: Project,
  selectionIds: string[],
): UngroupingPlan {
  assertProject(project);
  if (
    !Array.isArray(selectionIds) ||
    !selectionIds.length ||
    selectionIds.length > 10000 ||
    selectionIds.some((id) => typeof id !== "string") ||
    new Set(selectionIds).size !== selectionIds.length
  )
    throw new Error("取消分组需要不重复的有效节点选择");
  const byId = new Map(project.nodes.map((node) => [node.id, node]));
  if (selectionIds.some((id) => !byId.has(id)))
    throw new Error("选中节点已不存在，请重新选择后取消分组");
  const selected = new Set(selectionIds);
  const groups = new Set(
    selectionIds.filter((id) => byId.get(id)!.kind === "group"),
  );
  if (!groups.size) throw new Error("请先选择需要取消的分组");
  const children = new Map<string, CanvasNode[]>();
  for (const node of project.nodes)
    if (node.parentId) {
      const list = children.get(node.parentId) ?? [];
      list.push(node);
      children.set(node.parentId, list);
    }
  const members = new Set(selectionIds),
    pending = [...selectionIds];
  for (let index = 0; index < pending.length; index++)
    for (const child of children.get(pending[index]) ?? [])
      if (!members.has(child.id)) {
        members.add(child.id);
        pending.push(child.id);
      }
  for (const id of members)
    if (byId.get(id)!.locked)
      throw new Error("分组或其中的节点已锁定，请先解锁后取消分组");
  for (const id of groups) {
    let parentId = byId.get(id)!.parentId;
    while (parentId) {
      const parent = byId.get(parentId)!;
      if (parent.locked) throw new Error("外层分组已锁定，请先解锁后取消分组");
      parentId = parent.parentId;
    }
  }
  // A connection attached to the container has no unambiguous replacement target.
  // Refuse rather than silently destroying/reassigning the user's reference graph.
  if (
    project.edges.some(
      (edge) => groups.has(edge.source) || groups.has(edge.target),
    )
  )
    throw new Error("分组容器本身仍有连线，请先调整连线后取消分组");
  const exposed = project.nodes.filter(
    (node) =>
      !groups.has(node.id) && node.parentId && groups.has(node.parentId),
  );
  if (exposed.length >= 1000)
    throw new Error("单次取消分组最多支持 999 个直接子项，请先分批操作");
  const commands: Command[] = exposed.map((node) => {
    let parentId = node.parentId;
    while (parentId && groups.has(parentId))
      parentId = byId.get(parentId)!.parentId;
    return { type: "patch_node", id: node.id, patch: { parentId } };
  });
  const groupIds = project.nodes
    .filter((node) => groups.has(node.id))
    .map((node) => node.id);
  commands.push({ type: "delete_nodes", ids: groupIds });
  const command: Command = { type: "batch", commands };
  const next = applyCommand(project, command);
  assertReferenceInputsUnchanged(project, next);
  const exposedIds = new Set(exposed.map((node) => node.id));
  return {
    command,
    groupIds,
    memberIds: project.nodes
      .filter((node) => members.has(node.id))
      .map((node) => node.id),
    selectionIds: project.nodes
      .filter(
        (node) =>
          !groups.has(node.id) &&
          (selected.has(node.id) || exposedIds.has(node.id)),
      )
      .map((node) => node.id),
  };
}
