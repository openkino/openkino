import { runMedia } from "./media";
import type { LoudnessEdit } from "../../../../packages/shared/media/media-loudness";

/** FFmpeg owns metering/DSP; the caller owns immutable publication and version commit. */
export async function renderLoudness({
  source,
  destination,
  kind,
  edit,
  signal,
}: {
  source: string;
  destination: string;
  kind: "audio" | "video";
  edit: LoudnessEdit;
  signal?: AbortSignal;
}) {
  const target = "loudnorm=I=-14:TP=-1:LRA=11";
  let filter: string;
  if (edit.mode === "normalize") {
    let analysis = "";
    await runMedia(
      "ffmpeg",
      [
        "-hide_banner",
        "-nostdin",
        "-nostats",
        "-i",
        source,
        "-map",
        "0:a:0",
        "-af",
        `${target}:print_format=json`,
        "-f",
        "null",
        "-",
      ],
      {
        signal,
        timeoutMs: 0,
        onStderr: chunk => {
          analysis = (analysis + chunk.toString()).slice(-8000);
        },
      },
    );
    const measured = JSON.parse(analysis.match(/\{\s*"input_i"[^{}]*\}/)![0]) as {
      input_i: string;
      input_tp: string;
      input_lra: string;
      input_thresh: string;
      target_offset: string;
    };
    filter = `${target}:measured_I=${measured.input_i}:measured_TP=${measured.input_tp}:measured_LRA=${measured.input_lra}:measured_thresh=${measured.input_thresh}:offset=${measured.target_offset}:linear=true`;
  } else filter = `volume=${edit.gainDb}dB`;
  await runMedia(
    "ffmpeg",
    [
      "-hide_banner",
      "-nostdin",
      "-nostats",
      "-n",
      "-i",
      source,
      ...(kind === "video" ? ["-map", "0:v:0", "-c:v", "copy"] : ["-vn"]),
      "-map",
      "0:a:0",
      "-af",
      filter,
      "-ar",
      "48000",
      "-c:a",
      "pcm_s24le",
      "-map_metadata",
      "0",
      destination,
    ],
    { signal, timeoutMs: 0 },
  );
  return {
    engine: "ffmpeg",
    mode: edit.mode,
    ...(edit.mode === "normalize"
      ? { targetIntegratedLufs: -14, targetTruePeakDbtp: -1, passes: 2 }
      : { gainDb: edit.gainDb }),
    video: kind === "video" ? "stream_copy" : undefined,
  };
}
