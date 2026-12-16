import { useEffect } from 'react';
import './panel-dismiss.css';

/** Run after panel/dialog handlers so nested editors retain first refusal. */
export function useDrawerEscape(enabled: boolean, close: () => unknown) {
  useEffect(() => {
    if (!enabled) return;
    const key = (event: KeyboardEvent) => {
      if (
        event.key !== 'Escape' ||
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        (event.target instanceof Element && event.target.closest('[role="dialog"], [aria-modal="true"]'))
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      void close();
    };
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [enabled, close]);
}
