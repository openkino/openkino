/**
 * A caption's preset looks (the caption inspector's Text › Basic): "none" first, then each of the caption looks
 * (FILM_SUBTITLE_LOOKS) and the looks the person saved, a "T" drawn in each. A look is the library text's variables
 * (lib/caption-look); saving one keeps the caption's look now on this computer, for any project.
 */
import React from 'react';
import { Ban, X } from 'lucide-react';
import { FILM_SUBTITLE_DEFAULT, FILM_SUBTITLE_LOOKS, subtitleStyleVtt } from '../../../server/film-subtitle.mjs';
import { useT } from '@/i18n';
import { lookVars } from '@/lib/caption-look';

/** A caption look's variables (lib/caption-look), from its CSS as film-subtitle writes it. */
export function captionLookVars(id: string): Record<string, string> {
  const look = FILM_SUBTITLE_LOOKS[id as keyof typeof FILM_SUBTITLE_LOOKS];
  return look ? lookVars(subtitleStyleVtt({ ...FILM_SUBTITLE_DEFAULT, ...look } as never).css) : {};
}

export interface SavedLook { id: string; vars: Record<string, string> }
const SAVED_KEY = 'openfilm.captionPresets';
const MAX_SAVED = 24;

function readSaved(): SavedLook[] {
  try {
    const list = JSON.parse(localStorage.getItem(SAVED_KEY) ?? '[]') as unknown;
    return Array.isArray(list) ? list.filter((x): x is SavedLook => !!x && typeof x.id === 'string' && !!x.vars && typeof x.vars === 'object').slice(0, MAX_SAVED) : [];
  } catch { return []; }
}
function writeSaved(list: SavedLook[]) {
  try { localStorage.setItem(SAVED_KEY, JSON.stringify(list.slice(0, MAX_SAVED))); } catch { /* kept for this window only */ }
  window.dispatchEvent(new Event(SAVED_KEY));
}

/** The looks the person saved, kept in step across the inspectors open. */
export function useSavedLooks(): [SavedLook[], (vars: Record<string, string>) => void, (id: string) => void] {
  const [saved, setSaved] = React.useState(readSaved);
  React.useEffect(() => {
    const again = () => setSaved(readSaved());
    window.addEventListener(SAVED_KEY, again);
    window.addEventListener('storage', again);
    return () => { window.removeEventListener(SAVED_KEY, again); window.removeEventListener('storage', again); };
  }, []);
  const save = React.useCallback((vars: Record<string, string>) => writeSaved([{ id: `s${Date.now().toString(36)}`, vars }, ...readSaved()]), []);
  const drop = React.useCallback((id: string) => writeSaved(readSaved().filter((x) => x.id !== id)), []);
  return [saved, save, drop];
}

/** How a look draws its "T": its font, color, edge, shadow and box. */
function tStyle(v: Readonly<Record<string, string>>): React.CSSProperties {
  const stroke = Number.parseFloat(v['--stroke'] ?? '0');
  const box = v['--box'] && v['--box'] !== 'transparent' && v['--box'] !== 'none' ? v['--box'] : undefined;
  return {
    fontFamily: v['--font'], fontWeight: Number(v['--weight'] ?? 700) || 700, fontStyle: v['--italic'] === 'italic' ? 'italic' : undefined,
    color: v['--color'] ?? '#fff', textShadow: v['--shadow'] && v['--shadow'] !== 'none' ? v['--shadow'] : undefined,
    WebkitTextStroke: stroke > 0 ? `${Math.max(1, stroke * 22)}px ${v['--stroke-color'] ?? '#000'}` : undefined, paintOrder: 'stroke fill',
    background: box, padding: box ? '0 5px' : undefined, borderRadius: box ? 3 : undefined, lineHeight: 1.15,
  };
}

export interface CaptionWordPreset {
  id: string;
  color?: string;
}

export interface FeaturedCaptionPreset {
  id: string;
  lookId: keyof typeof FILM_SUBTITLE_LOOKS;
  zh: string;
  en: string;
  wordEffect?: CaptionWordPreset;
}

export const FEATURED_CAPTION_PRESETS: readonly FeaturedCaptionPreset[] = [
  { id: 'outline', lookId: 'outline', zh: '白字黑边', en: 'Outline' },
  { id: 'yellow', lookId: 'yellow', zh: '黄字黑边', en: 'Yellow' },
  { id: 'soft-box', lookId: 'soft-box', zh: '圆角胶囊', en: 'Pill' },
  { id: 'variety', lookId: 'variety', zh: '综艺花字', en: 'Variety' },
  { id: 'combo-pop', lookId: 'yellow', zh: '逐词弹出', en: 'Pop', wordEffect: { id: 'pop', color: '#ffe14d' } },
  { id: 'combo-karaoke', lookId: 'outline', zh: '卡拉OK', en: 'Karaoke', wordEffect: { id: 'color', color: '#ffd400' } },
  { id: 'combo-box', lookId: 'clean', zh: '色块跟随', en: 'Box', wordEffect: { id: 'box', color: '#a4ff24' } },
];

const FEATURED_LOOK_IDS = new Set<string>(['outline', 'yellow', 'soft-box', 'variety']);

/** The grid of presets: featured commercial looks + word-effect combos on top, then the remaining looks and saved looks. */
export function CaptionPresets({ on, onPick, saved, onDrop }: {
  on: string | null;
  onPick: (id: string, vars: Record<string, string> | null, wordEffect?: CaptionWordPreset) => void;
  saved: readonly SavedLook[];
  onDrop: (id: string) => void;
}) {
  const t = useT();
  const zh = typeof document !== 'undefined' && /^zh/i.test(document.documentElement.lang || navigator.language || '');
  const sampleWord = zh ? '字幕' : 'Aa';
  const restLooks = Object.keys(FILM_SUBTITLE_LOOKS).filter((id) => !FEATURED_LOOK_IDS.has(id));
  return (
    <div data-caption-presets="" className="flex flex-col gap-2">
      <div className="grid grid-cols-4 gap-1.5">
        {FEATURED_CAPTION_PRESETS.map((p) => {
          const vars = captionLookVars(p.lookId);
          const label = zh ? p.zh : p.en;
          const active = on === p.id;
          return (
            <button key={p.id} type="button" data-caption-preset={p.id} title={label}
              onClick={() => onPick(p.id, vars, p.wordEffect ?? { id: 'none' })}
              className={`relative flex flex-col items-center justify-center gap-0.5 rounded-[7px] bg-[var(--bg-field)] px-1 py-1.5 ${active ? 'ring-2 ring-[var(--accent)]' : 'hover:ring-1 hover:ring-[var(--text-faint)]'}`}>
              <span className="text-[13px]" style={{
                ...tStyle(vars),
                ...(p.wordEffect?.id === 'box' ? { background: p.wordEffect.color, color: '#000', padding: '0 4px', borderRadius: 3 } : {}),
                ...(p.wordEffect?.id === 'color' ? { color: p.wordEffect.color } : {}),
              }}>{sampleWord}</span>
              <span className="max-w-full truncate text-[9.5px] leading-tight text-[var(--text-muted)]">{label}</span>
            </button>
          );
        })}
        <button type="button" title={t('textInspector.none')} onClick={() => onPick('', null, { id: 'none' })}
          className={`relative flex flex-col items-center justify-center gap-0.5 rounded-[7px] bg-[var(--bg-field)] px-1 py-1.5 text-[var(--text-faint)] ${on === '' ? 'ring-2 ring-[var(--accent)]' : 'hover:ring-1 hover:ring-[var(--text-faint)]'}`}>
          <Ban size={14} />
          <span className="text-[9.5px] leading-tight text-[var(--text-muted)]">{t('textInspector.none')}</span>
        </button>
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(36px,1fr))] gap-1.5">
        {restLooks.map((id) => (
          <button key={id} type="button" data-caption-preset={id} title={t(`assetDrawer.captionLook_${id}`)} onClick={() => onPick(id, captionLookVars(id), { id: 'none' })} className={tileClass(on === id)}>
            <span style={tStyle(captionLookVars(id))}>T</span>
          </button>
        ))}
        <SavedLookTiles saved={saved} on={on} onPick={onPick} onDrop={onDrop} />
      </div>
    </div>
  );
}

const tileClass = (lit: boolean) => `relative grid aspect-square place-items-center rounded-[6px] bg-[var(--bg-field)] text-[20px] ${lit ? 'ring-2 ring-[var(--accent)]' : 'hover:ring-1 hover:ring-[var(--text-faint)]'}`;

/** The looks the person saved (captions' and lines of words' alike), each its "T", taken away by its ×. */
export function SavedLookTiles({ saved, on, onPick, onDrop }: {
  saved: readonly SavedLook[];
  on: string | null;
  onPick: (id: string, vars: Record<string, string>) => void;
  onDrop: (id: string) => void;
}) {
  const t = useT();
  return (
    <>
      {saved.map((s) => (
        <span key={s.id} className="group relative">
          <button type="button" data-caption-preset={s.id} title={t('captionTrack.savedLook')} onClick={() => onPick(s.id, s.vars)} className={`${tileClass(on === s.id)} w-full`}>
            <span style={tStyle(s.vars)}>T</span>
          </button>
          <button type="button" aria-label={t('captionTrack.savedLookDrop')} onClick={() => onDrop(s.id)}
            className="absolute -right-1 -top-1 hidden h-4 w-4 place-items-center rounded-full bg-[var(--bg-raised)] text-[var(--text-muted)] shadow-[0_0_0_1px_var(--border)] hover:text-[var(--text)] group-hover:grid">
            <X size={10} />
          </button>
        </span>
      ))}
    </>
  );
}
