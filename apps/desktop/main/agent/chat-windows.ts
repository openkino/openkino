/**
 * Which chat each window's Agent panel visibly shows right now: one entry per window, replaced when the panel switches
 * chats and removed when it is hidden, its page reloads or crashes, or the window closes. Notices read it when they decide.
 */
export class ChatWindows<W> {
  private readonly shown = new Map<W, string>();

  show(win: W, chatId: string) {
    this.shown.set(win, chatId);
  }

  /** The panel left chatId; a later show of another chat has already replaced it. */
  hide(win: W, chatId: string) {
    if (this.shown.get(win) === chatId) this.shown.delete(win);
  }

  close(win: W) {
    this.shown.delete(win);
  }

  showing(chatId: string): W[] {
    return [...this.shown].filter(([, id]) => id === chatId).map(([win]) => win);
  }
}
