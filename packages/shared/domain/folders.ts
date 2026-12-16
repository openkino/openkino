import { applyCommand, assertProject, containerId } from "./domain";
import { canvasMoveMembers } from "./canvas-layout";
import { selectionBounds } from "./geometry";
import { createAddToGroupCommand, createGroupingCommand } from "./grouping";
import { avoidMediaOverlap } from "../media/media-placement";
import { inlineStackFootprint } from "./stack-footprint";
import type { CanvasNode, Command, Project } from "../ipc/types";

/** A folder is a group with `folded`: members stay in project.nodes with their ids, edges and coordinates;
 * only the canvas shows them inside the folder instead of on the board. */
export const isFolder = (node: Pick<CanvasNode, "kind" | "folded"> | undefined) =>
  node?.kind === "group" && node.folded === true;

/** Fixed on-board footprint of a folder card, anchored at the group's x/y. */
export const FOLDER_CARD = { width: 300, height: 236 } as const;
/** The space a node takes on the board: a folder its card, not its stored group frame. */
export const folderFootprint = <T extends CanvasNode>(node: T): T =>
  isFolder(node) ? { ...node, ...FOLDER_CARD } : node;

/** What a node may cover on the board: a folder its card, an inline stack all its members laid out (it may be
 * expanded in the view), anything else its own frame. */
function boardFootprint(project: Pick<Project, "nodes">, node: CanvasNode): CanvasNode {
  if (node.kind === "stack")
    return {
      ...node,
      ...inlineStackFootprint(
        node,
        project.nodes.filter(member => member.stackId === node.id),
        true,
      ),
    };
  return folderFootprint(node);
}

function parents(project: Pick<Project, "nodes">) {
  return new Map(project.nodes.map(node => [node.id, node]));
}

/** Folders from the outermost to the innermost that contain the node (excluding the node itself). */
export function folderPath(project: Pick<Project, "nodes">, nodeId: string): CanvasNode[] {
  const byId = parents(project);
  const path: CanvasNode[] = [];
  const node = byId.get(nodeId);
  for (let owner = node && byId.get(containerId(node) ?? ""); owner; owner = byId.get(containerId(owner) ?? ""))
    if (isFolder(owner)) path.unshift(owner);
  return path;
}

function check(project: Project, command: Command) {
  applyCommand(project, command);
  return command;
}

/** Fold an existing group into a folder, or open a folder back into a plain group. */
export function createFoldCommand(project: Project, groupId: string, folded: boolean): Command {
  assertProject(project);
  const group = project.nodes.find(node => node.id === groupId);
  if (group?.kind !== "group") throw new Error("只有分组可以收起为文件夹");
  if (isFolder(group) === folded) throw new Error(folded ? "该分组已经是文件夹" : "该节点不是文件夹");
  const byId = parents(project);
  for (let owner: CanvasNode | undefined = group; owner; owner = owner.parentId ? byId.get(owner.parentId) : undefined)
    if (owner.locked) throw new Error("文件夹或所属分组已锁定，请先解锁");
  return check(project, { type: "patch_node", id: groupId, patch: { folded: folded ? true : undefined } });
}

/** Put a selection into a new folder (one undo), or into an existing folder. */
export function createCollectIntoFolderCommand(
  project: Project,
  selectionIds: string[],
  folderId?: string,
  newFolderId?: string,
): { command: Command; folderId: string } {
  if (folderId !== undefined) {
    if (!isFolder(project.nodes.find(node => node.id === folderId))) throw new Error("目标文件夹不存在，请重新选择");
    return { command: createAddToGroupCommand(project, selectionIds, folderId).command, folderId };
  }
  const single = selectionIds.length === 1 ? project.nodes.find(node => node.id === selectionIds[0]) : undefined;
  if (single?.kind === "group") return { command: createFoldCommand(project, single.id, true), folderId: single.id };
  const plan = selectionIds.length === 1 ? undefined : createGroupingCommand(project, selectionIds, newFolderId);
  if (!plan) throw new Error("至少选择两个节点，或选择一个分组后收进文件夹");
  const command: Command = {
    type: "batch",
    commands: [plan.command, { type: "patch_node", id: plan.groupId, patch: { folded: true, title: "文件夹" } }],
  };
  return { command: check(project, command), folderId: plan.groupId };
}

/** Move nodes out of a folder to the folder's own parent with their own subtrees. They keep their positions
 * unless they would land on the folder card shown at that level; then they move as one block beside it. */
export function createRemoveFromFolderCommand(project: Project, nodeIds: string[], folderId: string): Command {
  return removeFromFolder(
    project,
    nodeIds,
    folderId,
    folderId,
    project.nodes.find(node => node.id === folderId)?.parentId,
  );
}

function removeFromFolder(
  project: Project,
  nodeIds: string[],
  folderId: string,
  cardId: string,
  parentId: string | undefined,
): Command {
  assertProject(project);
  const byId = parents(project);
  const folder = byId.get(folderId);
  if (!isFolder(folder)) throw new Error("目标文件夹不存在，请重新选择");
  if (!nodeIds.length) throw new Error("请选择要移出文件夹的节点");
  for (let owner: CanvasNode | undefined = folder; owner; owner = owner.parentId ? byId.get(owner.parentId) : undefined)
    if (owner.locked) throw new Error("文件夹或所属分组已锁定，请先解锁");
  const selected = new Set(nodeIds);
  const roots: CanvasNode[] = [];
  for (const id of nodeIds) {
    const node = byId.get(id);
    if (!node) throw new Error("选中节点已不存在，请重新选择");
    if (node.stackId) throw new Error("请选择整个叠放后移出文件夹");
    if (node.locked) throw new Error("选中内容包含锁定节点，请先解锁");
    let inside = false,
      nested = false;
    for (
      let owner = node.parentId ? byId.get(node.parentId) : undefined;
      owner;
      owner = owner.parentId ? byId.get(owner.parentId) : undefined
    ) {
      if (owner.id === folderId) {
        inside = true;
        break;
      }
      if (selected.has(owner.id)) nested = true;
      if (owner.locked) throw new Error("不能从锁定分组中移出节点，请先解锁");
    }
    if (!inside) throw new Error("选中节点不在该文件夹中");
    // A selected node inside another selected node moves with it.
    if (!nested) roots.push(node);
  }
  const commands: Command[] = roots.map(node => ({ type: "patch_node", id: node.id, patch: { parentId } }));
  const card = folderFootprint(byId.get(cardId)!);
  const blocks = roots.map(root => boardFootprint(project, root));
  const covers = (a: CanvasNode, b: CanvasNode) =>
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  if (blocks.some(block => covers(block, card))) {
    // Beside the card, clear of what already sits at that level, keeping the block's own layout.
    const bounds = selectionBounds(blocks)!;
    const beside = blocks.map(block => ({
      ...block,
      x: block.x + card.x + card.width + 48 - bounds.x,
      y: block.y + card.y - bounds.y,
    }));
    const occupied = [
      card,
      ...project.nodes
        .filter(node => containerId(node) === parentId && node.id !== card.id)
        .map(node => boardFootprint(project, node)),
    ];
    const placed = avoidMediaOverlap(beside, occupied);
    const dx = placed[0].x - blocks[0].x,
      dy = placed[0].y - blocks[0].y;
    commands.push({
      type: "move_nodes",
      moves: roots
        .flatMap(root => canvasMoveMembers(project, root))
        .map(node => ({ id: node.id, x: node.x + dx, y: node.y + dy })),
    });
  }
  return check(project, commands.length === 1 ? commands[0] : { type: "batch", commands });
}

/** Nodes the user creates while inside a folder belong to it (paste, duplicate, new node, import, a new
 * group or folder); without this they would land on the board and vanish from the open view. */
export function placeNewNodesIn(command: Command, folderId: string): Command {
  if (command.type === "batch")
    return { ...command, commands: command.commands.map(item => placeNewNodesIn(item, folderId)) };
  if (command.type !== "create_node" || command.node.parentId || command.node.stackId) return command;
  return { ...command, node: { ...command.node, parentId: folderId } };
}

/** Move nodes from inside a folder up to an enclosing folder, or (to undefined) to the board: they join whatever
 * holds the outermost folder there, so they stay inside a plain group the folder sits in. */
export function createMoveUpCommand(
  project: Project,
  nodeIds: string[],
  folderId: string,
  to: string | undefined,
): Command {
  const levels = folderPath(project, folderId).map(node => node.id);
  if (to !== undefined && !levels.includes(to)) throw new Error("只能移到上层文件夹或画布");
  const parentId = to ?? project.nodes.find(node => node.id === (levels[0] ?? folderId))!.parentId;
  // The card shown at the destination level is the folder just inside it on the path.
  const chain = [...levels, folderId];
  const cardId = chain[to === undefined ? 0 : chain.indexOf(to) + 1];
  return removeFromFolder(project, nodeIds, folderId, cardId, parentId);
}

export interface FolderProjection {
  /** Nodes not drawn in this view. */
  hidden: Set<string>;
  /** Hidden node -> the folder card drawn in its place in this view (absent when outside the opened folder). */
  cardOf: Map<string, string>;
  /** Folder -> member count (all descendants, excluding nested group frames). */
  memberCount: Map<string, number>;
}

/** What the board shows at the root (openFolderId undefined) or inside one folder: folders closed in this view
 * are drawn as cards, their contents hidden; inside a folder, everything outside it is hidden. */
export function folderProjection(nodes: readonly CanvasNode[], openFolderId?: string): FolderProjection {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const hidden = new Set<string>(),
    cardOf = new Map<string, string>();
  const memberCount = new Map(nodes.filter(isFolder).map(folder => [folder.id, 0]));
  for (const node of nodes) {
    // Walk to the root; the outermost closed folder below the opened one is the visible card.
    let card: string | undefined,
      passedOpen = false;
    for (let owner = byId.get(containerId(node) ?? ""); owner; owner = byId.get(containerId(owner) ?? "")) {
      if (isFolder(owner) && node.kind !== "group") memberCount.set(owner.id, memberCount.get(owner.id)! + 1);
      if (owner.id === openFolderId) passedOpen = true;
      if (!passedOpen && isFolder(owner)) card = owner.id;
    }
    const insideOpen = openFolderId === undefined || passedOpen;
    if (!insideOpen || node.id === openFolderId) {
      hidden.add(node.id);
      continue;
    }
    if (card) {
      hidden.add(node.id);
      cardOf.set(node.id, card);
    }
  }
  return { hidden, cardOf, memberCount };
}
