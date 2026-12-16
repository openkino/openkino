export type WindowDragAction = 'start' | 'move' | 'end' | 'toggle-maximize';
interface DragWindow {
  getPosition(): number[];
  setPosition(x: number, y: number): void;
  isMaximized(): boolean;
  isFullScreen(): boolean;
  maximize(): void;
  unmaximize(): void;
}
export class WindowDragController {
  private starts = new WeakMap<DragWindow, { x: number; y: number; screenX: number; screenY: number }>();

  handle(target: DragWindow, action: WindowDragAction, screenX: number, screenY: number) {
    if (
      !['start', 'move', 'end', 'toggle-maximize'].includes(action) ||
      !Number.isFinite(screenX) ||
      !Number.isFinite(screenY) ||
      Math.abs(screenX) > 1_000_000 ||
      Math.abs(screenY) > 1_000_000
    )
      throw new Error('无效窗口拖动参数');
    if (action === 'end') {
      this.starts.delete(target);
      return;
    }
    if (target.isFullScreen()) return;
    if (action === 'toggle-maximize') {
      this.starts.delete(target);
      if (target.isMaximized()) target.unmaximize();
      else target.maximize();
      return;
    }
    if (action === 'start') {
      const [x, y] = target.getPosition();
      this.starts.set(target, { x, y, screenX, screenY });
    } else {
      const start = this.starts.get(target);
      if (start && !target.isMaximized())
        target.setPosition(
          Math.round(start.x + screenX - start.screenX),
          Math.round(start.y + screenY - start.screenY),
        );
    }
  }
}
