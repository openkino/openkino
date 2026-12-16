import { desktopMessage } from '../i18n/desktop-i18n';
import type { DesktopLocale } from './desktop-language';

/** Recovery advice describes the next decision, never permission to replay a write. */
export class ToolRecoveryError extends Error {
  constructor(
    readonly code:
      | 'BINDING_REVOKED'
      | 'PROJECT_NOT_OPEN'
      | 'VERSION_CONFLICT'
      | 'PERMISSION_DENIED'
      | 'PERMISSION_CHANGED'
      | 'APPROVAL_DENIED'
      | 'APPROVAL_TIMEOUT'
      | 'APPROVAL_FAILED'
      | 'CONFIRMATION_REQUIRED'
      | 'LOGIN_REQUIRED',
    message: string,
    readonly localPermission?: {
      paid: false;
      requiredPermission: string;
      authorizationEntry: { label: string; grant?: string };
      nextAction: string;
    },
  ) {
    super(message);
  }
}
const notCommittedMark = Symbol.for('openkino.notCommitted');
/** Marks an error raised before the project write was persisted; the error itself is unchanged. */
export function notCommitted<T>(error: T): T {
  if (error && typeof error === 'object') Object.defineProperty(error, notCommittedMark, { value: true });
  return error;
}
export function isNotCommitted(error: unknown): boolean {
  return Boolean(error && typeof error === 'object' && (error as Record<symbol, unknown>)[notCommittedMark]);
}
const recovery = {
  APPROVAL_DENIED:
    'The user declined authorization. Do not retry immediately; ask the user before requesting edit access again.',
  APPROVAL_TIMEOUT:
    'Authorization timed out and the pending request was closed; no access was granted. Ask the user before requesting again; do not automatically retry.',
  APPROVAL_FAILED:
    'The authorization dialog failed; no access was granted. Ask the user to check the intended window before requesting again; do not automatically retry.',
  CONFIRMATION_REQUIRED:
    'Nothing was executed or charged. Show the user the exact summary from message and ask in chat. Only after the user explicitly agrees, call desktop_confirm with the confirmationId, then repeat the original call unchanged. Never confirm on your own; if the user declines, do nothing.',
  BINDING_REVOKED:
    'List desktops and rebind the explicit window/project with the original clientId. For an uncertain earlier write, inspect its original operationId before making another write.',
  PROJECT_NOT_OPEN:
    'Nothing was executed. The bound project has no open OpenKino window; ask the user to open it, then call again with the same bindingId. The binding resumes on any window of that project without a new approval.',
  VERSION_CONFLICT:
    'Read the affected node versions or project revision again and replan against current content. Do not reconnect or overwrite newer edits.',
  PERMISSION_DENIED:
    'Keep using read tools, or obtain the required OpenKino project/generation authorization if the user requested that action. Repeating this write cannot grant permission.',
  PERMISSION_CHANGED:
    "Read the current authorization and request again only within the user's authorized scope; the earlier approval is no longer valid.",
  LOGIN_REQUIRED:
    'Nothing was submitted or charged. Ask the user to sign in to OpenKino in the platform panel (sign-in is human-only), then repeat this read.',
};
type SchemaIssue = {
  code?: string;
  path?: PropertyKey[];
  message?: string;
  expected?: unknown;
  keys?: string[];
  minimum?: unknown;
  maximum?: unknown;
  values?: unknown[];
  origin?: string;
  format?: string;
  pattern?: string;
};
const issueText = (issue: SchemaIssue, locale: DesktopLocale) => {
  const t = desktopMessage.bind(null, locale);
  switch (issue.code) {
    case 'invalid_type':
      return issue.message?.includes('received undefined')
        ? t('agentActivity.invalidInput.missing')
        : t('agentActivity.invalidInput.type', { type: String(issue.expected) });
    case 'unrecognized_keys':
      return t('agentActivity.invalidInput.keys', { keys: new Intl.ListFormat(locale).format(issue.keys ?? []) });
    case 'too_small':
    case 'too_big': {
      const kind = t(
        issue.origin === 'array'
          ? 'agentActivity.invalidInput.count'
          : issue.origin === 'string'
            ? 'agentActivity.invalidInput.length'
            : 'agentActivity.invalidInput.value',
      );
      return t(
        issue.code === 'too_small' ? 'agentActivity.invalidInput.minimum' : 'agentActivity.invalidInput.maximum',
        { kind, limit: String(issue.minimum ?? issue.maximum) },
      );
    }
    case 'invalid_value':
      return t('agentActivity.invalidInput.choices', {
        values: (issue.values ?? []).map(value => JSON.stringify(value)).join(' / '),
      });
    case 'invalid_union':
      return t('agentActivity.invalidInput.union');
    case 'invalid_format':
      return issue.format === 'regex' && issue.pattern
        ? t('agentActivity.invalidInput.pattern', { pattern: issue.pattern })
        : t('agentActivity.invalidInput.format', { format: issue.format });
    // A refinement's message is the schema author's own sentence (which inputs are required together); keep it.
    case 'custom':
      return issue.message!;
    case undefined:
    default:
      return t('agentActivity.invalidInput.unknown');
  }
};

/** Localize the validator's stable issue codes without changing the raw diagnostic. */
export function formatInvalidInput(issues: SchemaIssue[], locale: DesktopLocale) {
  const t = desktopMessage.bind(null, locale);
  const fields = issues.map(issue => ({
    field: issue.path?.map(String).join('.') || t('agentActivity.invalidInput.whole'),
    problem: issueText(issue, locale),
  }));
  const lines = fields.slice(0, 3).map(field => t('agentActivity.invalidInput.field', field));
  if (fields.length > 3) lines.push(t('agentActivity.invalidInput.more', { count: fields.length - 3 }));
  return {
    issues: fields,
    message: lines.length
      ? t('agentActivity.invalidInput.summary', { issues: lines.join(locale === 'en' ? '; ' : '；') })
      : t('agentActivity.invalidInput.empty'),
  };
}

export function describeInvalidInput(error: unknown) {
  const issues = (error as { issues?: SchemaIssue[] })?.issues ?? [];
  return { ...formatInvalidInput(issues, 'zh-CN'), detail: error instanceof Error ? error.message : undefined };
}
export function toolFailureDetails(
  error: unknown,
  options: { uncertainCommit?: boolean; invalidInput?: boolean } = {},
) {
  const known = error instanceof ToolRecoveryError ? error : undefined;
  const code = options.uncertainCommit
    ? 'UNCERTAIN_OPERATION'
    : (known?.code ?? (options.invalidInput ? 'INVALID_INPUT' : 'TOOL_FAILED'));
  const invalid = options.invalidInput && !options.uncertainCommit ? describeInvalidInput(error) : undefined;
  return {
    ...(!options.uncertainCommit && known?.localPermission ? known.localPermission : {}),
    code,
    message: invalid?.message ?? (error instanceof Error ? error.message : '工具操作失败'),
    ...(invalid ? { issues: invalid.issues, detail: invalid.detail } : {}),
    retrySafe: false,
    committed: options.uncertainCommit ? null : known || options.invalidInput || isNotCommitted(error) ? false : null,
    nextAction: options.uncertainCommit
      ? 'Inspect track_progress with the original operationId and the actual project/task state. The write may have committed; do not resubmit or change its ID.'
      : known
        ? (known.localPermission?.nextAction ?? recovery[known.code])
        : options.invalidInput
          ? 'Fix the listed fields (see issues) and send the request again. This request did not execute; any earlier uncertain operation must still be inspected.'
          : isNotCommitted(error)
            ? 'Nothing was written. Re-read the current project state, then send a corrected request.'
            : 'Inspect the request and any original operation receipt before deciding what to do. Do not automatically replay writes or paid submissions.',
  };
}
export function toolFailure(error: unknown, options: { uncertainCommit?: boolean; invalidInput?: boolean } = {}) {
  return {
    isError: true,
    content: [{ type: 'text' as const, text: JSON.stringify(toolFailureDetails(error, options)) }],
  };
}
