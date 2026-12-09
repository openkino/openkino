import { PromptIssue } from "./prompt-issue";
import type { GenerationReference, MediaAsset } from "../ipc/types";
import { FAL_KLING_O3_REFERENCE_MODEL } from "../models/fal-models";

export type PromptMediaKind = "image" | "video" | "audio";
const kinds = { Image: "image", Video: "video", Audio: "audio" } as const;

/** Explicit, case-sensitive notation; emails and Latin identifier suffixes are
 * ordinary text. Chinese prose and punctuation can touch a reference token. */
export function promptOrdinals(text: string) {
  return [...text.matchAll(/(?<![A-Za-z0-9_.%+@-])@(Image|Video|Audio)([1-9]\d*)(?![A-Za-z0-9_])/g)]
    .map(match => ({ token: match[0], index: match.index!, kind: kinds[match[1] as keyof typeof kinds], ordinal: Number(match[2]) }));
}

/** Keep duplicate slots. The upload cache can reuse a URL but cannot remove a
 * position. Kling's explicit element consumes the first input image. */
export function promptMediaSlots(
  references: readonly GenerationReference[],
  assets: Record<string, Pick<MediaAsset, "kind">>,
  model?: string,
  prompt = "",
) {
  const slots: Record<PromptMediaKind, GenerationReference[]> = { image: [], video: [], audio: [] };
  for (const reference of references) {
    if (reference.text !== undefined) continue;
    const kind = assets[reference.assetId ?? ""]?.kind;
    if (kind && kind !== "font" && kind !== "lut" && kind !== "model") slots[kind].push(reference);
  }
  if (model === FAL_KLING_O3_REFERENCE_MODEL && /@Element\d+/.test(prompt)) slots.image.shift();
  return slots;
}

export function assertPromptOrdinals(
  prompt: string,
  references: readonly GenerationReference[],
  assets: Record<string, Pick<MediaAsset, "kind">>,
  model?: string,
) {
  const slots = promptMediaSlots(references, assets, model, prompt);
  for (const mention of promptOrdinals(prompt)) {
    if (!slots[mention.kind][mention.ordinal - 1])
      throw new PromptIssue("promptIssue.ordinalMissing", { token: mention.token, count: slots[mention.kind].length });
  }
}
