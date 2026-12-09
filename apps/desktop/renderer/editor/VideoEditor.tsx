import { useDesktopMessage } from "../shared-ui/desktop-language";
import type { DesktopMessage } from "../../../../packages/shared/i18n/desktop-i18n";
import { resolveMediaUrl } from "../../../../packages/shared/media/media-url";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import {
  ImagePlus,
  LoaderCircle,
  Pause,
  Play,
  Scissors,
  ScanLine,
  Volume2,
  VolumeX,
} from "lucide-react";
import {
  derivedMediaCommand,
  moveTrimBoundary,
  MIN_VIDEO_CLIP_SECONDS,
  validTrim,
  type TrimRange,
} from "../../../../packages/shared/media/media-edits";
import type { CanvasNode, Project } from "../../../../packages/shared/ipc/types";
import type { ShotAnalysis } from "../../../../packages/shared/media/video-shots";
import type { Dispatch } from "../App";
import { registerProjectDraft } from "../canvas/draft-registry";
import { IconButton, Modal, seconds, uid } from "../canvas/ui";
import { captureDisplayedFrame } from "./video-frame";
import "./video-editor.css";

/** Decode preview thumbnails locally; these are not saved as project assets. */
function useFilmstrip(url: string, duration: number) {
  const [frames, setFrames] = useState<string[]>([]);
  useEffect(() => {
    if (!Number.isFinite(duration) || duration <= 0) return;
    let disposed = false;
    const video = document.createElement("video");
    video.crossOrigin = "anonymous";
    video.muted = true;
    video.preload = "auto";
    const canvas = document.createElement("canvas");
    canvas.width = 128;
    canvas.height = 72;
    const ctx = canvas.getContext("2d");
    const seek = (index: number) => {
      if (!disposed)
        video.currentTime = Math.min(
          duration - 0.05,
          Math.max(0.001, (duration * (index + 0.5)) / 10),
        );
    };
    const pictures: string[] = [];
    video.onloadeddata = () => seek(0);
    video.onseeked = () => {
      if (disposed || !ctx || pictures.length >= 10) return;
      try {
        const scale = Math.max(128 / video.videoWidth, 72 / video.videoHeight);
        const w = video.videoWidth * scale,
          h = video.videoHeight * scale;
        ctx.drawImage(video, (128 - w) / 2, (72 - h) / 2, w, h);
        pictures.push(canvas.toDataURL("image/jpeg", 0.65));
        setFrames([...pictures]);
        if (pictures.length < 10) seek(pictures.length);
        else release();
      } catch {
        release();
      }
    };
    const release = () => {
      disposed = true;
      video.onloadeddata = null;
      video.onseeked = null;
      video.onerror = null;
      video.pause();
      video.removeAttribute("src");
      video.load();
    };
    video.onerror = release;
    const timer = setTimeout(release, 20000);
    video.src = resolveMediaUrl(url);
    return () => {
      clearTimeout(timer);
      release();
    };
  }, [url, duration]);
  return frames;
}

export function VideoEditor({
  project,
  node,
  onClose,
  dispatch,
  notify,
}: {
  project: Project;
  node: CanvasNode;
  onClose: () => void;
  dispatch: Dispatch;
  notify: (message: DesktopMessage) => void;
}) {
  const t = useDesktopMessage();
  const [source] = useState(() => ({
    projectId: project.id,
    nodeId: node.id,
    assetId: node.assetId!,
    asset: project.assets[node.assetId!],
  }));
  const asset = source.asset;
  const duration =
    Number.isFinite(asset?.duration) && asset.duration! > 0
      ? asset.duration!
      : 0;
  const percentage = (time: number) => (time / (duration || 1)) * 100;
  const [range, setRange] = useState<TrimRange>({ in: 0, out: duration });
  const [current, setCurrent] = useState(0),
    [playing, setPlaying] = useState(false),
    [muted, setMuted] = useState(false);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [shots, setShots] = useState<ShotAnalysis>();
  const [showShots, setShowShots] = useState(false);
  const [threshold, setThreshold] = useState(0.3);
  const pending = useRef(false);
  const alive = useRef(true);
  const latestRange = useRef(range);
  latestRange.current = range;
  const videoRef = useRef<HTMLVideoElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLElement>(null);
  const frames = useFilmstrip(asset?.url ?? "", duration);
  const drag = useRef<{ id: number; boundary: "in" | "out" } | null>(null);
  useEffect(() => {
    alive.current = true;
    const previous = document.activeElement;
    const video = videoRef.current;
    if (video && asset) video.src = resolveMediaUrl(asset.url);
    dialogRef.current?.focus();
    return () => {
      alive.current = false;
      if (video) {
        video.pause();
        video.removeAttribute("src");
        video.load();
      }
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus();
    };
  }, []);
  const seek = (time: number) => {
    const value = Math.max(0, Math.min(duration, time));
    if (!Number.isFinite(value)) return;
    if (videoRef.current) videoRef.current.currentTime = value;
    setCurrent(value);
  };
  const play = async () => {
    const video = videoRef.current;
    if (!video || pending.current) return;
    if (!video.paused) {
      video.pause();
      return;
    }
    if (video.currentTime < range.in || video.currentTime >= range.out - 0.03)
      seek(range.in);
    try {
      await video.play();
    } catch {
      setError(t("mediaTrim.videoPlayback"));
    }
  };
  const updateBoundary = (boundary: "in" | "out", time: number) => {
    if (pending.current) return;
    setRange((old) => moveTrimBoundary(old, boundary, time, duration));
  };
  const dragMove = (e: PointerEvent<HTMLElement>) => {
    if (
      !drag.current ||
      drag.current.id !== e.pointerId ||
      !trackRef.current ||
      pending.current
    )
      return;
    const rect = trackRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    updateBoundary(
      drag.current.boundary,
      ((e.clientX - rect.left) / rect.width) * duration,
    );
  };
  const finish = async (mode: "trim" | "frame") => {
    if (
      pending.current ||
      !asset ||
      (mode === "trim" && !validTrim(range, duration))
    )
      return;
    pending.current = true;
    const releaseOperation = registerProjectDraft(
      source.projectId,
      "video-editor-apply:" + uid(),
      async () => false,
    );
    setBusy(true);
    setError("");
    videoRef.current?.pause();
    try {
      const result =
        mode === "trim"
          ? await window.studio.trimVideo({
              assetId: source.assetId,
              projectId: source.projectId,
              ...range,
            })
          : await window.studio.captureVisibleFrame({
              assetId: source.assetId,
              projectId: source.projectId,
              ...(await captureDisplayedFrame(videoRef.current)),
            });
      const fresh = await window.studio.loadProject();
      if (!alive.current) {
        notify({ id: "mediaTrim.resultUnattached" });
        return;
      }
      const command = derivedMediaCommand(
        fresh,
        source,
        result,
        mode === "trim" ? t("mediaTrim.trimSuffix") : t("mediaTrim.frameName", { time: seconds(current) }),
      );
      const saved = await dispatch(command, {
        projectId: fresh.id,
        revision: fresh.revision,
      });
      if (!alive.current) return;
      if (!saved)
        throw new Error(t("mediaTrim.videoSourceChanged"));
      notify({ id: mode === "trim" ? "mediaTrim.videoSaved" : "mediaTrim.frameSaved" });
      if (mode === "trim") onClose();
    } catch (e) {
      if (alive.current) setError(String(e).replace(/^Error: /, ""));
    } finally {
      releaseOperation();
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  };
  const smartClip = async (render: boolean) => {
    if (pending.current || !asset || (render && !shots?.segments.length))
      return;
    pending.current = true;
    const releaseOperation = render
      ? registerProjectDraft(
          source.projectId,
          "video-editor-render:" + uid(),
          async () => false,
        )
      : () => {};
    setBusy(true);
    setShowShots(true);
    setError("");
    videoRef.current?.pause();
    const binding = {
      projectId: source.projectId,
      nodeId: source.nodeId,
      assetId: source.assetId,
    };
    try {
      if (!render) {
        setShots(undefined);
        const result = await window.studio.analyzeVideoShots({
          ...binding,
          threshold,
        });
        if (alive.current) setShots(result);
      } else {
        const result = await window.studio.renderVideoShots({
          ...binding,
          segments: shots!.segments,
        });
        if (!alive.current) return;
        notify(
          result.nodeIds.length
            ? { id: "mediaTrim.shotsSaved", values: { count: result.nodeIds.length } }
            : { id: "mediaTrim.shotsSourceChanged" },
        );
        onClose();
      }
    } catch (error) {
      if (alive.current) setError(String(error).replace(/^Error: /, ""));
    } finally {
      releaseOperation();
      pending.current = false;
      if (alive.current) setBusy(false);
    }
  };
  if (!asset || asset.kind !== "video") return null;
  return (
    <Modal title={t("mediaTrim.videoTitle")} wide onClose={() => { if (!busy) onClose(); }}>
    <section
      className="video-editor"
      ref={dialogRef}
      tabIndex={-1}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Tab") {
          const focusable = [
            ...e.currentTarget.querySelectorAll<HTMLElement>(
              'button:not(:disabled),input:not(:disabled),select:not(:disabled),[tabindex="0"]',
            ),
          ].filter((item) => item.getClientRects().length > 0);
          const first = focusable[0],
            last = focusable.at(-1);
          if (!first) {
            e.preventDefault();
            return;
          }
          if (
            e.shiftKey &&
            (document.activeElement === first ||
              document.activeElement === e.currentTarget)
          ) {
            e.preventDefault();
            last?.focus();
          } else if (
            !e.shiftKey &&
            (document.activeElement === last ||
              document.activeElement === e.currentTarget)
          ) {
            e.preventDefault();
            first.focus();
          }
          return;
        }
        if (e.key === "Escape" && !busy) {
          e.preventDefault();
          onClose();
        }
        if ((e.target as HTMLElement).closest("input,button,select")) return;
        if (e.code === "Space") {
          e.preventDefault();
          void play();
        }
        if (e.key.toLowerCase() === "i") updateBoundary("in", current);
        if (e.key.toLowerCase() === "o") updateBoundary("out", current);
      }}
    >
      <p className="video-editor-source" title={node.title}>{node.title}</p>
      <div className="video-editor-stage">
        <video
          crossOrigin="anonymous"
          ref={videoRef}
          src={resolveMediaUrl(asset.url)}
          muted={muted}
          playsInline
          preload="auto"
          onError={() => setError(t("mediaTrim.videoLoad"))}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
          onClick={() => void play()}
          onTimeUpdate={(e) => {
            const video = e.currentTarget;
            setCurrent(video.currentTime);
            if (!video.paused && video.currentTime >= latestRange.current.out) {
              video.pause();
              seek(latestRange.current.out);
            }
          }}
        />
      </div>
      <div className="video-editor-panel">
        <div className="video-editor-controls">
          <IconButton
            label={playing ? t("desktop.media.preview.pause") : t("mediaTrim.previewRange")}
            disabled={busy}
            onClick={() => void play()}
          >
            {playing ? <Pause size={16} /> : <Play size={16} />}
          </IconButton>
          <span>
            {seconds(current)} <em>/ {seconds(duration)}</em>
          </span>
          <input
            aria-label={t("mediaTrim.playhead")}
            type="range"
            min={0}
            max={duration || 1}
            step="0.01"
            value={current}
            disabled={busy}
            onChange={(e) => seek(+e.target.value)}
          />
          <IconButton
            label={muted ? t("mediaTrim.unmute") : t("mediaTrim.mute")}
            onClick={() => setMuted(!muted)}
          >
            {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </IconButton>
          <button
            className="secondary"
            disabled={busy}
            onClick={() => void finish("frame")}
          >
            <ImagePlus size={14} /> {t("mediaTrim.extract")}
          </button>
          <button
            className="secondary"
            disabled={busy || duration < 2}
            onClick={() => void smartClip(false)}
          >
            <ScanLine size={14} /> {t("mediaTrim.splitShots")}
          </button>
        </div>
        <div className="video-trim-ruler">
          {Array.from({ length: 6 }, (_, i) => (
            <span key={i}>{seconds((duration * i) / 5)}</span>
          ))}
        </div>
        <div className="video-trim-track" ref={trackRef}>
          <div className="video-filmstrip">
            {frames.map((frame, i) => (
              <img key={i} src={frame} alt="" />
            ))}
          </div>
          <div
            className="video-trim-shade"
            style={{ left: 0, width: `${percentage(range.in)}%` }}
          />
          <div
            className="video-trim-shade"
            style={{ left: `${percentage(range.out)}%`, right: 0 }}
          />
          <div
            className="video-trim-selection"
            style={{
              left: `${percentage(range.in)}%`,
              width: `${percentage(range.out - range.in)}%`,
            }}
          />
          {(["in", "out"] as const).map((boundary) => (
            <button
              key={boundary}
              className="video-trim-handle"
              role="slider"
              aria-label={boundary === "in" ? t("mediaTrim.inHandle") : t("mediaTrim.outHandle")}
              aria-valuemin={boundary === "in" ? 0 : range.in + MIN_VIDEO_CLIP_SECONDS}
              aria-valuemax={boundary === "in" ? range.out - MIN_VIDEO_CLIP_SECONDS : duration}
              aria-valuenow={range[boundary]}
              aria-valuetext={seconds(range[boundary])}
              disabled={busy || duration < MIN_VIDEO_CLIP_SECONDS}
              style={{ left: `calc(${percentage(range[boundary])}% - 6px)` }}
              onPointerDown={(e) => {
                if (e.button !== 0 || !e.isPrimary || busy || drag.current)
                  return;
                e.preventDefault();
                e.currentTarget.focus();
                e.currentTarget.setPointerCapture(e.pointerId);
                videoRef.current?.pause();
                drag.current = { id: e.pointerId, boundary };
              }}
              onPointerMove={dragMove}
              onPointerUp={(e) => {
                if (drag.current?.id !== e.pointerId) return;
                dragMove(e);
                drag.current = null;
              }}
              onPointerCancel={(e) => {
                if (drag.current?.id === e.pointerId) drag.current = null;
              }}
              onLostPointerCapture={(e) => {
                if (drag.current?.id === e.pointerId) drag.current = null;
              }}
              onKeyDown={(e) => {
                if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key))
                  return;
                e.preventDefault();
                const time =
                  e.key === "Home"
                    ? 0
                    : e.key === "End"
                      ? duration
                      : range[boundary] +
                        (e.key === "ArrowLeft" ? -1 : 1) *
                          (e.shiftKey ? 1 : 0.1);
                updateBoundary(boundary, time);
              }}
            >
              <i />
            </button>
          ))}
          <div
            className="video-trim-playhead"
            style={{ left: `${percentage(current)}%` }}
          />
        </div>
        <div className="video-editor-footer">
          <label>
            {t("mediaTrim.in")}
            <input
              type="number"
              min={0}
              max={range.out - MIN_VIDEO_CLIP_SECONDS}
              step="0.01"
              value={+range.in.toFixed(3)}
              disabled={busy}
              onChange={(e) => updateBoundary("in", e.target.valueAsNumber)}
            />
          </label>
          <label>
            {t("mediaTrim.out")}
            <input
              type="number"
              min={range.in + MIN_VIDEO_CLIP_SECONDS}
              max={duration}
              step="0.01"
              value={+range.out.toFixed(3)}
              disabled={busy}
              onChange={(e) => updateBoundary("out", e.target.valueAsNumber)}
            />
          </label>
          <span className="video-editor-selected" title={t("mediaTrim.trimTip")}>
            {t("mediaTrim.selected", { duration: seconds(range.out - range.in) })}
          </span>
          <button
            className="primary"
            disabled={busy || !validTrim(range, duration)}
            onClick={() => void finish("trim")}
          >
            {busy ? (
              <LoaderCircle className="spin" size={15} />
            ) : (
              <Scissors size={15} />
            )}
            {busy ? t("mediaTrim.working") : t("mediaTrim.saveVideo")}
          </button>
        </div>
        {showShots && (
          <div className="video-shots-panel">
            <div className="video-shots-heading">
              <strong title={t("mediaTrim.shotsHelp")}>{t("mediaTrim.splitShots")}</strong>
              <span className="video-shots-spacer" />
              <label>
                {t("mediaTrim.threshold")}
                <input
                  type="number"
                  min="0.05"
                  max="1"
                  step="0.05"
                  value={threshold}
                  disabled={busy}
                  onChange={(event) => {
                    const value = event.target.valueAsNumber;
                    if (Number.isFinite(value) && value >= 0.05 && value <= 1) {
                      setThreshold(value);
                      setShots(undefined);
                    }
                  }}
                />
              </label>
              <button
                className="secondary"
                disabled={busy}
                onClick={() => void smartClip(false)}
              >
                {t("mediaTrim.reanalyze")}
              </button>
            </div>
            {busy && (
              <p role="status">
                <LoaderCircle className="spin" size={13} />{" "}
                {t("mediaTrim.localWorking")}
              </p>
            )}
            {!busy && shots && !shots.cuts.length && (
              <p role="status">
                {t("mediaTrim.noCuts")}
              </p>
            )}
            {shots && shots.segments.length > 0 && (
              <>
                <div className="video-shots-list" aria-label={t("mediaTrim.listShots")}>
                  {shots.segments.map((segment, index) => (
                    <button
                      className={
                        range.in === segment.in && range.out === segment.out
                          ? "selected"
                          : ""
                      }
                      disabled={busy}
                      key={segment.in}
                      onClick={() => {
                        videoRef.current?.pause();
                        setRange(segment);
                        seek(segment.in);
                      }}
                    >
                      <strong>{t("mediaTrim.shot", { number: index + 1 })}</strong>
                      <span>
                        {seconds(segment.in)} – {seconds(segment.out)}
                      </span>
                    </button>
                  ))}
                </div>
                <div className="video-shots-heading">
                  <span className="video-shots-spacer" />
                  <button
                    className="primary"
                    disabled={busy}
                    onClick={() => void smartClip(true)}
                  >
                    {t("mediaTrim.confirmSplit", { count: shots.segments.length })}
                  </button>
                </div>
              </>
            )}
          </div>
        )}
        {duration < MIN_VIDEO_CLIP_SECONDS && (
          <p className="error-text">{t("mediaTrim.tooShort")}</p>
        )}
        {error && (
          <p role="alert" className="error-text">
            {error}
          </p>
        )}
      </div>
    </section>
    </Modal>
  );
}
