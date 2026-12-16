import { resolveMediaUrl } from "../../../../packages/shared/media/media-url";
import { useEffect, useRef, useState } from "react";
import type { PointerEvent } from "react";
import { Pause, Play, Rewind, FastForward } from "lucide-react";
import type { MediaAsset } from "../../../../packages/shared/ipc/types";
import "./AudioNodePlayer.css";

const BARS = 36;
// Fixed bar pitch: the strip scrolls past a centred playhead, so its length follows the audio, not the card.
const BAR_WIDTH = 4,
  BAR_GAP = 5,
  BARS_PER_SECOND = 4,
  MAX_BARS = 1200;
const placeholder = Array<number>(BARS).fill(0.035);
const waveforms = new Map<string, Promise<number[]>>();
let activeAudio: HTMLAudioElement | null = null;

function waveform(asset: AudioSource): Promise<number[]> {
  const cached = waveforms.get(asset.id);
  if (cached) return cached;
  const result = (async () => {
    if (typeof AudioContext === "undefined") return placeholder;
    let context: AudioContext | undefined;
    try {
      context = new AudioContext();
      const response = await fetch(resolveMediaUrl(asset.url));
      if (!response.ok) return placeholder;
      const buffer = await context.decodeAudioData(await response.arrayBuffer());
      const count =
        buffer.duration > 0 ? Math.min(MAX_BARS, Math.max(BARS, Math.ceil(buffer.duration * BARS_PER_SECOND))) : BARS;
      const peaks = Array<number>(count).fill(0);
      for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
        const samples = buffer.getChannelData(channel);
        for (let bucket = 0; bucket < peaks.length; bucket++) {
          const start = Math.floor((bucket * samples.length) / peaks.length);
          const end = Math.floor(((bucket + 1) * samples.length) / peaks.length);
          for (let index = start; index < end; index++) {
            peaks[bucket] = Math.max(peaks[bucket], Math.abs(samples[index]));
          }
        }
      }
      const max = Math.max(...peaks);
      return max > 0 ? peaks.map(peak => Math.max(0.035, peak / max)) : placeholder;
    } catch {
      return placeholder;
    } finally {
      if (context) void context.close().catch(() => {});
    }
  })();
  waveforms.set(asset.id, result);
  return result;
}

function formatTime(seconds: number) {
  const value = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const minutes = Math.floor(value / 60);
  const tail = `${String(minutes % 60).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
  return value >= 3600 ? `${Math.floor(value / 3600)}:${tail}` : tail;
}

export type AudioSource = Pick<MediaAsset, "id" | "url" | "duration">;
export interface AudioPlayerLabels {
  position: string;
  back: string;
  forward: string;
  play: string;
  pause: string;
  playbackFailed: string;
}

/** The desktop audio card's player (waveform, time, transport). Its labels come from the caller, so the shared canvas
 * can use it without the desktop's locale tables; the desktop uses it through AudioNodePlayer. */
export function AudioWaveformPlayer({
  asset,
  labels,
  compact = false,
}: {
  asset: AudioSource;
  labels: AudioPlayerLabels;
  compact?: boolean;
}) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const dragging = useRef<{ pointerId: number; x: number; time: number; moved: boolean } | null>(null);
  const [peaks, setPeaks] = useState(placeholder);
  const [duration, setDuration] = useState(asset.duration ?? 0);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const total = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const progress = total ? Math.min(1, time / total) : 0;
  const stripWidth = peaks.length * (BAR_WIDTH + BAR_GAP) - BAR_GAP;

  useEffect(() => {
    let disposed = false;
    setPeaks(placeholder);
    void waveform(asset).then(value => {
      if (!disposed) setPeaks(value);
    });
    return () => {
      disposed = true;
    };
  }, [asset.id, asset.url]);

  useEffect(() => {
    const audio = audioRef.current;
    return () => {
      audio?.pause();
      if (activeAudio === audio) activeAudio = null;
    };
  }, []);

  useEffect(() => {
    if (!playing) return;
    let frame: number;
    const tick = () => {
      if (audioRef.current) setTime(audioRef.current.currentTime);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  const seek = (value: number) => {
    const audio = audioRef.current;
    if (!audio || !total) return;
    audio.currentTime = Math.max(0, Math.min(total, value));
    setTime(audio.currentTime);
  };
  // Pointer offset from the centred playhead in unzoomed card pixels (the canvas may be scaled).
  const pointerOffset = (event: PointerEvent<HTMLDivElement>) => {
    const element = event.currentTarget,
      rect = element.getBoundingClientRect();
    const width = element.offsetWidth || rect.width;
    const scale = width ? rect.width / width : 1;
    return {
      x: (event.clientX - rect.left) / (scale || 1),
      offset: (event.clientX - rect.left) / (scale || 1) - width / 2,
    };
  };
  const clampTime = (value: number) => Math.max(0, Math.min(total, value));
  const offsetTime = (offset: number, from = time) => clampTime(from + (offset / stripWidth) * total);
  const toggle = async () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (playing) {
      audio.pause();
      if (activeAudio === audio) activeAudio = null;
      setPlaying(false);
      return;
    }
    if (activeAudio && activeAudio !== audio) activeAudio.pause();
    activeAudio = audio;
    if (audio.ended || (total > 0 && audio.currentTime >= total)) seek(0);
    setFailed(false);
    try {
      await audio.play();
      if (activeAudio === audio) setPlaying(true);
    } catch {
      if (activeAudio === audio) activeAudio = null;
      setPlaying(false);
      setFailed(true);
    }
  };

  // Only the waveform and buttons swallow pointerdown; the rest of the card still selects and drags the node.
  return (
    <div className={`audio-node-player${compact ? " is-compact" : ""}`}>
      <audio
        ref={audioRef}
        src={resolveMediaUrl(asset.url)}
        preload="metadata"
        hidden
        onLoadedMetadata={event => setDuration(event.currentTarget.duration)}
        onDurationChange={event => setDuration(event.currentTarget.duration)}
        onTimeUpdate={event => setTime(event.currentTarget.currentTime)}
        onPlay={event => {
          if (activeAudio && activeAudio !== event.currentTarget) activeAudio.pause();
          activeAudio = event.currentTarget;
          setPlaying(true);
        }}
        onPause={event => {
          if (activeAudio === event.currentTarget) activeAudio = null;
          setPlaying(false);
        }}
        onEnded={event => {
          if (activeAudio === event.currentTarget) activeAudio = null;
          setPlaying(false);
          setTime(total);
        }}
        onError={() => {
          setPlaying(false);
          setFailed(true);
        }}
      />
      <div
        className="audio-node-waveform"
        role="slider"
        tabIndex={0}
        aria-label={labels.position}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={Math.min(time, total)}
        aria-valuetext={`${formatTime(time)}/${formatTime(total)}`}
        onKeyDown={event => {
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
          event.preventDefault();
          event.stopPropagation();
          seek(event.key === "Home" ? 0 : event.key === "End" ? total : time + (event.key === "ArrowRight" ? 5 : -5));
        }}
        onPointerDown={event => {
          event.stopPropagation();
          if (event.button !== 0) return;
          dragging.current = { pointerId: event.pointerId, x: pointerOffset(event).x, time, moved: false };
          event.currentTarget.setPointerCapture?.(event.pointerId);
        }}
        onPointerMove={event => {
          const { x, offset } = pointerOffset(event);
          const drag = dragging.current;
          if (drag?.pointerId === event.pointerId) {
            // Dragging scrubs like tape: pulling the waveform right goes back in time.
            if (Math.abs(x - drag.x) > 3) drag.moved = true;
            if (drag.moved) {
              seek(offsetTime(drag.x - x, drag.time));
              setHover(null);
              return;
            }
          }
          setHover(offsetTime(offset));
        }}
        onPointerUp={event => {
          const drag = dragging.current;
          if (drag?.pointerId !== event.pointerId) return;
          if (!drag.moved) seek(offsetTime(pointerOffset(event).offset, drag.time));
          dragging.current = null;
          if (event.currentTarget.hasPointerCapture?.(event.pointerId))
            event.currentTarget.releasePointerCapture(event.pointerId);
        }}
        onPointerCancel={() => {
          dragging.current = null;
        }}
        onLostPointerCapture={() => {
          dragging.current = null;
        }}
        onPointerLeave={() => setHover(null)}
      >
        <div
          className="audio-node-bars"
          aria-hidden="true"
          style={{ width: stripWidth, transform: `translateX(${-progress * stripWidth}px)` }}
        >
          {peaks.map((peak, index) => (
            <i
              key={index}
              className={index / peaks.length < progress ? "is-played" : ""}
              style={{ height: `${Math.max(3, peak * 80)}%` }}
            />
          ))}
        </div>
        {hover !== null && total > 0 && (
          <div
            className="audio-node-hover"
            aria-hidden="true"
            style={{ left: `calc(50% + ${((hover - time) / total) * stripWidth}px)` }}
          >
            <span>{formatTime(hover)}</span>
          </div>
        )}
        <div className="audio-node-playhead" />
      </div>
      <span className="audio-node-time">
        {formatTime(time)}/{formatTime(total)}
      </span>
      <div className="audio-node-controls" onPointerDown={event => event.stopPropagation()}>
        <button
          type="button"
          aria-label={labels.back}
          onClick={() => seek((audioRef.current?.currentTime ?? time) - 5)}
        >
          <Rewind size={16} fill="currentColor" />
        </button>
        <button
          type="button"
          className="audio-node-toggle"
          aria-label={playing ? labels.pause : labels.play}
          onClick={() => void toggle()}
        >
          {playing ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" />}
        </button>
        <button
          type="button"
          aria-label={labels.forward}
          onClick={() => seek((audioRef.current?.currentTime ?? time) + 5)}
        >
          <FastForward size={16} fill="currentColor" />
        </button>
      </div>
      {failed && (
        <span className="audio-node-error" role="status">
          {labels.playbackFailed}
        </span>
      )}
    </div>
  );
}
