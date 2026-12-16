import type { CanvasNode, Project, Command } from '../ipc/types';
import { resultBatchForRoot } from '../domain/result-batch';

/** Empty, failed, or orphaned candidates cannot represent a stack's main media. */
export function readyStackMember(project: Pick<Project, 'assets'>, member: CanvasNode): boolean {
  if (member.kind !== 'image' && member.kind !== 'video') return false;
  const asset = member.assetId ? project.assets[member.assetId] : undefined;
  return asset?.kind === member.kind;
}

type MediaProject = Pick<Project, 'nodes'> & Partial<Pick<Project, 'edges' | 'assets' | 'tasks'>>;

/** Resolve content, never replace the stable external slot ID with a member ID. */
export function primaryMedia(project: MediaProject, node: CanvasNode | undefined): CanvasNode | undefined {
  if (!node) return node;
  if (node.kind === 'image' && node.batchPrimaryIndex && project.edges && project.assets && project.tasks) {
    const batch = resultBatchForRoot(project as Pick<Project, 'nodes' | 'edges' | 'assets' | 'tasks'>, node.id);
    if (batch) return { ...node, assetId: batch.primary.assetId };
  }
  if (node.kind !== 'stack') return node;
  const members = project.nodes.filter(n => n.stackId === node.id);
  const preferred = members.find(n => n.id === node.stackPrimaryId) ?? members.at(-1);
  if (!project.assets || (preferred && readyStackMember(project as Pick<Project, 'assets'>, preferred)))
    return preferred;
  return (
    [...members].reverse().find(member => readyStackMember(project as Pick<Project, 'assets'>, member)) ?? preferred
  );
}

export function effectiveMediaNode(project: MediaProject, node: CanvasNode): CanvasNode {
  const primary = primaryMedia(project, node);
  return node.kind === 'stack' && primary
    ? {
        ...primary,
        id: node.id,
        stackId: undefined,
        x: node.x,
        y: node.y,
        width: node.width,
        height: node.height,
        title: node.title,
        locked: node.locked,
      }
    : (primary ?? node);
}

export function selectPrimaryCommand(
  project: Pick<Project, 'nodes' | 'assets'>,
  slotId: string,
  memberId: string,
): Command {
  const slot = project.nodes.find(n => n.id === slotId);
  const member = project.nodes.find(n => n.id === memberId && n.stackId === slotId);
  if (slot?.kind !== 'stack' || !member) throw new Error('候选素材已不存在');
  if (slot.locked) throw new Error('素材槽位已锁定');
  if (!readyStackMember(project, member)) throw new Error('候选节点没有可用素材，不能设为主图');
  return {
    type: 'patch_node',
    id: slotId,
    patch: { stackPrimaryId: memberId, width: (slot.height * member.width) / member.height },
  };
}
