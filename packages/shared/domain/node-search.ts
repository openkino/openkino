import type { CanvasNode, Project } from '../ipc/types';
import { annotationProjection } from './node-annotation';

export const NODE_SEARCH_FILTERS = ['all', 'image', 'video', 'text', 'audio', 'group', 'stack'] as const;
export type NodeSearchFilter = (typeof NODE_SEARCH_FILTERS)[number];
/** Only changes to matching or canvas order invalidate loaded native pages. */
export function nodeSearchChanged(before: Project, after: Project): boolean {
  if (before.id !== after.id || before.nodes.length !== after.nodes.length) return true;
  return after.nodes.some((node, index) => {
    const previous = before.nodes[index];
    return (
      ['id', 'kind', 'title', 'prompt', 'text'].some(
        field => previous[field as keyof CanvasNode] !== node[field as keyof CanvasNode],
      ) ||
      JSON.stringify(annotationProjection(previous, before.nodes)) !==
        JSON.stringify(annotationProjection(node, after.nodes)) ||
      (previous.assetId ? before.assets[previous.assetId]?.name : undefined) !==
        (node.assetId ? after.assets[node.assetId]?.name : undefined)
    );
  });
}
/** New additions first; reverse a filtered copy without changing canvas order. */
export function searchProjectNodes(
  project: Pick<Project, 'nodes' | 'assets'>,
  query: string,
  filter: NodeSearchFilter = 'all',
): CanvasNode[] {
  const needle = query.trim().normalize('NFC').toLowerCase();
  return project.nodes
    .filter(
      node =>
        (filter === 'all' || node.kind === filter) &&
        (!needle ||
          [
            ...[
              annotationProjection(node, project.nodes).description,
              annotationProjection(node, project.nodes).annotationTags,
              annotationProjection(node, project.nodes).category,
              annotationProjection(node, project.nodes).purpose,
            ],
            node.title,
            node.prompt,
            node.text,
            node.assetId ? project.assets[node.assetId]?.name : undefined,
          ].some(value => value?.normalize('NFC').toLowerCase().includes(needle))),
    )
    .reverse();
}
