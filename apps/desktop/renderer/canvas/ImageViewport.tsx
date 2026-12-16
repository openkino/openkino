import { useDesktopMessage } from '../shared-ui/desktop-language';
import { Select } from '../shared-ui/Select';
import {
  createContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  applyImageViewportCommand,
  createImageViewport,
  resizeImageViewport,
  type ImageViewportCommand,
} from '../../../../packages/shared/media/image-viewport';
import {
  ImageViewportError,
  type ImageViewportSnapshot,
} from '../../../../packages/shared/media/image-viewport-control';
import { registerImageViewportController } from './image-viewport-registry';
import './image-viewport.css';

interface Props {
  source: { projectId: string; nodeId: string; assetId: string };
  width: number;
  height: number;
  disabled?: boolean;
  disabledReason?: string;
  nativeBusy?: boolean;
  children: ReactNode;
  onCloseViewport(signal: AbortSignal): Promise<{ closed: boolean; code?: string; message?: string }>;
}
const dpr = () =>
  Number.isFinite(window.devicePixelRatio) && window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
const editing = (target: EventTarget | null) =>
  target instanceof Element &&
  Boolean(target.closest('input,textarea,select,[contenteditable=true],[role=alertdialog]'));
/** Selection chrome stays CSS-sized; saved annotation geometry never uses it. */
export const imageViewportHandleUnitContext = createContext<number>(1);
/** Cancel child edits synchronously before releasing the viewport's busy guard. */
export const imageViewportCancelContext = createContext<((cancel: () => void) => () => void) | undefined>(undefined);
/** Only the ordinary annotation editor opts in; source changes start a new view. */
export function AnnotationImageViewport({ enabled, ...props }: Props & { enabled: boolean }) {
  return enabled ? <ImageViewport {...props} /> : <>{props.children}</>;
}
export function ImageViewport(props: Props) {
  return (
    <ImageViewportSurface key={`${props.source.projectId}:${props.source.nodeId}:${props.source.assetId}`} {...props} />
  );
}

function ImageViewportSurface(props: Props) {
  const t = useDesktopMessage();
  const [editorId] = useState(() => crypto.randomUUID());
  const [view, setView] = useState(() =>
    createImageViewport({ width: props.width, height: props.height, stage: { width: 800, height: 600 }, dpr: dpr() }),
  );
  const live = useRef(view),
    current = useRef(props);
  current.current = props;
  const stage = useRef<HTMLDivElement>(null),
    shell = useRef<HTMLDivElement>(null),
    controls = useRef<HTMLDivElement>(null);
  const [chrome, setChrome] = useState({ top: 60, height: 128 });
  const [measured, setMeasured] = useState(false),
    ready = useRef(false);
  const chromeReady = useRef(false),
    refreshChrome = useRef(() => {}),
    refreshStage = useRef(() => {});
  const composing = useRef(false);
  const childCancels = useRef(new Set<() => void>());
  const registerCancel = useRef((cancel: () => void) => {
    childCancels.current.add(cancel);
    return () => {
      childCancels.current.delete(cancel);
    };
  });
  const gesture = useRef<
    | {
        id: number;
        mode: 'pan' | 'edit';
        clientX: number;
        clientY: number;
        center: { x: number; y: number };
        scale: number;
      }
    | undefined
  >(undefined);
  const [space, setSpace] = useState(false),
    spaceRef = useRef(false),
    [panning, setPanning] = useState(false),
    [notice, setNotice] = useState('');
  const textBusy = () =>
    composing.current ||
    Boolean(
      document.activeElement instanceof Element &&
      stage.current?.contains(document.activeElement) &&
      document.activeElement.closest(
        '.doodle-toolbar input[type="text"],.doodle-toolbar textarea,.doodle-toolbar [contenteditable="true"]',
      ),
    );
  const read = (): ImageViewportSnapshot => {
    const text = textBusy(),
      busy = !ready.current || Boolean(gesture.current) || Boolean(current.current.disabled) || text;
    return {
      ...live.current,
      editorId,
      source: current.current.source,
      busy,
      ...(busy
        ? {
            busyReason: !ready.current
              ? t('imageViewport.measuring')
              : gesture.current
                ? t('imageViewport.finishGesture')
                : text
                  ? t('imageViewport.finishText')
                  : (current.current.disabledReason ?? t('imageViewport.notReady')),
          }
        : {}),
    };
  };
  const publish = (next: typeof view) => {
    live.current = next;
    setView(next);
  };
  const execute = (command: ImageViewportCommand) => {
    if (command.action !== 'get_state' && read().busy)
      throw new ImageViewportError('VIEWPORT_BUSY', read().busyReason ?? t('imageViewport.finishOperation'));
    publish(applyImageViewportCommand(live.current, command));
    return read();
  };
  const actions = useRef({ execute, read });
  actions.current = { execute, read };
  useLayoutEffect(
    () =>
      registerImageViewportController({
        editorId,
        read: () => actions.current.read(),
        execute: command => actions.current.execute(command),
        close: async signal => {
          // Viewing can wait for image/draft readiness; closing delegates durable
          // draft recovery to the editor rather than trapping a pending receipt.
          if (gesture.current || textBusy() || current.current.nativeBusy)
            return { closed: false, code: 'VIEWPORT_BUSY', message: t('imageViewport.finishOperationOrText') };
          signal.throwIfAborted();
          return current.current.onCloseViewport(signal);
        },
      }),
    [editorId],
  );
  useLayoutEffect(() => {
    const outer = shell.current,
      bar = controls.current;
    if (!outer || !bar) return;
    const scope = outer.closest('[role="dialog"]') ?? outer;
    let tools: HTMLElement | undefined;
    const measure = () => {
      const outerRect = outer.getBoundingClientRect(),
        toolsRect = tools?.getBoundingClientRect();
      const top = Math.max(8, (toolsRect?.bottom ?? outerRect.top) - outerRect.top + 8),
        height = top + (bar.getBoundingClientRect().height || 48) + 12;
      // CSSOM may serialize fractional px with fewer decimal places than the
      // measured DOMRect. This is chrome readiness, not image-pixel geometry.
      const appliedTop = Number.parseFloat(stage.current?.style.top ?? '');
      chromeReady.current = Boolean(tools) && Number.isFinite(appliedTop) && Math.abs(appliedTop - height) < 0.005;
      if (!chromeReady.current) {
        ready.current = false;
        setMeasured(false);
      }
      setChrome(old => (old.top === top && old.height === height ? old : { top, height }));
    };
    const observer = new ResizeObserver(measure);
    observer.observe(outer);
    observer.observe(bar);
    // Recovery loads asynchronously, so the annotation toolbar may not exist
    // at first mount. Only identity changes rebind/measure here; our own chrome
    // updates and annotation DOM changes must not form a mutation loop.
    const findTools = () => {
      const next = scope.querySelector<HTMLElement>('.doodle-toolbar') ?? undefined;
      if (next === tools) return;
      if (tools) observer.unobserve?.(tools);
      tools = next;
      if (tools) observer.observe(tools);
      measure();
    };
    refreshChrome.current = () => {
      findTools();
      measure();
    };
    refreshChrome.current();
    const mutations = new MutationObserver(findTools);
    mutations.observe(scope, { childList: true, subtree: true });
    window.addEventListener('resize', measure);
    return () => {
      refreshChrome.current = () => {};
      mutations.disconnect();
      observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);
  useLayoutEffect(() => {
    const element = stage.current;
    if (!element) return;
    const measure = () => {
      const rect = element.getBoundingClientRect(),
        width = element.clientWidth || rect.width,
        height = element.clientHeight || rect.height;
      ready.current = chromeReady.current && width > 0 && height > 0;
      setMeasured(ready.current);
      publish(
        resizeImageViewport(live.current, {
          width: current.current.width,
          height: current.current.height,
          stage: { width: Math.max(1, width || 800), height: Math.max(1, height || 600) },
          dpr: dpr(),
        }),
      );
    };
    refreshStage.current = measure;
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    let media: MediaQueryList | undefined;
    const densityChanged = () => {
      measure();
      watchDensity();
    };
    const watchDensity = () => {
      media?.removeEventListener?.('change', densityChanged);
      media = window.matchMedia?.(`(resolution: ${dpr()}dppx)`);
      media?.addEventListener?.('change', densityChanged);
    };
    watchDensity();
    window.addEventListener('resize', measure);
    return () => {
      refreshStage.current = () => {};
      observer.disconnect();
      window.removeEventListener('resize', measure);
      media?.removeEventListener?.('change', densityChanged);
    };
  }, []);
  // Recovery can mount the toolbar in this very commit. Reconcile its chrome
  // and measure the committed stage synchronously, before open can acknowledge
  // readiness; do not wait for a later Mutation/ResizeObserver notification.
  useLayoutEffect(() => {
    refreshChrome.current();
    refreshStage.current();
  });
  useLayoutEffect(() => {
    publish(
      resizeImageViewport(live.current, {
        width: props.width,
        height: props.height,
        stage: live.current.stage,
        dpr: dpr(),
      }),
    );
  }, [props.width, props.height]);
  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const keyDown = (event: KeyboardEvent) => {
      if (
        event.code !== 'Space' ||
        event.isComposing ||
        composing.current ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey ||
        editing(event.target)
      )
        return;
      const scope = element.closest('[role="dialog"]') ?? element;
      if (!(event.target instanceof Node) || !scope.contains(event.target)) return;
      // Tool buttons retain Space activation, while a subsequent canvas drag
      // still sees the held physical key after focus moves to the stage.
      spaceRef.current = true;
      setSpace(true);
      if (!(event.target instanceof Element && event.target.closest('button'))) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const releaseSpace = () => {
      spaceRef.current = false;
      setSpace(false);
    };
    const keyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space') releaseSpace();
    };
    const blur = () => {
      releaseSpace();
      for (const cancel of childCancels.current) cancel();
      const active = gesture.current;
      gesture.current = undefined;
      setPanning(false);
      if (active?.mode === 'pan' && element.hasPointerCapture?.(active.id)) element.releasePointerCapture(active.id);
    };
    const hidden = () => {
      if (document.visibilityState === 'hidden') blur();
    };
    const wheel = (event: WheelEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest('button,input,select,textarea,.doodle-toolbar,.doodle-layers,.image-viewport-controls')
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      if (gesture.current || current.current.disabled) return;
      try {
        const state = live.current,
          unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? state.stage.height : 1;
        if (event.ctrlKey || event.metaKey) {
          const scaled = event.deltaY * unit,
            gain = event.deltaMode === 0 && Math.abs(scaled) < 40 ? 0.01 : 0.002,
            rect = element.getBoundingClientRect();
          actions.current.execute({
            action: 'set_zoom',
            zoom: Math.max(0.05, Math.min(16, state.zoom * Math.exp(-scaled * gain))),
            anchor: { x: event.clientX - rect.left, y: event.clientY - rect.top },
          });
        } else
          actions.current.execute({
            action: 'pan',
            dx: (event.deltaX * unit) / state.cssScale,
            dy: (event.deltaY * unit) / state.cssScale,
          });
      } catch (error) {
        setNotice(error instanceof Error ? error.message : String(error));
      }
    };
    document.addEventListener('keydown', keyDown, true);
    document.addEventListener('keyup', keyUp, true);
    document.addEventListener('visibilitychange', hidden);
    window.addEventListener('blur', blur);
    element.addEventListener('wheel', wheel, { passive: false });
    return () => {
      document.removeEventListener('keydown', keyDown, true);
      document.removeEventListener('keyup', keyUp, true);
      document.removeEventListener('visibilitychange', hidden);
      window.removeEventListener('blur', blur);
      element.removeEventListener('wheel', wheel);
    };
  }, []);
  const run = (command: ImageViewportCommand) => {
    try {
      execute(command);
      setNotice('');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  };
  const finish = (event: ReactPointerEvent<HTMLDivElement>) => {
    const active = gesture.current;
    if (!active || active.id !== event.pointerId) return;
    if (active.mode === 'pan') {
      event.preventDefault();
      event.stopPropagation();
    }
    gesture.current = undefined;
    setPanning(false);
    if (stage.current?.hasPointerCapture?.(event.pointerId)) stage.current.releasePointerCapture(event.pointerId);
  };
  const left = view.stage.width / 2 - view.center.x * view.cssScale,
    top = view.stage.height / 2 - view.center.y * view.cssScale;
  return (
    <div ref={shell} className='image-viewport-shell'>
      <div
        ref={stage}
        className={`image-viewport${space || view.panMode ? ' image-viewport-hand' : ''}${panning ? ' image-viewport-panning' : ''}`}
        style={{ top: chrome.height }}
        tabIndex={0}
        aria-label={t('imageViewport.viewport')}
        data-editor-id={editorId}
        data-css-scale={view.cssScale}
        onCompositionStartCapture={() => {
          composing.current = true;
        }}
        onCompositionEndCapture={() => {
          composing.current = false;
        }}
        onPointerDownCapture={event => {
          if (
            event.target instanceof Element &&
            event.target.closest('button,input,select,textarea,.doodle-toolbar,.doodle-layers,.image-viewport-controls')
          )
            return;
          if (event.button !== 0 || gesture.current || current.current.disabled) return;
          stage.current?.focus({ preventScroll: true });
          const pan = spaceRef.current || live.current.panMode;
          gesture.current = {
            id: event.pointerId,
            mode: pan ? 'pan' : 'edit',
            clientX: event.clientX,
            clientY: event.clientY,
            center: { ...live.current.center },
            scale: live.current.cssScale,
          };
          if (pan) {
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.setPointerCapture(event.pointerId);
            setPanning(true);
          }
        }}
        onPointerMoveCapture={event => {
          const active = gesture.current;
          if (!active || active.id !== event.pointerId || active.mode !== 'pan') return;
          event.preventDefault();
          event.stopPropagation();
          publish(
            applyImageViewportCommand(live.current, {
              action: 'locate',
              x: active.center.x - (event.clientX - active.clientX) / active.scale,
              y: active.center.y - (event.clientY - active.clientY) / active.scale,
            }),
          );
        }}
        onPointerUpCapture={finish}
        onPointerCancelCapture={finish}
        onLostPointerCapture={finish}
      >
        <div
          className='image-viewport-image'
          style={{
            left,
            top,
            width: props.width * view.cssScale,
            height: props.height * view.cssScale,
            imageRendering: view.mode === 'absolute' && view.zoom > 1 ? 'pixelated' : 'auto',
          }}
        >
          <imageViewportCancelContext.Provider value={registerCancel.current}>
            <imageViewportHandleUnitContext.Provider value={1000 / (props.width * view.cssScale)}>
              {props.children}
            </imageViewportHandleUnitContext.Provider>
          </imageViewportCancelContext.Provider>
        </div>
      </div>
      <div
        ref={controls}
        className='image-viewport-controls'
        style={{ top: chrome.top }}
        role='toolbar'
        aria-label={t('imageViewport.toolbar')}
      >
        <label>
          {t('imageViewport.zoom')}
          <Select
            size='sm'
            aria-label={t('imageViewport.imageZoom')}
            title={t('imageViewport.pixelsHelp')}
            value={view.mode === 'fit' ? 'fit' : [1, 2, 4].includes(view.zoom) ? String(view.zoom) : 'custom'}
            disabled={!measured || props.disabled || panning}
            onChange={next => run(next === 'fit' ? { action: 'fit' } : { action: 'set_zoom', zoom: Number(next) })}
            options={[
              { value: 'fit', label: t('imageViewport.fit') },
              { value: '1', label: t('imageViewport.pixels') },
              { value: '2', label: '200%' },
              { value: '4', label: '400%' },
              ...(view.mode === 'absolute' && ![1, 2, 4].includes(view.zoom)
                ? [{ value: 'custom', label: `${Math.round(view.zoom * 100)}%` }]
                : []),
            ]}
          />
        </label>
        <button
          type='button'
          aria-label={t('imageViewport.pan')}
          aria-pressed={view.panMode}
          disabled={!measured || props.disabled || panning}
          onClick={() => run({ action: 'set_pan_mode', enabled: !view.panMode })}
        >
          {t('imageViewport.hand')}
        </button>
        <span>{Math.round(view.zoom * 100)}%</span>
        <small>{t('imageViewport.shortcuts')}</small>
        {notice && <span role='status'>{notice}</span>}
      </div>
    </div>
  );
}
