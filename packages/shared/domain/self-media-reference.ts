import { createNode } from './domain';
import { primaryMedia } from '../media/media-slot';
import type { Command, Project } from '../ipc/types';

/** Freeze the existing asset in a separate source node instead of creating a self-loop. */
export function selfMediaReference(project: Project, nodeId: string, selectedAssetId?: string) {
  const source = project.nodes.find(n => n.id === nodeId);
  const selected = primaryMedia(project, source);
  const assetId = selectedAssetId ?? selected?.assetId;
  const asset = assetId && project.assets[assetId];
  if (!source || !asset || asset.kind === 'font' || asset.kind === 'model')
    throw new Error('当前节点还没有可引用的媒体结果');
  const snapshot = createNode(asset.kind, source.x - source.width - 80, source.y);
  snapshot.assetId = asset.id;
  snapshot.title = `${source.title} · 旧结果参考`.slice(0, 200);
  snapshot.width = source.width;
  snapshot.height = source.height;
  return { node: snapshot, command: { type: 'create_node', node: snapshot } as Command };
}
