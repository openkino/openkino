import { z } from 'zod';

export const desktopLocale = z.enum(['en', 'zh-CN']);
export type DesktopLocale = z.infer<typeof desktopLocale>;
export type DesktopLanguage = { locale: DesktopLocale };

export const desktopLanguageCommand = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('read') }),
  z.strictObject({ action: z.literal('set'), locale: desktopLocale }),
]);
export type DesktopLanguageCommand = z.infer<typeof desktopLanguageCommand>;
export const DESKTOP_LANGUAGE_CHANGED = 'studio:desktop-language-changed';

export function resolveDesktopLocale(languages: readonly string[]): DesktopLocale {
  for (const language of languages) {
    const primary = language.toLowerCase().split(/[-_]/, 1)[0];
    if (primary === 'en') return 'en';
    if (primary === 'zh') return 'zh-CN';
  }
  return 'en';
}

export function toEditorLocale(locale: DesktopLocale): 'en' | 'zh' {
  return locale === 'zh-CN' ? 'zh' : 'en';
}
