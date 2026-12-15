import type { CanvasNode, Command, MediaAsset, Project } from "../ipc/types";
import { imageNodeFit } from "./image-node-fit";

/** Known versions plus actual local-edit ancestors; masks are never history candidates. */
export function mediaVersionIds(project: Project, node: CanvasNode): string[] {
  const ids = new Set<string>([
    ...(node.mediaVersionAssetIds ?? []),
    ...project.tasks
      .filter(task => task.nodeId === node.id || task.resultNodeId === node.id || task.resultNodeIds?.includes(node.id))
      .flatMap(task => task.resultAssetIds),
    ...(node.assetId ? [node.assetId] : []),
  ]);
  if (node.kind === "image") {
    let current = node.assetId;
    const seen = new Set<string>();
    while (current && !seen.has(current)) {
      seen.add(current);
      const asset = project.assets[current];
      if (!asset || asset.kind !== "image") break;
      ids.add(current);
      current = asset.doodleLayer?.baseAssetId ?? asset.sourceAssetId;
    }
  }
  return [...ids]
    .filter(id => project.assets[id]?.kind === node.kind)
    .sort((a, b) => project.assets[a].createdAt.localeCompare(project.assets[b].createdAt));
}

function assertVersionable(project: Project, node: CanvasNode) {
  const pending = [node],
    seen = new Set<string>();
  while (pending.length) {
    const item = pending.pop()!;
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    if (item.locked) throw new Error("节点或所属容器已锁定，不能采用版本");
    for (const id of [item.parentId, item.stackId]) {
      const parent = project.nodes.find(n => n.id === id);
      if (parent) pending.push(parent);
    }
  }
  if (
    project.tasks.some(
      task =>
        ["running", "queued"].includes(task.status) &&
        (task.nodeId === node.id || task.resultNodeId === node.id || task.resultNodeIds?.includes(node.id)),
    )
  )
    throw new Error("节点正在生成，完成后才能采用版本");
}

export function adoptMediaVersionCommand(
  project: Project,
  nodeId: string,
  assetId: string,
  expectedAssetId: string,
): Command {
  const node = project.nodes.find(item => item.id === nodeId);
  if (!node || !["image", "video", "audio"].includes(node.kind) || node.assetId !== expectedAssetId)
    throw new Error("当前媒体已变化，请重新读取版本");
  assertVersionable(project, node);
  const ids = mediaVersionIds(project, node),
    asset = project.assets[assetId];
  if (!asset || !ids.includes(assetId)) throw new Error("此素材不是该节点的已知版本");
  return {
    type: "patch_node",
    id: nodeId,
    patch: {
      assetId,
      mediaVersionAssetIds: ids,
      ...imageNodeFit(node, asset),
    },
  };
}

/** A media file made outside a task (e.g. re-rendered from code) becomes the node's newest version. */
export function addMediaVersionCommand(project: Project, nodeId: string, asset: MediaAsset): Command {
  const node = project.nodes.find(item => item.id === nodeId);
  if (!node || !["image", "video", "audio"].includes(node.kind)) throw new Error("只能给图片、视频或音频节点添加版本");
  if (node.kind !== asset.kind) throw new Error(`新版本是${asset.kind}，节点是${node.kind}`);
  assertVersionable(project, node);
  return {
    type: "patch_node",
    id: nodeId,
    patch: {
      assetId: asset.id,
      mediaVersionAssetIds: [...mediaVersionIds(project, node), asset.id],
      ...imageNodeFit(node, asset),
    },
  };
}
