/** `aboveTab`: a folder card has a 16px tab on its top edge; the title must sit above it. */
export const FOLDER_TAB_HEIGHT = 16;

export function cardTitleStyle(zoom: number, width: number, liveViewportZoom = false, aboveTab = false) {
  const tab = aboveTab ? FOLDER_TAB_HEIGHT : 0;
  const titleScale = Math.min(2, 1 / zoom);
  const titleInset = Math.min(8, 4 / zoom);
  const titleGap = Math.min(16, 8 / zoom);
  return {
    transform: liveViewportZoom ? 'scale(var(--canvas-title-scale))' : `scale(${titleScale})`,
    transformOrigin: 'bottom left',
    bottom: liveViewportZoom ? `calc(100% + var(--canvas-title-gap) + ${tab}px)` : `calc(100% + ${titleGap + tab}px)`,
    left: liveViewportZoom ? 'var(--canvas-title-inset)' : titleInset,
    maxWidth: liveViewportZoom
      ? 'max(0px, calc((var(--canvas-card-width) - var(--canvas-title-inset) * 2) / var(--canvas-title-scale)))'
      : Math.max(0, (width - titleInset * 2) / titleScale),
  };
}
