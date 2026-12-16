import { desktopMessage } from '../../../../packages/shared/i18n/desktop-i18n';
import { useDesktopLanguage } from '../shared-ui/desktop-language';
import { resolveMediaUrl } from '../../../../packages/shared/media/media-url';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { RotateCcw, X } from 'lucide-react';
import type { MediaAsset, Project } from '../../../../packages/shared/ipc/types';
import type { Dispatch } from '../App';
import { IconButton, KindIcon } from './ui';
import { recoverHistoryTrash } from '../../../../packages/shared/domain/recover-history-trash';
import { useVideoPoster } from './use-video-poster';
import { referencePreviewPosition } from '../generation/reference-preview';

function VideoCover({ asset }: { asset: MediaAsset }) {
  const locale = useDesktopLanguage()?.locale ?? 'en';
  const poster = useVideoPoster(asset.id, asset.url);
  return poster.url ? (
    <img src={resolveMediaUrl(poster.url)} alt={desktopMessage(locale, 'trash.firstFrame')} />
  ) : (
    <span title={desktopMessage(locale, poster.status === 'failed' ? 'trash.posterFailed' : 'trash.posterLoading')}>
      <KindIcon kind='video' />
    </span>
  );
}

function TrashMedia({ asset }: { asset: MediaAsset }) {
  const locale = useDesktopLanguage()?.locale ?? 'en';
  const anchor = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [preview, setPreview] = useState<ReturnType<typeof referencePreviewPosition>>();
  useEffect(() => {
    const el = anchor.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) {
        setVisible(true);
        observer.disconnect();
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const close = () => setPreview(undefined);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, []);
  return (
    <div
      ref={anchor}
      className='trash-media'
      tabIndex={0}
      aria-label={desktopMessage(locale, 'trash.preview', { name: asset.name })}
      onMouseEnter={() =>
        setPreview(
          referencePreviewPosition(anchor.current!.getBoundingClientRect(), {
            width: window.innerWidth,
            height: window.innerHeight,
          }),
        )
      }
      onMouseLeave={() => setPreview(undefined)}
      onBlur={() => setPreview(undefined)}
      onFocus={() =>
        setPreview(
          referencePreviewPosition(anchor.current!.getBoundingClientRect(), {
            width: window.innerWidth,
            height: window.innerHeight,
          }),
        )
      }
    >
      {asset.kind === 'image' ? (
        <img loading='lazy' src={resolveMediaUrl(asset.url)} alt={asset.name} />
      ) : visible ? (
        <VideoCover asset={asset} />
      ) : (
        <KindIcon kind='video' />
      )}
      {preview &&
        createPortal(
          <div className='reference-strip-preview' role='tooltip' style={{ ...preview, pointerEvents: 'none' }}>
            {asset.kind === 'video' ? (
              <video
                src={resolveMediaUrl(asset.url)}
                autoPlay
                muted
                loop
                playsInline
                style={{ width: '100%', maxHeight: 'calc(100% - 24px)', objectFit: 'contain' }}
              />
            ) : (
              <img src={resolveMediaUrl(asset.url)} alt={asset.name} />
            )}
            <span>{asset.name}</span>
          </div>,
          document.body,
        )}
    </div>
  );
}

export function ProjectTrash({
  project,
  dispatch,
  onClose,
}: {
  project: Project;
  dispatch: Dispatch;
  onClose: () => unknown;
}) {
  const [pending, setPending] = useState(false);
  const locale = useDesktopLanguage()?.locale ?? 'en';
  const [notice, setNotice] = useState<'none' | 'failed' | number>();
  const recoveryNotice =
    typeof notice === 'number'
      ? desktopMessage(locale, notice === 1 ? 'trash.recoveredOne' : 'trash.recoveredMany', {
          count: notice.toLocaleString(locale),
        })
      : notice && desktopMessage(locale, notice === 'none' ? 'trash.noRecovery' : 'trash.recoveryFailed');
  const entries = (project.trash ?? [])
    .filter(entry => entry.nodes.length)
    .slice()
    .reverse();
  return (
    <aside className='drawer project-trash' aria-label={desktopMessage(locale, 'trash.panel')}>
      <header>
        <h2>{desktopMessage(locale, 'trash.heading')}</h2>
        <IconButton label={desktopMessage(locale, 'trash.close')} onClick={onClose}>
          <X size={18} />
        </IconButton>
      </header>
      <p className='trash-note'>{desktopMessage(locale, 'trash.note', { project: project.name })}</p>
      <div className='trash-note'>
        <button
          className='secondary'
          disabled={pending}
          onClick={async () => {
            setPending(true);
            try {
              const current = await window.studio.loadProject();
              if (current.id !== project.id) return;
              const plan = recoverHistoryTrash(current);
              if (!plan.count) {
                setNotice('none');
                return;
              }
              const saved = await dispatch(plan.command, { projectId: current.id, revision: current.revision });
              setNotice(saved ? plan.count : 'failed');
            } finally {
              setPending(false);
            }
          }}
        >
          {desktopMessage(locale, 'trash.recoverHistory')}
        </button>
        <p>{desktopMessage(locale, 'trash.recoveryHint')}</p>
        <span role='status'>{recoveryNotice}</span>
      </div>
      <div className='drawer-scroll'>
        {!entries.length && <div className='drawer-empty'>{desktopMessage(locale, 'trash.empty')}</div>}
        {entries.map(entry => (
          <section className='trash-entry' key={entry.id}>
            <div className='trash-entry-time'>
              {new Date(entry.deletedAt).toLocaleString(locale)} ·{' '}
              {desktopMessage(locale, entry.nodes.length === 1 ? 'trash.oneNode' : 'trash.manyNodes', {
                count: entry.nodes.length.toLocaleString(locale),
              })}
            </div>
            {entry.nodes.map(node => {
              const asset = node.assetId ? project.assets[node.assetId] : undefined;
              return (
                <div className='trash-node' key={node.id}>
                  {asset && (asset.kind === 'image' || asset.kind === 'video') ? (
                    <TrashMedia asset={asset} />
                  ) : (
                    <KindIcon kind={node.kind} />
                  )}
                  <span title={node.title}>{node.title}</span>
                </div>
              );
            })}
            <button
              disabled={pending}
              onClick={async () => {
                setPending(true);
                try {
                  await dispatch({ type: 'restore_deleted', id: entry.id }, { projectId: project.id });
                } finally {
                  setPending(false);
                }
              }}
            >
              <RotateCcw size={15} />{' '}
              {desktopMessage(locale, entry.nodes.length > 1 ? 'trash.restoreGroup' : 'trash.restoreNode')}
            </button>
          </section>
        ))}
      </div>
    </aside>
  );
}
