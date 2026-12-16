import type { PromptDocument } from '../media/prompt-document';
import type { Project } from '../ipc/types';

/** Only exact bindings formerly authored as mentions are eligible. Names and
 * asset IDs are not provenance; unrelated/manual attachments remain intact. */
export function obsoleteReferenceEdges(project: Project, nodeId: string, next?: PromptDocument): string[] {
  const node = project.nodes.find(n => n.id === nodeId);
  if (!node) return [];
  const documents = [
    node.promptDocument,
    ...project.tasks.filter(t => (t.resultNodeId ?? t.nodeId) === nodeId).map(t => t.promptDocument),
  ];
  const prior = new Set(
    documents.flatMap(
      d => d?.parts.flatMap(p => (p.type === 'reference' ? [JSON.stringify([p.edgeId, p.sourceNodeId])] : [])) ?? [],
    ),
  );
  const active = new Set(
    next?.parts.flatMap(p => (p.type === 'reference' ? [JSON.stringify([p.edgeId, p.sourceNodeId])] : [])) ?? [],
  );
  return project.edges
    .filter(
      e =>
        e.target === nodeId &&
        e.role !== 'derived' &&
        prior.has(JSON.stringify([e.id, e.source])) &&
        !active.has(JSON.stringify([e.id, e.source])),
    )
    .map(e => e.id);
}
