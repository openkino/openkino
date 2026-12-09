import type { ReactNode } from "react";
import { HintTooltip } from "./ui";

/** Portal keeps help readable outside the settings dialog's scrolling area. */
export function SettingsHint({ label, children }: { label: string; children: ReactNode }) {
  return <HintTooltip label={label} className="settings-hint">{children}</HintTooltip>;
}
