import { useState } from "react";
import type { RefObject } from "react";
import type { Project } from "../../../../packages/shared/ipc/types";
import {
  validateComparisonAssets,
  videoComparisonConfigSchema,
  type VideoComparisonConfig,
} from "../../../../packages/shared/media/video-comparison";
import { Modal } from "../canvas/ui";
import { useDesktopMessage } from "../shared-ui/desktop-language";
import { Select } from "../shared-ui/Select";
import { SynchronizedVideoComparison, type VideoComparisonHandle } from "../canvas/SynchronizedVideoComparison";
import "./video-comparison.css";

export type OpenVideoComparison = { comparisonId: string; config: VideoComparisonConfig };
export function VideoComparisonDialog({
  project,
  comparison,
  handle,
  onOpen,
  onClose,
}: {
  project: Project;
  comparison?: OpenVideoComparison;
  handle: RefObject<VideoComparisonHandle | null>;
  onOpen: (comparison: OpenVideoComparison) => void;
  onClose: () => void;
}) {
  const t = useDesktopMessage();
  const videos = Object.values(project.assets).filter(asset => asset.kind === "video");
  const [left, setLeft] = useState(videos[0]?.id ?? ""),
    [right, setRight] = useState(videos[1]?.id ?? videos[0]?.id ?? "");
  const [leftIn, setLeftIn] = useState(0),
    [rightIn, setRightIn] = useState(0);
  const [duration, setDuration] = useState(35),
    [fps, setFps] = useState(30);
  const [audio, setAudio] = useState<VideoComparisonConfig["audioSource"]>("right"),
    [error, setError] = useState("");
  const available =
    !comparison ||
    (project.assets[comparison.config.left.assetId]?.kind === "video" &&
      project.assets[comparison.config.right.assetId]?.kind === "video");
  const start = () => {
    try {
      const config = videoComparisonConfigSchema.parse({
        left: { assetId: left, in: leftIn },
        right: { assetId: right, in: rightIn },
        duration,
        fps,
        audioSource: audio,
      });
      validateComparisonAssets(config, project.assets);
      onOpen({ comparisonId: crypto.randomUUID(), config });
      setError("");
    } catch (failure) {
      setError(
        failure instanceof Error && failure.name !== "ZodError" ? failure.message : t("videoComparison.invalid"),
      );
    }
  };
  return (
    <Modal title={t("videoComparison.title")} wide onClose={onClose}>
      {!available ? (
        <p role="alert" className="code-media-error video-comparison-error">
          {t("videoComparison.missing")}
        </p>
      ) : comparison ? (
        <SynchronizedVideoComparison
          key={comparison.comparisonId}
          ref={handle}
          comparisonId={comparison.comparisonId}
          config={comparison.config}
          current={project.assets[comparison.config.left.assetId]}
          selected={project.assets[comparison.config.right.assetId]}
        />
      ) : (
        <form
          className="video-comparison-setup"
          onSubmit={event => {
            event.preventDefault();
            start();
          }}
        >
          <div className="setup-sides">
            {(["left", "right"] as const).map(side => (
              <fieldset key={side}>
                <legend>{t(`videoComparison.side.${side}`)}</legend>
                <label>
                  {t("videoComparison.video")}
                  <Select
                    aria-label={t("videoComparison.sideVideo", { side: t(`videoComparison.side.${side}`) })}
                    value={side === "left" ? left : right}
                    onChange={next => (side === "left" ? setLeft : setRight)(next)}
                    options={videos.map(asset => ({ value: asset.id, label: `${asset.name} · ${asset.id}` }))}
                  />
                </label>
                <label title={t("videoComparison.startHelp")}>
                  {t("videoComparison.start")}
                  <input
                    aria-label={t("videoComparison.sideStart", { side: t(`videoComparison.side.${side}`) })}
                    type="number"
                    min={0}
                    step="any"
                    value={side === "left" ? leftIn : rightIn}
                    onChange={event => (side === "left" ? setLeftIn : setRightIn)(event.target.valueAsNumber)}
                    required
                  />
                </label>
              </fieldset>
            ))}
          </div>
          <div className="setup-options">
            <label>
              {t("videoComparison.duration")}
              <input
                type="number"
                min={0}
                step="any"
                value={duration}
                onChange={event => setDuration(event.target.valueAsNumber)}
                required
              />
            </label>
            <label>
              {t("videoComparison.fps")}
              <input
                type="number"
                min={0}
                step="any"
                value={fps}
                onChange={event => setFps(event.target.valueAsNumber)}
                required
              />
            </label>
            <label>
              {t("videoComparison.audio")}
              <Select
                value={audio}
                onChange={next => setAudio(next as typeof audio)}
                options={[
                  { value: "left", label: t("videoComparison.side.left") },
                  { value: "right", label: t("videoComparison.side.right") },
                  { value: "mute", label: t("videoComparison.audio.mute") },
                ]}
              />
            </label>
          </div>
          <button type="submit" className="primary setup-submit" disabled={!videos.length}>
            {t("videoComparison.open")}
          </button>
          {!videos.length && <p className="setup-hint">{t("videoComparison.import")}</p>}
        </form>
      )}
      {error && (
        <p role="alert" className="code-media-error video-comparison-error">
          {error}
        </p>
      )}
    </Modal>
  );
}
