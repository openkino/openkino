import type { Project } from '../ipc/types';

/** Existing frame nodes are reusable across composers, even if renamed video sources differ. */
export function findFrameReference(project: Project, assetId: string, frame: 'first' | 'last') {
  const suffix = frame === 'first' ? ' · 首帧' : ' · 尾帧';
  return project.nodes.find(node => {
    const asset = node.assetId && project.assets[node.assetId];
    return (
      node.kind === 'image' &&
      asset &&
      asset.source === 'edit' &&
      asset.sourceAssetId === assetId &&
      (node.id.startsWith(`frame-ref-${frame}-`) || (node.title.endsWith(suffix) && asset.name.endsWith('-frame.png')))
    );
  });
}
