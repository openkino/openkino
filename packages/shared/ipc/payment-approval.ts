import { desktopCopy } from "../i18n/desktop-copy";
import type { DesktopLocale } from "./desktop-language";
import { desktopNodeComposerCopy } from "../i18n/desktop-node-composer-copy";
import type { CanvasVideoPlan } from "../domain/canvas-generation-plan";
import type { GenerationConfig } from "./types";
import { buildFalInput, usesFalDraft } from "../models/fal-models";
import { generationModel } from "../models/generation-ui";
import { assertMockProviderAvailable, MOCK_PROVIDER_ENABLED } from "../models/mock-provider";
import { hostedModel, hostedEntry } from "./platform-generation";

/** One paid output group shown on the Agent payment card. Display only. */
export interface PaymentApprovalItem {
  nodeId: string;
  title: string;
  kind: "image" | "video" | "audio";
  /** Friendly model label; `endpoint` keeps the exact id for the tooltip. */
  model: string;
  endpoint: string;
  /** Plain-language description of what will be produced. */
  effect: string;
  /** Compact parameter line: count, duration, ratio, sound, resolution. */
  parameters: string;
  count: number;
  duration?: number;
  resolution?: string;
  /** Platform credits reserved for all outputs of this item, when quoted. */
  credits?: number;
  mock?: boolean;
}

/** One card per Agent request or batch: one anchor node, all items, one ceiling. */
export interface PaymentApproval {
  projectId: string;
  anchorNodeId: string;
  heading: string;
  items: PaymentApprovalItem[];
  /** Sum of quoted credits; undefined when nothing has a platform quote. */
  totalCredits?: number;
  /** Items billed by the supplier without a platform quote. */
  unpricedCount: number;
  /** Full disclosure for the tooltip. */
  note: string;
  /** Single video requests keep prompt/reference/technical disclosure. */
  video?: CanvasVideoPlan;
}

function videoHasAudio(config: GenerationConfig, prompt: string) {
  const hosted = hostedModel(config.model);
  // Models with an audio toggle default to sound; MiniMax H3 always renders it.
  if (hosted) return config.parameters?.generate_audio === false ? false : Boolean(hostedEntry(config.model)?.capabilities.fields.some(field => field.key === "generate_audio")) || /^openkino-cloud\/minimax-/.test(config.model);
  if (config.provider === "xai") return config.parameters?.generate_audio !== false;
  if (config.provider === "byteplus") return config.parameters?.generate_audio !== false;
  if (config.provider === "mock") return true;
  try { return buildFalInput("video", prompt, { ...config, provider: "fal", count: 1 }, []).generate_audio === true; }
  catch { return config.parameters?.generate_audio === true ? true : undefined; }
}

export function paymentItem(input: { nodeId: string; title: string; kind: "image" | "video" | "audio";
  config: GenerationConfig; prompt?: string; generateAudio?: boolean }, locale: DesktopLocale = "zh-CN"): PaymentApprovalItem {
  const copy = desktopCopy(locale);
  const composer = desktopNodeComposerCopy(locale);
  const { config, kind } = input;
  assertMockProviderAvailable(config.provider);
  const preset = generationModel(kind, config.model);
  const model = MOCK_PROVIDER_ENABLED && config.provider === "mock" ? `Mock ${kind[0].toUpperCase()}${kind.slice(1)}` : preset ? composer.modelName(preset.label) : copy.kindModel(kind);
  const sound = kind === "video" ? input.generateAudio ?? videoHasAudio(config, input.prompt ?? "") : undefined;
  const effect = kind === "image" ? copy.staticImage
    : kind === "audio" ? `${copy.audio}: ${config.mode ? composer.option(config.mode) : copy.audioDefault}`
      : sound === true ? copy.videoSoundEffect : sound === false ? copy.videoSilentEffect : copy.defaultVideoSound;
  const parameters = [
    copy.outputCount(config.count, kind),
    kind === "video" ? config.duration ? copy.duration(config.duration) : copy.autoDuration : undefined,
    kind === "audio" ? undefined : composer.option(config.ratio),
    kind === "video" ? sound === undefined ? undefined : sound ? copy.videoSound : copy.videoSilent : undefined,
    // Seedance 2.5 defaults to a 480p Draft; never show the selected resolution as if it were the output.
    usesFalDraft(config) ? copy.draftResolution : kind !== "audio" && config.resolution && config.resolution !== "模型默认" ? composer.option(config.resolution) : undefined,
  ].filter(Boolean).join(" · ");
  const credits = config.provider !== "mock" && hostedModel(config.model) && config.platformQuote
    ? config.platformQuote.credits * config.count : undefined;
  return { nodeId: input.nodeId, title: input.title, kind, model, endpoint: config.model, effect, parameters,
    count: config.count, ...(kind === "video" ? { duration: config.duration } : {}),
    ...(kind !== "audio" ? { resolution: config.resolution } : {}), ...(credits !== undefined ? { credits } : {}), ...(config.provider === "mock" ? { mock: true } : {}) };
}

export function paymentApproval(input: { projectId: string; anchorNodeId: string; heading: string;
  items: PaymentApprovalItem[]; note: string; video?: CanvasVideoPlan }): PaymentApproval {
  const priced = input.items.filter(item => item.credits !== undefined);
  return { projectId: input.projectId, anchorNodeId: input.anchorNodeId, heading: input.heading, items: input.items,
    ...(priced.length ? { totalCredits: priced.reduce((sum, item) => sum + item.credits!, 0) } : {}),
    unpricedCount: input.items.filter(item => !item.mock && item.credits === undefined).length, note: input.note, ...(input.video ? { video: input.video } : {}) };
}

export function videoPaymentApproval(plan: CanvasVideoPlan, locale: DesktopLocale = "zh-CN"): PaymentApproval {
  const copy = desktopCopy(locale);
  const item = paymentItem({ nodeId: plan.nodeId, title: plan.title, kind: "video", config: plan.config, prompt: plan.prompt, generateAudio: plan.generateAudio }, locale);
  const note = locale === "zh-CN" ? plan.cost : item.credits === undefined ? copy.unknownVideoCost : copy.reservedVideoCost(item.credits);
  return paymentApproval({ projectId: plan.projectId, anchorNodeId: plan.nodeId, heading: copy.videoConfirmation,
    items: [item], note, video: plan });
}

export function displayPaymentApproval(card: PaymentApproval, locale: DesktopLocale): PaymentApproval {
  if (!card.video || locale === "zh-CN") return card;
  const localized = videoPaymentApproval(card.video, locale);
  return { ...card, heading: localized.heading, note: localized.note, items: card.items.map(item =>
    item.nodeId === card.video!.nodeId ? { ...item, model: localized.items[0].model, effect: localized.items[0].effect, parameters: localized.items[0].parameters } : item) };
}

/** Credit ceiling text. 100 credits / USD is OpenKino's customer denomination. */
export function paymentCostLabel(card: PaymentApproval, locale: DesktopLocale = "zh-CN") {
  const copy = desktopCopy(locale);
  if (MOCK_PROVIDER_ENABLED && !card.unpricedCount && card.totalCredits === undefined) return locale === "en" ? "Mock · No charge" : "Mock · 不收费";
  const credits = card.totalCredits !== undefined
    ? copy.costApprox(copy.credits(card.totalCredits), (card.totalCredits / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 3 }))
    : undefined;
  if (!card.unpricedCount) return credits!;
  return credits ? copy.plusProviderBilled(credits, card.unpricedCount) : copy.providerBilled;
}
