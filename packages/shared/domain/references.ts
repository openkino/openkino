import type { GenerationReference, NodeKind, Project } from "../ipc/types";
import { primaryMedia } from "../media/media-slot";
import { resultBatchForRoot, resultBatchProjection } from "./result-batch";

/** Unconnected candidates are only suggestions, never submitted provider inputs. */
export function canvasMentionReferences(project: Project, nodeId: string): GenerationReference[] {
  const connected = orderedReferences(project, nodeId);
  const seen = new Set(connected.map(ref => ref.sourceNodeId));
  const batches = resultBatchProjection(project);
  return [
    ...connected,
    ...project.nodes.flatMap<GenerationReference>(node => {
      if (batches.hidden.has(node.id)) return [];
      const media = primaryMedia(project, node);
      if (
        node.stackId ||
        !media ||
        (node.id === nodeId && !media.assetId) ||
        !["image", "video", "audio", "text"].includes(media.kind)
      )
        return [];
      const candidates: GenerationReference[] = [];
      const connectedToNode = connected.filter(ref => ref.sourceNodeId === node.id);
      const batch = batches.roots.get(node.id);
      if (batch) {
        // Address every saved output through the stable canvas anchor. A child
        // edge would make the hidden result independently visible again.
        for (const [index, member] of batch.members.entries()) {
          if (connectedToNode.some(ref => ref.sourceOutputIndex === index)) continue;
          if (!member.assetId || !project.assets[member.assetId]) continue;
          candidates.push({
            edgeId: `canvas-candidate:${node.id}:output:${index}`,
            sourceNodeId: node.id,
            sourceOutputIndex: index,
            role: "reference",
            assetId: member.assetId,
          });
        }
        return candidates;
      }
      const primaryAlreadyConnected =
        node.kind === "stack" ? connectedToNode.some(ref => !ref.sourceMemberId) : seen.has(node.id);
      if (
        !primaryAlreadyConnected &&
        (media.kind === "text" ? Boolean(media.text?.trim()) : Boolean(media.assetId && project.assets[media.assetId]))
      )
        candidates.push({
          edgeId: `canvas-candidate:${node.id}`,
          sourceNodeId: node.id,
          role: "reference",
          ...(media.kind === "text" ? { text: media.text } : { assetId: media.assetId }),
        });
      if (node.kind === "stack")
        for (const member of project.nodes.filter(
          item => item.stackId === node.id && item.assetId && project.assets[item.assetId],
        ))
          if (!connectedToNode.some(ref => ref.sourceMemberId === member.id))
            candidates.push({
              edgeId: `canvas-candidate:${node.id}:${member.id}`,
              sourceNodeId: node.id,
              sourceMemberId: member.id,
              role: "reference",
              assetId: member.assetId,
            });
      return candidates;
    }),
  ];
}

/** A single video input can be a first frame; several inputs are references,
 * not several contradictory first frames. Provider capability checks still apply. */
export function initialReferenceRole(kind: NodeKind, sourceCount: number): GenerationReference["role"] {
  return kind === "video" && sourceCount === 1 ? "first-frame" : "reference";
}

/** The filtered document edge order is the input order. Do not sort or dedupe
 * slots: model positions and first/last-frame roles carry distinct meaning.
 * Caller validates the project; missing assets remain explicitly unresolved. */
export function orderedReferences(
  project: Pick<Project, "nodes" | "edges"> & Partial<Pick<Project, "assets" | "tasks">>,
  nodeId: string,
): GenerationReference[] {
  const nodes = new Map(project.nodes.map(node => [node.id, node]));
  const complete = project.assets && project.tasks ? (project as Project) : undefined;
  return project.edges
    .filter(edge => edge.target === nodeId && edge.role !== "derived")
    .map(edge => {
      // Invalid fixed members remain unresolved, never silently fall back to
      // another primary. The project validator rejects them on load/write.
      const fixed = edge.sourceMemberId ? nodes.get(edge.sourceMemberId) : undefined;
      const batch =
        edge.sourceOutputIndex !== undefined && complete ? resultBatchForRoot(complete, edge.source) : undefined;
      const media = edge.sourceMemberId
        ? fixed?.stackId === edge.source && nodes.get(edge.source)?.kind === "stack"
          ? fixed
          : undefined
        : edge.sourceOutputIndex !== undefined
          ? // Resolve only a saved batch slot; a missing output stays unresolved.
            batch?.members[edge.sourceOutputIndex]
          : primaryMedia(project, nodes.get(edge.source));
      return {
        edgeId: edge.id,
        sourceNodeId: edge.source,
        role: edge.role as GenerationReference["role"],
        ...(edge.sourceMemberId ? { sourceMemberId: edge.sourceMemberId } : {}),
        ...(edge.sourceOutputIndex !== undefined ? { sourceOutputIndex: edge.sourceOutputIndex } : {}),
        ...(media?.assetId ? { assetId: media.assetId } : {}),
        ...(media?.kind === "text" ? { text: media.text ?? "" } : {}),
      };
    });
}

/** Structural edits must not change a surviving node's actual inputs through
 * implicit batch/primary resolution while leaving its edges untouched. An
 * explicit empty-slot refill may resolve only that slot's existing unresolved
 * references to the added member's already saved asset. */
export function assertReferenceInputsUnchanged(
  before: Project,
  after: Project,
  emptyStackFill?: { stackId: string; memberId: string },
): void {
  const beforeIds = new Set(before.nodes.map(node => node.id));
  const afterNodes = new Map(after.nodes.map(node => [node.id, node]));
  const member = emptyStackFill && before.nodes.find(node => node.id === emptyStackFill.memberId);
  const nextMember = member && afterNodes.get(member.id);
  const fillAssetId =
    emptyStackFill &&
    member?.assetId &&
    !member.stackId &&
    before.assets[member.assetId]?.kind === member.kind &&
    before.nodes.some(node => node.id === emptyStackFill.stackId && node.kind === "stack") &&
    !before.nodes.some(node => node.stackId === emptyStackFill.stackId) &&
    afterNodes.get(emptyStackFill.stackId)?.kind === "stack" &&
    after.nodes.filter(node => node.stackId === emptyStackFill.stackId).length === 1 &&
    nextMember?.stackId === emptyStackFill.stackId &&
    nextMember.assetId === member.assetId
      ? member.assetId
      : undefined;
  const targets = new Set(
    [...before.edges, ...after.edges].filter(edge => edge.role !== "derived").map(edge => edge.target),
  );
  for (const nodeId of targets) {
    if (!beforeIds.has(nodeId) || !afterNodes.has(nodeId)) continue;
    const expected = orderedReferences(before, nodeId).map(reference =>
      fillAssetId &&
      reference.sourceNodeId === emptyStackFill!.stackId &&
      reference.assetId === undefined &&
      reference.text === undefined &&
      reference.sourceMemberId === undefined &&
      reference.sourceOutputIndex === undefined
        ? { ...reference, assetId: fillAssetId }
        : reference,
    );
    if (JSON.stringify(expected) !== JSON.stringify(orderedReferences(after, nodeId)))
      throw new Error(
        `操作会改变节点「${afterNodes.get(nodeId)!.title}」(${nodeId}) 的引用输入，请先调整引用；本次操作未执行`,
      );
  }
}
