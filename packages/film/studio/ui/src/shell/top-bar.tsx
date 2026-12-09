import * as React from 'react';
import { api, ApiError, type ProjectFilm } from '@/api';
import { useSettings } from '@/components/settings/use-settings';
import type { useProjectFrame } from './ProjectFrame';
import { useWiring } from './frame';
import { useHistoryWindow } from './history';
import { LayoutMenu } from './layout';
import { studioHost } from '@/lib/host';
import { X } from 'lucide-react';
import { useT } from '@/i18n';

export const TOP_BTN = 'flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] transition hover:bg-[var(--bg-hover)] hover:text-[var(--text)]';

export function usePageWindows(loaded: ProjectFilm | null) {
  /* the app's own name for the film, when it gives one (lib/host.ts `title`) */
  const named = studioHost?.title;
  const [hostTitle, setHostTitle] = React.useState(() => named?.get());
  const title = hostTitle ?? loaded?.project.name ?? '';
  React.useEffect(() => { if (hostTitle) document.title = hostTitle; }, [hostTitle]);
  const renameTitle = named ? async (name: string) => setHostTitle(await named.rename(name)) : undefined;
  const [projectsOpen, setProjectsOpen] = React.useState<boolean | { example?: string }>(false);
  const [settingsOpen, setSettingsOpen] = useSettings();
  return { title, renameTitle, projectsOpen, setProjectsOpen, settingsOpen, setSettingsOpen };
}

export function TopBar({ frame }: { frame: ReturnType<typeof useProjectFrame> }) {
  const { loaded, failure } = frame;
  if (!loaded || failure) return null;
  return <Bar frame={frame} loaded={loaded} />;
}

function Bar({ frame, loaded }: { frame: ReturnType<typeof useProjectFrame>; loaded: ProjectFilm }) {
  const t = useT();
  const bar = useWiring('topBar')?.topBar;
  const { projectId, setLoaded, toast, title, renameTitle } = frame;
  const [renaming, setRenaming] = React.useState(false);
  const [titleDraft, setTitleDraft] = React.useState('');
  const history = useHistoryWindow(projectId, { projectName: title, onError: toast.showError, className: TOP_BTN });
  const startRename = () => { setTitleDraft(title); setRenaming(true); };
  const commitTitle = async () => {
    setRenaming(false);
    const next = titleDraft.trim();
    if (!next || next === title) return;
    if (renameTitle) { try { await renameTitle(next); } catch (e) { toast.showError(String(e)); } return; }
    setLoaded({ ...loaded, project: { ...loaded.project, name: next } });
    try { const project = await api.rename(projectId, next); setLoaded((l) => (l ? { ...l, project } : l)); }
    catch (e) {
      setLoaded((l) => (l ? { ...l, project: { ...l.project, name: title } } : l));
      toast.showError(e instanceof ApiError ? e.message : String(e));
    }
  };
  const titleNode = renaming
    ? <input autoFocus value={titleDraft} onChange={e => setTitleDraft(e.target.value)} onBlur={() => void commitTitle()} onKeyDown={e => { if (e.key === 'Enter') void commitTitle(); if (e.key === 'Escape') setRenaming(false); }} className="w-48 rounded bg-transparent px-2 text-[13px] text-[var(--text)] outline-none" />
    : <button type="button" onDoubleClick={startRename} className="truncate px-2 text-[13px] font-medium text-[var(--text)]">{title}</button>;
  return <div data-titlebar className="relative flex h-8 min-w-0 items-center bg-[var(--bg-titlebar)] px-[6px]" onContextMenu={event => event.preventDefault()}>
    {/* the film's name on the left, after the window's controls (OpenKino 0.1) */}
    <div aria-hidden className="shrink-0 self-stretch" style={{ width: 'var(--titlebar-logo-x)' }} />
    <div className="flex min-w-0 flex-1 items-center">{titleNode}</div>
    <div className="pointer-events-auto flex min-w-0 items-center justify-end gap-1">
      {history.button}
      {bar?.tools}
      <LayoutMenu frame={frame} className={TOP_BTN} />
      {/* back to the canvas: a close at the far right, like the app's image and video previews */}
      {studioHost?.back && <button type="button" data-host-back="" className={TOP_BTN} aria-label={t('host.back')} title={t('host.back')} onClick={studioHost.back}><X size={16} /></button>}
    </div>
    <div aria-hidden className="shrink-0 self-stretch" style={{ width: 'var(--titlebar-right-x)' }} />
  </div>;
}

export function PageWindows(_props: { frame: ReturnType<typeof useProjectFrame> }) { return null; }

export function PageAsks(_props: { frame: ReturnType<typeof useProjectFrame> }) { return null; }
