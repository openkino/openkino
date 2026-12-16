import { useEffect, type RefObject } from "react";

/** Keep editing shortcuts inside this editor; text inputs retain native editing. */
export function useDoodleKeyboard(
  element: RefObject<SVGSVGElement | null>,
  disabled: boolean,
  actions: {
    undo(): void;
    redo(): void;
    remove(): void;
    selectAll(): void;
  },
) {
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.isComposing) return;
      const svg = element.current;
      const scope = svg?.closest('[role="dialog"]') ?? svg?.parentElement;
      if (!scope || !(event.target instanceof Node) || !scope.contains(event.target)) return;
      if (
        event.target instanceof Element &&
        event.target.closest('input,textarea,select,[contenteditable="true"],[role="alertdialog"]')
      )
        return;
      const command = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      const action =
        command && !event.altKey && key === "z"
          ? event.shiftKey
            ? actions.redo
            : actions.undo
          : command && !event.altKey && !event.shiftKey && key === "y"
            ? actions.redo
            : command && !event.altKey && key === "a"
              ? actions.selectAll
              : !command && !event.altKey && (key === "delete" || key === "backspace")
                ? actions.remove
                : undefined;
      if (!action) return;
      event.preventDefault();
      event.stopPropagation();
      if (!disabled) action();
    };
    document.addEventListener("keydown", handler, true);
    return () => document.removeEventListener("keydown", handler, true);
  }, [element, disabled, actions]);
}
