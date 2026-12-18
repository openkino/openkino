import { useCallback, type ComponentPropsWithoutRef } from 'react';
import type { CanvasOverlayRegistry } from './insertion-layout';

// Register the actual surface, not its transparent full-window portal shell.
// React 19 ref cleanup removes only this attachment, including in StrictMode.
export function CanvasOverlay({
  owner,
  avoid = 'block',
  className = '',
  ...props
}: ComponentPropsWithoutRef<'div'> & {
  owner: CanvasOverlayRegistry;
  avoid?: 'block' | 'prefer' | 'ignore' | 'modal';
}) {
  const attach = useCallback(
    (element: HTMLDivElement | null) => (element ? owner.register(element) : undefined),
    [owner],
  );
  return <div {...props} ref={attach} data-canvas-overlay={avoid} className={'canvas-overlay ' + className} />;
}
