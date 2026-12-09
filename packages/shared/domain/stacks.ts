import { applyCommand, assertProject, createNode } from "./domain";
import { selectionBounds } from "./geometry";
import { readyStackMember } from "../media/media-slot";
import { assertReferenceInputsUnchanged } from "./references";
import type { CanvasNode, Command, Project } from "../ipc/types";

export interface StackPlan {
  command: Command;
  stackId: string;
  memberIds: string[];
}

export interface UnstackPlan {
  command: Command;
  memberIds: string[];
}

/** Gallery/front-card ordering follows the original document, not click order. */
export function stackMembers(project: Project, stackId: string): CanvasNode[] {
  return project.nodes.filter((node) => node.stackId === stackId);
}

function assertUnlocked(project: Project, nodes: CanvasNode[]): void {
  const byId = new Map(project.nodes.map((node) => [node.id, node]));
  for (const node of nodes) {
    let current: CanvasNode | undefined = node;
    while (current) {
      if (current.locked)
        throw new Error("节点或所属分组已锁定，请先解锁后操作堆叠");
      current = current.parentId ? byId.get(current.parentId) : undefined;
    }
  }
}

/** A distinct collapsed-media container; member geometry and Group parents stay intact. */
export function createStackCommand(project: Project, ids: string[], stableId?: string): StackPlan {
  assertProject(project);
  if (
    !Array.isArray(ids) ||
    ids.length < 2 ||
    ids.length > 999 ||
    ids.some((id) => typeof id !== "string") ||
    new Set(ids).size !== ids.length
  )
    throw new Error("堆叠需要选择 2 至 999 个不重复的图片或视频节点");
  const selected = new Set(ids);
  const members = project.nodes.filter((node) => selected.has(node.id));
  if (members.length !== ids.length)
    throw new Error("选中节点已不存在，请重新选择后堆叠");
  if (
    members.some(
      (node) =>
        !["image", "video"].includes(node.kind) || node.stackId !== undefined,
    )
  )
    throw new Error("只能堆叠尚未属于其他堆叠的图片或视频节点");
  assertUnlocked(project, members);
  const bounds = selectionBounds(members)!;
  const front = [...members].reverse().find(member => readyStackMember(project, member)) ?? members[members.length - 1];
  const stack = createNode(
    "stack",
    bounds.x + (bounds.width - front.width) / 2,
    bounds.y + (bounds.height - front.height) / 2,
  );
  stack.width = front.width;
  if (stableId) stack.id = stableId;
  stack.height = front.height;
  stack.stackInline = true;
  stack.stackPrimaryId = front.id;
  stack.title = front.title;
  if (
    front.parentId !== undefined &&
    members.every((node) => node.parentId === front.parentId)
  )
    stack.parentId = front.parentId;
  const command: Command = {
    type: "batch",
    commands: [
      { type: "create_node", node: stack },
      ...members.map((node): Command => ({
        type: "patch_node",
        id: node.id,
        patch: { stackId: stack.id },
      })),
    ],
  };
  assertReferenceInputsUnchanged(project, applyCommand(project, command));
  return {
    command,
    stackId: stack.id,
    memberIds: members.map((node) => node.id),
  };
}

/** Adds one existing media node without changing document order or its content. */
export function createAddStackMemberCommand(
  project: Project,
  stackId: string,
  memberId: string,
): Command {
  assertProject(project);
  const stack = project.nodes.find((node) => node.id === stackId);
  if (!stack || stack.kind !== "stack")
    throw new Error("堆叠已不存在，请重新选择后加入节点");
  const member = project.nodes.find((node) => node.id === memberId);
  if (
    !member ||
    memberId === stackId ||
    !["image", "video"].includes(member.kind) ||
    member.stackId !== undefined
  )
    throw new Error("只能加入尚未属于堆叠的图片或视频节点");
  const count = stackMembers(project, stackId).length;
  if (count >= 999)
    throw new Error("素材槽位最多支持 999 个候选");
  assertUnlocked(project, [stack, member]);
  const command: Command = {
    type: "batch",
    commands: [
      {type:"patch_node",id:memberId,patch:{stackId}},
      ...(!count ? [{type:"patch_node" as const,id:stackId,patch:{stackPrimaryId:memberId,width:stack.height*member.width/member.height}}] : []),
    ],
  };
  assertReferenceInputsUnchanged(project, applyCommand(project, command),
    count === 0 ? { stackId, memberId } : undefined);
  return command;
}

/** Compact reverse-order rows match the observed two/four-member release layout.
 * Larger collections use the same rule but have not had native visual acceptance.
 */
export function createUnstackCommand(
  project: Project,
  stackId: string,
): UnstackPlan {
  assertProject(project);
  const stack = project.nodes.find((node) => node.id === stackId);
  if (!stack || stack.kind !== "stack")
    throw new Error("堆叠已不存在，请重新选择后取消堆叠");
  const members = stackMembers(project, stackId);
  if (!members.length) throw new Error("空堆叠没有可展开的成员");
  if (members.length > 999) throw new Error("单次取消堆叠最多支持 999 个成员");
  assertUnlocked(project, [stack, ...members]);
  if (
    project.edges.some(
      (edge) => edge.source === stackId || edge.target === stackId,
    )
  )
    throw new Error("堆叠容器本身仍有连线，请先调整连线后取消堆叠");
  const columns = Math.ceil(Math.sqrt(members.length));
  const reversed = [...members].reverse();
  const layout: CanvasNode[] = [];
  let y = 0;
  for (let index = 0; index < reversed.length; index += columns) {
    const row = reversed.slice(index, index + columns);
    let x = 0;
    for (const node of row) {
      layout.push({ ...node, x, y });
      x += node.width + 100;
    }
    y += Math.max(...row.map((node) => node.height)) + 100;
  }
  const bounds = selectionBounds(layout)!;
  const dx = stack.x + stack.width / 2 - (bounds.x + bounds.width / 2);
  const dy = stack.y + stack.height / 2 - (bounds.y + bounds.height / 2);
  const command: Command = {
    type: "batch",
    commands: [
      ...layout.map((node): Command => ({
        type: "patch_node",
        id: node.id,
        patch: { stackId: undefined, x: node.x + dx, y: node.y + dy },
      })),
      { type: "delete_nodes", ids: [stackId] },
    ],
  };
  assertReferenceInputsUnchanged(project, applyCommand(project, command));
  return { command, memberIds: members.map((node) => node.id) };
}

/** The destination is the extracted node's top-left position in canvas units. */
