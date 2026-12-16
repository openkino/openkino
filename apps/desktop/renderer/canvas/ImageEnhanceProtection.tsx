import { useDesktopMessage } from '../shared-ui/desktop-language';
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import type { ImageProtectionRegion } from '../../../../packages/shared/media/image-upscale';
import { uid } from './ui';
import './image-enhance-protection.css';

interface Props {
  src: string;
  width: number;
  height: number;
  regions: ImageProtectionRegion[];
  drawing: boolean;
  disabled: boolean;
  onAdd: (region: ImageProtectionRegion) => void;
}
/** Coordinates describe actual displayed source pixels, independent of zoom/DPR. */
export function ImageEnhanceProtection({ src, width, height, regions, drawing, disabled, onAdd }: Props) {
  const t = useDesktopMessage();
  const stage = useRef<HTMLDivElement>(null),
    drag = useRef<{ x: number; y: number; pointer: number } | undefined>(undefined),
    [size, setSize] = useState({ width: 400, height: 400 }),
    [draft, setDraft] = useState<Omit<ImageProtectionRegion, 'id'>>();
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const observer = new ResizeObserver(entries => {
      const r = entries[0]?.contentRect;
      if (r) setSize({ width: r.width, height: r.height });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    if (disabled || !drawing) {
      drag.current = undefined;
      setDraft(undefined);
    }
  }, [disabled, drawing]);
  const fit = Math.max(0.001, Math.min(size.width / width, size.height / height));
  const point = (event: PointerEvent<SVGSVGElement>) => {
    const r = event.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(width, Math.round(((event.clientX - r.left) * width) / r.width))),
      y: Math.max(0, Math.min(height, Math.round(((event.clientY - r.top) * height) / r.height))),
    };
  };
  const rectangle = (p: { x: number; y: number }) => {
    const d = drag.current!;
    return { x: Math.min(d.x, p.x), y: Math.min(d.y, p.y), width: Math.abs(d.x - p.x), height: Math.abs(d.y - p.y) };
  };
  return (
    <div
      ref={stage}
      className='cutout-stage enhance-protection-stage cutout-bg-checker'
      aria-label={t('imageEnhance.sourcePreview')}
    >
      <div className='enhance-protection-image' style={{ width: width * fit, height: height * fit }}>
        <img alt={t('imageEnhance.sourceImage')} src={src} draggable={false} />
        <svg
          aria-label={t('imageEnhance.protectionCanvas')}
          viewBox={`0 0 ${width} ${height}`}
          style={{ pointerEvents: drawing && !disabled ? 'auto' : 'none', cursor: drawing ? 'crosshair' : 'default' }}
          onPointerDown={event => {
            if (!drawing || disabled || event.button !== 0 || regions.length >= 20) return;
            event.preventDefault();
            event.stopPropagation();
            const p = point(event);
            drag.current = { ...p, pointer: event.pointerId };
            event.currentTarget.setPointerCapture(event.pointerId);
            setDraft({ ...p, width: 0, height: 0 });
          }}
          onPointerMove={event => {
            if (drag.current?.pointer === event.pointerId) setDraft(rectangle(point(event)));
          }}
          onPointerUp={event => {
            if (drag.current?.pointer !== event.pointerId) return;
            const r = rectangle(point(event));
            drag.current = undefined;
            setDraft(undefined);
            if (r.width && r.height) onAdd({ id: `protect-${uid()}`, ...r });
          }}
          onPointerCancel={() => {
            drag.current = undefined;
            setDraft(undefined);
          }}
        >
          {regions.map((r, i) => (
            <g key={r.id}>
              <rect {...{ x: r.x, y: r.y, width: r.width, height: r.height }} />
              <text x={r.x + 3 / fit} y={r.y + 15 / fit} fontSize={12 / fit}>
                {i + 1}
              </text>
            </g>
          ))}
          {draft && <rect {...draft} className='enhance-protection-draft' />}
        </svg>
      </div>
    </div>
  );
}
