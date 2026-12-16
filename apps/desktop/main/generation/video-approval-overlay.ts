import {
  DESKTOP_LANGUAGE_CHANGED,
  type DesktopLanguage,
  type DesktopLocale,
} from '../../../../packages/shared/ipc/desktop-language';
import { ipcRenderer } from 'electron';
import { mountApprovalCard, type ApprovalCard, type ApprovalEntry } from '../../renderer/editor/video-approval-overlay';

// Sandboxed isolated world; no approval API exposed to page scripts.
let active: { id: string; card: ApprovalCard } | undefined;
ipcRenderer.on('studio:video-approval-open', (_event, id: string, entries: ApprovalEntry[], locale: DesktopLocale) => {
  // A card removed without an answer must not reject every later request.
  if (active && !active.card.alive()) {
    ipcRenderer.send('studio:video-approval-answer', active.id, false);
    active = undefined;
  }
  if (active) {
    ipcRenderer.send('studio:video-approval-answer', id, false);
    return;
  }
  const card = mountApprovalCard(
    entries,
    result => {
      if (active?.id !== id) return;
      active.card.close();
      active = undefined;
      ipcRenderer.send('studio:video-approval-answer', id, result);
    },
    key => ipcRenderer.send('studio:video-approval-locate', id, key),
    locale,
  );
  if (!card) {
    ipcRenderer.send('studio:video-approval-answer', id, false);
    return;
  }
  active = { id, card };
  ipcRenderer.send('studio:video-approval-answer', id, 'ready');
});
ipcRenderer.on(DESKTOP_LANGUAGE_CHANGED, (_event, state: DesktopLanguage) => active?.card.setLocale(state.locale));
ipcRenderer.on('studio:video-approval-append', (_event, id: string, entry: ApprovalEntry) => {
  if (active?.id === id) active.card.append(entry);
});
ipcRenderer.on('studio:video-approval-remove', (_event, id: string, key: string) => {
  if (active?.id === id) active.card.remove(key);
});
ipcRenderer.on('studio:video-approval-close', (_event, id: string) => {
  if (active?.id === id) {
    active.card.close();
    active = undefined;
  }
});
