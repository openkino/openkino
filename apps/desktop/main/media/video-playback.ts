import { promises as fs } from "node:fs";
import path from "node:path";
import type { MediaAsset } from "../../../../packages/shared/ipc/types";
import { runMedia } from "./media";

/** Video codecs Electron's Chromium decodes in <video>; anything else (ProRes, DNxHD, MPEG-2...) has its video track dropped. */
const CHROMIUM_VIDEO_CODECS = new Set(["h264", "hevc", "vp8", "vp9", "av1"]);

/**
 * What the renderer plays for a video asset. The asset file stays the master (exports, editor, Agent tools read
 * asset.path); a master Chromium cannot decode gets one cached H.264 rendition, made on first request and reused
 * while the master's bytes are unchanged. Alpha is not carried: the bundled FFmpeg has no alpha codec Chromium plays.
 */
export class VideoPlaybackRenditions {
  private readonly decisions = new Map<string, Promise<string>>();
  constructor(readonly directory: string) {}

  async file(asset: Pick<MediaAsset, "id" | "path">): Promise<string> {
    const stat = await fs.stat(asset.path);
    const key = `${asset.id}-${stat.size}-${Math.trunc(stat.mtimeMs)}`;
    let decision = this.decisions.get(key);
    if (!decision) {
      decision = this.resolve(asset.path, key);
      this.decisions.set(key, decision);
      decision.catch(() => this.decisions.delete(key));
    }
    return decision;
  }

  private async resolve(master: string, key: string): Promise<string> {
    const probe = JSON.parse(await runMedia("ffprobe", ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name", "-of", "json", master]));
    if (CHROMIUM_VIDEO_CODECS.has(probe.streams[0].codec_name)) return master;
    const rendition = path.join(this.directory, `${key}.mp4`);
    if (await fs.stat(rendition).then(() => true, () => false)) return rendition;
    await fs.mkdir(this.directory, { recursive: true });
    const temporary = path.join(this.directory, `.${key}.${process.pid}.mp4`);
    await runMedia("ffmpeg", ["-v", "error", "-nostdin", "-y", "-i", master, "-map", "0:v:0", "-map", "0:a:0?",
      "-c:v", "h264_videotoolbox", "-b:v", "8M", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", temporary], { timeoutMs: 0 });
    await fs.rename(temporary, rendition);
    return rendition;
  }
}
