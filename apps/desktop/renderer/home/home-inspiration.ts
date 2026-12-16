import { useEffect, useRef, useState } from "react";

import { desktopCopy } from "../../../../packages/shared/i18n/desktop-copy";

export const homeInspiration = desktopCopy("zh-CN").inspiration;

export function useHomeInspiration(paused: boolean, suggestions = homeInspiration) {
  const [hidden, setHidden] = useState(() => document.hidden);
  const [reduced, setReduced] = useState(
    () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false,
  );
  const frame = useRef({ index: 0, count: 0, deleting: false });
  const [display, setDisplay] = useState(frame.current);
  useEffect(() => {
    const query = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const visibility = () => setHidden(document.hidden);
    const motion = () => setReduced(query?.matches ?? false);
    document.addEventListener("visibilitychange", visibility);
    query?.addEventListener("change", motion);
    motion();
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      query?.removeEventListener("change", motion);
    };
  }, []);
  const active = !paused && !hidden && !reduced;
  useEffect(() => {
    if (!active) return;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      const current = frame.current;
      const length = Array.from(suggestions[current.index]).length;
      const delay = current.count === length && !current.deleting ? 3000 : current.deleting ? 35 : 75;
      timer = setTimeout(() => {
        if (document.hidden) return;
        const next = { ...frame.current };
        if (next.count >= length && !next.deleting) {
          next.deleting = true;
          next.count--;
        } else if (next.deleting && next.count === 0) {
          next.index = (next.index + 1) % suggestions.length;
          next.deleting = false;
        } else next.count += next.deleting ? -1 : 1;
        frame.current = next;
        setDisplay(next);
        schedule();
      }, delay);
    };
    schedule();
    return () => clearTimeout(timer);
  }, [active, suggestions]);
  const sentence = suggestions[reduced ? 0 : display.index];
  return { hidden, active, sentence, text: active ? Array.from(sentence).slice(0, display.count).join("") : sentence };
}
