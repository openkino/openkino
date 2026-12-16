import { resolveMediaUrl } from '../../../../packages/shared/media/media-url';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  ArrowDownToLine,
  AppWindow,
  FolderOpen,
  LoaderCircle,
  Maximize,
  Minimize,
  Pause,
  Play,
  ListVideo,
  SkipBack,
  SkipForward,
  X,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { CanvasNode, GenerationTask, MediaAsset } from '../../../../packages/shared/ipc/types';
import { MOCK_PROVIDER_ENABLED } from '../../../../packages/shared/models/mock-provider';
import './media-preview.css';
import { PlaybackSpeed } from '../canvas/PlaybackSpeed';
import { AudioNodePlayer } from './AudioNodePlayer';
import { PreviewCloseButton } from '../canvas/PreviewCloseButton';
import { useVideoPoster } from '../canvas/use-video-poster';
import { Popover } from '../canvas/ui';
import { useDesktopCopy, useDesktopLanguage, useDesktopMessage } from '../shared-ui/desktop-language';

type EpisodeList = {
  items: { id: string; title: string; duration?: number; asset?: MediaAsset }[];
  currentId: string;
  onSelect(id: string): void;
};
type Props = {
  startMaximized?: boolean;
  embedded?: boolean;
  asset: MediaAsset;
  node?: CanvasNode;
  /** The task whose resultAssetIds contains this asset, not the node's latest task. */
  task?: GenerationTask;
  onClose(viaEscape: boolean): void;
  onDownload(assetId: string): void;
  onRevealInFinder?(assetId: string): void;
  downloading: boolean;
  onEnded?(): void;
  episodes?: EpisodeList;
};

export function MediaPreview({
  asset,
  node,
  task,
  onClose,
  onDownload,
  onRevealInFinder,
  downloading,
  onEnded,
  episodes,
  startMaximized = false,
  embedded = false,
}: Props) {
  const locale = useDesktopLanguage()?.locale ?? 'en';
  const copy = useDesktopCopy().mediaPreview;
  const t = useDesktopMessage();
  const root = useRef<HTMLDivElement>(null);
  const [decodedImage, setDecodedImage] = useState<{ url: string; aspect: number }>();
  const [episodesOpen, setEpisodesOpen] = useState(false);
  const episodesOpenRef = useRef(false);
  episodesOpenRef.current = episodesOpen;
  const [screenFullscreen, setScreenFullscreen] = useState(false);
  const [windowFullscreen, setWindowFullscreen] = useState(startMaximized);
  const windowFullscreenRef = useRef(windowFullscreen);
  windowFullscreenRef.current = windowFullscreen;
  const fullscreen = screenFullscreen || windowFullscreen;
  useEffect(() => {
    const changed = () => setScreenFullscreen(document.fullscreenElement === root.current);
    document.addEventListener('fullscreenchange', changed);
    return () => document.removeEventListener('fullscreenchange', changed);
  }, []);
  const latestClose = useRef(onClose);
  latestClose.current = onClose;
  useEffect(() => {
    const previous = document.activeElement;
    const surface = root.current!;
    const player = surface.querySelector('video,audio');
    const controls = () => [
      ...surface.querySelectorAll<HTMLElement>(
        'button:not(:disabled):not([hidden]),input:not(:disabled),select:not(:disabled),video[controls],.audio-node-waveform',
      ),
    ];
    let backwards = false;
    const focusEdge = () => {
      const items = controls();
      (backwards ? items.at(-1) : items[0])?.focus({ preventScroll: true });
    };
    if (!embedded) surface.focus({ preventScroll: true });
    // The preview covers only the canvas; keys typed elsewhere (the Agent
    // composer beside it) are not the preview's. Body counts as the preview's:
    // focus lands there when a focused preview control hides itself.
    const key = (event: KeyboardEvent) => {
      const inside = event.target instanceof Node && surface.contains(event.target);
      if (!inside && (embedded || event.target !== document.body)) return;
      if (embedded && event.key === 'Tab') return;
      if (
        event.key === ' ' &&
        !event.isComposing &&
        !event.ctrlKey &&
        !event.metaKey &&
        !event.altKey &&
        !event.shiftKey &&
        player
      ) {
        const target = event.target;
        if (
          target instanceof HTMLElement &&
          target.closest(
            'textarea,select,input:not([type="range"]),[contenteditable]:not([contenteditable="false"]),[role="textbox"],.preview-episodes,[data-episode-toggle],.media-preview-actions',
          )
        )
          return;
        // Capture before focused buttons or the canvas handle Space. Reuse the
        // playback button so keyboard and pointer share error handling.
        event.preventDefault();
        event.stopImmediatePropagation();
        if (!event.repeat)
          surface.querySelector<HTMLButtonElement>('[data-preview-playback],.audio-node-toggle')?.click();
        return;
      }
      if (event.key === 'Tab') {
        backwards = event.shiftKey;
        const items = controls(),
          focused = document.activeElement;
        if (
          focused === surface ||
          (backwards && focused === items[0]) ||
          (!backwards && focused === items.at(-1) && !(focused instanceof HTMLMediaElement))
        ) {
          event.preventDefault();
          focusEdge();
        }
        return;
      }
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) {
        if (episodesOpenRef.current) {
          setEpisodesOpen(false);
          surface.querySelector<HTMLButtonElement>('[data-episode-toggle]')?.focus();
        } else if (document.fullscreenElement === surface) void document.exitFullscreen().catch(() => {});
        else if (windowFullscreenRef.current && !startMaximized) setWindowFullscreen(false);
        else latestClose.current(true);
      }
    };
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('keydown', key, true);
      if (player instanceof HTMLMediaElement) player.pause();
      if (!embedded && previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true });
    };
  }, [embedded, onEnded ? undefined : asset.id]);

  const prompt = task ? task.prompt : node?.prompt;
  const model =
    task?.config.provider === 'mock' || (!task && asset.source === 'mock')
      ? MOCK_PROVIDER_ENABLED
        ? locale === 'en'
          ? task
            ? `${task.config.model} · Local mock`
            : 'Local mock · Unknown model'
          : task
            ? `${task.config.model} · Mock 本地模拟`
            : 'Mock 本地模拟 · 模型未知'
        : copy.historicalTest
      : task
        ? task.config.model
        : asset.source === 'recovered'
          ? copy.recovered
          : asset.source === 'import'
            ? copy.imported
            : asset.source === 'edit'
              ? copy.edited
              : copy.modelUnknown;
  const dimensions = asset.width && asset.height ? `${asset.width} × ${asset.height}` : copy.unknown;
  const aspect =
    asset.kind === 'image' && decodedImage?.url === asset.url
      ? decodedImage.aspect
      : asset.width &&
          asset.height &&
          Number.isFinite(asset.width / asset.height) &&
          asset.width > 0 &&
          asset.height > 0
        ? asset.width / asset.height
        : 16 / 9;
  const date = new Date(asset.createdAt);
  const dateLabel = Number.isNaN(date.valueOf())
    ? copy.unknown
    : date.toLocaleDateString(locale, {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      });

  return (
    <div
      ref={root}
      className={`media-preview${fullscreen ? ' is-fullscreen' : ''}${embedded ? ' is-workbench-preview' : ''}`}
      role={embedded ? 'region' : 'dialog'}
      aria-label={
        asset.kind === 'video' ? copy.videoPreview : asset.kind === 'image' ? copy.imagePreview : copy.audioPreview
      }
      tabIndex={-1}
      style={{ '--preview-aspect': aspect } as CSSProperties}
      onPointerDown={event => event.stopPropagation()}
      onClick={event => {
        event.stopPropagation();
        if (event.target === event.currentTarget) onClose(false);
      }}
      onDoubleClick={event => event.stopPropagation()}
      onKeyDown={event => event.stopPropagation()}
      onWheel={event => event.stopPropagation()}
    >
      <div className='media-preview-actions'>
        <button
          type='button'
          className='preview-close'
          aria-label={downloading ? copy.downloading : copy.download}
          title={downloading ? copy.downloading : copy.download}
          disabled={downloading}
          onClick={() => onDownload(asset.id)}
        >
          {downloading ? (
            <LoaderCircle size={18} className='spin' aria-hidden='true' />
          ) : (
            <ArrowDownToLine size={18} aria-hidden='true' />
          )}
        </button>
        {onRevealInFinder && (
          <button
            type='button'
            className='preview-close'
            aria-label={t('nodeAction.reveal')}
            title={t('nodeAction.reveal')}
            onClick={() => onRevealInFinder(asset.id)}
          >
            <FolderOpen size={18} aria-hidden='true' />
          </button>
        )}
        <PreviewCloseButton label={copy.close} onClick={() => onClose(false)} />
      </div>
      <div className='media-preview-visual'>
        {asset.kind === 'image' ? (
          <img
            key={asset.id}
            src={resolveMediaUrl(asset.url)}
            alt={asset.name}
            draggable={false}
            onLoad={event => {
              // The browser's decoded dimensions include EXIF orientation;
              // stored dimensions can be absent or describe the raw raster.
              const { naturalWidth, naturalHeight } = event.currentTarget;
              if (naturalWidth > 0 && naturalHeight > 0)
                setDecodedImage({ url: asset.url, aspect: naturalWidth / naturalHeight });
            }}
          />
        ) : asset.kind === 'video' ? (
          <PreviewVideo
            autoPlay={startMaximized}
            key={onEnded ? 'playlist' : asset.id}
            asset={asset}
            onEnded={onEnded}
            episodes={episodes}
            episodesOpen={episodesOpen}
            onEpisodesOpen={setEpisodesOpen}
            fullscreen={screenFullscreen}
            windowFullscreen={windowFullscreen}
            onWindowFullscreen={() => setWindowFullscreen(value => !value)}
            onFullscreen={async () => {
              if (document.fullscreenElement === root.current) await document.exitFullscreen();
              else await root.current?.requestFullscreen();
            }}
          />
        ) : (
          <AudioNodePlayer key={asset.id} asset={asset} />
        )}
      </div>
      <div
        className='media-preview-prompt'
        hidden={fullscreen}
        aria-label={task ? copy.generationPrompt : copy.currentNodePrompt}
      >
        <h2>{task ? copy.prompt : copy.currentNodePrompt}</h2>
        <p>{prompt || copy.noPrompt}</p>
      </div>
      <dl className='media-preview-metadata' hidden={fullscreen}>
        {asset.kind !== 'audio' && (
          <div>
            <dt>{copy.resolution}</dt>
            <dd>{dimensions}</dd>
          </div>
        )}
        <div>
          <dt>{copy.model}</dt>
          <dd className='media-preview-model' title={model}>
            {model}
          </dd>
        </div>
        <div>
          <dt>
            {asset.source === 'import'
              ? copy.importedOn
              : asset.source === 'recovered'
                ? copy.recoveredOn
                : copy.createdOn}
          </dt>
          <dd>{dateLabel}</dd>
        </div>
        {asset.kind !== 'image' && (
          <div>
            <dt>{copy.duration}</dt>
            <dd>
              {asset.duration === undefined
                ? copy.unknown
                : copy.durationSeconds(
                    asset.duration.toLocaleString(locale, {
                      minimumFractionDigits: 1,
                      maximumFractionDigits: 1,
                    }),
                  )}
            </dd>
          </div>
        )}
      </dl>
    </div>
  );
}

const clockTime = (seconds: number) => {
  const value = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
  return `${Math.floor(value / 60)
    .toString()
    .padStart(2, '0')}:${(value % 60).toString().padStart(2, '0')}`;
};

/** Viewing only: no hover autoplay, frame capture or editing state from nodes. */
function EpisodePosterImage({ asset }: { asset: MediaAsset }) {
  const poster = useVideoPoster(asset.id, asset.url);
  return poster.url ? <img src={resolveMediaUrl(poster.url)} alt='' /> : <Play size={18} aria-hidden='true' />;
}

function EpisodePoster({ asset }: { asset: MediaAsset }) {
  const slot = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const element = slot.current;
    if (!element) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), {
      root: element.closest('.preview-episode-list'),
      rootMargin: '100px',
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return (
    <span ref={slot} className='preview-episode-cover' aria-hidden='true'>
      {visible ? <EpisodePosterImage asset={asset} /> : <Play size={18} />}
    </span>
  );
}

type VideoError = 'videoPlayRetry' | 'videoPlayError' | 'videoLoadError' | 'fullscreenError';

function PreviewVideo({
  autoPlay,
  asset,
  fullscreen,
  onFullscreen,
  windowFullscreen,
  onWindowFullscreen,
  onEnded,
  episodes,
  episodesOpen,
  onEpisodesOpen,
}: {
  autoPlay: boolean;
  asset: MediaAsset;
  fullscreen: boolean;
  onFullscreen(): Promise<void>;
  windowFullscreen: boolean;
  onWindowFullscreen(): void;
  onEnded?(): void;
  episodes?: EpisodeList;
  episodesOpen: boolean;
  onEpisodesOpen(open: boolean): void;
}) {
  const copy = useDesktopCopy().mediaPreview;
  const video = useRef<HTMLVideoElement>(null);
  const episodeIndex = episodes?.items.findIndex(item => item.id === episodes.currentId) ?? -1;
  const chooseEpisode = (id: string) => {
    if (id === episodes?.currentId) {
      video.current!.currentTime = 0;
      void video.current!.play().catch(() => setError('videoPlayRetry'));
    } else episodes?.onSelect(id);
    onEpisodesOpen(false);
  };
  useEffect(() => {
    if (episodesOpen)
      document
        .querySelector<HTMLElement>('.preview-episodes [aria-current="true"]')
        ?.scrollIntoView?.({ block: 'nearest' });
  }, [episodesOpen, episodes?.currentId]);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(asset.duration ?? 0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [volumeOpen, setVolumeOpen] = useState(false);
  const [error, setError] = useState<VideoError>();
  useEffect(() => {
    if (!onEnded) return;
    setCurrent(0);
    setDuration(asset.duration ?? 0);
    setError(undefined);
    setPlaying(false);
    // Keep the media element alive across playlist items: macOS can leave
    // native fullscreen when its playing video element is removed.
    if (autoPlay) {
      let active = true;
      void video.current?.play().catch(cause => {
        if (active && !(cause instanceof DOMException && cause.name === 'AbortError')) setError('videoPlayError');
      });
      return () => {
        active = false;
      };
    }
    return undefined;
  }, [asset.id, asset.url, autoPlay]);
  const hasDuration = Number.isFinite(duration) && duration > 0;
  const progress = hasDuration ? Math.min(100, (current / duration) * 100) : 0;
  const volumePanel = (
    <>
      <span>{Math.round((muted ? 0 : volume) * 100)}</span>
      <input
        type='range'
        aria-label={copy.volume}
        min={0}
        max={1}
        step={0.01}
        value={muted ? 0 : volume}
        onChange={event => {
          video.current!.volume = Number(event.currentTarget.value);
          video.current!.muted = false;
        }}
      />
    </>
  );
  const togglePlayback = async () => {
    const player = video.current!;
    setError(undefined);
    if (!player.paused) player.pause();
    else {
      try {
        await player.play();
      } catch (cause) {
        // A quick Pause or closing the viewer can interrupt an in-flight play.
        if (!(cause instanceof DOMException && cause.name === 'AbortError')) setError('videoPlayError');
      }
    }
  };
  return (
    <div className={`preview-video${playing ? ' is-playing' : ''}`}>
      <video
        autoPlay={autoPlay}
        ref={video}
        src={resolveMediaUrl(asset.url)}
        playsInline
        preload='metadata'
        aria-label={asset.name}
        onLoadedMetadata={event => setDuration(event.currentTarget.duration)}
        onDurationChange={event => setDuration(event.currentTarget.duration)}
        onTimeUpdate={event => setCurrent(event.currentTarget.currentTime)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          onEnded?.();
        }}
        onVolumeChange={event => {
          setVolume(event.currentTarget.volume);
          setMuted(event.currentTarget.muted);
        }}
        onError={() => {
          setPlaying(false);
          setError('videoLoadError');
        }}
      />
      {error && (
        <p className='preview-video-error' role='alert'>
          {copy[error]}
        </p>
      )}
      {episodes && episodesOpen && (
        <Popover label={copy.episodeList} className='preview-episode-popover' onClose={() => onEpisodesOpen(false)}>
          <section className='preview-episodes' aria-label={copy.episodeList}>
            <header>
              <strong>
                {copy.episodes} <span>{copy.episodeCount(episodes.items.length)}</span>
              </strong>
              <button aria-label={copy.closeEpisodes} onClick={() => onEpisodesOpen(false)}>
                <X size={18} />
              </button>
            </header>
            <div className='preview-episode-list'>
              {episodes.items.map((item, index) => (
                <button
                  key={item.id}
                  aria-current={item.id === episodes.currentId ? 'true' : undefined}
                  aria-label={copy.playEpisode(index + 1, item.title)}
                  onClick={() => chooseEpisode(item.id)}
                >
                  <span className='preview-episode-number'>{index + 1}</span>
                  {item.asset && <EpisodePoster asset={item.asset} />}
                  <span className='preview-episode-title'>
                    {item.title}
                    <small>{item.id === episodes.currentId ? copy.nowPlaying : ''}</small>
                  </span>
                  <span className='preview-episode-duration'>
                    {item.duration === undefined ? '' : clockTime(item.duration)}
                  </span>
                </button>
              ))}
            </div>
          </section>
        </Popover>
      )}
      <div className='preview-video-controls' role='group' aria-label={copy.videoControls}>
        <button
          type='button'
          aria-label={playing ? copy.pause : copy.play}
          data-preview-playback
          aria-keyshortcuts='Space'
          title={playing ? copy.pauseShortcut : copy.playShortcut}
          onClick={() => void togglePlayback()}
        >
          {playing ? <Pause size={16} fill='currentColor' /> : <Play size={16} fill='currentColor' />}
        </button>
        {episodes && (
          <>
            <button
              aria-label={copy.previousEpisode}
              title={copy.previousEpisode}
              disabled={episodeIndex <= 0}
              onClick={() => chooseEpisode(episodes.items[episodeIndex - 1].id)}
            >
              <SkipBack size={16} />
            </button>
            <button
              aria-label={copy.nextEpisode}
              title={copy.nextEpisode}
              disabled={episodeIndex < 0 || episodeIndex >= episodes.items.length - 1}
              onClick={() => chooseEpisode(episodes.items[episodeIndex + 1].id)}
            >
              <SkipForward size={16} />
            </button>
          </>
        )}
        <input
          type='range'
          className='preview-video-seek'
          aria-label={copy.videoProgress}
          aria-valuetext={`${clockTime(current)} / ${clockTime(duration)}`}
          min={0}
          max={hasDuration ? duration : 0}
          step={0.1}
          value={hasDuration ? Math.min(current, duration) : 0}
          disabled={!hasDuration}
          style={{ '--progress': `${progress}%` } as CSSProperties}
          onChange={event => {
            const time = Math.max(0, Math.min(duration, Number(event.currentTarget.value)));
            video.current!.currentTime = time;
            setCurrent(time);
          }}
        />
        <span className='preview-video-time'>
          {clockTime(current)} / {clockTime(duration)}
        </span>
        <PlaybackSpeed player={video} />
        {episodes && (
          <button
            className='preview-episode-toggle'
            data-episode-toggle
            data-popover-anchor
            aria-label={copy.episodes}
            aria-expanded={episodesOpen}
            onClick={() => onEpisodesOpen(!episodesOpen)}
          >
            <ListVideo size={17} />
            <span>{copy.episodePosition(episodeIndex + 1, episodes.items.length)}</span>
          </button>
        )}
        <div className='preview-video-volume'>
          {volumeOpen ? (
            <Popover label={copy.volume} className='preview-volume-popover' onClose={() => setVolumeOpen(false)}>
              {volumePanel}
            </Popover>
          ) : (
            <div className='preview-volume-popover is-closed'>{volumePanel}</div>
          )}
          <button
            type='button'
            data-popover-anchor
            aria-label={muted || volume === 0 ? copy.unmute : copy.mute}
            title={muted || volume === 0 ? copy.unmute : copy.mute}
            onClick={() => {
              setVolumeOpen(value => !value);
              const player = video.current!;
              if (player.volume === 0) {
                player.volume = 1;
                player.muted = false;
              } else player.muted = !player.muted;
            }}
          >
            {muted || volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>
        </div>
        <button
          type='button'
          className='preview-window-toggle'
          hidden={fullscreen}
          aria-label={windowFullscreen ? copy.exitWindowFullscreen : copy.windowFullscreen}
          title={windowFullscreen ? copy.exitWindowFullscreen : copy.windowFullscreenHint}
          onClick={onWindowFullscreen}
        >
          <AppWindow size={16} />
          <span>{windowFullscreen ? copy.restoreWindow : copy.windowFullscreen}</span>
        </button>
        <button
          type='button'
          aria-label={fullscreen ? copy.exitScreenFullscreen : copy.screenFullscreen}
          title={fullscreen ? copy.exitScreenFullscreen : copy.screenFullscreenHint}
          onClick={() => {
            setError(undefined);
            void onFullscreen().catch(() => setError('fullscreenError'));
          }}
        >
          {fullscreen ? <Minimize size={16} /> : <Maximize size={16} />}
        </button>
      </div>
    </div>
  );
}
