import { useCallback, type ComponentPropsWithoutRef } from 'react';
import type { CanvasOverlayRegistry } from './insertion-layout';

// Register the actual surface, not its transparent full-window portal shell.
// React 19 ref cleanup removes only this attachment, including in StrictMode.
export function CanvasOverlay({
  owner,
  alignWithHeader,
  avoid = 'block',
  className = '',
  ...props
}: ComponentPropsWithoutRef<'div'> & {
  owner: CanvasOverlayRegistry;
  alignWithHeader?: boolean;
  avoid?: 'block' | 'prefer' | 'ignore' | 'modal';
}) {
  const attach = useCallback(
    (element: HTMLDivElement | null) => {
      if (!element) return;
      const unregister = owner.register(element);
      const disconnect = alignWithHeader && fitHeaderGap(element);
      return () => {
        if (disconnect) disconnect();
        unregister();
      };
    },
    [owner, alignWithHeader],
  );
  return <div {...props} ref={attach} data-canvas-overlay={avoid} className={'canvas-overlay ' + className} />;
}

// Center a notice between the actual header controls. Fall back to its own
// row when the available width is smaller than the notice's intrinsic size.
function fitHeaderGap(notice: HTMLElement) {
  const canvas = notice.closest<HTMLElement>('[data-testid="canvas"]');
  const host = canvas?.closest('.workspace');
  const title = host?.querySelector('.canvas-titlebar');
  const actions = host?.querySelector('.top-actions');
  if (!canvas || !title || !actions) return;
  const measure = () => {
    const frame = canvas.getBoundingClientRect();
    if (!frame.width) return;
    const scale = canvas.clientWidth / frame.width;
    const tools = [...title.querySelectorAll('.project-chip, .app-browser-tabs')];
    const start = Math.max(frame.left, ...tools.map(el => el.getBoundingClientRect().right));
    const end = Math.min(frame.right, actions.getBoundingClientRect().left);
    const left = Math.ceil((start - frame.left) * scale) + 8;
    const right = Math.ceil((frame.right - end) * scale) + 8;
    notice.style.setProperty('--notice-start', left + 'px');
    notice.style.setProperty('--notice-end', right + 'px');
    notice.toggleAttribute('data-inline', left + notice.offsetWidth + right <= canvas.clientWidth);
  };
  const resize = new ResizeObserver(measure);
  const observe = () => {
    resize.disconnect();
    for (const el of [canvas, actions, notice, ...title.querySelectorAll('.project-chip, .app-browser-tabs')])
      resize.observe(el);
    measure();
  };
  const changes = new MutationObserver(observe);
  changes.observe(title, { childList: true });
  observe();
  return () => {
    changes.disconnect();
    resize.disconnect();
  };
}
