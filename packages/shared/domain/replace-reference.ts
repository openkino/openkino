import { applyCommand } from './domain';
import { promptDocumentText, type PromptPart } from '../media/prompt-document';
import { orderedReferences } from './references';
import type { Command, GenerationReference, Project } from '../ipc/types';

export type ReferenceReplacement = { part: Exclude<PromptPart, { type: 'text' }>; label: string };
/** Text and the model's actual inputs commit together, never as independent saves. */
export function replaceReferenceCommand(
  project: Project,
  nodeId: string,
  replacement: ReferenceReplacement,
  next: GenerationReference,
  pending: Command[],
): Command {
  const staged = applyCommand(project, { type: 'batch', commands: pending });
  if (
    !orderedReferences(staged, nodeId).some(
      ref =>
        ref.edgeId === next.edgeId &&
        ref.sourceNodeId === next.sourceNodeId &&
        ref.role === next.role &&
        ref.assetId === next.assetId &&
        ref.text === next.text,
    )
  )
    throw new Error('所选引用已变化或不属于当前输入，请重新选择。');
  const node = staged.nodes.find(n => n.id === nodeId);
  const original = node?.promptDocument;
  if (
    !node ||
    !original ||
    !original.parts.some(
      p => p.type !== 'text' && p.id === replacement.part.id && JSON.stringify(p) === JSON.stringify(replacement.part),
    )
  )
    throw new Error('引用或提示词已改变，请重新选择，未覆盖当前输入。');
  const document = {
    ...original,
    parts: original.parts.map((part): PromptPart =>
      part.type !== 'text' && part.id === replacement.part.id
        ? {
            type: 'reference',
            id: part.id,
            edgeId: next.edgeId,
            sourceNodeId: next.sourceNodeId,
            label: replacement.label.slice(0, 200),
          }
        : part,
    ),
  };
  const commands: Command[] = [...pending];
  const previous = replacement.part;
  if (
    previous.type === 'reference' &&
    previous.edgeId !== next.edgeId &&
    !document.parts.some(
      p => p.type === 'reference' && p.edgeId === previous.edgeId && p.sourceNodeId === previous.sourceNodeId,
    ) &&
    staged.edges.some(e => e.id === previous.edgeId && e.source === previous.sourceNodeId && e.target === nodeId)
  )
    commands.push({ type: 'delete_edges', ids: [previous.edgeId] });
  commands.push({
    type: 'set_node_prompt',
    nodeId,
    prompt: promptDocumentText(document),
    promptDocument: document,
    expected: { prompt: node.prompt ?? null, promptDocument: original },
  });
  return { type: 'batch', commands };
}
