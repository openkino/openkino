export {};
declare global {
  interface Window {
    OpenKinoCanvasCard?: {
      renderCard(
        container: Element,
        node: import('./types').ReadonlyCardNode,
        opts?: import('./types').ReadonlyCardOptions,
      ): void;
      unmount(container: Element): void;
    };
  }
}
