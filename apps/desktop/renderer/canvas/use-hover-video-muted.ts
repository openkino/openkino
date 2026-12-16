import { useEffect, useState } from 'react';

const key = 'canvas-studio.hover-video-muted';
const changed = 'canvas-studio:hover-video-muted';
const read = () => {
  try {
    return localStorage.getItem(key) !== 'false';
  } catch {
    return true;
  }
};

/** A local app preference, not a property of any project or generated asset. */
export function useHoverVideoMuted() {
  const [muted, setMuted] = useState(read);
  useEffect(() => {
    const sync = (event: Event) => {
      if (event instanceof CustomEvent) setMuted(event.detail === true);
      else if (event instanceof StorageEvent && event.key === key) setMuted(read());
    };
    window.addEventListener(changed, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(changed, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);
  const update = (value: boolean) => {
    try {
      localStorage.setItem(key, String(value));
    } catch {
      /* Still usable this session. */
    }
    setMuted(value);
    window.dispatchEvent(new CustomEvent(changed, { detail: value }));
  };
  return [muted, update] as const;
}
