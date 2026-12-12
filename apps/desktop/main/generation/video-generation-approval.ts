import { desktopCopy } from "../../../../packages/shared/i18n/desktop-copy";
import { desktopNodeComposerCopy } from "../../../../packages/shared/i18n/desktop-node-composer-copy";
import type { DesktopLocale } from "../../../../packages/shared/ipc/desktop-language";
import type { CanvasVideoPlan } from "../../../../packages/shared/domain/canvas-generation-plan";
import { byokService, parseByokModelId } from "../../../../packages/shared/ipc/byok";
import type { CanvasNode } from "../../../../packages/shared/ipc/types";
import { localCliOf } from "../../../../packages/shared/media/local-cli-media";
import { paymentItem } from "../../../../packages/shared/ipc/payment-approval";
import { generationNotSubmittedError } from "../../../../packages/shared/models/generation-submission";
import { generationOperation, isVideoOperation } from "../../../../packages/shared/models/generation-authorization";

const RECIPIENTS = { byteplus: "BytePlus", xai: "xAI", vertex: "Google Cloud" } as const;

/** A paid video from the canvas Generate button asks once, natively, before submission (callers skip it when the Settings switch approves video). */
export async function approveVideoGeneration(node: Pick<CanvasNode, "id" | "title" | "kind" | "config" | "prompt">, confirm: (options: {
  type: "warning"; title: string; message: string; detail: string; buttons: string[]; defaultId: number; cancelId: number;
}) => Promise<{ response: number }>, locale: DesktopLocale = "zh-CN", quote?: () => Promise<CanvasVideoPlan>): Promise<boolean> {
  if (node.kind !== "video" || !node.config || node.config.provider === "mock" || !isVideoOperation(generationOperation(node.kind, node.config))) return true;
  const copy = desktopCopy(locale);
  const { config } = node;
  const item = paymentItem({ nodeId: node.id, title: node.title, kind: "video", config, prompt: node.prompt }, locale);
  const byok = config.provider === "byok" ? parseByokModelId(config.model)! : undefined;
  const recipient = byok ? byokService(byok.service).label : config.provider === "local_cli" ? desktopNodeComposerCopy(locale).localRoute(localCliOf(config.model)?.label ?? copy.localCli) : config.provider === "fal" ? copy.falKey : RECIPIENTS[config.provider as keyof typeof RECIPIENTS];
  let prepared: CanvasVideoPlan | undefined;
  if (byok?.service === "openkino") {
    try { prepared = await quote!(); }
    catch (error) { throw generationNotSubmittedError(error); }
  }
  const cost = prepared
    ? locale === "zh-CN" ? prepared.cost : `${prepared.quoteCredits} credits per video. ${copy.reservedVideoCost(prepared.quoteCredits! * prepared.config.count)}`
    : copy.providerCost(recipient);
  const result = await confirm({ type: "warning", title: copy.nativeVideoConfirmation, message: copy.confirmVideoWithModel(item.model),
    detail: `${item.endpoint}\n${item.parameters}\n${cost}\n${copy.onlyThisRequest}`,
    buttons: [copy.cancel, copy.allowGeneration], defaultId: 0, cancelId: 0 });
  return result.response === 1;
}
