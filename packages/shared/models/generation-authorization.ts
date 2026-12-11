import type { GenerationConfig } from "../ipc/types";
import { hostedModel } from "./hosted-catalog";
import { falV7ForEndpoint } from "./fal-models-v7";

export type GenerationOperation = "image" | "audio" | "transcription" | "isolation" | "cutout" | "analysis" | "processing" | "video" | "lipsync" | "digital-human" | "video-translation";

const existingVideoProcessing = new Set(["topaz-video-upscale", "topaz-video-interpolate", "seedvr-video-upscale", "bria-video-background-removal", "sam31-video", "sonilo-v11"]);

/** Output container kind does not determine consent: these models process an existing performance. */
export function generationOperation(kind: string, config: Pick<GenerationConfig, "model">): GenerationOperation {
  if (kind !== "video") return kind as GenerationOperation;
  const model = hostedModel(config.model) ?? falV7ForEndpoint(config.model);
  return model && existingVideoProcessing.has(model) ? "processing" : "video";
}

/** The user's standing approvals in Settings; both off by default, only the user turns them on in the desktop app. */
export type GenerationApprovals = { nonVideo: boolean; video: boolean };

/** New video pictures, lip sync, avatars and video translation: the costly class, approved separately. */
export function isVideoOperation(operation: GenerationOperation): boolean {
  return ["video", "lipsync", "digital-human", "video-translation"].includes(operation);
}

export function needsGenerationConfirmation(operation: GenerationOperation, approvals: GenerationApprovals): boolean {
  return isVideoOperation(operation) ? !approvals.video : !approvals.nonVideo;
}

export const NON_VIDEO_AUTHORIZATION_TITLE = "允许非视频 AI 生成与处理？";
export const NON_VIDEO_AUTHORIZATION_DETAIL = "授权包含图片、音乐、配音、音效、云端转写、人声分离，以及对现有素材的降噪、抠像和分析。\n本次确认只授权这一次操作（长素材分段转写算一次），按报价提交，可能产生费用；下次使用会再问。想不再询问，可在设置的「生成免确认」中开启。可在任务与账单中查看进度和最终费用。\n新生成视频画面、改口型、数字人和视频翻译默认仍须本人逐次确认，可在设置的「生成免确认」中开启。";
