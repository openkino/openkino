export interface WindowRectangle {
  x: number;
  y: number;
  width: number;
  height: number;
}

function minimumSize(workArea: WindowRectangle): [number, number] {
  return [Math.min(900, workArea.width), Math.min(620, workArea.height)];
}

/** All coordinates are Electron DIP, including displays left of or above the primary. */
export function fitWindowToWorkArea(bounds: WindowRectangle, workArea: WindowRectangle): WindowRectangle {
  const [minWidth, minHeight] = minimumSize(workArea);
  const width = Math.min(workArea.width, Math.max(minWidth, bounds.width));
  const height = Math.min(workArea.height, Math.max(minHeight, bounds.height));
  return {
    x: Math.min(workArea.x + workArea.width - width, Math.max(workArea.x, bounds.x)),
    y: Math.min(workArea.y + workArea.height - height, Math.max(workArea.y, bounds.y)),
    width,
    height,
  };
}

export function initialWindowBounds(workArea: WindowRectangle) {
  const width = Math.min(1152, workArea.width);
  const height = Math.min(768, workArea.height);
  const [minWidth, minHeight] = minimumSize(workArea);
  return {
    x: workArea.x + Math.floor((workArea.width - width) / 2),
    y: workArea.y + Math.floor((workArea.height - height) / 2),
    width,
    height,
    minWidth,
    minHeight,
  };
}

type WindowEvent = 'move' | 'resize' | 'unmaximize' | 'leave-full-screen' | 'restore' | 'closed';
type DisplayEvent = 'display-added' | 'display-removed' | 'display-metrics-changed';
interface ManagedWindow {
  isDestroyed(): boolean;
  isFullScreen(): boolean;
  isMaximized(): boolean;
  isMinimized(): boolean;
  getBounds(): WindowRectangle;
  setBounds(bounds: WindowRectangle): void;
  getMinimumSize(): number[];
  setMinimumSize(width: number, height: number): void;
  on(event: WindowEvent, listener: () => void): unknown;
  removeListener(event: WindowEvent, listener: () => void): unknown;
}
interface DisplaySource {
  getDisplayMatching(bounds: WindowRectangle): { workArea: WindowRectangle };
  on(event: DisplayEvent, listener: () => void): unknown;
  removeListener(event: DisplayEvent, listener: () => void): unknown;
}

/** Check settled geometry, never fight native maximize/fullscreen or a custom drag. */
export function attachWindowBounds(target: ManagedWindow, displays: DisplaySource) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let disposed = false,
    applying = false,
    dragging = false;
  const clearTimer = () => {
    if (timer) clearTimeout(timer);
    timer = undefined;
  };
  const fit = () => {
    if (
      disposed ||
      applying ||
      dragging ||
      target.isDestroyed() ||
      target.isFullScreen() ||
      target.isMaximized() ||
      target.isMinimized()
    )
      return;
    const current = target.getBounds();
    // Electron chooses the largest intersection, or the nearest display if off-screen.
    const workArea = displays.getDisplayMatching(current).workArea;
    const next = fitWindowToWorkArea(current, workArea);
    const minimum = minimumSize(workArea);
    const previousMinimum = target.getMinimumSize();
    applying = true;
    try {
      // Lower a previous display's minimum before shrinking to a smaller work area.
      if (minimum[0] !== previousMinimum[0] || minimum[1] !== previousMinimum[1]) target.setMinimumSize(...minimum);
      if (
        next.x !== current.x ||
        next.y !== current.y ||
        next.width !== current.width ||
        next.height !== current.height
      )
        target.setBounds(next);
    } finally {
      applying = false;
    }
  };
  const schedule = () => {
    if (disposed || applying) return;
    clearTimer();
    if (!dragging)
      timer = setTimeout(() => {
        timer = undefined;
        fit();
      }, 250);
  };
  const windowEvents: WindowEvent[] = ['move', 'resize', 'unmaximize', 'leave-full-screen', 'restore'];
  const displayEvents: DisplayEvent[] = ['display-added', 'display-removed', 'display-metrics-changed'];
  const dispose = () => {
    disposed = true;
    clearTimer();
    for (const event of windowEvents) target.removeListener(event, schedule);
    for (const event of displayEvents) displays.removeListener(event, schedule);
    target.removeListener('closed', dispose);
  };
  for (const event of windowEvents) target.on(event, schedule);
  for (const event of displayEvents) displays.on(event, schedule);
  target.on('closed', dispose);
  fit();
  return {
    dispose,
    setDragging(active: boolean) {
      clearTimer();
      dragging = active;
      if (!active) fit();
    },
  };
}
