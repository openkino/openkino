import React from 'react';
import { AudioLines, Loader2 } from 'lucide-react';
import { useT } from '@/i18n';
import type { HostCanvasMedia, StudioHost } from '@/lib/host';
import { formatClipDuration } from '@/lib/workspace-resources';

/** The host canvas's media (the media pane's Canvas chip, OpenKino 0.1): a click brings one into this film's media. */
export function CanvasMedia({ canvas, empty, tileMin }: { canvas: NonNullable<StudioHost['canvas']>; empty: string; tileMin: number }) {
  const t = useT();
  const [items, setItems] = React.useState<HostCanvasMedia[] | null>(null);
  const [adding, setAdding] = React.useState<string | null>(null);
  const load = React.useCallback(() => { void canvas.list().then(setItems); }, [canvas]);
  React.useEffect(load, [load]);
  const add = async (item: HostCanvasMedia) => {
    setAdding(item.id);
    try { await canvas.add([item.id]); } finally { setAdding(null); }
    load();
  };
  if (!items) return <div className="grid flex-1 place-items-center text-[var(--text-muted)]"><Loader2 size={16} className="animate-spin" /></div>;
  if (!items.length) return <div className="grid flex-1 place-items-center px-4 text-center text-[12px] text-[var(--text-muted)]">{empty}</div>;
  return (
    <div data-canvas-media="" className="min-h-0 flex-1 overflow-y-auto px-2.5 pb-[calc(var(--drawer-under,0px)+12px)] pt-1">
      <div className="grid gap-x-2 gap-y-2.5" style={{ gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, ${tileMin}px), 1fr))` }}>
        {items.map((item) => (
          <button key={item.id} type="button" title={t('media.canvasAdd')} disabled={adding === item.id} onClick={() => void add(item)}
            data-canvas-media-item={item.id} className="group flex min-w-0 flex-col gap-1 text-left">
            <span className="relative block aspect-video w-full overflow-hidden rounded-md bg-[var(--bg-hover)] ring-[var(--accent)] group-hover:ring-1">
              {item.thumb ? <img src={item.thumb} alt="" draggable={false} className="h-full w-full object-cover" />
                : <span className="grid h-full w-full place-items-center text-[var(--text-muted)]"><AudioLines size={20} /></span>}
              {item.added ? <span className="absolute left-1 top-1 rounded bg-black/65 px-1 text-[9.5px] font-semibold leading-[15px] text-white/90">{t('media.canvasAdded')}</span> : null}
              {item.durationMs ? <span className="absolute right-1 top-1 rounded bg-black/65 px-1 text-[9.5px] font-semibold leading-[15px] text-white/90">{formatClipDuration(item.durationMs)}</span> : null}
              {adding === item.id ? <span className="absolute inset-0 grid place-items-center bg-black/40"><Loader2 size={16} className="animate-spin text-white" /></span> : null}
            </span>
            <span className="truncate text-[12px] text-[var(--text-muted)] group-hover:text-[var(--text)]">{item.name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
