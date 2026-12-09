import { createNode } from "../domain/domain";
import { remapPromptDocument } from "../media/prompt-document";
import { placeGeneratedOutput } from "../domain/canvas-output-placement";
import type {
  CanvasNode,
  Project,
  GenerationTask,
  MediaAsset,
  CanvasEdge,
  Command,
} from "../ipc/types";
import { imageNodeFit } from "../media/image-node-fit";
export { imageNodeFit } from "../media/image-node-fit";

export function detachedImageResult(
  project: Project,
  source: CanvasNode,
  task: GenerationTask,
  asset: MediaAsset,
) {
  const output = createNode("image");
  const references = task.inputReferences ?? [];
  const inputs: CanvasEdge[] = references.map((reference) => ({
    id: crypto.randomUUID(),
    source: reference.sourceNodeId,
    target: output.id,
    role: reference.role,
    ...(reference.sourceMemberId
      ? { sourceMemberId: reference.sourceMemberId }
      : {}),
    ...(reference.sourceOutputIndex !== undefined
      ? { sourceOutputIndex: reference.sourceOutputIndex }
      : {}),
  }));
  Object.assign(output, {
    title: `${source.title} · 生成结果`,
    prompt: task.prompt,
    config: { ...structuredClone(task.config), count: 1 },
    width: source.width,
    height: source.height,
    assetId: asset.id,
    ...imageNodeFit({ ...source, x: output.x, y: output.y }, asset),
    ...(source.parentId ? { parentId: source.parentId } : {}),
    ...(source.stackId ? { stackId: source.stackId } : {}),
    ...(task.promptDocument
      ? {
          promptDocument: remapPromptDocument(
            task.promptDocument,
            new Map(
              references.map((reference) => [
                reference.sourceNodeId,
                reference.sourceNodeId,
              ]),
            ),
            new Map(
              references.map((reference, index) => [
                reference.edgeId,
                inputs[index].id,
              ]),
            ),
          ),
        }
      : {}),
  });
  const { node: placed, commands } = placeGeneratedOutput(project, source, output);
  const edge: CanvasEdge = {
    id: crypto.randomUUID(),
    source: source.id,
    target: output.id,
    role: "derived",
  };
  const command: Command = {
    type: "batch",
    commands: [
      ...commands,
      { type: "connect", edge },
      ...inputs.map((input) => ({ type: "connect" as const, edge: input })),
    ],
  };
  return { output: placed, edge, command };
}
