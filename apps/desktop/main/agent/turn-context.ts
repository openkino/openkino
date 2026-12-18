import type { AgentUserReference } from '../../../../packages/shared/ipc/agent-chat-contract';
import type { NodeKind, Project } from '../../../../packages/shared/ipc/types';

export interface TurnSelection {
  nodeIds: readonly string[];
  playheadFrame?: number;
}

export type TurnReference = AgentUserReference;

export interface BuildTurnContextInput {
  selection: TurnSelection;
  /** The node the user has open over the canvas (media preview, text document or edit timeline). */
  viewingNodeId?: string;
  references: readonly TurnReference[];
  project: Project;
}

const referenceCategory = (kind: NodeKind): string => kind;

export function buildTurnContext({ selection, viewingNodeId, references, project }: BuildTurnContextInput): string {
  const nodes = new Map(project.nodes.map(node => [node.id, node]));
  const lines = [
    '<editor_state>',
    '[canvas]',
    `projectId=${JSON.stringify(project.id)}`,
    `projectName=${JSON.stringify(project.name)}`,
    `revision=${project.revision}`,
    `viewport=${JSON.stringify(project.viewport)}`,
    `selectedNodeIds=${JSON.stringify(selection.nodeIds)}`,
  ];

  if (selection.playheadFrame !== undefined) {
    lines.push(`playheadFrame=${selection.playheadFrame}`);
  }

  lines.push('selected:');
  for (const nodeId of selection.nodeIds) {
    const node = nodes.get(nodeId);
    if (!node) continue;
    lines.push(`- id=${JSON.stringify(node.id)} title=${JSON.stringify(node.title)} kind=${node.kind}`);
  }
  const viewing = viewingNodeId ? nodes.get(viewingNodeId) : undefined;
  if (viewing) {
    lines.push(
      'viewing (open over the canvas right now; "this" in the user\'s message most likely means it):',
      `- id=${JSON.stringify(viewing.id)} title=${JSON.stringify(viewing.title)} kind=${viewing.kind}${viewing.assetId ? ` asset=${JSON.stringify(viewing.assetId)}` : ''}`,
    );
  }
  lines.push('</editor_state>', '', '<user_references>');

  const seen = new Set<string>();
  references
    .filter(ref => !seen.has(ref.nodeId) && seen.add(ref.nodeId))
    .forEach((reference, index) => {
      const node = nodes.get(reference.nodeId);
      if (!node) throw new Error(`Unavailable reference: ${reference.nodeId}`);
      const category = referenceCategory(node.kind);
      const assetPart = node.assetId ? `, asset: ${node.assetId}` : '';
      const rolePart = reference.role ? `, role: ${reference.role}` : '';
      lines.push(`${index + 1}. @[${node.title}] → ${category} (item: ${node.id}${assetPart}${rolePart})`);
      lines.push(
        `   canonical: ${JSON.stringify({
          category,
          displayName: node.title,
          id: node.id,
          metadata: {
            nodeId: node.id,
            kind: node.kind,
            ...(reference.revision
              ? { revision: reference.revision, ...(node.kind === 'text' ? { text: node.text } : {}) }
              : {}),
            ...(node.assetId ? { assetId: node.assetId } : {}),
            ...(reference.role ? { role: reference.role } : {}),
          },
          type: 'item',
        })}`,
      );
    });

  lines.push('</user_references>');
  return lines.join('\n');
}
