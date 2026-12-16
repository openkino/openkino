import type { Project } from '../../../../packages/shared/ipc/types';

// Every native round trip delivers a freshly deserialized Project, often twice
// (command reply and window broadcast). Reusing unchanged parts of the previous
// value keeps memoized nodes and project-derived caches valid for small edits.
const serialized = new WeakMap<object, string>();
const json = (value: object): string => {
  let text = serialized.get(value);
  if (text === undefined) serialized.set(value, (text = JSON.stringify(value)));
  return text;
};
const same = (previous: unknown, next: unknown): boolean =>
  previous === next ||
  (typeof previous === 'object' && previous !== null && typeof next === 'object' && next !== null
    ? json(previous) === json(next)
    : false);

function shareArray(previous: unknown[], next: unknown[]): unknown[] {
  const byId = new Map<unknown, unknown>();
  for (const item of previous) if (item && typeof item === 'object' && 'id' in item) byId.set(item.id, item);
  let reused = previous.length === next.length;
  const result = next.map((item, index) => {
    const candidate = item && typeof item === 'object' && 'id' in item ? byId.get(item.id) : previous[index];
    const value = candidate !== undefined && same(candidate, item) ? candidate : item;
    if (value !== previous[index]) reused = false;
    return value;
  });
  return reused ? previous : result;
}

function shareRecord(previous: Record<string, unknown>, next: Record<string, unknown>): Record<string, unknown> {
  const keys = Object.keys(next);
  let reused = keys.length === Object.keys(previous).length;
  const result: Record<string, unknown> = {};
  for (const key of keys) {
    const value = Object.hasOwn(previous, key) && same(previous[key], next[key]) ? previous[key] : next[key];
    if (value !== previous[key]) reused = false;
    result[key] = value;
  }
  return reused ? previous : result;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Returns `previous` itself when nothing changed; otherwise `next` with every
 * unchanged top-level field, array element (matched by id) and record entry
 * replaced by the previous object. Inputs are treated as immutable. */
export function shareUnchanged(previous: Project | undefined, next: Project): Project {
  if (!previous || previous === next || previous.id !== next.id) return next;
  const before = previous as unknown as Record<string, unknown>,
    after = next as unknown as Record<string, unknown>;
  const keys = Object.keys(after);
  let reused = keys.length === Object.keys(before).length;
  const result: Record<string, unknown> = {};
  for (const key of keys) {
    const old = before[key],
      value = after[key];
    const shared =
      Array.isArray(old) && Array.isArray(value)
        ? shareArray(old, value)
        : isRecord(old) && isRecord(value)
          ? key === 'assets'
            ? shareRecord(old, value)
            : same(old, value)
              ? old
              : value
          : old === value
            ? old
            : value;
    if (shared !== old) reused = false;
    result[key] = shared;
  }
  return reused ? previous : (result as unknown as Project);
}
