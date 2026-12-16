import { promises as fs } from "node:fs";
import path from "node:path";
import type { MediaAsset } from "../../../../packages/shared/ipc/types";
import { validAudioTrim, type TrimRange } from "../../../../packages/shared/media/media-edits";
import { importAsset, runMedia } from "../media/media";

const localAudioInput = ["-protocol_whitelist", "file", "-format_whitelist", "wav,mp3,mov,ogg,matroska,webm"];
const metadata = async (file: string) =>
  JSON.parse(
    await runMedia("ffprobe", [
      "-v",
      "error",
      ...localAudioInput,
      "-show_streams",
      "-show_format",
      "-of",
      "json",
      file,
    ]),
  );
export interface AudioTrimCheck {
  rule: "audio-trim-pcm16-v1";
  status: "passed";
  codec: "pcm_s16le";
  sampleRate: number;
  channels: number;
  samplesPerChannel: number;
  startSample: number;
  endSample: number;
  duration: number;
  coverage: "decoded-trim-output-metadata";
}

/** Decode before trimming to avoid packet-sized seek errors. */
export async function trimAudioAsset(
  asset: MediaAsset,
  range: TrimRange,
  assetRoot: string,
  onProgress?: (progress: number) => void,
  onVerified?: (check: AudioTrimCheck) => void,
): Promise<MediaAsset> {
  if (asset.kind !== "audio") throw new Error("请选择音频素材；视频请先提取音频");
  if (
    !range ||
    typeof range !== "object" ||
    Object.keys(range).some(key => key !== "in" && key !== "out") ||
    !validAudioTrim(range, asset.duration ?? 0)
  )
    throw new Error("INVALID_RANGE: 音频截取至少保留 0.1 秒，且不能超出音频时长");
  const root = await fs.realpath(assetRoot),
    source = await fs.realpath(asset.path),
    relative = path.relative(root, source);
  const before = await fs.stat(source);
  if (
    !relative ||
    path.isAbsolute(relative) ||
    relative === ".." ||
    relative.startsWith(`..${path.sep}`) ||
    !before.isFile() ||
    !before.size ||
    before.size > 4 * 1024 ** 3
  )
    throw new Error("只能截取托管素材目录内不超过 4GB 的本地音频");
  const info = await metadata(source),
    track = info.streams?.find((stream: any) => stream.codec_type === "audio");
  const duration = Number(info.format?.duration),
    sampleRate = Number(track?.sample_rate),
    channels = Number(track?.channels);
  if (
    !validAudioTrim(range, duration) ||
    !Number.isInteger(sampleRate) ||
    sampleRate <= 0 ||
    sampleRate > 384000 ||
    !Number.isInteger(channels) ||
    channels <= 0 ||
    channels > 32
  )
    throw new Error("INVALID_RANGE: 实际音频时长或格式与素材记录不符，请重新导入");
  const start = Math.ceil(range.in * sampleRate - 1e-8),
    end = Math.ceil(range.out * sampleRate - 1e-8),
    count = end - start;
  if (count * channels * 2 > 4 * 1024 ** 3 - 4096) throw new Error("音频片段超过 WAV 的 4GB 限制，请缩短选区");
  const temporary = await fs.mkdtemp(path.join(root, ".audio-trim-"));
  try {
    const output = path.join(temporary, "audio-clip.wav");
    // Restore MP3/AAC decoder history without decoding the entire earlier file.
    const preroll = Math.max(0, start - 2 * sampleRate),
      skip = start - preroll;
    await runMedia(
      "ffmpeg",
      [
        "-v",
        "error",
        "-nostdin",
        ...localAudioInput,
        "-ss",
        String(preroll / sampleRate),
        "-i",
        source,
        "-map",
        "0:a:0",
        "-vn",
        "-sn",
        "-dn",
        "-af",
        `atrim=start_sample=${skip}:end_sample=${skip + count},asetpts=N/SR/TB`,
        "-c:a",
        "pcm_s16le",
        "-map_metadata",
        "-1",
        "-progress",
        "pipe:1",
        "-nostats",
        "-y",
        output,
      ],
      {
        onStdout: bytes => {
          if (bytes.includes("out_time_us=")) onProgress?.(0.5);
        },
      },
    );
    const resultInfo = await metadata(output),
      resultTrack = resultInfo.streams?.find((stream: any) => stream.codec_type === "audio");
    if (
      resultTrack?.codec_name !== "pcm_s16le" ||
      Number(resultTrack.sample_rate) !== sampleRate ||
      Number(resultTrack.channels) !== channels ||
      Number(resultTrack.duration_ts) !== count
    )
      throw new Error("音频解码不完整，未保存片段；请检查选区和原音频");
    const after = await fs.stat(source);
    if (
      (await fs.realpath(asset.path)) !== source ||
      ["dev", "ino", "size", "mtimeMs", "ctimeMs"].some(
        key => before[key as keyof typeof before] !== after[key as keyof typeof after],
      )
    )
      throw new Error("源音频在截取期间发生变化，请重新读取");
    const result = {
      ...(await importAsset(output, root, "edit", asset.id)),
      name: `${path.parse(path.basename(asset.name)).name}-音频-${range.in}-${range.out}.wav`,
    };
    onVerified?.({
      rule: "audio-trim-pcm16-v1",
      status: "passed",
      codec: "pcm_s16le",
      sampleRate,
      channels,
      samplesPerChannel: count,
      startSample: start,
      endSample: end,
      duration: count / sampleRate,
      coverage: "decoded-trim-output-metadata",
    });
    return result;
  } finally {
    await fs.rm(temporary, { recursive: true, force: true });
  }
}
