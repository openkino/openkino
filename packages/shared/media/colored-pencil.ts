import { createNode } from "../domain/domain";
import { generationModel, generationPreflightIssue } from "../models/generation-ui";
import { effectiveMediaNode } from "./media-slot";
import { duplicateOffsetNearSource } from "./media-placement";
import { resultBatchProjection, resultBatchForRoot } from "../domain/result-batch";
import type { Command, GenerationConfig, Project } from "../ipc/types";

export const COLORED_PENCIL_PROMPT =
  "将参考图片转换为细腻的手绘彩铅画。严格保留原图的主体身份、五官、发型、服装、姿态、物体数量、各视角排列、构图和画幅比例，不增删主体、不裁切、不改变人物年龄。使用清晰轻柔的铅笔轮廓线、细密的彩色铅笔排线、自然叠色和轻微纸张纹理，色彩忠于原图，明暗柔和，细节准确。背景保留原图布局；白底保持干净的白色画纸。不要油画、水彩、动漫夸张、粗黑描边、文字或水印。";

/** Prepare an ordinary image generation draft; submitting stays explicit. */
export const MINIMAL_SKETCH_PROMPT =
  "将参考图转成手绘极简构图草图，用于后续生成的位置与动作参考。保留画幅比例、相机视角、主体数量、主体位置、大小关系、姿态、行动方向和主要空间结构。用少量清晰的黑灰色轮廓线和简单几何形状表达，人物用无五官的简化人形，背景只保留主要轮廓，白色背景、大量留白。去掉照片质感、颜色、材质、光影、纹理、服装花纹、面部身份特征及非必要装饰，不描摹细节。不要彩铅排线、写实素描、复杂阴影、文字、水印，不增加原图不存在的主体。";

export function coloredPencilCommand(
  project: Project,
  sourceId: string,
  expectedAssetId: string | undefined,
  config: GenerationConfig,
  style: "colored-pencil" | "minimal-sketch" = "colored-pencil",
) {
  const source = project.nodes.find(node => node.id === sourceId);
  const media = source && effectiveMediaNode(project, source);
  const asset = media?.assetId && project.assets[media.assetId];
  if (!source || media?.kind !== "image" || !asset || asset.kind !== "image" || asset.id !== expectedAssetId)
    throw new Error("原图已变化或不可用，请重新选择图片。");
  const hidden = resultBatchProjection(project).hidden;
  const node = createNode("image", source.x, source.y);
  node.title = style === "minimal-sketch" ? "手绘极简" : "彩铅画";
  node.prompt = style === "minimal-sketch" ? MINIMAL_SKETCH_PROMPT : COLORED_PENCIL_PROMPT;
  const preset = generationModel("image", config.model);
  const ratios: readonly string[] =
    config.provider === "mock"
      ? ["1:1", "16:9", "9:16", "4:3", "3:4", "3:2", "2:3", "21:9"]
      : (preset?.ratios ?? [config.ratio]);
  const aspect = asset.width && asset.height ? asset.width / asset.height : source.width / source.height;
  const numeric = ratios.filter(ratio => /^\d+:\d+$/.test(ratio));
  const distance = (ratio: string) => {
    const [w, h] = ratio.split(":").map(Number);
    return Math.abs(Math.log(w / h / aspect));
  };
  const ratio = ratios.includes("auto")
    ? "auto"
    : ([...numeric].sort((a, b) => distance(a) - distance(b))[0] ?? config.ratio);
  // Carry only normal generation settings, never an old mask payload.
  node.config = {
    provider: config.provider,
    model: config.model,
    resolution: config.resolution,
    duration: config.duration,
    mode: "标准",
    count: 1,
    ratio,
  };
  node.height = 200;
  node.width = 200 * aspect;
  const offset = duplicateOffsetNearSource(
    { ...node, width: Math.max(node.width, source.width) },
    project.nodes.filter(item => item.kind !== "group" && !item.stackId && !hidden.has(item.id)),
  );
  node.x += offset.x;
  node.y += offset.y;
  const batch = resultBatchForRoot(project, source.id);
  const edge = {
    id: crypto.randomUUID(),
    source: source.stackId ?? source.id,
    target: node.id,
    role: "reference" as const,
    ...(source.stackId ? { sourceMemberId: source.id } : {}),
    ...(batch ? { sourceOutputIndex: batch.primaryIndex } : {}),
  };
  const issue = generationPreflightIssue(
    "image",
    node.config,
    node.prompt,
    [{ edgeId: edge.id, sourceNodeId: edge.source, role: "reference", assetId: asset.id }],
    project.assets,
  );
  if (issue) throw new Error(issue);
  const command: Command = {
    type: "batch",
    commands: [
      { type: "create_node", node },
      { type: "connect", edge },
    ],
  };
  return { command, nodeId: node.id };
}
