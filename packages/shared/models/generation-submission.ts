// Survives Electron's Error serialization without confusing an IPC transport
// failure with a native, explicitly confirmed pre-submission rejection.
import { generationOperation, isVideoOperation } from './generation-authorization';
import { desktopCopy } from '../i18n/desktop-copy';
import { desktopMessage } from '../i18n/desktop-i18n';
import type { DesktopLocale } from '../ipc/desktop-language';
import type { GenerationConfig, GenerationTask } from '../ipc/types';

// Synchronous responses without a platform ID used local UUID handles.
export function isLocalMediaHandle(id: string) {
  return /^(image|video|audio)-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id);
}

export function unresolvedCloudRequest(task: GenerationTask) {
  return (
    task.jobPhase === 'submit_unknown' ||
    task.jobPhase === 'cancel_pending' ||
    (task.jobPhase === 'accepted' && task.status === 'interrupted')
  );
}

export function canResumeCloudTask(task: GenerationTask) {
  return (
    task.config.provider === 'openkino' &&
    Boolean(task.providerRequestId && !isLocalMediaHandle(task.providerRequestId)) &&
    (task.kind === 'image' || task.kind === 'video' || task.kind === 'audio') &&
    (task.status === 'interrupted' ||
      (task.kind === 'video' && task.status === 'succeeded' && task.missingLastFrame === true))
  );
}
export const GENERATION_NOT_SUBMITTED = 'GENERATION_NOT_SUBMITTED: ';
export const LOCAL_GENERATION_RECOVERY_STAGE = 'recovering-local-result';
const VIDEO_GENERATION_CANCELLED = 'VIDEO_GENERATION_CANCELLED';
const noSubmissionSuffix = '（本次未提交模型请求）';

export function videoGenerationCancelledError(): Error {
  return generationNotSubmittedError(VIDEO_GENERATION_CANCELLED);
}
/** Only use before provider handoff; never infer this from an error message. */
export function generationNotSubmittedError(error: unknown): Error {
  const message = error instanceof Error ? error.message : String(error);
  return new Error(
    message.startsWith(GENERATION_NOT_SUBMITTED) ? message : GENERATION_NOT_SUBMITTED + message + noSubmissionSuffix,
    { cause: error },
  );
}
/** Synchronous native admission checks, before any job or paid request starts. */
export function checkGenerationPreflight<T>(check: () => T): T {
  try {
    return check();
  } catch (error) {
    throw generationNotSubmittedError(error);
  }
}
export function generationSubmissionFailure(error: unknown) {
  const message = String(error);
  const marker = message.indexOf(GENERATION_NOT_SUBMITTED);
  if (marker === -1) return { message, notSubmitted: false, cancelled: false };
  const detail = message.slice(marker + GENERATION_NOT_SUBMITTED.length);
  const reason = detail.endsWith(noSubmissionSuffix) ? detail.slice(0, -noSubmissionSuffix.length) : detail;
  return { message: reason, notSubmitted: true, cancelled: reason === VIDEO_GENERATION_CANCELLED };
}

export function generationSubmissionMessage(
  error: unknown,
  paidAttempted: boolean,
  locale: DesktopLocale = 'zh-CN',
): string {
  const { message, notSubmitted, cancelled } = generationSubmissionFailure(error);
  if (notSubmitted)
    return desktopMessage(locale, 'platform.error.notSubmitted', {
      message: cancelled ? desktopCopy(locale).videoCancelled : message,
    });
  return paidAttempted ? desktopCopy(locale).submissionUnknown + '\n' + message : message;
}
/** Paid video-class routes: the main process holds them behind a native per-request sheet unless the user's
 * Settings switch approves them. Non-video authorization is host-owned and shared across generation/processing. */
export function generationNeedsNativeConfirmation(
  kind: string,
  config: Pick<GenerationConfig, 'model' | 'provider'>,
  videoAutoApproved: boolean,
): boolean {
  return config.provider !== 'mock' && isVideoOperation(generationOperation(kind, config)) && !videoAutoApproved;
}
/** Name the confirmation sheet instead of implying slow preparation. */
export function generationSubmissionStage(
  kind: string,
  config: Pick<GenerationConfig, 'model' | 'provider'>,
  videoAutoApproved: boolean,
) {
  return generationNeedsNativeConfirmation(kind, config, videoAutoApproved)
    ? 'desktop.confirmInDialog'
    : 'desktop.preparingReferences';
}
