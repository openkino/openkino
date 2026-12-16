import { applyCommand } from './domain';
import { createStackCommand } from './stacks';
import type { Project } from '../ipc/types';
import type { CanvasNode } from '../ipc/types';
import { favoriteSummary } from './favorite-title';

function shotKey(node: CanvasNode): string | undefined {
  return favoriteSummary(node.title)
    ?.split('_')
    .map(n => n.replace(/^0+(?=\d)/, ''))
    .join('_');
}

export function sameShotVideos(project: Project, sourceId: string) {
  const source = project.nodes.find(n => n.id === sourceId);
  const key = source && shotKey(source);
  if (!source || source.kind !== 'video' || source.stackId || !key) return [];
  return project.nodes.filter(
    n =>
      n.kind === 'video' &&
      !n.stackId &&
      n.parentId === source.parentId &&
      n.assetId &&
      project.assets[n.assetId]?.kind === 'video' &&
      shotKey(n) === key,
  );
}
/** O(N) linear precomputation of same-shot video counts across all unstacked video nodes. */
export function shotVideoCounts(project: Project): Map<string, number> {
  const buckets = new Map<string, string[]>();
  const counts = new Map<string, number>();
  for (const node of project.nodes) {
    if (node.kind !== 'video') continue;
    counts.set(node.id, 0);
    if (node.stackId || !node.assetId || project.assets[node.assetId]?.kind !== 'video') continue;
    const key = shotKey(node);
    if (!key) continue;
    const bucketKey = `${node.parentId ?? ''}\0${key}`;
    let list = buckets.get(bucketKey);
    if (!list) {
      list = [];
      buckets.set(bucketKey, list);
    }
    list.push(node.id);
  }
  for (const ids of buckets.values()) {
    for (const id of ids) counts.set(id, ids.length);
  }
  return counts;
}
export function createShotStack(project: Project, sourceId: string) {
  const members = sameShotVideos(project, sourceId);
  if (members.length < 2) throw new Error('没有找到同集、同场、同组的独立视频。');
  const plan = createStackCommand(
    project,
    members.map(n => n.id),
  );
  const source = members.find(n => n.id === sourceId) ?? members[0];
  const command = {
    type: 'batch' as const,
    commands: [
      plan.command,
      {
        type: 'patch_node' as const,
        id: plan.stackId,
        patch: {
          title: `组 ${shotKey(source)} · 视频版本`,
          stackInline: true,
          stackPrimaryId: source.id,
          x: source.x,
          y: source.y,
          width: source.width,
          height: source.height,
        },
      },
    ],
  };
  applyCommand(project, command);
  return { ...plan, command };
}
