import { desktopMessage } from "../../../../packages/shared/i18n/desktop-i18n";
import type { DesktopLocale } from "../../../../packages/shared/ipc/desktop-language";
import type { DesktopMessageId } from "../../../../packages/shared/i18n/locales/desktop.en";

let current: () => DesktopLocale = () => "zh-CN";

/** Main points this at the desktop language once; host-authored text then follows the UI language. */
export function setHostLocale(read: () => DesktopLocale) {
  current = read;
}

export function hostMessage(id: DesktopMessageId, values?: Record<string, unknown>) {
  return desktopMessage(current(), id, values);
}
