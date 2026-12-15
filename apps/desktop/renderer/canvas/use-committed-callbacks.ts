import { useLayoutEffect, useRef } from "react";

/** Stable event callbacks without retaining an old project's closure.
 * Data and ref props retain normal React identity/comparison semantics. */
export function useCommittedCallbacks<P extends object>(props: P): P {
  const committed = useRef(props);
  useLayoutEffect(() => {
    committed.current = props;
  });
  const handlers = useRef<Map<string, (...args: unknown[]) => unknown>>(undefined);
  handlers.current ??= new Map();
  const stable = { ...props };
  for (const [key, value] of Object.entries(props)) {
    if (typeof value !== "function" || !(key.startsWith("on") || key === "dispatch")) continue;
    let handler = handlers.current.get(key);
    if (!handler) {
      handler = (...args: unknown[]) => {
        const callback = (committed.current as Record<string, unknown>)[key];
        return typeof callback === "function" ? callback(...args) : undefined;
      };
      handlers.current.set(key, handler);
    }
    Object.assign(stable, { [key]: handler });
  }
  return stable;
}
