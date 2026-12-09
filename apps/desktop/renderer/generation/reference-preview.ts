/** Fixed coordinates belong to the viewport, not the transformed canvas or the
 * horizontally scrolling strip. Prefer above, then below, then clamp. */
export function referencePreviewPosition(
  anchor: Pick<DOMRect, "left" | "right" | "top" | "bottom">,
  viewport: { width: number; height: number },
  size?: { width: number; height: number },
) {
  const margin = 8;
  const width = Math.min(size?.width ?? 480, Math.max(0, viewport.width - margin * 2));
  const height = Math.min(
    size?.height ?? width * 0.75,
    Math.max(0, viewport.height - margin * 2),
  );
  const clamp = (value: number, max: number) =>
    Math.max(margin, Math.min(value, Math.max(margin, max)));
  const above = anchor.top - height - margin;
  return {
    width,
    height,
    left: clamp(
      (anchor.left + anchor.right - width) / 2,
      viewport.width - width - margin,
    ),
    top: clamp(
      above >= margin ? above : anchor.bottom + margin,
      viewport.height - height - margin,
    ),
  };
}
