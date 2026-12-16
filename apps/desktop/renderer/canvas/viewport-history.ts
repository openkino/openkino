import type { Viewport } from '../../../../packages/shared/ipc/types';

const MAX_VIEWPORT_HISTORY = 20;

export function recordViewport(history: Map<string, Viewport[]>, projectId: string, viewport: Viewport) {
  const entries = history.get(projectId) ?? [];
  entries.push({ ...viewport });
  if (entries.length > MAX_VIEWPORT_HISTORY) entries.shift();
  history.set(projectId, entries);
}

export function takePreviousViewport(history: Map<string, Viewport[]>, projectId: string) {
  const entries = history.get(projectId) ?? [];
  const previous = entries.pop();
  if (!entries.length) history.delete(projectId);
  return previous;
}
