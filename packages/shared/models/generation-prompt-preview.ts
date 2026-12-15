import type { CanvasNode, Project } from "../ipc/types";
import { PromptIssue } from "../media/prompt-issue";
import { buildGenerationPrompt } from "./generation-prompt";
import { orderedReferences } from "../domain/references";
import { obsoleteReferenceEdges } from "../domain/obsolete-references";

/** Read-only and local. Uses the submission compiler; never truncates or summarizes inputs. */
export function generationPromptPreview(project: Project, node: CanvasNode) {
  const references = orderedReferences(project, node.id);
  const authoredPrompt = node.prompt ?? "";
  const sources = references.map((reference, index) => ({
    ...reference,
    position: index + 1,
    title: project.nodes.find(source => source.id === reference.sourceNodeId)?.title ?? reference.sourceNodeId,
    textLength: reference.text?.length,
  }));
  let compiledPrompt: string | null = null;

  try {
    if (!node.config || !["image", "video", "audio", "text"].includes(node.kind))
      throw new PromptIssue("promptIssue.noTarget");
    if (obsoleteReferenceEdges(project, node.id, node.promptDocument).length)
      throw new PromptIssue("promptIssue.obsolete");
    compiledPrompt = buildGenerationPrompt(
      authoredPrompt,
      references,
      node.config.model,
      node.promptDocument,
      project.assets,
    );
  } catch (error) {
    return {
      authoredPrompt,
      sources,
      compiledPrompt: null,
      length: null,
      unit: "UTF-16" as const,
      error: error instanceof Error ? error.message : String(error),
      errorCopy: error instanceof PromptIssue ? error.copy : undefined,
      scope: "persisted" as const,
      submitsGeneration: false as const,
    };
  }
  return {
    authoredPrompt,
    sources,
    compiledPrompt,
    length: compiledPrompt?.length ?? null,
    unit: "UTF-16" as const,
    error: undefined,
    errorCopy: undefined,
    scope: "persisted" as const,
    submitsGeneration: false as const,
  };
}
