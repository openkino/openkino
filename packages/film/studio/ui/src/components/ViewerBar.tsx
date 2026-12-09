/**
 * The transport bar under the picture: the timecode on the left, play in the center, the playback settings and full
 * screen on the right. As tall (32px) as the pane bar above the picture, so the picture sits evenly between two equal edges.
 * Inline (OpenKino 0.1) it is the transport in the middle of the timeline's toolbar instead, and the settings go to
 * the viewer's pane bar (ViewerTools).
 */
import type React from 'react';
import { ChevronLeft, ChevronRight, SkipBack, SkipForward } from 'lucide-react';
import { useT } from '@/i18n';
import { formatTimecode, useTimecodeFps } from '@/lib/timecode';
import { LiveText, type PlaybackClock } from './LiveTime';
import { PlaybackMenu, type PlaybackSettings } from './PlaybackMenu';
import { FullscreenButton, mediaButton } from './player-controls/MediaButtons';
import { Icon, PATH_PAUSE, PATH_PLAY } from './player-controls/controls-bar';
import { Tooltip } from './Tooltip';

/** The speed's and full screen's icons in this bar (Screening's, in a taller bar, are larger: player-controls/MediaButtons). */
const MEDIA_ICON = 18;

/** What the step buttons beside play do: the player's own keys (ProjectView). */
export type TransportStep = 'prev-cut' | 'frame-back' | 'frame-forward' | 'next-cut';

export function ViewerBar({
  timeMs,
  clock,
  totalMs,
  playing,
  onPlayPause,
  onFullscreen,
  playback,
  extra,
  inline = false,
  onStep,
}: {
  timeMs: number;
  /** The time on the clock (playing, scrubbing): only the timecode follows it, the rest of the bar stays still. */
  clock?: PlaybackClock | null;
  totalMs: number;
  playing: boolean;
  onPlayPause: () => void;
  /** Full screen; the button is disabled while the film has no length. */
  onFullscreen?: () => void;
  /** Loop and speed (see PlaybackMenu). Without it there is no settings button. */
  playback?: PlaybackSettings | null;
  /** Shown before the buttons on the right (the source viewer: the part marked). */
  extra?: React.ReactNode;
  /** In the timeline's toolbar (OpenKino 0.1): the timecode, then previous cut, previous frame, play, next frame, next cut. */
  inline?: boolean;
  /** The step buttons beside play (inline only). */
  onStep?: (step: TransportStep) => void;
}) {
  const t = useT();
  /* frames are counted at the project's rate: shown anew when it changes */
  const fps = useTimecodeFps();
  const playable = totalMs > 0;

  const playButton = (
    <Tooltip label={playing ? t('viewer.pause') : t('viewer.play')} action="play-pause">
      <button
        type="button"
        onClick={() => { if (playable) onPlayPause(); }}
        aria-disabled={!playable}
        /* no focus on click: the next Space would land on the button and draw a focus ring; Tab focus is kept */
        onMouseDown={(e) => e.preventDefault()}
        className={mediaButton(false, MEDIA_ICON)}
        aria-label={playing ? t('viewer.pause') : t('viewer.play')}
      >
        <Icon d={playing ? PATH_PAUSE : PATH_PLAY} size={MEDIA_ICON} />
      </button>
    </Tooltip>
  );

  if (inline) {
    const step = (id: TransportStep, label: string, glyph: React.ReactNode) => (
      <Tooltip label={label} action={id}>
        <button type="button" data-transport-step={id} aria-label={label} aria-disabled={!playable}
          onMouseDown={(e) => e.preventDefault()} onClick={() => { if (playable && onStep) onStep(id); }}
          className={mediaButton(false, 14)}>
          {glyph}
        </button>
      </Tooltip>
    );
    return (
      <div className="flex h-full min-w-0 items-center gap-0.5" data-viewer-transport="">
        {/* OpenKino 0.1: the time in white, the length after it */}
        <span className="mr-2 hidden min-w-0 overflow-hidden text-ellipsis whitespace-nowrap font-mono text-[12.5px] @[270px]/transport:inline tabular-nums text-[var(--text)]">
          <LiveText clock={clock} timeMs={timeMs} format={(ms) => formatTimecode(ms, { fps })} />
          {' / '}{formatTimecode(totalMs, { fps })}
        </span>
        <span className="hidden @[360px]/transport:contents">{step('prev-cut', t('viewer.prevCut'), <SkipBack size={15} />)}</span>
        {step('frame-back', t('viewer.frameBack'), <ChevronLeft size={17} />)}
        {playButton}
        {step('frame-forward', t('viewer.frameForward'), <ChevronRight size={17} />)}
        <span className="hidden @[360px]/transport:contents">{step('next-cut', t('viewer.nextCut'), <SkipForward size={15} />)}</span>
      </div>
    );
  }

  /* `minmax(0,1fr)` rather than `1fr`: a 1fr column will not shrink below its content, and two full timecodes are 25
     characters — a narrow pane would push the play button over the timecode. These columns shrink and clip. */
  return (
    <div className="@container grid h-10 shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 px-2">
      {/* Both timecodes keep the hour field. The duration clips first in narrow panes. */}
      {/* the playing time in the playhead's colour, a size up from the duration (OpenKino 0.1) */}
      <span className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-[13px] font-medium tabular-nums text-[var(--tl-playhead)]">
        <LiveText clock={clock} timeMs={timeMs} format={(ms) => formatTimecode(ms, { fps })} />
        <span className="text-[var(--text-faint)]">{' / '}{formatTimecode(totalMs, { fps })}</span>
      </span>
      {playButton}
      <ViewerTools totalMs={totalMs} playback={playback ?? null} onFullscreen={onFullscreen} extra={extra} />
    </div>
  );
}

/** The picture's settings: what else is shown (zoom), loop and speed, full screen. In the bar under the picture, or,
 * with the transport in the timeline (OpenKino 0.1), in the viewer's pane bar. */
export function ViewerTools({ totalMs, playback, onFullscreen, extra }: {
  totalMs: number;
  playback: PlaybackSettings | null;
  onFullscreen?: (() => void) | undefined;
  extra?: React.ReactNode;
}) {
  const t = useT();
  const playable = totalMs > 0;
  return (
    <span className="flex items-center justify-end gap-1" data-viewer-tools="">
      {extra}
      {playback ? <PlaybackMenu settings={playback} disabled={!playable} size={MEDIA_ICON} /> : null}
      {onFullscreen ? (
        <FullscreenButton label={t('viewer.fullscreen')} action="preview-fullscreen" size={MEDIA_ICON} disabled={!playable} onClick={() => { if (playable) onFullscreen(); }} />
      ) : null}
    </span>
  );
}
