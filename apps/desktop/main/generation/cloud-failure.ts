import { CloudError } from './cloud-transport';

/**
 * Why a cloud generation failed, as far as the user needs to act on it:
 * - `content-rejected`: the platform or upstream model refused the prompt or reference media (moderation / safety).
 *   Editing the prompt or references may help; retrying unchanged will not.
 * - `service`: OpenKino's own tooling or API failed (wrong route, protocol, network, timeout, 5xx). Not the content's
 *   fault, so the prompt should not be changed for it.
 * - `other`: anything else (e.g. insufficient balance, invalid parameters, an upstream failure with no stated reason).
 */
export type CloudFailureCategory = 'content-rejected' | 'service' | 'other';

/** Error code for a refusal on content grounds (moderation, safety or policy). */
export const CONTENT_REJECTED = 'CONTENT_REJECTED';
/** Error code for a task-status route that cannot read the task (an OpenKino API/tooling fault, not a content issue). */
export const STATUS_ROUTE = 'STATUS_ROUTE';

const CONTENT_REJECTION_PATTERN =
  /moderat|content[\s_-]*(?:policy|filter|violation|rejected|blocked|safety|review|risk)|safety[\s_-]*(?:system|check|filter|violation)|\bnsfw\b|sensitive|inappropriate|prohibited content|violat(?:e|es|ed|ion)[\s\w]{0,20}(?:policy|guideline|terms)|违规|敏感|审核未通过|未通过审核|内容安全|不合规|涉黄|涉政|色情|暴力内容/i;

/** Whether an upstream failure message or code says the content itself was refused. */
export function isContentRejection(...texts: Array<string | undefined | null>): boolean {
  return texts.some(text => typeof text === 'string' && CONTENT_REJECTION_PATTERN.test(text));
}

const SERVICE_CODES = new Set([
  STATUS_ROUTE,
  'PROTOCOL',
  'DOWNLOAD',
  'POLL_TIMEOUT',
  'UPLOAD',
  'UNSAFE_URL',
  'HTTP_404',
  'HTTP_405',
  'HTTP_408',
  'HTTP_429',
]);

export function cloudFailureCategory(error: unknown): CloudFailureCategory {
  if (error instanceof CloudError) {
    if (error.code === CONTENT_REJECTED) return 'content-rejected';
    if (SERVICE_CODES.has(error.code)) return 'service';
    const status = /^HTTP_(\d{3})$/.exec(error.code)?.[1];
    if (status && Number(status) >= 500) return 'service';
    return 'other';
  }
  // fetch() rejects with a TypeError on network failures.
  return error instanceof TypeError ? 'service' : 'other';
}

/** Prefixes a failure detail with what kind of failure it is, so a user (or Agent) knows whether to change the content. */
export function labelCloudFailure(error: unknown, detail: string): string {
  switch (cloudFailureCategory(error)) {
    case 'content-rejected':
      return `内容被拒（平台审核未通过，请修改提示词或参考素材后再试）：${detail}`;
    case 'service':
      return `OpenKino 工具/接口故障（不是内容问题，无需修改提示词）：${detail}`;
    case 'other':
      return detail;
  }
}
