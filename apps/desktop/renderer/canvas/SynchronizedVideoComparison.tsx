import { resolveMediaUrl } from "../../../../packages/shared/media/media-url";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { nextFrame } from "./next-frame";
import { IconButton } from "./ui";
import { useDesktopMessage } from "../shared-ui/desktop-language";
import type { MediaAsset } from "../../../../packages/shared/ipc/types";
import {
  comparisonFrame,
  lastComparisonFrame,
  type VideoComparisonConfig,
  type VideoComparisonRequest,
  type VideoComparisonState,
} from "../../../../packages/shared/media/video-comparison";

type PlaybackError = "play" | "sync" | "range" | "load";

export interface VideoComparisonHandle {
  read(): VideoComparisonState;
  control(request: VideoComparisonRequest, signal: AbortSignal): Promise<VideoComparisonState>;
}

/** Stage decoded frames separately; paint only matching pairs. Decoder drift
 * never exposes an unmatched pair while playback clocks are corrected. */
export const SynchronizedVideoComparison = forwardRef<
  VideoComparisonHandle,
  {
    current: MediaAsset;
    selected: MediaAsset;
    config?: VideoComparisonConfig;
    comparisonId?: string;
  }
>(function SynchronizedVideoComparison({ current, selected, config, comparisonId = "versions" }, ref) {
  const t = useDesktopMessage();
  const left = useRef<HTMLVideoElement>(null),
    right = useRef<HTMLVideoElement>(null);
  const leftCanvas = useRef<HTMLCanvasElement>(null),
    rightCanvas = useRef<HTMLCanvasElement>(null);
  const staged = useRef<[HTMLCanvasElement | null, HTMLCanvasElement | null]>([null, null]);
  const pts = useRef<[number | null, number | null]>([null, null]);
  const displayedPts = useRef<[number | null, number | null]>([null, null]);
  const seekAt = useRef<[number, number]>([-Infinity, -Infinity]);
  const presentedAt = useRef<[number, number]>([-Infinity, -Infinity]);
  const fresh = useRef<[boolean, boolean]>([false, false]);
  const mounted = useRef(true),
    seekRevision = useRef(0);
  const [, render] = useState(0);
  const live = useRef({
    duration: 0,
    time: 0,
    frame: 0,
    playing: false,
    starting: false,
    error: undefined as PlaybackError | undefined,
    audioSource: (config?.audioSource ?? "mute") as VideoComparisonConfig["audioSource"],
    epoch: 0,
    wanted: false,
    painted: false,
  });
  const fps = config?.fps ?? 30,
    leftIn = config?.left.in ?? 0,
    rightIn = config?.right.in ?? 0;
  const update = () => render(value => value + 1);
  const applyAudio = () => {
    if (left.current) left.current.muted = live.current.audioSource !== "left";
    if (right.current) right.current.muted = live.current.audioSource !== "right";
  };
  const read = (): VideoComparisonState => {
    const value = live.current,
      a = left.current,
      b = right.current;
    const drift =
      displayedPts.current[0] === null || displayedPts.current[1] === null
        ? null
        : (displayedPts.current[0] - leftIn - (displayedPts.current[1] - rightIn)) * fps;
    const media = (video: HTMLVideoElement | null, index: 0 | 1) => ({
      currentTime: video?.currentTime ?? 0,
      pts: displayedPts.current[index],
      paused: video?.paused ?? true,
      seeking: video?.seeking ?? false,
      readyState: video?.readyState ?? 0,
    });
    return {
      comparisonId,
      open: true,
      config: {
        left: { assetId: current.id, in: leftIn },
        right: { assetId: selected.id, in: rightIn },
        duration: config?.duration ?? (value.duration || 1),
        fps,
        audioSource: value.audioSource,
      },
      frame: value.frame,
      time: value.time,
      playing: value.playing,
      starting: value.starting,
      ready: !!value.duration && !!a && !!b && a.readyState >= 2 && b.readyState >= 2 && !a.seeking && !b.seeking,
      synchronized: value.painted && drift !== null && Math.abs(drift) <= 1 + 1e-8 && !a?.seeking && !b?.seeking,
      driftFrames: drift,
      left: media(a, 0),
      right: media(b, 1),
      error: value.error ? t(`videoComparison.error.${value.error}`) : "",
    };
  };
  const pause = () => {
    const value = live.current;
    value.epoch++;
    value.wanted = false;
    value.starting = false;
    left.current?.pause();
    right.current?.pause();
    value.playing = false;
    update();
  };
  const seek = (time: number) => {
    seekRevision.current++;
    const value = live.current;
    const next = config
      ? comparisonFrame(time * fps, value.duration, fps) / fps
      : Math.max(0, Math.min(value.duration, time));
    value.time = next;
    value.frame = Math.round(next * fps);
    value.painted = false;
    value.error = undefined;
    // Chromium stores currentTime at microsecond precision. A rational frame
    // boundary such as 11/30 can truncate just BEFORE that frame's PTS. Seek a
    // tiny distance inside the frame, while retaining the exact timeline grid.
    const inset = config ? Math.min(0.000002, 0.01 / fps, (value.duration - next) / 2) : 0;
    for (const [index, [video, offset]] of (
      [
        [left.current, leftIn],
        [right.current, rightIn],
      ] as const
    ).entries()) {
      if (video && Math.abs(video.currentTime - (offset + next + inset)) > 1e-8) {
        fresh.current[index] = false;
        seekAt.current[index] = performance.now();
        video.currentTime = offset + next + inset;
      }
    }
    update();
  };
  const play = async () => {
    const value = live.current,
      a = left.current,
      b = right.current;
    if (!value.duration || !a || !b) throw Error("视频尚未加载，请等待后重试");
    value.error = undefined;
    if (value.time >= (config ? lastComparisonFrame(value.duration, fps) / fps : value.duration)) seek(0);
    const epoch = ++value.epoch;
    value.wanted = true;
    value.starting = true;
    applyAudio();
    update();
    try {
      await Promise.all([a.play(), b.play()]);
      if (epoch !== value.epoch) {
        if (!value.wanted) {
          a.pause();
          b.pause();
        }
        return;
      }
      value.starting = false;
      value.playing = true;
      update();
    } catch {
      if (epoch !== value.epoch) return;
      pause();
      value.error = "play";
      update();
      throw Error(t("videoComparison.error.play"));
    }
  };
  const control = async (request: VideoComparisonRequest, signal: AbortSignal) => {
    signal.throwIfAborted();
    if (request.comparisonId !== comparisonId) throw Error("同步比较已关闭或切换，请读取当前比较标识");
    if (request.command === "play") {
      const abort = () => pause();
      signal.addEventListener("abort", abort, { once: true });
      try {
        await play();
      } finally {
        signal.removeEventListener("abort", abort);
      }
    } else if (request.command === "close") pause();
    else if (request.command === "pause") {
      pause();
      seek(Math.round((left.current!.currentTime - leftIn) * fps) / fps);
    } else if (request.command === "seek" || request.command === "step") {
      pause();
      seek((request.command === "seek" ? request.frame : live.current.frame + request.direction) / fps);
    } else if (request.command === "set_audio") {
      live.current.audioSource = request.audioSource;
      applyAudio();
      update();
    }
    if (["seek", "step", "pause"].includes(request.command)) {
      const revision = seekRevision.current;
      // Receipt follows decoded PTS and paired paint, never just currentTime assignment.
      while (!read().ready || !read().synchronized) {
        signal.throwIfAborted();
        if (!mounted.current || revision !== seekRevision.current)
          throw Error("比较已关闭或用户已移动播放头，请读取当前状态");
        if (live.current.error) throw Error(t(`videoComparison.error.${live.current.error}`));
        await nextFrame();
      }
      if (!mounted.current || revision !== seekRevision.current)
        throw Error("比较已关闭或用户已移动播放头，请读取当前状态");
    }
    signal.throwIfAborted();
    return { ...read(), open: request.command !== "close" };
  };
  useImperativeHandle(ref, () => ({ read, control }));
  const paint = () => {
    const a = pts.current[0],
      b = pts.current[1],
      value = live.current;
    if (!fresh.current[0] || !fresh.current[1]) return;
    if (a === null || b === null || Math.abs(a - leftIn - (b - rightIn)) > 1 / fps + 1e-10) return;
    if (value.painted && displayedPts.current[0] === a && displayedPts.current[1] === b) return;
    for (const [index, canvas] of [leftCanvas.current, rightCanvas.current].entries()) {
      const source = staged.current[index];
      if (canvas && source) {
        if (canvas.width !== source.width || canvas.height !== source.height) {
          canvas.width = source.width;
          canvas.height = source.height;
        }
        canvas.getContext("2d")?.drawImage(source, 0, 0);
      }
    }
    displayedPts.current = [a, b];
    value.painted = true;
    update();
  };
  const recoverDrift = async (time: number) => {
    const value = live.current,
      epoch = ++value.epoch;
    const a = left.current!,
      b = right.current!;
    // Hold the leading clock while the other catches up. Repeated seeks would
    // reset the audio clock on every correction and can chase a moving target
    // forever on a high-bitrate reference. Neither decoder loses its position.
    const ahead = a.currentTime - leftIn > b.currentTime - rightIn ? a : b;
    const behind = ahead === a ? b : a;
    const aheadOffset = ahead === a ? leftIn : rightIn,
      behindOffset = behind === a ? leftIn : rightIn;
    ahead.pause();
    value.playing = false;
    value.starting = true;
    value.time = time;
    update();
    while (mounted.current && epoch === value.epoch && value.wanted) {
      // Crossing the target also counts: a 60Hz callback can skip a narrow
      // tolerance window entirely. Never hold the leader forever after that.
      if (behind.currentTime - behindOffset >= ahead.currentTime - aheadOffset - 0.25 / fps) {
        try {
          await ahead.play();
          if (epoch !== value.epoch || !mounted.current) {
            if (!value.wanted) ahead.pause();
            return;
          }
          value.starting = false;
          value.playing = true;
          update();
        } catch {
          if (epoch === value.epoch) {
            pause();
            value.error = "sync";
            update();
          }
        }
        return;
      }
      if (value.error) {
        pause();
        return;
      }
      await nextFrame();
    }
  };
  useEffect(() => {
    const videos = [left.current!, right.current!];
    const callbacks: number[] = [];
    let stopped = false,
      animation: number;
    videos.forEach((video, index) => {
      const received: VideoFrameRequestCallback = (_now, metadata) => {
        if (stopped) return;
        pts.current[index] = metadata.mediaTime;
        presentedAt.current[index] = metadata.presentationTime ?? performance.now();
        fresh.current[index] = presentedAt.current[index] >= seekAt.current[index] && !video.seeking;
        if (config) {
          const buffer = (staged.current[index] ??= document.createElement("canvas"));
          if (buffer.width !== video.videoWidth || buffer.height !== video.videoHeight) {
            buffer.width = video.videoWidth;
            buffer.height = video.videoHeight;
          }
          buffer.getContext("2d")?.drawImage(video, 0, 0);
        }
        paint();
        callbacks[index] = video.requestVideoFrameCallback(received);
      };
      if (video.requestVideoFrameCallback) callbacks[index] = video.requestVideoFrameCallback(received);
    });
    const sync = () => {
      const value = live.current,
        [a, b] = videos;
      if (value.playing) {
        const time = Math.max(0, a.currentTime - leftIn);
        if (time >= value.duration || b.currentTime - rightIn >= value.duration) {
          pause();
          seek(config ? lastComparisonFrame(value.duration, fps) / fps : value.duration);
        } else {
          if (Math.abs(b.currentTime - rightIn - time) > 1 / fps) void recoverDrift(time);
          else if (value.time !== time) {
            value.time = time;
            value.frame = comparisonFrame(time * fps, value.duration, fps);
            update();
          }
        }
      }
      paint();
      animation = requestAnimationFrame(sync);
    };
    animation = requestAnimationFrame(sync);
    mounted.current = true;
    return () => {
      mounted.current = false;
      stopped = true;
      cancelAnimationFrame(animation);
      live.current.epoch++;
      live.current.wanted = false;
      videos.forEach((video, index) => {
        if (callbacks[index] !== undefined) video.cancelVideoFrameCallback(callbacks[index]);
        video.pause();
      });
    };
  }, []);
  const loaded = () => {
    const a = left.current?.duration,
      b = right.current?.duration;
    if (!a || !b || !Number.isFinite(a) || !Number.isFinite(b)) return;
    const available = Math.min(a - leftIn, b - rightIn);
    if (available <= 0 || (config && config.duration > available + 1e-6)) {
      pause();
      live.current.error = "range";
      update();
      return;
    }
    live.current.duration = config?.duration ?? available;
    seek(live.current.time);
  };
  const finish = () => {
    pause();
    seek(config ? lastComparisonFrame(live.current.duration, fps) / fps : live.current.duration);
  };
  const failed = () => {
    pause();
    live.current.error = "load";
    update();
  };
  const value = live.current;
  const keys = useRef<(event: KeyboardEvent) => void>(() => {});
  keys.current = event => {
    const target = event.target as HTMLElement | null;
    if (
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      target?.closest("input, select, textarea, [role=radio]") ||
      (target?.closest("button") && event.key === " ")
    )
      return;
    if (event.key === " ") {
      event.preventDefault();
      if (value.playing || value.starting) {
        pause();
        seek(Math.round((left.current!.currentTime - leftIn) * fps) / fps);
      } else void play().catch(() => {});
    } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      pause();
      seek((value.frame + (event.key === "ArrowLeft" ? -1 : 1)) / fps);
    }
  };
  useEffect(() => {
    if (!config) return;
    const handler = (event: KeyboardEvent) => keys.current(event);
    document.addEventListener("keydown", handler);
    return () => document.removeEventListener("keydown", handler);
  }, []);
  return (
    <div className="code-media-synchronized-videos">
      <div className="code-media-version-comparison">
        {(
          [
            {
              video: left,
              canvas: leftCanvas,
              asset: current,
              key: "left",
              label: t(config ? "videoComparison.video.left" : "videoComparison.current"),
              offset: leftIn,
            },
            {
              video: right,
              canvas: rightCanvas,
              asset: selected,
              key: "right",
              label: t(config ? "videoComparison.video.right" : "videoComparison.selected"),
              offset: rightIn,
            },
          ] as const
        ).map(side => (
          <figure key={side.key}>
            <figcaption
              title={
                config
                  ? t("videoComparison.caption", {
                      side: side.label,
                      name: side.asset.name,
                      offset: side.offset,
                      pts: (displayedPts.current[side.video === left ? 0 : 1] ?? side.offset).toFixed(6),
                    })
                  : side.label
              }
            >
              {config ? side.asset.name : side.label}
            </figcaption>
            <div className={config ? "video-comparison-frame" : undefined}>
              <video
                ref={side.video}
                playsInline
                muted={value.audioSource !== (side.video === left ? "left" : "right")}
                preload="auto"
                src={resolveMediaUrl(`studio-media://asset/${encodeURIComponent(side.asset.id)}`)}
                onLoadedMetadata={loaded}
                onSeeked={() => {
                  const index = side.video === left ? 0 : 1;
                  fresh.current[index] = presentedAt.current[index] >= seekAt.current[index];
                  paint();
                }}
                onEnded={finish}
                onError={failed}
              />
              {config && <canvas ref={side.canvas} aria-label={t(`videoComparison.canvas.${side.key}`)} />}
            </div>
          </figure>
        ))}
      </div>
      <div className="code-media-sync-controls" aria-label={t("videoComparison.controls")}>
        <div className="sync-transport">
          <IconButton
            label={t("videoComparison.previous")}
            disabled={!value.duration || value.frame <= 0}
            onClick={() => {
              pause();
              seek((value.frame - 1) / fps);
            }}
          >
            <SkipBack size={16} />
          </IconButton>
          <IconButton
            label={t(value.playing || value.starting ? "videoComparison.pause" : "videoComparison.play")}
            className="sync-play"
            disabled={!value.duration}
            onClick={() => {
              if (value.playing || value.starting) {
                pause();
                if (config) seek(Math.round((left.current!.currentTime - leftIn) * fps) / fps);
              } else void play().catch(() => {});
            }}
          >
            {value.playing || value.starting ? <Pause size={16} /> : <Play size={16} />}
          </IconButton>
          <IconButton
            label={t("videoComparison.next")}
            disabled={!value.duration || value.frame >= lastComparisonFrame(value.duration, fps)}
            onClick={() => {
              pause();
              seek((value.frame + 1) / fps);
            }}
          >
            <SkipForward size={16} />
          </IconButton>
        </div>
        <input
          type="range"
          aria-label={t("videoComparison.seek")}
          min={0}
          max={config ? lastComparisonFrame(value.duration, fps) / fps : value.duration || 0}
          step={config ? 1 / fps : 0.01}
          value={value.time}
          disabled={!value.duration}
          onChange={event => {
            pause();
            seek(Number(event.target.value));
          }}
        />
        <output aria-label={t("videoComparison.time")}>
          {value.time.toFixed(2)}
          <span className="sync-frame">
            {" "}
            / {value.duration.toFixed(2)} · {value.frame}f
          </span>
        </output>
        <div className="sync-audio" role="radiogroup" aria-label={t("videoComparison.audio")}>
          {(["left", "right", "mute"] as const).map(key => (
            <button
              key={key}
              type="button"
              role="radio"
              aria-checked={value.audioSource === key}
              aria-label={t(`videoComparison.audioLabel.${key}`)}
              className={value.audioSource === key ? "active" : undefined}
              onClick={() => {
                value.audioSource = key;
                applyAudio();
                update();
              }}
            >
              {t(`videoComparison.audio.${key}`)}
            </button>
          ))}
        </div>
      </div>
      {config && !read().synchronized && <p className="code-media-sync-hint">{t("videoComparison.waiting")}</p>}
      {value.error && (
        <p role="alert" className="code-media-error">
          {t(`videoComparison.error.${value.error}`)}
        </p>
      )}
    </div>
  );
});
