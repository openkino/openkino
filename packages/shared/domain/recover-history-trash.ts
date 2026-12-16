import { createNode } from './domain';
import type { Command, Project } from '../ipc/types';

/** Conservative recovery: only successful outputs whose result node is gone.
 * No inferred graph/position; a labelled reconstructed node is archived atomically. */
export function recoverHistoryTrash(project: Project): { command: Command; count: number } {
  const live = new Set(project.nodes.map(n => n.id));
  const owned = new Set(
    [...project.nodes, ...(project.trash ?? []).flatMap(e => e.nodes)].map(n => n.assetId).filter(Boolean),
  );
  const commands: Command[] = [];
  let count = 0;
  for (const task of project.tasks) {
    if (task.status !== 'succeeded' || task.kind === 'text' || live.has(task.resultNodeId ?? task.nodeId)) continue;
    for (const assetId of task.resultAssetIds) {
      const asset = project.assets[assetId];
      if (!asset || owned.has(assetId)) continue;
      const node = createNode(task.kind, (count % 4) * 360, Math.floor(count / 4) * 300);
      node.title = `历史生成恢复 · ${asset.name}`.slice(0, 200);
      node.assetId = assetId;
      node.prompt = task.prompt;
      node.config = structuredClone(task.config);
      // Exact reference identities are unavailable; do not silently attach substitutes.
      if (task.promptDocument) node.promptDocument = structuredClone(task.promptDocument);
      commands.push({ type: 'create_node', node }, { type: 'delete_nodes', ids: [node.id] });
      owned.add(assetId);
      count++;
      if (count === 400) return { command: { type: 'batch', commands }, count };
    }
  }
  return { command: { type: 'batch', commands }, count };
}
