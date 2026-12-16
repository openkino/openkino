import { useMemo, useReducer } from 'react';

function storedIds(key: string): Set<string> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    if (Array.isArray(value) && value.every(id => typeof id === 'string')) return new Set<string>(value);
  } catch {
    /* Ignore unavailable or invalid local preferences. */
  }
  return new Set<string>();
}

/** Keep the v1 collapsed IDs intact; generated stacks need a separate explicit expansion override. */
export function useCollapsedStacks(projectId: string) {
  const [, refresh] = useReducer(n => n + 1, 0);
  const collapsedKey = `canvas-studio.collapsed-stacks.v1:${projectId}`;
  const expandedKey = `canvas-studio.expanded-stacks.v1:${projectId}`;
  const collapsed = useMemo(() => storedIds(collapsedKey), [collapsedKey]);
  const expanded = useMemo(() => storedIds(expandedKey), [expandedKey]);
  const isCollapsed = (id: string, defaultCollapsed = false): boolean =>
    collapsed.has(id) || (defaultCollapsed && !expanded.has(id));
  return {
    collapsed,
    isCollapsed,
    toggle(id: string, defaultCollapsed = false) {
      if (isCollapsed(id, defaultCollapsed)) {
        collapsed.delete(id);
        if (defaultCollapsed) expanded.add(id);
        else expanded.delete(id);
      } else {
        expanded.delete(id);
        collapsed.add(id);
      }
      try {
        localStorage.setItem(collapsedKey, JSON.stringify([...collapsed]));
        localStorage.setItem(expandedKey, JSON.stringify([...expanded]));
      } catch {
        /* Session still works. */
      }
      refresh();
    },
  };
}
