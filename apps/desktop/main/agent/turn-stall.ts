import type { ChatStore } from './chat-store';

/** Turn-local silence tracking, shared by ACP and SDK streams. Never persisted. */
export function watchTurnStall(store: ChatStore, projectId: string, chatId: string, thresholdMs = 180_000) {
  let since = Date.now();
  const blocking = new Set<string>();
  const clear = () => {
    if (store.live(chatId).stalled) store.publishStalled(projectId, chatId, undefined);
  };
  const unsubscribe = store.onChange(event => {
    if (event.chatId !== chatId) return;
    const part = event.part;
    if (part.type !== 'tool' && part.type !== 'approval') return;
    if (part.type === 'tool' ? part.status === 'running' : part.state === 'pending') {
      blocking.add(part.id);
      clear();
    } else blocking.delete(part.id);
  });
  const timer = setInterval(
    () => {
      if (blocking.size || store.live(chatId).elicitation) {
        clear();
        return;
      }
      if (Date.now() - since >= thresholdMs && !store.live(chatId).stalled)
        store.publishStalled(projectId, chatId, { since });
    },
    Math.min(1000, thresholdMs),
  );
  return {
    update() {
      since = Date.now();
      clear();
    },
    stop() {
      clearInterval(timer);
      unsubscribe();
      clear();
    },
  };
}
