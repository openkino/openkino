import { setupI18n } from '@lingui/core';
import type { DesktopLocale } from '../ipc/desktop-language';
import { messages as english, type DesktopMessageId } from './locales/desktop.en';
import { messages as simplifiedChinese } from './locales/desktop.zh';

export type DesktopMessage = { id: DesktopMessageId; values?: Record<string, unknown> };

const i18n = {
  en: setupI18n({ locale: 'en', messages: { en: english } }),
  'zh-CN': setupI18n({ locale: 'zh-CN', messages: { 'zh-CN': simplifiedChinese } }),
};

export function desktopMessage(locale: DesktopLocale, id: DesktopMessageId, values?: Record<string, unknown>) {
  return i18n[locale]._(id, values);
}
