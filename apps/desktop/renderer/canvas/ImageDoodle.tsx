import { useDesktopMessage } from '../shared-ui/desktop-language';
import { useContext, useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { imageViewportCancelContext, imageViewportHandleUnitContext } from './ImageViewport';
import { useDoodleKeyboard } from '../generation/useDoodleKeyboard';
import {
  doodleBounds,
  doodleDisplayPoint,
  doodleLocalPoint,
  doodleElements,
  mapDoodleFrame,
  reorderDoodleSelection,
  transformDoodle,
  type DoodleMark,
  type DoodleAlignment,
} from '../../../../packages/shared/media/image-doodle';

type Tool = DoodleMark['tool'] | 'select';
type Drag =
  | { id: number; mode: 'draw'; mark: DoodleMark }
  | {
      id: number;
      mode: 'move' | 'resize' | 'endpoint';
      mark: DoodleMark;
      start: { x: number; y: number };
      endpoint?: number;
      textWidth?: number;
      inkBounds?: ReturnType<typeof doodleBounds>;
    }
  | {
      id: number;
      mode: 'group';
      marks: DoodleMark[];
      start: { x: number; y: number };
      toggleOnClick?: { id: string; clientX: number; clientY: number };
      dragged?: boolean;
    };
export function ImageDoodle({
  marks,
  onChange,
  disabled: parentDisabled,
  aspect,
  onAlign,
  onMoveIntoFrame,
  onBusy,
}: {
  marks: DoodleMark[];
  onChange: (marks: DoodleMark[]) => void;
  disabled: boolean;
  aspect: number;
  onAlign?: (marks: DoodleMark[], ids: string[], alignment: DoodleAlignment) => Promise<DoodleMark[]>;
  onMoveIntoFrame?: (marks: DoodleMark[], ids: string[]) => Promise<DoodleMark[]>;
  onBusy?: (busy: boolean) => void;
}) {
  const handleUnit = useContext(imageViewportHandleUnitContext),
    padding = 4 * handleUnit,
    handleSize = 12 * handleUnit;
  const registerViewportCancel = useContext(imageViewportCancelContext);
  const t = useDesktopMessage();
  const [tool, setTool] = useState<Tool>(marks.length ? 'select' : 'brush');
  const [color, setColor] = useState('#ef4444'),
    [width, setWidth] = useState(4),
    [text, setText] = useState(''),
    [dashed, setDashed] = useState(false);
  const [selection, setSelection] = useState<string[]>([]);
  const selected = selection.length === 1 ? selection[0] : undefined;
  const setSelected = (id?: string) => setSelection(id ? [id] : []);
  const [multi, setMulti] = useState(false),
    [aligning, setAligning] = useState(false),
    [error, setError] = useState('');
  const disabled = parentDisabled || aligning;
  const [layersOpen, setLayersOpen] = useState(false);
  const [colorMenu, setColorMenu] = useState(false),
    [colorHex, setColorHex] = useState('#ef4444');
  const colorButton = useRef<HTMLButtonElement>(null);
  const [active, setActive] = useState<DoodleMark>();
  const [activeGroup, setActiveGroup] = useState<DoodleMark[]>();
  const [undo, setUndo] = useState<DoodleMark[][]>([]),
    [redo, setRedo] = useState<DoodleMark[][]>([]);
  const drag = useRef<Drag | undefined>(undefined);
  const svgRef = useRef<SVGSVGElement>(null);
  const [textBounds, setTextBounds] = useState<ReturnType<typeof doodleBounds>>();
  const [textBoxes, setTextBoxes] = useState<Record<string, ReturnType<typeof doodleBounds>>>({});
  const chosen = marks.find(m => m.id === selected);
  const editingText = tool === 'text' || chosen?.tool === 'text';
  const selectedMarks = marks.filter(m => m.id && selection.includes(m.id)),
    styleMark = chosen ?? selectedMarks[0];
  const mixedColor = selectedMarks.some(m => m.color !== styleMark?.color),
    mixedWidth = selectedMarks.some(m => m.width !== styleMark?.width),
    mixedDash = selectedMarks.some(m => Boolean(m.dashed) !== Boolean(styleMark?.dashed));
  const visible = activeGroup
    ? marks.map(m => activeGroup.find(next => next.id === m.id) ?? m)
    : active
      ? drag.current?.mode === 'draw'
        ? [...marks, active]
        : marks.map(m => (m.id === active.id ? active : m))
      : marks;
  const focused = visible.find(m => m.id === selected);
  const bounds =
    focused && (focused.tool === 'text' && textBounds ? textBounds : (textBoxes[focused.id!] ?? doodleBounds(focused)));
  useLayoutEffect(() => {
    const next: Record<string, ReturnType<typeof doodleBounds>> = {};
    for (const mark of visible.filter(m => m.id && (m.tool === 'text' ? Boolean(m.text?.trim()) : Boolean(m.frame)))) {
      const group = Array.from(svgRef.current?.children ?? []).find(
        el => (el as SVGElement).dataset.markId === mark.id,
      ) as SVGGraphicsElement | undefined;
      if (!group || typeof group.getBBox !== 'function') continue;
      // Measure the outer, untransformed group: getBBox includes the nested
      // frame transform, including rotated text. Measuring <text> itself would
      // return its local coordinates and put selection handles in the wrong place.
      try {
        const box = group.getBBox();
        if ([box.x, box.y, box.width, box.height].every(Number.isFinite) && box.width > 0 && box.height > 0)
          next[mark.id!] = { x: box.x, y: box.y / aspect, width: box.width, height: box.height / aspect };
      } catch {
        /* Unfinished/temporarily unmeasurable text keeps its anchor. */
      }
    }
    setTextBounds(selected ? next[selected] : undefined);
    setTextBoxes(next);
  }, [marks, active, activeGroup, selection, aspect]);
  const change = (next: DoodleMark[]) => {
    if (JSON.stringify(next) === JSON.stringify(marks)) return;
    setUndo([...undo, marks]);
    onChange(next);
    setRedo([]);
    setError('');
  };
  const patch = (patch: Partial<DoodleMark>) => {
    if (selection.length) change(marks.map(m => (m.id && selection.includes(m.id) ? { ...m, ...patch } : m)));
  };
  const toggle = (id: string) => {
    setTool('select');
    setSelection(old => (old.includes(id) ? old.filter(value => value !== id) : [...old, id]));
  };
  const align = async (alignment: DoodleAlignment) => {
    if (!onAlign || disabled || selection.length < 2) return;
    setAligning(true);
    onBusy?.(true);
    setError('');
    try {
      change(await onAlign(marks, selection, alignment));
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setAligning(false);
      onBusy?.(false);
    }
  };
  const point = (e: PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(1000, ((e.clientX - r.left) / r.width) * 1000)),
      y: Math.max(0, Math.min(1000, ((e.clientY - r.top) / r.height) * 1000)),
    };
  };
  const dragResult = (d: Exclude<Drag, { mode: 'group' }>, p: { x: number; y: number }): DoodleMark => {
    if (d.mode === 'draw') {
      const points = d.mark.points,
        last = points.at(-1)!;
      d.mark = {
        ...d.mark,
        points:
          d.mark.tool === 'brush'
            ? last.x === p.x && last.y === p.y
              ? points
              : [...points.slice(0, 9999), p]
            : [points[0], p],
      };
      return d.mark;
    }
    if (d.mode === 'endpoint')
      return {
        ...d.mark,
        points: d.mark.points.map((old, index) => (index === d.endpoint ? doodleLocalPoint(d.mark, p, aspect) : old)),
      };
    if (d.mode === 'resize' && d.mark.frame && d.inkBounds) {
      // Resize visible ink in current image space. The local control-point box
      // can be a single point (brush dot/text), and a rotated local text anchor
      // is not the current selection's opposite corner.
      const b = d.inkBounds;
      if (b.width <= 0 || b.height <= 0) return d.mark;
      const sx = Math.max(1, b.width + p.x - d.start.x) / b.width,
        sy = Math.max(1, b.height + p.y - d.start.y) / b.height;
      return mapDoodleFrame(d.mark, [sx, 0, 0, sy, b.x * (1 - sx), b.y * aspect * (1 - sy)], aspect, aspect);
    }
    const b = doodleBounds(d.mark);
    if (d.mode === 'resize' && d.mark.tool === 'text') {
      const width = Math.max(1, d.textWidth ?? 1);
      return { ...d.mark, width: Math.max(1, Math.min(100, (d.mark.width * (width + p.x - d.start.x)) / width)) };
    }
    if (d.mode === 'move')
      return d.mark.frame
        ? transformDoodle(d.mark, p.x - d.start.x, p.y - d.start.y)
        : transformDoodle(
            d.mark,
            Math.max(-b.x, Math.min(1000 - b.x - b.width, p.x - d.start.x)),
            Math.max(-b.y, Math.min(1000 - b.y - b.height, p.y - d.start.y)),
          );
    return b.width > 0 && b.height > 0
      ? transformDoodle(
          d.mark,
          0,
          0,
          Math.max(1, d.mark.frame ? b.width + p.x - d.start.x : Math.min(1000 - b.x, b.width + p.x - d.start.x)) /
            b.width,
          Math.max(1, d.mark.frame ? b.height + p.y - d.start.y : Math.min(1000 - b.y, b.height + p.y - d.start.y)) /
            b.height,
        )
      : d.mark;
  };
  const framed = (mark: DoodleMark): DoodleMark =>
    mark.frame ? mark : { ...mark, frame: { aspect, targetAspect: aspect, matrix: [1, 0, 0, 1, 0, 0] } };
  const groupResult = (d: Extract<Drag, { mode: 'group' }>, p: { x: number; y: number }) => {
    // Cropped frame objects deliberately retain off-canvas geometry. Do not
    // snap a whole selection inside the crop on its first pointer movement.
    if (d.marks.some(m => m.frame))
      return d.marks.map(m => transformDoodle(framed(m), p.x - d.start.x, p.y - d.start.y));
    const points = d.marks.flatMap(m => m.points.map(point => doodleDisplayPoint(m, point, aspect))),
      xs = points.map(p => p.x),
      ys = points.map(p => p.y);
    const dx = Math.max(-Math.min(...xs), Math.min(1000 - Math.max(...xs), p.x - d.start.x)),
      dy = Math.max(-Math.min(...ys), Math.min(1000 - Math.max(...ys), p.y - d.start.y));
    return d.marks.map(m => transformDoodle(m, dx, dy));
  };
  const markBounds = (mark: DoodleMark) => textBoxes[mark.id!] ?? doodleBounds(mark);
  const positionLabel = (mark: DoodleMark) => {
    const b = markBounds(mark);
    return b.x + b.width < 0 || b.y + b.height < 0 || b.x > 1000 || b.y > 1000
      ? t('imageDoodle.outside')
      : b.x < 0 || b.y < 0 || b.x + b.width > 1000 || b.y + b.height > 1000
        ? t('imageDoodle.crossing')
        : '';
  };
  const selectedInk = selectedMarks.map(markBounds);
  const selectionTooLarge =
    selectedInk.length > 0 &&
    (Math.max(...selectedInk.map(b => b.x + b.width)) - Math.min(...selectedInk.map(b => b.x)) > 1000 ||
      Math.max(...selectedInk.map(b => b.y + b.height)) - Math.min(...selectedInk.map(b => b.y)) > 1000);
  const moveIntoFrame = async () => {
    if (disabled || !selection.length) return;
    if (onMoveIntoFrame) {
      setAligning(true);
      onBusy?.(true);
      setError('');
      try {
        change(await onMoveIntoFrame(marks, selection));
      } catch (error) {
        setError(error instanceof Error ? error.message : String(error));
      } finally {
        setAligning(false);
        onBusy?.(false);
      }
      return;
    }
    const selectedBounds = selectedMarks.map(markBounds);
    const left = Math.min(...selectedBounds.map(b => b.x)),
      top = Math.min(...selectedBounds.map(b => b.y));
    const right = Math.max(...selectedBounds.map(b => b.x + b.width)),
      bottom = Math.max(...selectedBounds.map(b => b.y + b.height));
    // Oversized selections cannot fit completely; center them without scaling
    // or discarding hidden geometry. Smaller selections use minimal movement.
    const shift = (start: number, end: number) =>
      end - start > 1000 ? 500 - (start + end) / 2 : start < 0 ? -start : end > 1000 ? 1000 - end : 0;
    const dx = shift(left, right),
      dy = shift(top, bottom);
    change(marks.map(mark => (mark.id && selection.includes(mark.id) ? transformDoodle(framed(mark), dx, dy) : mark)));
  };
  const cancel = () => {
    const active = drag.current;
    drag.current = undefined;
    // Clear the edit before releasing capture: lostpointercapture can re-enter
    // cancellation, and a late pointerup must never commit the discarded edit.
    const svg = svgRef.current;
    if (active && svg?.hasPointerCapture?.(active.id)) {
      try {
        svg.releasePointerCapture(active.id);
      } catch {
        /* The browser may already have implicitly released this pointer. */
      }
    }
    setActive(undefined);
    setActiveGroup(undefined);
  };
  useLayoutEffect(() => registerViewportCancel?.(cancel), [registerViewportCancel]);
  useEffect(() => {
    const hidden = () => {
      if (document.visibilityState === 'hidden') cancel();
    };
    window.addEventListener('blur', cancel);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.removeEventListener('blur', cancel);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, []);
  useDoodleKeyboard(svgRef, disabled || Boolean(active || activeGroup), {
    undo: () => {
      if (!undo.length) return;
      setRedo([...redo, marks]);
      onChange(undo.at(-1)!);
      setUndo(undo.slice(0, -1));
      setSelected(undefined);
    },
    redo: () => {
      if (!redo.length) return;
      setUndo([...undo, marks]);
      onChange(redo.at(-1)!);
      setRedo(redo.slice(0, -1));
      setSelected(undefined);
    },
    remove: () => {
      if (!selection.length) return;
      change(marks.filter(m => !m.id || !selection.includes(m.id)));
      setSelected(undefined);
    },
    selectAll: () => {
      setTool('select');
      setSelection(marks.map(m => m.id!));
    },
  });
  return (
    <>
      <div
        className='doodle-toolbar'
        role='toolbar'
        aria-label={t('imageDoodle.toolbar')}
        onPointerDown={e => e.stopPropagation()}
      >
        {(
          [
            ['select', t('imageDoodle.select')],
            ['brush', t('imageDoodle.brush')],
            ['arrow', t('imageDoodle.arrow')],
            ['rectangle', t('imageDoodle.rectangle')],
            ['ellipse', t('imageDoodle.ellipse')],
            ['text', t('imageDoodle.text')],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            type='button'
            aria-pressed={tool === value}
            disabled={disabled}
            onClick={() => {
              setTool(value);
              if (value !== 'select') setSelected(undefined);
            }}
          >
            {label}
          </button>
        ))}
        <div
          className='doodle-color-control'
          onKeyDown={e => {
            if (e.key === 'Escape' && colorMenu) {
              e.preventDefault();
              e.stopPropagation();
              setColorMenu(false);
              colorButton.current?.focus();
            }
          }}
        >
          <button
            ref={colorButton}
            className='doodle-color-swatch'
            type='button'
            aria-label={t('imageDoodle.brushColor')}
            title={mixedColor ? t('imageDoodle.mixedColorHelp') : t('imageDoodle.colorHelp')}
            aria-expanded={colorMenu}
            disabled={disabled}
            style={{
              background: mixedColor
                ? 'conic-gradient(#ef4444 0 25%,#22c55e 25% 50%,#2255cc 50% 75%,#facc15 75%)'
                : (styleMark?.color ?? color),
            }}
            onClick={() => {
              setColorHex(styleMark?.color ?? color);
              setColorMenu(!colorMenu);
            }}
          />
          {colorMenu && (
            <div className='doodle-color-menu' role='group' aria-label={t('imageDoodle.color')}>
              {(
                [
                  ['#ef4444', t('imageDoodle.red')],
                  ['#22c55e', t('imageDoodle.green')],
                  ['#2255cc', t('imageDoodle.blue')],
                  ['#facc15', t('imageDoodle.yellow')],
                  ['#111111', t('imageDoodle.black')],
                  ['#ffffff', t('imageDoodle.white')],
                  ['#a855f7', t('imageDoodle.purple')],
                  ['#f97316', t('imageDoodle.orange')],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type='button'
                  aria-label={t('imageDoodle.pickColor', { color: label })}
                  aria-pressed={!mixedColor && (styleMark?.color ?? color) === value}
                  disabled={disabled}
                  style={{ background: value }}
                  onClick={() => {
                    setColor(value);
                    patch({ color: value });
                    setColorMenu(false);
                    colorButton.current?.focus();
                  }}
                />
              ))}
              <label>
                {t('imageDoodle.custom')}
                <input
                  className='doodle-color-hex'
                  aria-label={t('imageDoodle.customColor')}
                  type='text'
                  maxLength={7}
                  spellCheck={false}
                  value={colorHex}
                  disabled={disabled}
                  onChange={e => {
                    setColorHex(e.target.value);
                    if (/^#[0-9a-f]{6}$/i.test(e.target.value)) {
                      setColor(e.target.value);
                      patch({ color: e.target.value });
                    }
                  }}
                />
              </label>
            </div>
          )}
        </div>
        <input
          type='range'
          aria-label={t('imageDoodle.brushWidth')}
          aria-valuetext={mixedWidth ? t('imageDoodle.mixedWidthHelp') : undefined}
          min='1'
          max='100'
          value={styleMark?.width ?? width}
          disabled={disabled}
          onChange={e => {
            setWidth(Number(e.target.value));
            patch({ width: Number(e.target.value) });
          }}
        />
        <label>
          <input
            type='checkbox'
            ref={input => {
              if (input) input.indeterminate = mixedDash;
            }}
            aria-label={t('imageDoodle.dashed')}
            checked={styleMark?.dashed ?? dashed}
            disabled={disabled}
            onChange={e => {
              setDashed(e.target.checked);
              patch({ dashed: e.target.checked });
            }}
          />
          {t('imageDoodle.dashed')}
        </label>
        {/* Keep toolbar geometry stable when history/clear removes the selection. */}
        <input
          type='text'
          aria-label={t('imageDoodle.annotationText')}
          maxLength={200}
          placeholder={editingText ? t('imageDoodle.placeText') : t('imageDoodle.editText')}
          value={editingText ? (chosen?.tool === 'text' ? chosen.text : text) : ''}
          disabled={disabled || !editingText}
          onChange={e => {
            setText(e.target.value);
            if (chosen?.tool === 'text') patch({ text: e.target.value });
          }}
        />
        <button
          type='button'
          disabled={disabled || !selection.length}
          onClick={() => {
            change(marks.filter(m => !m.id || !selection.includes(m.id)));
            setSelected(undefined);
          }}
        >
          {t('imageDoodle.remove')}
        </button>
        <button
          type='button'
          disabled={disabled}
          aria-expanded={layersOpen}
          aria-controls='doodle-layers'
          onClick={() => setLayersOpen(!layersOpen)}
        >
          {t('imageDoodle.layers')}
        </button>
        <button
          type='button'
          disabled={disabled || !undo.length}
          onClick={() => {
            setRedo([...redo, marks]);
            onChange(undo.at(-1)!);
            setUndo(undo.slice(0, -1));
            setSelected(undefined);
          }}
        >
          {t('imageDoodle.undo')}
        </button>
        <button
          type='button'
          disabled={disabled || !redo.length}
          onClick={() => {
            setUndo([...undo, marks]);
            onChange(redo.at(-1)!);
            setRedo(redo.slice(0, -1));
            setSelected(undefined);
          }}
        >
          {t('imageDoodle.redo')}
        </button>
        <button
          type='button'
          disabled={disabled || !marks.length}
          onClick={() => {
            change([]);
            setSelected(undefined);
          }}
        >
          {t('imageDoodle.clear')}
        </button>
      </div>
      {layersOpen && (
        <aside
          id='doodle-layers'
          className='doodle-layers'
          aria-label={t('imageDoodle.layers')}
          onPointerDown={e => e.stopPropagation()}
        >
          <div className='doodle-layers-heading'>
            <strong>{t('imageDoodle.layerCount', { count: marks.length })}</strong>
            <button type='button' aria-label={t('imageDoodle.closeLayers')} onClick={() => setLayersOpen(false)}>
              ×
            </button>
          </div>
          <p>{t('imageDoodle.layerOrder')}</p>
          <div className='doodle-layer-actions'>
            <button
              type='button'
              disabled={disabled}
              aria-pressed={multi}
              onClick={() => {
                setTool('select');
                setMulti(!multi);
              }}
            >
              {t('imageDoodle.multiSelect')}
            </button>
            <button
              type='button'
              disabled={disabled || !marks.length}
              onClick={() => {
                setTool('select');
                setSelection(marks.map(m => m.id!));
              }}
            >
              {t('imageDoodle.selectAll')}
            </button>
          </div>
          <p>
            {selection.length
              ? t('imageDoodle.selectionCount', { count: selection.length })
              : t('imageDoodle.selectHelp')}
          </p>
          {(mixedColor || mixedWidth || mixedDash) && (
            <p>
              {[
                mixedColor ? t('imageDoodle.mixedColor') : '',
                mixedWidth ? t('imageDoodle.mixedWidth') : '',
                mixedDash ? t('imageDoodle.mixedDash') : '',
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          )}
          <div className='doodle-layer-list' role='group' aria-label={t('imageDoodle.chooseLayers')}>
            {[...marks].reverse().map((mark, index) => (
              <button
                type='button'
                key={mark.id}
                disabled={disabled}
                aria-pressed={Boolean(mark.id && selection.includes(mark.id))}
                onClick={e => {
                  setTool('select');
                  if (multi || e.shiftKey) toggle(mark.id!);
                  else setSelected(mark.id);
                }}
              >
                <span className='doodle-layer-color' style={{ background: mark.color }} />
                <span>
                  {mark.tool === 'text'
                    ? mark.text || t('imageDoodle.emptyText')
                    : {
                        brush: t('imageDoodle.brush'),
                        rectangle: t('imageDoodle.rectangle'),
                        ellipse: t('imageDoodle.ellipse'),
                        arrow: t('imageDoodle.arrow'),
                      }[mark.tool]}{' '}
                  · {marks.length - index}
                  {positionLabel(mark) ? ` · ${positionLabel(mark)}` : ''}
                </span>
              </button>
            ))}
            {!marks.length && <p>{t('imageDoodle.empty')}</p>}
          </div>
          <button
            type='button'
            disabled={
              disabled ||
              !selection.length ||
              selection.length > 100 ||
              (!onMoveIntoFrame && !selectedMarks.some(mark => positionLabel(mark)))
            }
            onClick={moveIntoFrame}
          >
            {t('imageDoodle.moveIntoFrame')}
          </button>
          {selectionTooLarge && <p>{t('imageDoodle.largeSelection')}</p>}
          <div className='doodle-layer-actions'>
            {(
              [
                ['front', t('imageDoodle.front')],
                ['forward', t('imageDoodle.forward')],
                ['backward', t('imageDoodle.backward')],
                ['back', t('imageDoodle.back')],
              ] as const
            ).map(([destination, label]) => (
              <button
                type='button'
                key={destination}
                disabled={
                  disabled ||
                  !selection.length ||
                  selection.length === marks.length ||
                  (selection.length === 1 &&
                    (destination === 'front' || destination === 'forward'
                      ? marks.at(-1)?.id === selected
                      : marks[0]?.id === selected))
                }
                onClick={() => change(reorderDoodleSelection(marks, selection, destination))}
              >
                {label}
              </button>
            ))}
          </div>
          <div className='doodle-layer-actions' role='group' aria-label={t('imageDoodle.align')}>
            {(
              [
                ['left', t('imageDoodle.left')],
                ['center', t('imageDoodle.center')],
                ['right', t('imageDoodle.right')],
                ['top', t('imageDoodle.top')],
                ['middle', t('imageDoodle.middle')],
                ['bottom', t('imageDoodle.bottom')],
              ] as const
            ).map(([value, label]) => (
              <button
                type='button'
                key={value}
                disabled={disabled || !onAlign || selection.length < 2 || selection.length > 100}
                onClick={() => void align(value)}
              >
                {label}
              </button>
            ))}
          </div>
          {selection.length > 1 && <p>{t('imageDoodle.alignHelp')}</p>}
          {aligning && <p role='status'>{t('imageDoodle.measuring')}</p>}
          {error && <p role='alert'>{error}</p>}
        </aside>
      )}
      <svg
        ref={svgRef}
        className='image-doodle-overlay'
        aria-label={t('imageDoodle.canvas')}
        viewBox={`0 0 1000 ${1000 * aspect}`}
        preserveAspectRatio='none'
        onPointerDown={e => {
          if (disabled || e.button !== 0 || drag.current) return;
          setColorMenu(false);
          e.preventDefault();
          e.stopPropagation();
          const p = point(e);
          if (tool === 'select') {
            const target = (e.target as Element).closest<SVGElement>('[data-mark-id]');
            const mark = marks.find(m => m.id === target?.dataset.markId);
            if (mark && e.shiftKey) {
              toggle(mark.id!);
              return;
            }
            if (mark && multi) {
              if (!selection.includes(mark.id!)) {
                toggle(mark.id!);
                return;
              }
              // Keep a plain click as a toggle, but defer it until pointerup so
              // dragging an already selected object moves the whole selection.
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current = {
                id: e.pointerId,
                mode: 'group',
                marks: marks.filter(m => m.id && selection.includes(m.id)),
                start: p,
                toggleOnClick: { id: mark.id!, clientX: e.clientX, clientY: e.clientY },
              };
              return;
            }
            if (mark && selection.length > 1 && selection.includes(mark.id!)) {
              e.currentTarget.setPointerCapture(e.pointerId);
              drag.current = {
                id: e.pointerId,
                mode: 'group',
                marks: marks.filter(m => m.id && selection.includes(m.id)),
                start: p,
              };
              return;
            }
            setSelected(mark?.id);
            if (!mark) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            const endpoint = (e.target as Element).getAttribute('data-endpoint');
            drag.current = {
              id: e.pointerId,
              mode:
                endpoint !== null ? 'endpoint' : (e.target as Element).hasAttribute('data-resize') ? 'resize' : 'move',
              mark,
              start: p,
              textWidth: bounds?.width,
              inkBounds: bounds ? { ...bounds } : undefined,
              ...(endpoint !== null ? { endpoint: Number(endpoint) } : {}),
            };
            return;
          }
          if (marks.length >= 500 || marks.reduce((sum, m) => sum + m.points.length, 0) >= 40000) return;
          const mark: DoodleMark = {
            id: crypto.randomUUID(),
            tool,
            color,
            width,
            dashed,
            points: ['rectangle', 'ellipse', 'arrow'].includes(tool) ? [p, p] : [p],
            ...(tool === 'text' ? { text } : {}),
          };
          if (tool === 'text') {
            if (text.trim()) change([...marks, mark]);
            return;
          }
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { id: e.pointerId, mode: 'draw', mark };
          setActive(mark);
        }}
        onPointerMove={e => {
          const d = drag.current;
          if (!d || d.id !== e.pointerId) return;
          if (d.mode === 'group') {
            if (d.toggleOnClick && !d.dragged) {
              if (Math.hypot(e.clientX - d.toggleOnClick.clientX, e.clientY - d.toggleOnClick.clientY) < 3) return;
              d.dragged = true;
            }
            setActiveGroup(groupResult(d, point(e)));
          } else setActive(dragResult(d, point(e)));
        }}
        onPointerUp={e => {
          const d = drag.current;
          if (!d || d.id !== e.pointerId) return;
          if (d.mode === 'group') {
            if (
              d.toggleOnClick &&
              !d.dragged &&
              Math.hypot(e.clientX - d.toggleOnClick.clientX, e.clientY - d.toggleOnClick.clientY) < 3
            )
              toggle(d.toggleOnClick.id);
            else {
              const moved = groupResult(d, point(e));
              change(marks.map(m => moved.find(next => next.id === m.id) ?? m));
            }
          } else {
            const result = dragResult(d, point(e));
            if (d.mode === 'draw') change([...marks, result]);
            else if (JSON.stringify(result) !== JSON.stringify(d.mark))
              change(marks.map(m => (m.id === d.mark.id ? result : m)));
          }
          cancel();
        }}
        onPointerCancel={cancel}
        onLostPointerCapture={cancel}
      >
        {visible.map((mark, index) => (
          <g
            key={mark.id ?? index}
            data-mark-id={mark.id}
            className={tool === 'select' ? 'doodle-selectable' : undefined}
            dangerouslySetInnerHTML={{
              __html: mark.tool === 'text' && !mark.text?.trim() ? '' : doodleElements([mark], aspect),
            }}
          />
        ))}
        {tool === 'select' &&
          selection.length > 1 &&
          visible
            .filter(m => m.id && selection.includes(m.id))
            .map(mark => {
              const b = textBoxes[mark.id!] ?? doodleBounds(mark);
              return (
                <rect
                  key={`selected-${mark.id}`}
                  className='doodle-selection'
                  data-mark-id={mark.id}
                  x={b.x - padding}
                  y={b.y * aspect - padding}
                  width={Math.max(handleSize, b.width + padding * 2)}
                  height={Math.max(handleSize, b.height * aspect + padding * 2)}
                  fill='none'
                  stroke='var(--ok-primary)'
                  strokeWidth={1.5 * handleUnit}
                  strokeDasharray={`${4 * handleUnit} ${3 * handleUnit}`}
                />
              );
            })}
        {tool === 'select' && bounds && (
          <g className='doodle-selection'>
            <rect
              data-mark-id={selected}
              x={bounds.x - padding}
              y={bounds.y * aspect - padding}
              width={Math.max(handleSize, bounds.width + padding * 2)}
              height={Math.max(handleSize, bounds.height * aspect + padding * 2)}
              fill='none'
              stroke='var(--ok-primary)'
              strokeWidth={1.5 * handleUnit}
              strokeDasharray={`${4 * handleUnit} ${3 * handleUnit}`}
            />
            {focused?.tool === 'arrow'
              ? focused.points.map((point, index) => {
                  const p = doodleDisplayPoint(focused, point, aspect);
                  return (
                    <rect
                      key={index}
                      data-mark-id={selected}
                      data-endpoint={index}
                      aria-label={index === 0 ? t('imageDoodle.arrowStart') : t('imageDoodle.arrowEnd')}
                      x={p.x - handleSize / 2}
                      y={p.y * aspect - handleSize / 2}
                      width={handleSize}
                      height={handleSize}
                      fill='var(--ok-primary)'
                    />
                  );
                })
              : bounds.width > 0 &&
                bounds.height > 0 && (
                  <rect
                    data-mark-id={selected}
                    data-resize='true'
                    aria-label={t('imageDoodle.resize')}
                    x={bounds.x + bounds.width - handleSize / 2}
                    y={(bounds.y + bounds.height) * aspect - handleSize / 2}
                    width={handleSize}
                    height={handleSize}
                    fill='var(--ok-primary)'
                  />
                )}
          </g>
        )}
      </svg>
    </>
  );
}
