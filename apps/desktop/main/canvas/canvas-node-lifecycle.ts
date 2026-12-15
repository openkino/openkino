import { isDeepStrictEqual } from "node:util";
import { createHash } from "node:crypto";
import { canvasNodeVersion } from "./canvas-node-version";
import { applyCommand } from "../../../../packages/shared/domain/domain";
import { createAddToGroupCommand, createGroupingCommand } from "../../../../packages/shared/domain/grouping";
import { orderedReferences } from "../../../../packages/shared/domain/references";
import { resultBatchProjection, type ResultBatch } from "../../../../packages/shared/domain/result-batch";
import { createStackCommand, createUnstackCommand } from "../../../../packages/shared/domain/stacks";
import { selectPrimaryCommand } from "../../../../packages/shared/media/media-slot";
import { canvasLayoutCommand, type CanvasLayout } from "../../../../packages/shared/domain/canvas-layout";
import { ToolRecoveryError } from "../../../../packages/shared/ipc/agent-tool-errors";
import { createUngroupingCommand } from "../../../../packages/shared/domain/ungrouping";
import {
  createCollectIntoFolderCommand,
  createFoldCommand,
  createRemoveFromFolderCommand,
} from "../../../../packages/shared/domain/folders";
import type { CanvasEdge, CanvasNode, Command, Project } from "../../../../packages/shared/ipc/types";

export interface CanvasNodeLifecycleArgs {
  action:
    | "delete"
    | "restore"
    | "group"
    | "add_to_group"
    | "ungroup"
    | "fold"
    | "unfold"
    | "remove_from_folder"
    | "unstack"
    | "layout"
    | "stack"
    | "stack_primary"
    | "stack_order";
  layout?: CanvasLayout;
  gap?: number;
  stackId?: string;
  memberId?: string;
  expectedRevision: number;
  expectedScope?: string;
  nodeIds?: string[];
  trashId?: string;
  targetGroupId?: string;
  title?: string;
}

export const supportsLifecycleScope = (action: string) => ["group", "add_to_group", "layout"].includes(action);

/** Seal only the dependencies of a non-destructive organization command.
 * Tasks/viewport/unrelated assets never enter this identity. Live task and
 * reservation guards remain mandatory in the caller at the commit boundary. */
export function canvasLifecycleScope(
  project: Project,
  args: CanvasNodeLifecycleArgs,
  plan: CanvasNodeLifecyclePlan,
  groupId?: string,
) {
  if (!supportsLifecycleScope(args.action)) throw new Error("此操作不支持局部版本校验");
  const ids = new Set([...plan.affectedNodeIds, ...(args.nodeIds ?? [])]);
  if (args.targetGroupId) ids.add(args.targetGroupId);
  const edges = project.edges.filter(
    edge =>
      ids.has(edge.source) || ids.has(edge.target) || Boolean(edge.sourceMemberId && ids.has(edge.sourceMemberId)),
  );
  for (const edge of edges) {
    ids.add(edge.source);
    ids.add(edge.target);
    if (edge.sourceMemberId) ids.add(edge.sourceMemberId);
  }
  const byId = new Map(project.nodes.map(node => [node.id, node]));
  return createHash("sha256")
    .update(
      JSON.stringify({
        projectId: project.id,
        action: args.action,
        nodeIds: args.nodeIds,
        targetGroupId: args.targetGroupId,
        layout: args.layout,
        gap: args.gap,
        groupId,
        title: args.title,
        nodes: [...ids].sort().map(id => [id, byId.has(id) ? canvasNodeVersion(project, byId.get(id)!) : null]),
        edges: [...edges].sort((a, b) => a.id.localeCompare(b.id)),
      }),
    )
    .digest("hex");
}

export interface CanvasNodeLifecyclePlan {
  command: Command;
  /** Includes removed/restored nodes, changed survivors, all changed edge
   * endpoints/member bindings, and targets whose resolved input changed. The
   * host must check locks/ancestors and active tasks for this entire set. */
  affectedNodeIds: string[];
  deletedNodeIds: string[];
  restoredNodeIds: string[];
  /** Only grouping creates new content; restoredNodeIds remains restore-only. */
  createdNodeIds?: string[];
  groupId?: string;
}

const validId = (value: unknown): value is string =>
  typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(value);

const connectionKey = (edge: CanvasEdge) =>
  JSON.stringify([edge.source, edge.target, edge.role, edge.sourceMemberId, edge.sourceOutputIndex]);

function ancestorIds(node: CanvasNode, nodes: Map<string, CanvasNode>): string[] {
  const result = new Set<string>(),
    pending = [node];
  for (let index = 0; index < pending.length; index++)
    for (const parentId of [pending[index].parentId, pending[index].stackId]) {
      if (!parentId || result.has(parentId)) continue;
      result.add(parentId);
      const parent = nodes.get(parentId);
      if (parent) pending.push(parent);
    }
  return [...result].sort();
}

/** Shared restore scans every trash batch, not just the selected one. Prevent
 * it from consuming an archived edge when an existing/restored edge with that
 * identity or slot contains different data. In particular a different ID for
 * the same slot is not equivalent: rich prompt chips bind the exact edge ID. */
function assertRestoreEdges(project: Project, trashId: string) {
  const entry = project.trash!.find(item => item.id === trashId)!;
  const nodes = new Map([...project.nodes, ...entry.nodes].map(node => [node.id, node]));
  const byId = new Map(project.edges.map(edge => [edge.id, edge]));
  const byConnection = new Map(project.edges.map(edge => [connectionKey(edge), edge]));
  for (const batch of project.trash ?? []) {
    for (const edge of batch.edges) {
      if (!nodes.has(edge.source) || !nodes.has(edge.target)) continue;
      if (edge.sourceMemberId && nodes.get(edge.sourceMemberId)?.stackId !== edge.source) continue;
      const sameId = byId.get(edge.id),
        sameConnection = byConnection.get(connectionKey(edge));
      if ((sameId && !isDeepStrictEqual(sameId, edge)) || (sameConnection && !isDeepStrictEqual(sameConnection, edge)))
        throw new Error("恢复连线与当前画布或其他垃圾箱记录冲突；未恢复或丢弃任何内容");
      byId.set(edge.id, edge);
      byConnection.set(connectionKey(edge), edge);
    }
  }
}

/** Build only shared validated lifecycle commands. Legacy expectedRevision
 * binds the entire graph; organization operations may instead seal their
 * dependencies with expectedScope. Repeat this planner inside dispatch's
 * validate callback, in addition to source-project/grant/lock/task guards.
 *
 * Restore follows existing soft-delete semantics, not exact undo: nodes/edges
 * append, missing parent/stack memberships detach, and previously changed stack
 * primary or surviving group children are not rewound. The store's document
 * undo snapshot is the atomic inverse. No assets or task records are removed. */
export function planCanvasNodeLifecycle(
  project: Project,
  args: CanvasNodeLifecycleArgs,
  groupId?: string,
): CanvasNodeLifecyclePlan {
  if (!args || !Number.isSafeInteger(args.expectedRevision) || args.expectedRevision < 0)
    throw new Error("节点操作需要当前项目的有效版本");
  if (args.expectedScope !== undefined && !supportsLifecycleScope(args.action))
    throw new Error("此操作不支持局部版本校验");
  if (!args.expectedScope && project.revision !== args.expectedRevision)
    throw new ToolRecoveryError("VERSION_CONFLICT", "项目已变化，请重新读取后操作；未覆盖用户修改");
  let command: Command;
  let memberIds: string[] = [];
  if (
    args.title !== undefined &&
    (args.action !== "group" || !args.title.length || args.title.length > 200 || args.title.includes("\0"))
  )
    throw new Error("仅建组支持有效 title");
  if (args.action !== "add_to_group" && args.action !== "remove_from_folder" && args.targetGroupId !== undefined)
    throw new Error("只有加入已有分组或移出文件夹接受 targetGroupId");
  if (
    ((args.layout !== undefined || args.gap !== undefined) && args.action !== "layout") ||
    (args.stackId !== undefined && !["stack_primary", "stack_order"].includes(args.action)) ||
    (args.memberId !== undefined && args.action !== "stack_primary")
  )
    throw new Error("参数不适用于此操作");
  if (["layout", "stack", "stack_primary", "stack_order"].includes(args.action) && args.trashId !== undefined)
    throw new Error("此操作不接受垃圾箱记录");
  if (args.action === "layout") {
    if (!args.layout || !args.nodeIds) throw new Error("布局需要 layout 与 nodeIds");
    command = canvasLayoutCommand(project, args.nodeIds, args.layout, args.gap);
  } else if (args.action === "stack") {
    if (!validId(groupId) || !args.nodeIds) throw new Error("堆叠需要稳定 ID 与成员");
    const plan = createStackCommand(project, args.nodeIds, groupId);
    command = plan.command;
    memberIds = plan.memberIds;
  } else if (args.action === "stack_primary" || args.action === "stack_order") {
    if (!validId(args.stackId)) throw new Error("需要明确 stackId");
    memberIds = [args.stackId, ...project.nodes.filter(n => n.stackId === args.stackId).map(n => n.id)];
    if (args.action === "stack_primary") {
      if (!validId(args.memberId) || args.nodeIds !== undefined)
        throw new Error("选择主版本需要 memberId，不接受 nodeIds");
      command = selectPrimaryCommand(project, args.stackId, args.memberId);
    } else {
      if (!args.nodeIds) throw new Error("排序需要全部成员 nodeIds");
      command = { type: "reorder_stack_members", stackId: args.stackId, memberIds: args.nodeIds };
    }
  } else if (args.action === "delete") {
    if (
      args.trashId !== undefined ||
      !Array.isArray(args.nodeIds) ||
      !args.nodeIds.length ||
      args.nodeIds.some(nodeId => !validId(nodeId)) ||
      new Set(args.nodeIds).size !== args.nodeIds.length
    )
      throw new Error("删除需要不重复的有效 nodeIds，不能同时指定垃圾箱记录");
    const existing = new Set(project.nodes.map(node => node.id));
    if (args.nodeIds.some(nodeId => !existing.has(nodeId)))
      throw new Error("待删除节点不存在，请重新读取；未删除任何节点");
    command = { type: "delete_nodes", ids: [...args.nodeIds] };
  } else if (args.action === "restore") {
    if (args.nodeIds !== undefined || !validId(args.trashId))
      throw new Error("恢复需要有效 trashId，不能同时指定 nodeIds");
    const entry = project.trash?.find(item => item.id === args.trashId);
    if (!entry?.nodes.length) throw new Error("垃圾箱记录不存在或已恢复，请重新读取");
    const existing = new Set(project.nodes.map(node => node.id));
    if (entry.nodes.some(node => existing.has(node.id))) throw new Error("节点 ID 已存在，无法覆盖恢复");
    assertRestoreEdges(project, entry.id);
    command = { type: "restore_deleted", id: entry.id };
  } else if (args.action === "unstack") {
    if (
      args.trashId !== undefined ||
      !Array.isArray(args.nodeIds) ||
      args.nodeIds.length !== 1 ||
      !validId(args.nodeIds[0])
    )
      throw new Error("取消堆叠需要唯一有效的堆叠 nodeId，不能同时指定垃圾箱记录");
    const plan = createUnstackCommand(project, args.nodeIds[0]);
    command = plan.command;
    memberIds = plan.memberIds;
  } else if (args.action === "fold" || args.action === "unfold" || args.action === "remove_from_folder") {
    if (
      args.trashId !== undefined ||
      !Array.isArray(args.nodeIds) ||
      !args.nodeIds.length ||
      args.nodeIds.some(nodeId => !validId(nodeId)) ||
      new Set(args.nodeIds).size !== args.nodeIds.length
    )
      throw new Error("文件夹操作需要不重复的有效 nodeIds，不能同时指定垃圾箱记录");
    if (args.action === "remove_from_folder") {
      if (!validId(args.targetGroupId)) throw new Error("移出文件夹需要有效 targetGroupId（文件夹 ID）");
      command = createRemoveFromFolderCommand(project, args.nodeIds, args.targetGroupId);
      memberIds = [...args.nodeIds, args.targetGroupId];
    } else if (args.action === "unfold") {
      if (args.nodeIds.length !== 1) throw new Error("展开文件夹需要唯一的文件夹 nodeId");
      command = createFoldCommand(project, args.nodeIds[0], false);
      memberIds = [args.nodeIds[0]];
    } else {
      // One group folds in place; several nodes go into a new folder with the host's stable id.
      const plan = createCollectIntoFolderCommand(project, args.nodeIds, undefined, groupId);
      command = plan.command;
      memberIds = [...args.nodeIds, plan.folderId];
    }
  } else if (args.action === "group" || args.action === "ungroup" || args.action === "add_to_group") {
    if (
      args.trashId !== undefined ||
      !Array.isArray(args.nodeIds) ||
      !args.nodeIds.length ||
      args.nodeIds.some(nodeId => !validId(nodeId)) ||
      new Set(args.nodeIds).size !== args.nodeIds.length
    )
      throw new Error("分组或解组需要不重复的有效 nodeIds，不能同时指定垃圾箱记录");
    if (args.action === "add_to_group") {
      if (!validId(args.targetGroupId)) throw new Error("加入已有分组需要有效 targetGroupId");
      const plan = createAddToGroupCommand(project, args.nodeIds, args.targetGroupId);
      command = plan.command;
      memberIds = [...plan.memberIds, plan.groupId];
    } else if (args.action === "group") {
      if (!validId(groupId)) throw new Error("分组需要宿主提供稳定的有效 groupId");
      const plan = createGroupingCommand(project, args.nodeIds, groupId);
      command = plan.command;
      memberIds = plan.memberIds;
    } else {
      const plan = createUngroupingCommand(project, args.nodeIds);
      command = plan.command;
      memberIds = plan.memberIds;
    }
  } else throw new Error("未知节点操作");

  if (args.action === "group" && args.title !== undefined)
    command = {
      type: "batch",
      commands: [command, { type: "patch_node", id: groupId!, patch: { title: args.title } }],
    };
  // This is a clone-only projection through the same domain implementation the
  // commit uses, so stack cascades and future shared side effects are observed.
  const next = applyCommand(project, command);
  const beforeNodes = new Map(project.nodes.map(node => [node.id, node]));
  const afterNodes = new Map(next.nodes.map(node => [node.id, node]));
  const deletedNodeIds = project.nodes.filter(node => !afterNodes.has(node.id)).map(node => node.id);
  const addedNodeIds = next.nodes.filter(node => !beforeNodes.has(node.id)).map(node => node.id);
  const restoredNodeIds = args.action === "restore" ? addedNodeIds : [];
  const affected = new Set([...deletedNodeIds, ...addedNodeIds, ...memberIds]);
  for (const node of next.nodes) {
    const before = beforeNodes.get(node.id);
    if (
      !isDeepStrictEqual(before, node) ||
      (before && !isDeepStrictEqual(ancestorIds(before, beforeNodes), ancestorIds(node, afterNodes)))
    )
      affected.add(node.id);
  }

  const beforeEdges = new Map(project.edges.map(edge => [edge.id, edge]));
  const afterEdges = new Map(next.edges.map(edge => [edge.id, edge]));
  for (const edge of [...project.edges, ...next.edges]) {
    if (isDeepStrictEqual(beforeEdges.get(edge.id), afterEdges.get(edge.id))) continue;
    affected.add(edge.source);
    affected.add(edge.target);
    if (edge.sourceMemberId) affected.add(edge.sourceMemberId);
  }
  // Edge identity alone misses implicit stack-primary and anchored batch input
  // changes. Resolve every surviving input target in both graph projections.
  const referenceTargets = new Set(
    [...project.edges, ...next.edges].filter(edge => edge.role !== "derived").map(edge => edge.target),
  );
  for (const nodeId of referenceTargets)
    if (
      beforeNodes.has(nodeId) &&
      afterNodes.has(nodeId) &&
      !isDeepStrictEqual(orderedReferences(project, nodeId), orderedReferences(next, nodeId))
    )
      affected.add(nodeId);
  if (!["delete", "restore"].includes(args.action)) {
    const beforeBatches = resultBatchProjection(project).roots;
    const afterBatches = resultBatchProjection(next).roots;
    const batchState = (batch: ResultBatch | undefined) =>
      batch && { memberIds: batch.members.map(node => node.id), primaryIndex: batch.primaryIndex };
    for (const rootId of new Set([...beforeBatches.keys(), ...afterBatches.keys()])) {
      const before = beforeBatches.get(rootId),
        after = afterBatches.get(rootId);
      if (isDeepStrictEqual(batchState(before), batchState(after))) continue;
      for (const node of [...(before?.members ?? []), ...(after?.members ?? [])]) affected.add(node.id);
    }
    // Existing parents/stack boundaries also participate in structural edits,
    // even when their own persisted fields remain unchanged.
    for (const nodeId of [...affected]) {
      const before = beforeNodes.get(nodeId),
        after = afterNodes.get(nodeId);
      if (before) for (const id of ancestorIds(before, beforeNodes)) affected.add(id);
      if (after) for (const id of ancestorIds(after, afterNodes)) affected.add(id);
    }
  }
  const documentOrder = [...project.nodes.map(node => node.id), ...addedNodeIds];
  const plan = {
    command,
    affectedNodeIds: documentOrder.filter(nodeId => affected.has(nodeId)),
    deletedNodeIds,
    restoredNodeIds,
    ...(args.action === "group" || args.action === "stack" ? { createdNodeIds: addedNodeIds, groupId } : {}),
    ...(args.action === "add_to_group" ? { groupId: args.targetGroupId } : {}),
  };
  if (args.expectedScope && canvasLifecycleScope(project, args, plan, groupId) !== args.expectedScope)
    throw new ToolRecoveryError(
      "VERSION_CONFLICT",
      `本次操作依赖的节点、分组或连线已变化，请重新预检；未覆盖修改。相关节点：${plan.affectedNodeIds.slice(0, 30).join(", ")}`,
    );
  return plan;
}

/** Native UI dispatch guard. The caller must bind the project/revision and run
 * this synchronously inside the store's actual commit validation. Accept only
 * the shared helper's exact unstack command, including its original identities
 * and layout, then protect the same complete scope as the Agent path. */
export function assertCanvasUnstackCommand(project: Project, command: Command, stackId: string): void {
  const plan = planCanvasNodeLifecycle(project, {
    action: "unstack",
    nodeIds: [stackId],
    expectedRevision: project.revision,
  });
  if (!isDeepStrictEqual(command, plan.command)) throw new Error("取消堆叠命令与当前堆叠不一致，请重新读取后操作");
  assertLifecycleCommand(project, command, plan);
}

export function assertCanvasAddToGroupCommand(
  project: Project,
  command: Command,
  nodeIds: string[],
  targetGroupId: string,
): void {
  const plan = planCanvasNodeLifecycle(project, {
    action: "add_to_group",
    nodeIds,
    targetGroupId,
    expectedRevision: project.revision,
  });
  assertLifecycleCommand(project, command, plan);
}

function assertLifecycleCommand(project: Project, command: Command, plan: CanvasNodeLifecyclePlan) {
  if (!isDeepStrictEqual(command, plan.command)) throw new Error("容器操作与当前画布不一致，请重新读取后操作");
  const affected = new Set(plan.affectedNodeIds);
  if (project.nodes.some(node => affected.has(node.id) && node.locked)) throw new Error("节点、所属分组或堆叠已锁定");
  if (
    project.tasks.some(
      task =>
        (task.status === "queued" || task.status === "running") &&
        (affected.has(task.nodeId) ||
          (task.resultNodeId !== undefined && affected.has(task.resultNodeId)) ||
          task.resultNodeIds?.some(nodeId => affected.has(nodeId))),
    )
  )
    throw new Error("节点正在生成，完成后才能修改");
}
