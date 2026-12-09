import { desktopMessage, type DesktopMessage } from "../i18n/desktop-i18n";

type PromptIssueId = Extract<DesktopMessage["id"], `promptIssue.${string}`>;

/** The compiler owns issue identity; a presentation can resolve it in any locale. */
export class PromptIssue extends Error {
  readonly copy: DesktopMessage;

  constructor(id: PromptIssueId, values?: DesktopMessage["values"]) {
    super(desktopMessage("zh-CN", id, values));
    this.copy = { id, values };
  }
}
