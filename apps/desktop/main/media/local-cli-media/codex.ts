import { codexImageStatus, readCodexImageResult, runCodexImage } from "../../generation/codex-image";
import type { LocalCliAdapter } from "./types";

export const codexAdapter: LocalCliAdapter = {
  cli: "codex",
  status: codexImageStatus,
  async run(request) {
    const result = await runCodexImage({
      taskId: request.taskId,
      directory: request.directory,
      assetDirectory: request.assetDirectory,
      prompt: request.prompt,
      imagePaths: request.references.map(reference => reference.path),
      signal: request.signal,
      onStage: request.onStage,
      onIdentity: request.onIdentity,
      beforeSubmit: request.beforeSubmit,
    });
    return { file: result.file, requestId: result.threadId, model: result.model };
  },
  async readResult(directory) {
    const result = await readCodexImageResult(directory);
    return { file: result.file, requestId: result.threadId, model: result.model };
  },
};
