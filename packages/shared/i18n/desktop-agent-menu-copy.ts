import { desktopMessage } from "./desktop-i18n";
import type { DesktopLocale } from "../ipc/desktop-language";

const en = {
  untitledChat: desktopMessage("en", "desktop.agent.menu.untitledChat"),
  chatAge: {
    undated: undefined,
    today: desktopMessage("en", "desktop.agent.menu.chatAge.today"),
    yesterday: desktopMessage("en", "desktop.agent.menu.chatAge.yesterday"),
    "previous-7-days": desktopMessage("en", "desktop.agent.menu.chatAge.previous-7-days"),
    earlier: desktopMessage("en", "desktop.agent.menu.chatAge.earlier"),
  },
  chatActions: (name: string) => desktopMessage("en", "desktop.agent.menu.chatActions", { name }),
  renameChat: desktopMessage("en", "desktop.agent.menu.renameChat"),
  rename: desktopMessage("en", "desktop.agent.menu.rename"),
  delete: desktopMessage("en", "desktop.agent.menu.delete"),
  searchPicker: (label: string) => desktopMessage("en", "desktop.agent.menu.searchPicker", { label }),
  noMatches: desktopMessage("en", "desktop.agent.menu.noMatches"),
};

const zh: typeof en = {
  untitledChat: desktopMessage("zh-CN", "desktop.agent.menu.untitledChat"),
  chatAge: {
    undated: undefined,
    today: desktopMessage("zh-CN", "desktop.agent.menu.chatAge.today"),
    yesterday: desktopMessage("zh-CN", "desktop.agent.menu.chatAge.yesterday"),
    "previous-7-days": desktopMessage("zh-CN", "desktop.agent.menu.chatAge.previous-7-days"),
    earlier: desktopMessage("zh-CN", "desktop.agent.menu.chatAge.earlier"),
  },
  chatActions: name => desktopMessage("zh-CN", "desktop.agent.menu.chatActions", { name }),
  renameChat: desktopMessage("zh-CN", "desktop.agent.menu.renameChat"),
  rename: desktopMessage("zh-CN", "desktop.agent.menu.rename"),
  delete: desktopMessage("zh-CN", "desktop.agent.menu.delete"),
  searchPicker: label => desktopMessage("zh-CN", "desktop.agent.menu.searchPicker", { label }),
  noMatches: desktopMessage("zh-CN", "desktop.agent.menu.noMatches"),
};

const copyByLocale = { en, "zh-CN": zh };
export const desktopAgentMenuCopy = (locale: DesktopLocale) => copyByLocale[locale];
