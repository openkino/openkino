import { desktopMessage } from '../i18n/desktop-i18n';
import type { DesktopLocale } from '../ipc/desktop-language';

/** Journals retain diagnostics; the desktop presents the actionable message. */
export function stepRunErrorMessage(error: string, locale: DesktopLocale = 'zh-CN'): string {
  const text = error
    .replace(/^Error: /, '')
    .replace(/^Error invoking remote method '[^']+': /, '')
    .replace(/^Error: /, '');
  try {
    const value: unknown = JSON.parse(text);
    if (value && typeof value === 'object' && 'message' in value && typeof value.message === 'string')
      return value.message;
    if (Array.isArray(value)) return desktopMessage(locale, 'stepRun.invalid');
  } catch {
    /* Plain service errors are already user-readable. */
  }
  return text.startsWith('{') || text.startsWith('[') ? desktopMessage(locale, 'stepRun.receipt') : text;
}
