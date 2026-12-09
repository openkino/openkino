/** Canvas gestures are suspended while the fixed code/3D workbench is mounted. */
export function isCanvasInteractionBlocked(target?: EventTarget | null): boolean {
  if (typeof document !== "undefined" && document.querySelector(".three-workbench")) return true;
  return typeof Element !== "undefined" && target instanceof Element && Boolean(target.closest(".three-workbench"));
}
