import type { CanvasEdge, CanvasNode } from '../../../../packages/shared/ipc/types';

/** Paint stack references at the visible container and folder contents at their folder card, without rewriting inputs.
 * A hidden endpoint with no card (outside the opened folder, or a hidden batch candidate) drops the wire. */
export function canvasEdgeProjection(
  edges: readonly CanvasEdge[],
  nodes: readonly CanvasNode[],
  hidden: ReadonlySet<string>,
  cardOf?: ReadonlyMap<string, string>,
) {
  const byId = new Map(nodes.map(node => [node.id, node]));
  const seen = new Set<string>();
  const visible = (node: CanvasNode) => {
    if (!hidden.has(node.id)) return node.stackId ? byId.get(node.stackId) : node;
    const card = cardOf?.get(node.id);
    return card ? byId.get(card) : undefined;
  };
  return edges.flatMap(edge => {
    const a = byId.get(edge.source),
      b = byId.get(edge.target);
    if (!a || !b) return [];
    const source = visible(a),
      target = visible(b);
    if (!source || !target || source.id === target.id) return [];
    const projected = source.id !== a.id || target.id !== b.id;
    if (projected) {
      // Shared inputs copied to each candidate form one visible group wire.
      // Fixed versions, output slots and frame roles remain distinguishable.
      const key = JSON.stringify([
        source.id,
        target.id,
        edge.role,
        a.stackId ? a.id : edge.sourceMemberId,
        edge.sourceOutputIndex,
        edge.storyRelation,
      ]);
      if (seen.has(key)) return [];
      seen.add(key);
    }
    return [{ edge, source, target, projected }];
  });
}
