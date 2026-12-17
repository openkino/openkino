import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ChevronDown, House, LoaderCircle, Plus, Share2, X } from 'lucide-react';
import { useDesktopCopy } from '../shared-ui/desktop-language';
import { WindowDragStrip } from './WindowDragStrip';
import { TaskCenter } from './TaskCenter';
import { FeedbackDialog } from './FeedbackDialog';
import './shell.css';

export type ShellTab = { id: string; name: string; active: boolean; busy?: boolean };

const TAB_MIME = 'application/x-openkino-tab';

/** The window's top strip: a fixed home tab, then one closable tab per open project (LibTV-style).
 * Tabs are an ordered list of project ids; activating one is the ordinary project switch. */
export function TabStrip({
  homeActive,
  tabs,
  onHome,
  onActivate,
  onClose,
  onMove,
  onNew,
  account,
}: {
  homeActive: boolean;
  tabs: ShellTab[];
  onHome: () => void;
  onActivate: (id: string) => void;
  onClose: (id: string) => void;
  onMove: (id: string, index: number) => void;
  onNew: () => void;
  account?: ReactNode;
}) {
  const copy = useDesktopCopy().shell;
  const [allOpen, setAllOpen] = useState(false);
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [dropIndex, setDropIndex] = useState<number>();
  const allRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!allOpen) return;
    const close = (event: PointerEvent) => {
      if (!allRef.current?.contains(event.target as Node)) setAllOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setAllOpen(false);
    };
    window.addEventListener('pointerdown', close);
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('pointerdown', close);
      window.removeEventListener('keydown', escape);
    };
  }, [allOpen]);
  return (
    <header className='shell-tabstrip'>
      <WindowDragStrip />
      <button
        type='button'
        className='shell-tab-home'
        aria-label={copy.home}
        title={copy.home}
        aria-current={homeActive ? 'page' : undefined}
        onClick={onHome}
      >
        <House size={16} />
      </button>
      <nav
        className='shell-tabs'
        aria-label={copy.openProjects}
        onDragOver={event => {
          if (event.dataTransfer.types.includes(TAB_MIME)) event.preventDefault();
        }}
        onDragLeave={event => {
          if (!event.currentTarget.contains(event.relatedTarget as Node)) setDropIndex(undefined);
        }}
      >
        {tabs.map((tab, index) => (
          <div
            key={tab.id}
            className='shell-tab'
            data-active={tab.active || undefined}
            data-drop={dropIndex === index || undefined}
            title={tab.name}
            draggable
            onAuxClick={event => {
              if (event.button === 1) onClose(tab.id);
            }}
            onDragStart={event => {
              event.dataTransfer.setData(TAB_MIME, tab.id);
              event.dataTransfer.effectAllowed = 'move';
            }}
            onDragOver={event => {
              if (event.dataTransfer.types.includes(TAB_MIME)) {
                event.preventDefault();
                setDropIndex(index);
              }
            }}
            onDrop={event => {
              event.preventDefault();
              setDropIndex(undefined);
              const id = event.dataTransfer.getData(TAB_MIME);
              if (id) onMove(id, index);
            }}
            onDragEnd={() => setDropIndex(undefined)}
          >
            <button
              type='button'
              className='shell-tab-activate'
              aria-current={tab.active ? 'page' : undefined}
              onClick={() => onActivate(tab.id)}
            >
              {tab.busy ? (
                <LoaderCircle className='shell-tab-spinner' size={14} aria-label={copy.agentRunning} />
              ) : (
                <Share2 size={14} aria-hidden='true' />
              )}
              <span className='shell-tab-title'>{tab.name}</span>
            </button>
            <button
              type='button'
              className='shell-tab-close'
              aria-label={copy.closeTab(tab.name)}
              title={copy.closeTab(tab.name)}
              onClick={() => onClose(tab.id)}
            >
              <X size={12} />
            </button>
          </div>
        ))}
      </nav>
      <button
        type='button'
        className='shell-tab-new'
        aria-label={copy.newProject}
        title={copy.newProject}
        onClick={onNew}
      >
        <Plus size={16} />
      </button>
      <div className='shell-tab-all' ref={allRef}>
        <button
          type='button'
          aria-label={copy.allTabs}
          title={copy.allTabs}
          aria-expanded={allOpen}
          aria-haspopup='menu'
          onClick={() => setAllOpen(open => !open)}
        >
          <ChevronDown size={16} />
        </button>
        {allOpen && (
          <div className='shell-tab-all-menu' role='menu' aria-label={copy.allTabs}>
            <small>{copy.allTabs}</small>
            {tabs.length ? (
              tabs.map(tab => (
                <div key={tab.id} className='shell-tab-all-row' data-active={tab.active || undefined}>
                  <button
                    type='button'
                    role='menuitem'
                    onClick={() => {
                      setAllOpen(false);
                      onActivate(tab.id);
                    }}
                  >
                    <Share2 size={14} aria-hidden='true' />
                    <span>{tab.name}</span>
                  </button>
                  <button type='button' aria-label={copy.closeTab(tab.name)} onClick={() => onClose(tab.id)}>
                    <X size={12} />
                  </button>
                </div>
              ))
            ) : (
              <p>{copy.noOpenTabs}</p>
            )}
          </div>
        )}
      </div>
      {window.studio.projectActivity && <TaskCenter />}
      {account}
      <button type='button' className='shell-tab-feedback' onClick={() => setFeedbackOpen(true)}>
        {copy.feedback}
      </button>
      {feedbackOpen && <FeedbackDialog onClose={() => setFeedbackOpen(false)} />}
    </header>
  );
}
