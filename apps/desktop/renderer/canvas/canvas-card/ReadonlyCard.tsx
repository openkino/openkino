import { resolveMediaUrl } from '../../../../../packages/shared/media/media-url';
import { useEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from 'react';
import { Clapperboard, Maximize, Pause, Play, Volume2, VolumeX } from 'lucide-react';
import { AudioWaveformPlayer } from '../../media/AudioWaveformPlayer';
import { CANVAS_HTML_HEIGHT_MESSAGE } from '../../../../../packages/shared/domain/canvas-html';
import { KindIcon, shareCardLabels, type ShareLocale } from './parts';
import { MarkdownView } from '../MarkdownView';
import { NOTE_COLORS } from '../../../../../packages/shared/domain/note-colors';
import { textAppearance, TEXT_FONT_SIZES, TEXT_THEMES } from '../../../../../packages/shared/media/text-appearance';
import type { NodeKind } from '../../../../../packages/shared/ipc/types';
import { cardTitleStyle } from './title-style';
import type { ReadonlyCardNode, ReadonlyCardOptions } from './types';

/** Sources this page has already decoded; a card remounted by culling can show them at once. */
const decoded = new Set<string>();

/** Keeps the current picture until the next source has decoded, so tier upgrades and remounts never flash empty. */
function SwapImage({ src, fallback, alt }: { src: string; fallback?: string; alt: string }) {
  const [shown, setShown] = useState(() => (decoded.has(src) || !fallback ? src : fallback));
  useEffect(() => {
    if (src === shown) return;
    let cancelled = false;
    const next = new Image();
    next.decoding = 'async';
    next.src = src;
    const swap = () => {
      decoded.add(src);
      if (!cancelled) setShown(src);
    };
    (next.decode ? next.decode() : Promise.resolve()).then(swap, swap);
    return () => {
      cancelled = true;
    };
  }, [src, shown]);
  return (
    <img
      className='node-media'
      src={shown}
      alt={alt}
      draggable={false}
      decoding='async'
      onLoad={() => decoded.add(shown)}
    />
  );
}

export function ReadonlyCard({ node, opts = {} }: { node: ReadonlyCardNode; opts?: ReadonlyCardOptions }) {
  const zoom = opts.zoom ?? 1;
  const labels = shareCardLabels[opts.locale ?? 'zh'];
  const mediaFramed = Boolean(node.media && (node.kind === 'image' || node.kind === 'video'));
  const sticky = node.kind === 'text' && node.textStyle === 'sticky';
  const kindLabel = sticky ? labels.sticky : (labels.kinds[node.kind as NodeKind] ?? node.kind);
  const appearance = textAppearance(node);
  // Same classes and style variables as the desktop card (src/Node.tsx), so the shared stylesheet applies unchanged.
  return (
    <article
      className={`node node-${node.kind}${sticky ? ' node-sticky' : ''}${node.collapsed ? ' text-collapsed' : ''}${mediaFramed ? ' media-framed' : ''}${opts.selected ? ' selected' : ''}`}
      style={
        {
          left: node.x,
          top: node.y,
          width: node.w,
          height: node.h,
          '--canvas-card-width': `${node.w}px`,
          '--node-zoom': zoom,
          '--note-color': NOTE_COLORS[node.noteColor ?? 'yellow'],
          '--text-document-bg': TEXT_THEMES[appearance.theme].background,
          '--text-document-font-size': `${TEXT_FONT_SIZES[appearance.fontSize]}px`,
        } as CSSProperties
      }
    >
      <div className='node-title' style={cardTitleStyle(zoom, node.w, opts.live)}>
        <span className={`node-type-badge type-${node.kind}`} title={labels.node(kindLabel)}>
          <KindIcon kind={node.kind} size={14} />
          <b>{kindLabel}</b>
        </span>
        <span className='node-name' title={node.title}>
          {node.title}
        </span>
        {opts.commentCount ? <span className='share-comment-badge'>{opts.commentCount}</span> : null}
      </div>
      <div className='node-body'>
        {node.kind === 'text' &&
          (sticky ? (
            <textarea
              className='sticky-text'
              aria-label={labels.textBody}
              value={node.text ?? ''}
              readOnly
              tabIndex={-1}
              spellCheck={false}
            />
          ) : (
            <div className='text-content' role='region' aria-label={labels.textBody}>
              {node.textFormat === 'markdown' && node.text ? (
                <MarkdownView text={node.text} compact labels={labels.markdown} />
              ) : (
                node.text || labels.emptyText
              )}
            </div>
          ))}
        {(node.pageUrl || node.pagePoster) && (
          <ReadonlyWebpage
            url={node.pageUrl}
            poster={node.pagePoster}
            title={labels.webpageBody}
            onHeight={opts?.onPageHeight}
          />
        )}
        {node.media?.url && node.kind === 'image' && (
          <SwapImage src={resolveMediaUrl(node.media.url)} fallback={node.media.fallback} alt={node.title} />
        )}
        {node.media?.play && node.kind === 'video' && (
          <ReadonlyVideo
            media={node.media}
            title={node.title}
            selected={Boolean(opts.selected)}
            playRequest={opts.playRequest ?? 0}
            locale={opts.locale ?? 'zh'}
            onPreview={opts.onPreview}
          />
        )}
        {node.media?.url && node.kind === 'audio' && (
          <AudioWaveformPlayer
            asset={{ id: node.media.url, url: node.media.url }}
            labels={labels.audio}
            compact={zoom < 0.4 || node.w * zoom < 160 || node.h * zoom < 100}
          />
        )}
      </div>
    </article>
  );
}

/** The desktop video card (src/Node.tsx VideoPlayer), read-only: the poster until played, inline playback with the
 * mute button and, when selected or hovered, the transport. A video shared without a poster shows the desktop's missing-poster state. */
/** The desktop transport's time format (src/ui.tsx seconds), kept here so the share bundle stays free of the desktop UI module. */
const seconds = (n: number) => (Number.isFinite(n) ? n.toFixed(1) + 's' : '0.0s');

function ReadonlyVideo({
  media,
  title,
  selected,
  playRequest,
  locale,
  onPreview,
}: {
  media: NonNullable<ReadonlyCardNode['media']>;
  title: string;
  selected: boolean;
  playRequest: number;
  locale: ShareLocale;
  onPreview?: () => void;
}) {
  const labels = shareCardLabels[locale].video;
  const ref = useRef<HTMLVideoElement>(null);
  const [activated, setActivated] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [hasFrame, setHasFrame] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [muted, setMuted] = useState(true);
  const [current, setCurrent] = useState(0),
    [duration, setDuration] = useState(0);
  const toggle = () => {
    if (!activated) {
      setActivated(true);
      return;
    }
    if (ref.current!.paused) void ref.current!.play();
    else ref.current!.pause();
  };
  const handled = useRef(playRequest);
  useEffect(() => {
    if (playRequest === handled.current) return;
    handled.current = playRequest;
    toggle();
  }, [playRequest]);
  // Activation mounts the <video>; it starts playing once mounted.
  useEffect(() => {
    if (activated) void ref.current!.play();
  }, [activated]);
  useEffect(() => {
    if (!selected) ref.current?.pause();
  }, [selected]);
  const stop = {
    onPointerDown: (event: PointerEvent) => event.stopPropagation(),
    onDoubleClick: (event: MouseEvent) => event.stopPropagation(),
  };
  return (
    <div
      className='video-player'
      data-selected={selected}
      onPointerEnter={event => {
        if (event.pointerType === 'mouse') setHovered(true);
      }}
      onPointerLeave={event => {
        if (event.pointerType === 'mouse') {
          setHovered(false);
          ref.current?.pause();
        }
      }}
    >
      {activated ? (
        <video
          ref={ref}
          className='node-media'
          src={resolveMediaUrl(media.play!)}
          poster={media.url && resolveMediaUrl(media.url)}
          muted={muted}
          playsInline
          preload='auto'
          onLoadedData={() => setHasFrame(true)}
          onLoadedMetadata={event => setDuration(event.currentTarget.duration)}
          onTimeUpdate={event => setCurrent(event.currentTarget.currentTime)}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
        />
      ) : (
        media.url && <SwapImage src={resolveMediaUrl(media.url)} fallback={media.fallback} alt={title} />
      )}
      {!media.url && !hasFrame && (
        <div className='video-poster-status' data-failed='true' role='status'>
          <Clapperboard size={24} aria-hidden='true' />
          <span>{labels.posterMissing}</span>
        </div>
      )}
      <div className='video-top' {...stop}>
        <button
          type='button'
          className='icon-button'
          aria-label={muted ? labels.unmute : labels.mute}
          aria-pressed={!muted}
          onClick={() => setMuted(!muted)}
        >
          {muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
        </button>
      </div>
      {(selected || hovered) && (
        <div className='video-controls' {...stop}>
          <button
            type='button'
            className='icon-button'
            aria-label={playing ? labels.pause : labels.play}
            onClick={toggle}
          >
            {playing ? <Pause size={15} /> : <Play size={15} />}
          </button>
          <span>{seconds(current)}</span>
          <input
            type='range'
            aria-label={labels.progress}
            min={0}
            max={duration || 1}
            step='.01'
            disabled={!activated || !(duration > 0)}
            value={Math.min(current, duration || 1)}
            onChange={event => {
              ref.current!.currentTime = +event.target.value;
              setCurrent(+event.target.value);
            }}
          />
          <span>{seconds(duration)}</span>
          {selected && onPreview && (
            <button
              type='button'
              className='icon-button'
              data-video-action='preview'
              aria-label={labels.preview}
              onClick={onPreview}
            >
              <Maximize size={14} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** A webpage's page in an opaque sandbox, like the desktop webview (src/CanvasHtmlCard.tsx); inert on the card, live when `interactive`.
 * `onHeight` receives the content height the page reports (see canvasHtmlSharedDocument). */
export function ReadonlyWebpage({
  url,
  poster,
  title,
  interactive = false,
  onHeight,
}: {
  url?: string;
  poster?: string;
  title: string;
  interactive?: boolean;
  onHeight?: (height: number) => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!onHeight) return;
    const receive = (event: MessageEvent) => {
      const height =
        event.source === frame.current?.contentWindow ? event.data?.[CANVAS_HTML_HEIGHT_MESSAGE] : undefined;
      if (typeof height === 'number' && Number.isFinite(height)) onHeight(Math.min(100_000, height + 2));
    };
    addEventListener('message', receive);
    return () => removeEventListener('message', receive);
  }, [onHeight]);
  return (
    <div className='webpage-card-content'>
      <div
        className='webpage-card-viewport'
        data-interactive={interactive || undefined}
        data-ready={loaded || !poster || undefined}
      >
        {url && (
          <iframe
            ref={frame}
            src={url}
            title={title}
            sandbox='allow-scripts'
            referrerPolicy='no-referrer'
            tabIndex={interactive ? 0 : -1}
            loading={interactive ? 'eager' : 'lazy'}
            onLoad={() => setLoaded(true)}
            style={{ visibility: poster && !loaded ? 'hidden' : 'visible' }}
          />
        )}
      </div>
      {poster && <img className='webpage-card-snapshot' src={poster} alt='' aria-hidden={loaded || undefined} />}
    </div>
  );
}
