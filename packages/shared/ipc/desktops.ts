import { desktopMessage } from "../i18n/desktop-i18n";
import type { DesktopLocale } from "./desktop-language";

export const desktopColors = ["#edb36a", "#79b9a4", "#85ace2", "#ce97b2", "#b9bc72", "#b19cdb"] as const;

export interface DesktopIdentity {
  id: string;
  number: number;
  name: string;
  color: string;
  projectId: string;
}

export interface DesktopInfo extends DesktopIdentity {
  windowId?: number;
  projectName: string;
  agentCount: number;
  taskCount: number;
}

export interface DesktopSnapshot {
  currentId: string;
  desktops: DesktopInfo[];
}

export function desktopDefaultName(number: number, locale: DesktopLocale) {
  return desktopMessage(locale, "desktop.switcher.defaultName", { number: String(number).padStart(2, "0") });
}

export function desktopDisplayName(desktop: Pick<DesktopIdentity, "number" | "name">, locale: DesktopLocale) {
  return desktop.name === desktopDefaultName(desktop.number, "zh-CN")
    ? desktopDefaultName(desktop.number, locale)
    : desktop.name;
}

export function desktopLabel(desktop: Pick<DesktopIdentity, "number" | "name">, locale: DesktopLocale = "zh-CN") {
  if (desktop.name === desktopDefaultName(desktop.number, "zh-CN")) return desktopDisplayName(desktop, locale);
  return `${String(desktop.number).padStart(2, "0")} ${desktop.name}`;
}
