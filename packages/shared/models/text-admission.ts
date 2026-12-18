import type { GenerationConfig, GenerationReference } from '../ipc/types';
import { localTextCliOf } from './text-models';
import { MOCK_PROVIDER_ENABLED, MOCK_TEXT_MODEL, MODEL_UNAVAILABLE } from './mock-provider';

const messages = {
  legacy: MODEL_UNAVAILABLE,
  unknown: MODEL_UNAVAILABLE,
  offline: ['Text CLI unavailable. Refresh or choose another model.', '文本 CLI 不可用，请刷新或重新选择模型。'],
  media: [
    'Text models cannot use images, audio or video. Manage references.',
    '文本模型不支持图片、音频或视频，请管理引用。',
  ],
  empty: ['Enter a prompt or connect a text reference.', '请输入提示词或连接文字引用。'],
  changed: ['Inputs have changed. Refresh and choose again.', '节点或引用已变化，请刷新后重新选择。'],
  ready: ['', ''],
} as const;
export function textReason(code: keyof typeof messages, locale: string) {
  return messages[code][locale === 'en' ? 0 : 1];
}

/** Read-only admission. Missing text blocks execution but still allows model selection. */
export function textAdmission(
  config: GenerationConfig,
  prompt: string,
  references: readonly GenerationReference[],
  available = true,
  locale = 'en',
) {
  const simulated = config.provider === 'mock';
  const cli = config.provider === 'local_cli' ? localTextCliOf(config.model) : undefined;
  const conflicts = references.filter(r => typeof r.text !== 'string' || !!r.assetId);
  const code =
    simulated && !MOCK_PROVIDER_ENABLED
      ? 'legacy'
      : (simulated ? config.model !== MOCK_TEXT_MODEL : !cli) || config.count !== 1
        ? 'unknown'
        : !simulated && conflicts.length
          ? 'media'
          : !simulated && !available
            ? 'offline'
            : !prompt.trim() && !references.some(r => r.text?.trim())
              ? 'empty'
              : 'ready';
  // A retired configuration and incompatible media can coexist. Every
  // replacement text model is blocked until the user resolves the media.
  const manage = code === 'media' || ((code === 'legacy' || code === 'unknown') && conflicts.length > 0);
  const action = manage ? 'manage' : code === 'empty' ? 'edit' : code === 'ready' ? 'none' : 'choose';
  return {
    cli,
    code,
    conflicts,
    action,
    message: textReason(manage ? 'media' : code, locale),
    selectable: code === 'ready' || code === 'empty',
    canSubmit: code === 'ready',
  };
}
