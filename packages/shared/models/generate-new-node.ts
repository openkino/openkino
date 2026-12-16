import { applyCommand, duplicateNodes } from "../domain/domain";
import { createStackCommand, createAddStackMemberCommand } from "../domain/stacks";
import type { Project } from "../ipc/types";
import { obsoleteReferenceEdges } from "../domain/obsolete-references";

/** Retain input identities/order, never reuse the original result or output links. */
export function createGenerationCopy(project: Project, nodeId: string, stackWithSource = false) {
  const source = project.nodes.find(node => node.id === nodeId);
  if (!source || !["image", "video", "audio"].includes(source.kind))
    throw new Error("仅图片、视频和音频支持生成到新节点");
  if (obsoleteReferenceEdges(project, nodeId, source.promptDocument).length)
    throw new Error("存在已移除的历史引用，请先保存提示词再生成新节点。");
  const copy = duplicateNodes(project, [nodeId], { x: source.width + 80, y: 0 }, { preserveInputs: true });
  if (copy.command.type !== "batch") throw new Error("无效的复制操作");
  for (const command of copy.command.commands) {
    if (command.type !== "create_node") continue;
    const node = command.node;
    delete node.assetId;
    delete node.mediaVersionAssetIds;
    delete node.mediaOrigin;
    delete node.favoriteVideo;
    delete node.favoriteImage;
    delete node.favoriteAudio;
    delete node.favoriteText;
    delete node.stackId;
    delete node.stackInline;
    delete node.stackPrimaryId;
    delete node.locked;
    // New attempts are independent of the source's enclosing group/stack.
    delete node.parentId;
    node.title = `${source.title} · 新一版`;
    while (
      project.nodes.some(
        other =>
          node.x < other.x + other.width + 32 &&
          node.x + node.width + 32 > other.x &&
          node.y < other.y + other.height + 32 &&
          node.y + node.height + 32 > other.y,
      )
    )
      node.y += node.height + 80;
  }
  if (stackWithSource && source.kind !== "audio") {
    const copied = applyCommand(project, copy.command);
    if (source.stackId) {
      copy.command.commands.push(createAddStackMemberCommand(copied, source.stackId, copy.nodeIds[0]));
      copy.command.commands.push({ type: "patch_node", id: source.stackId, patch: { stackInline: true } });
    } else {
      const stack = createStackCommand(copied, [source.id, ...copy.nodeIds]);
      copy.command.commands.push(stack.command, {
        type: "patch_node",
        id: stack.stackId,
        patch: {
          title: source.title,
          x: source.x,
          y: source.y,
          width: source.width,
          height: source.height,
          stackInline: true,
          stackPrimaryId: source.id,
          ...(source.parentId ? { parentId: source.parentId } : {}),
        },
      });
    }
    applyCommand(project, copy.command);
  }
  return copy;
}
