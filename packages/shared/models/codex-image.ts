import type { GenerationConfig, GenerationReference } from "../ipc/types";
import type { LocalCliMediaDescriptor, LocalCliStatus } from "../media/local-cli-media";

export const CODEX_IMAGE_MODEL = "local/codex/image-generation";
export const CODEX_IMAGE_MAX_REFERENCES = 8;
export const CODEX_IMAGE_PRESET = {
  id: CODEX_IMAGE_MODEL,
  aliases: [] as string[],
  label: "Codex 生图",
  kind: "image" as const,
  provider: "local_cli" as const,
  ratios: ["auto"],
  resolutions: ["1K"],
  durations: [5],
  counts: [1],
  modes: ["标准"],
  references: "images" as const,
};
export type CodexImageStatus = LocalCliStatus;

export function assertCodexImageInput(
  kind: string,
  config: GenerationConfig,
  prompt: string,
  references: readonly GenerationReference[],
) {
  if (
    kind !== "image" ||
    config.provider !== "local_cli" ||
    config.model !== CODEX_IMAGE_MODEL ||
    config.count !== 1 ||
    config.ratio !== "auto" ||
    config.resolution !== "1K" ||
    config.mode !== "标准" ||
    config.inpaint ||
    config.draft !== undefined
  )
    throw new Error("本机 Codex 当前支持单张图片、自动比例、1K 尺寸和普通参考图编辑。");
  if (!prompt.trim()) throw new Error("Codex 图片提示词不能为空。");
  const images = references.filter(reference => reference.text === undefined);
  if (images.some(reference => !reference.assetId || reference.role !== "reference"))
    throw new Error("本机 Codex 仅接受已保存图片的普通参考连线。");
}

export const CODEX_LOCAL_CLI: LocalCliMediaDescriptor = {
  cli: "codex",
  label: "本机 Codex",
  presets: [CODEX_IMAGE_PRESET],
  assertInput: assertCodexImageInput,
  billingText: () => "本机 Codex 额度 · 1 张",
};
