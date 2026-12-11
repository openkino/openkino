import {
  isFalVeoGrokVideo,
  FAL_GROK_15_REFERENCE_MODEL,
  falGptImageFamily,
  FAL_DEFAULT_IMAGE_MODEL,
  FAL_SEEDANCE_25_GLOBAL_REFERENCE_MODEL,
  FAL_DEFAULT_VIDEO_MODEL,
  FAL_GPT_IMAGE_EDIT_MODEL,
  FAL_SEEDANCE_IMAGE_MODEL,
  FAL_SEEDANCE_25_IMAGE_MODEL,
  FAL_SEEDANCE_25_REFERENCE_MODEL,
  FAL_SEEDANCE_REFERENCE_MODEL,
} from "./fal-models";
import {
  assertPromptProviderSupport,
  hasPromptReferences,
  promptDocumentText,
  resolvePromptReferences,
  type PromptDocument,
} from "../media/prompt-document";
import type { GenerationReference, MediaAsset } from "../ipc/types";
import { PromptIssue } from "../media/prompt-issue";
import { assertPromptOrdinals } from "../media/prompt-ordinals";
import { isLocalTextModel } from "./text-models";
import { localCliOf } from "../media/local-cli-media";
import { parseByokModelId } from "../ipc/byok";
import { openkinoModelSpec } from "./openkino-models";

/** Only these adapters define ordinary Text inputs as additional prompt context.
 * Bound rich-prompt mentions remain subject to their separate protocol guard. */
export function supportsFalTextReferences(model: string): boolean {
  if(isLocalTextModel(model) || localCliOf(model) || parseByokModelId(model) || model.startsWith('openkino-cloud/') || model.startsWith("xai/") || model.startsWith("google/veo-3.1-"))return true;
  return isFalVeoGrokVideo(model) || Boolean(falGptImageFamily(model)) || [
    "google/gemini-3-pro-image",
    "google/gemini-nano-banana-2.1",
    "google/gemini-4-argon",
    FAL_SEEDANCE_25_GLOBAL_REFERENCE_MODEL,
      "byteplus/seedance-2.5/reference-to-video",
    FAL_DEFAULT_IMAGE_MODEL,
    FAL_GPT_IMAGE_EDIT_MODEL,
    "fal-ai/flux-2-pro",
    "fal-ai/flux-2-pro/edit",
    "fal-ai/flux/schnell",
    FAL_DEFAULT_VIDEO_MODEL,
    FAL_SEEDANCE_IMAGE_MODEL,
    FAL_SEEDANCE_25_IMAGE_MODEL,
    FAL_SEEDANCE_25_REFERENCE_MODEL,
    FAL_SEEDANCE_REFERENCE_MODEL,
  ].includes(model);
}

/** Compose only the provider payload. Authored prompt and ordered task snapshots
 * stay unchanged, and replay supplies these same frozen Text values. */
export function buildFalPrompt(
  prompt: string,
  references: readonly GenerationReference[],
  model: string,
  document?: PromptDocument,
  assets: Record<string, Pick<MediaAsset, "kind">> = {},
): string {
  assertPromptProviderSupport("fal", document, model);
  let requestPrompt = prompt;
  let imageMapping = "";
  if (document && hasPromptReferences(document)) {
    if (promptDocumentText(document) !== prompt)
      throw new PromptIssue("promptIssue.projectionMismatch");
    const mentions = resolvePromptReferences(document, references);
    const bindings = new Map<string, string>();
    let imageCount = 0;
    const counts = { image: 0, video: 0, audio: 0 };
    const openkinoStyle = openkinoModelSpec(model)?.promptRefStyle;
    const hasOpenkinoStyle = Boolean(openkinoStyle && openkinoStyle !== "default");
    const multimodal = hasOpenkinoStyle || ['kling/v4/reference-to-video','openkino-cloud/kling-v4-reference','kling/v4/flash/reference-to-video','openkino-cloud/kling-v4-flash-reference'].includes(model) || model.startsWith('openkino-cloud/seedance-') || model==='openkino-cloud/kling-o3' || model === FAL_SEEDANCE_25_GLOBAL_REFERENCE_MODEL || model === FAL_SEEDANCE_25_REFERENCE_MODEL || model === FAL_SEEDANCE_REFERENCE_MODEL || model === "byteplus/seedance-2.5/reference-to-video" || (Boolean(parseByokModelId(model)) && references.some(ref => ref.text === undefined && ["video", "audio"].includes(assets[ref.assetId ?? ref.sourceNodeId]?.kind ?? "")));
    const tokens = references.map((reference) => {
      if (!multimodal || reference.text !== undefined) return undefined;
      const kind = assets[reference.assetId ?? reference.sourceNodeId]?.kind;
      if (!kind || kind === "font" || kind === "lut" || kind === "model") throw new PromptIssue("promptIssue.unknownMedia");
      const ordinal = ++counts[kind];
      if (openkinoStyle === "plain-zh") {
        return `${{ image: "图", video: "视频", audio: "音频" }[kind]}${ordinal}`;
      }
      if (openkinoStyle === "at-zh") {
        return `@${{ image: "图片", video: "视频", audio: "音频" }[kind]}${ordinal}`;
      }
      return `@${{ image: "Image", video: "Video", audio: "Audio" }[kind]}${ordinal}`;
    });
    const imagePositions = references.map((reference) =>
      reference.text === undefined ? ++imageCount : undefined,
    );
    for (const mention of mentions) {
      if (mention.status === "unresolved") throw new PromptIssue(mention.issue);
      bindings.set(
        mention.partId,
        mention.reference.text === undefined
          ? isFalVeoGrokVideo(model) && ["first-frame", "last-frame"].includes(mention.reference.role)
            ? (mention.reference.role === "first-frame" ? "首帧图片" : "尾帧图片")
          : multimodal
            ? tokens[mention.position - 1]!
            : model === FAL_GROK_15_REFERENCE_MODEL ? `<IMAGE_${imagePositions[mention.position - 1]! - 1}>`
            : model==='openkino-cloud/minimax-h3-reference'?`Image ${imagePositions[mention.position - 1]}`:`参考图${imagePositions[mention.position - 1]}`
          : `参考文本 ${mention.position}`,
      );
    }
    requestPrompt = document.parts
      .map((part) => {
        if (part.type === "text") return part.text;
        const binding = bindings.get(part.id);
        if (!binding)
          throw new PromptIssue("promptIssue.unbound");
        return binding;
      })
      .join("");
    if (imageCount && !multimodal && model !== FAL_GROK_15_REFERENCE_MODEL && !(isFalVeoGrokVideo(model) && references.some(ref => ref.role === "first-frame" || ref.role === "last-frame")))
      imageMapping = `图片顺序：${Array.from(
        { length: imageCount },
        (_, index) => `参考图${index + 1} = 第${index + 1}张输入图片`,
      ).join("；")}。`;
  }
  assertPromptOrdinals(requestPrompt, references, assets, model);
  // https://fal.ai/models/xai/grok-imagine-video/v1.5/reference-to-video/api
  if (model === FAL_GROK_15_REFERENCE_MODEL) {
    const images = references.filter(reference => reference.text === undefined);
    for (const match of requestPrompt.matchAll(/<IMAGE_(\d+)>/g))
      if (!images[Number(match[1])]) throw new PromptIssue("promptIssue.grokOrdinalMissing");
  }
  const context: string[] = [];
  for (const [index, reference] of references.entries()) {
    if (reference.text === undefined) continue;
    if (!supportsFalTextReferences(model))
      throw new PromptIssue("promptIssue.unsupportedText");
    if (!reference.text.trim())
      throw new PromptIssue("promptIssue.emptyTextReference");
    context.push(`[参考文本 ${index + 1}]\n${reference.text}`);
  }
  return context.length || imageMapping
    ? [requestPrompt, imageMapping, ...context].filter(Boolean).join("\n\n")
    : requestPrompt;
}
