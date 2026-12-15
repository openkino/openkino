import type { CanvasNode } from "../ipc/types";

export const INLINE_STACK_GAP = 24;

/** Media footprint of an inline stack; its stored slot size never changes. */
export function inlineStackFootprint(
  stack: CanvasNode,
  members: readonly CanvasNode[],
  expanded: boolean,
): { width: number; height: number } {
  if (stack.kind !== "stack" || !stack.stackInline || !members.length) return stack;
  const requested = members.find(member => member.id === stack.stackPrimaryId) ?? members.at(-1)!;
  const primary = requested.assetId ? requested : ([...members].reverse().find(member => member.assetId) ?? requested);
  const ordered = [primary, ...members.filter(member => member.id !== primary.id)];
  const visible = expanded ? ordered : ordered.slice(0, 1);
  const columns = Math.min(4, visible.length);
  const widths = Array.from({ length: columns }, (_, column) =>
    Math.max(
      ...visible
        .filter((_, index) => index % 4 === column)
        .map(member => (stack.height * member.width) / member.height),
    ),
  );
  const rows = Math.ceil(visible.length / 4);
  return {
    width: widths.reduce((sum, width) => sum + width, 0) + INLINE_STACK_GAP * (columns - 1),
    height: stack.height * rows + INLINE_STACK_GAP * (rows - 1),
  };
}
