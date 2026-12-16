import { resolveMediaUrl } from '../../../../packages/shared/media/media-url';
import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { CanvasNode, Project, MediaAsset } from '../../../../packages/shared/ipc/types';
import { favoriteMedia } from '../../../../packages/shared/media/video-favorites';
import { normalizeFavoriteTitle } from '../../../../packages/shared/domain/favorite-title';
import type { DesktopMessage } from '../../../../packages/shared/i18n/desktop-i18n';
import { useDesktopMessage } from '../shared-ui/desktop-language';
import { useVideoPoster } from '../canvas/use-video-poster';
import './video-favorites.css';

export { favoriteVideos } from '../../../../packages/shared/media/video-favorites';

function VideoCover({ asset }: { asset: MediaAsset }) {
  const t = useDesktopMessage();
  const poster = useVideoPoster(asset.id, asset.url);
  return poster.url ? (
    <img src={resolveMediaUrl(poster.url)} alt='' />
  ) : (
    <span className='favorite-cover-placeholder'>{t('videoFavorites.video')}</span>
  );
}

function Cover({ asset }: { asset: MediaAsset }) {
  return asset.kind === 'image' ? (
    <img src={resolveMediaUrl(asset.url)} alt='' loading='lazy' />
  ) : (
    <VideoCover asset={asset} />
  );
}

function VisibleCover({ asset }: { asset: MediaAsset }) {
  const t = useDesktopMessage();
  const slot = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const element = slot.current;
    if (!element) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    let active = true;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (active) setVisible(entry.isIntersecting);
      },
      { root: element.closest('.video-favorites-list'), rootMargin: '120px' },
    );
    observer.observe(element);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, []);
  return (
    <span ref={slot} className='favorite-cover-slot'>
      {visible ? (
        <Cover asset={asset} />
      ) : (
        <span className='favorite-cover-placeholder'>
          {t(asset.kind === 'image' ? 'videoFavorites.image' : 'videoFavorites.video')}
        </span>
      )}
    </span>
  );
}

function videoDetails(asset: MediaAsset, t: ReturnType<typeof useDesktopMessage>) {
  const size = asset.width && asset.height ? `${asset.width}×${asset.height}` : '';
  const duration =
    asset.duration === undefined ? '' : t('desktop.duration', { seconds: Number(asset.duration.toFixed(1)) });
  return [asset.name, size, duration].filter(Boolean).join(' · ');
}

function FavoritePlaylist({ nodes, project, onStop }: { nodes: CanvasNode[]; project: Project; onStop(): void }) {
  const t = useDesktopMessage();
  const [index, setIndex] = useState(0);
  const [error, setError] = useState(false);
  const [finished, setFinished] = useState(false);
  const node = nodes[index];
  const asset = project.assets[node.assetId!];
  const move = (next: number) => {
    setError(false);
    setFinished(false);
    setIndex(next);
  };
  return (
    <div className='favorite-playlist' aria-label={t('videoFavorites.playlist')}>
      <strong>
        {index + 1} / {nodes.length} · {node.title}
      </strong>
      <video
        key={`${node.id}:${asset?.url}`}
        src={asset ? resolveMediaUrl(asset.url) : undefined}
        controls
        autoPlay
        playsInline
        aria-label={t('videoFavorites.playing', { title: node.title })}
        onError={() => setError(true)}
        onEnded={() => (index + 1 < nodes.length ? move(index + 1) : setFinished(true))}
      />
      {error && <span role='alert'>{t('videoFavorites.playbackError')}</span>}
      {finished && <span role='status'>{t('videoFavorites.playbackFinished')}</span>}
      <div className='favorite-playlist-actions'>
        <button disabled={index === 0} onClick={() => move(index - 1)}>
          {t('videoFavorites.previous')}
        </button>
        <button disabled={index === nodes.length - 1} onClick={() => move(index + 1)}>
          {t('videoFavorites.next')}
        </button>
        <button onClick={onStop}>{t('videoFavorites.stop')}</button>
      </div>
    </div>
  );
}

export function VideoFavorites({
  project,
  onClose,
  onLocate,
  onPreview,
  onPlaySequence,
  onToggle,
  onNormalizeNames,
}: {
  project: Project;
  onClose(): void;
  onLocate(node: CanvasNode, signal: AbortSignal): Promise<boolean>;
  onPreview(node: CanvasNode): void;
  onPlaySequence?(node: CanvasNode, videos: CanvasNode[]): void;
  onToggle(node: CanvasNode): void;
  onNormalizeNames?(): Promise<DesktopMessage | undefined>;
}) {
  const t = useDesktopMessage();
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<'all' | 'image' | 'video' | 'audio' | 'text'>('all');
  const [playlist, setPlaylist] = useState<CanvasNode[]>();
  const [locatingId, setLocatingId] = useState<string>();
  const [locationError, setLocationError] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [renameError, setRenameError] = useState<DesktopMessage | string>();
  const locating = useRef<AbortController | undefined>(undefined);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      locating.current?.abort();
    };
  }, []);
  const close = () => {
    setPlaylist(undefined);
    locating.current?.abort();
    onClose();
  };
  const locate = async (node: CanvasNode) => {
    if (locating.current) return;
    setPlaylist(undefined);
    const controller = new AbortController();
    locating.current = controller;
    setLocatingId(node.id);
    setLocationError(false);
    try {
      const accepted = await onLocate(node, controller.signal);
      if (!accepted && !controller.signal.aborted && mounted.current) setLocationError(true);
    } catch {
      if (!controller.signal.aborted && mounted.current) setLocationError(true);
    } finally {
      if (locating.current === controller) {
        locating.current = undefined;
        if (mounted.current) setLocatingId(undefined);
      }
    }
  };
  const all = favoriteMedia(project);
  const needle = query.trim().toLowerCase();
  const filtered = all.filter(
    n =>
      (kind === 'all' || n.kind === kind) &&
      (!needle ||
        [n.title, n.text, n.prompt, project.assets[n.assetId!]?.name].some(value =>
          value?.toLowerCase().includes(needle),
        )),
  );
  return (
    <section
      className='video-favorites canvas-overlay'
      aria-label={t('videoFavorites.list')}
      onPointerDown={e => e.stopPropagation()}
      onClick={e => e.stopPropagation()}
      onDoubleClick={e => e.stopPropagation()}
      onWheel={e => e.stopPropagation()}
      onKeyDown={e => {
        e.stopPropagation();
        if (e.key === 'Escape' && !e.defaultPrevented && !e.nativeEvent.isComposing && e.keyCode !== 229) {
          e.preventDefault();
          close();
        }
      }}
    >
      <header>
        <strong>{t('videoFavorites.title', { count: all.length })}</strong>
        <button onClick={close} aria-label={t('videoFavorites.close')}>
          <X size={16} />
        </button>
      </header>
      <input
        autoFocus
        aria-label={t('videoFavorites.search')}
        placeholder={t('videoFavorites.searchPlaceholder')}
        value={query}
        onChange={e => {
          setQuery(e.target.value);
          setPlaylist(undefined);
        }}
        disabled={Boolean(locatingId)}
      />
      <div className='favorite-kind-filters' role='group' aria-label={t('videoFavorites.types')}>
        {(
          [
            ['all', 'videoFavorites.all'],
            ['image', 'videoFavorites.image'],
            ['video', 'videoFavorites.video'],
            ['audio', 'videoFavorites.audio'],
            ['text', 'videoFavorites.text'],
          ] as const
        ).map(([value, label]) => (
          <button
            key={value}
            aria-pressed={kind === value}
            disabled={Boolean(locatingId)}
            onClick={() => {
              setKind(value);
              setPlaylist(undefined);
            }}
          >
            {t(label)}
          </button>
        ))}
      </div>
      {onNormalizeNames && all.some(n => n.kind === 'video' && normalizeFavoriteTitle(n.title) !== n.title) && (
        <button
          disabled={renaming || Boolean(locatingId)}
          onClick={async () => {
            setRenaming(true);
            setRenameError(undefined);
            setPlaylist(undefined);
            try {
              setRenameError(await onNormalizeNames());
            } catch (cause) {
              setRenameError(cause instanceof Error ? cause.message : String(cause));
            } finally {
              setRenaming(false);
            }
          }}
        >
          {t(renaming ? 'videoFavorites.normalizing' : 'videoFavorites.normalize')}
        </button>
      )}
      {renameError && (
        <span role='alert'>
          {typeof renameError === 'string' ? renameError : t(renameError.id, renameError.values)}
        </span>
      )}
      {playlist ? (
        <FavoritePlaylist nodes={playlist} project={project} onStop={() => setPlaylist(undefined)} />
      ) : (
        <button
          disabled={Boolean(locatingId) || !filtered.some(n => n.kind === 'video')}
          onClick={() => {
            const videos = filtered.filter(n => n.kind === 'video');
            if (onPlaySequence) onPlaySequence(videos[0], videos);
            else setPlaylist(videos);
          }}
        >
          {t('videoFavorites.playInOrder', { count: filtered.filter(n => n.kind === 'video').length })}
        </button>
      )}
      {locatingId && (
        <span role='status' className='favorite-location-status'>
          {t('videoFavorites.locatingMedia')}
        </span>
      )}
      {locationError && (
        <span role='alert' className='favorite-location-error'>
          {t('videoFavorites.locationFailed')}
        </span>
      )}
      <div className='video-favorites-list'>
        {!filtered.length && <p>{t(all.length ? 'videoFavorites.noMatches' : 'videoFavorites.empty')}</p>}
        {filtered.map(n => (
          <article key={n.id}>
            <button
              className='favorite-preview'
              aria-label={t(n.kind === 'text' ? 'videoFavorites.locateTitle' : 'videoFavorites.previewTitle', {
                title: n.title,
              })}
              onClick={() => {
                setPlaylist(undefined);
                if (n.kind === 'text') void locate(n);
                else if (n.kind === 'video' && onPlaySequence)
                  onPlaySequence(
                    n,
                    filtered.filter(item => item.kind === 'video'),
                  );
                else onPreview(n);
              }}
              disabled={Boolean(locatingId)}
            >
              {n.kind === 'text' || n.kind === 'audio' ? (
                <span className='favorite-cover-placeholder'>
                  {t(n.kind === 'text' ? 'videoFavorites.text' : 'videoFavorites.audio')}
                </span>
              ) : (
                <VisibleCover asset={project.assets[n.assetId!]} />
              )}
            </button>
            <div>
              <strong title={n.title}>{n.title}</strong>
              <p
                className='favorite-details'
                title={n.kind === 'text' ? n.text : videoDetails(project.assets[n.assetId!], t)}
              >
                {n.kind === 'text'
                  ? n.text?.replace(/\s+/g, ' ').trim().slice(0, 160)
                  : videoDetails(project.assets[n.assetId!], t)}
              </p>
              <div className='favorite-actions'>
                <button onClick={() => void locate(n)} disabled={Boolean(locatingId)}>
                  {t(locatingId === n.id ? 'videoFavorites.locating' : 'videoFavorites.locate')}
                </button>
                <button
                  onClick={() => {
                    setPlaylist(undefined);
                    onToggle(n);
                  }}
                  disabled={Boolean(locatingId)}
                >
                  {t('videoFavorites.remove')}
                </button>
              </div>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
