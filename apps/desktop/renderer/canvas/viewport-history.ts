import type { Viewport } from '../../../../packages/shared/ipc/types';

export type ViewBookmark = { viewport: Viewport; createdAt: string; selection: string[]; folder?: string };
const MAX_VIEWPORT_HISTORY = 20;

export function recordViewport(
  history: Map<string, ViewBookmark[]>,
  projectId: string,
  viewport: Viewport,
  context: Omit<ViewBookmark, 'viewport'>,
) {
  const entries = history.get(projectId) ?? [];
  entries.push({ viewport: { ...viewport }, ...context });
  if (entries.length > MAX_VIEWPORT_HISTORY) entries.shift();
  history.set(projectId, entries);
}

export function takePreviousViewport(history: Map<string, ViewBookmark[]>, projectId: string) {
  const entries = history.get(projectId) ?? [];
  const previous = entries.pop();
  if (!entries.length) history.delete(projectId);
  return previous;
}
