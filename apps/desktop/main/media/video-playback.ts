import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { MediaAsset } from '../../../../packages/shared/ipc/types';
import { h264EncoderArgs, runMedia } from './media';

/** Video codecs Electron's Chromium decodes in <video>; anything else (ProRes, DNxHD, MPEG-2, HEVC on Windows...) has its video track dropped. */
const CHROMIUM_UNIVERSAL_CODECS = new Set(['vp8', 'vp9', 'av1']);
const CHROMIUM_8BIT_PIX_FMTS = new Set(['yuv420p', 'yuvj420p']);

export function isChromiumPlayableStream(
  stream: { codec_name?: string; pix_fmt?: string } | undefined,
  platform: NodeJS.Platform = process.platform,
): boolean {
  const codec = stream?.codec_name;
  if (!codec) return false;
  if (CHROMIUM_UNIVERSAL_CODECS.has(codec)) return true;
  if (codec === 'h264') return !stream.pix_fmt || CHROMIUM_8BIT_PIX_FMTS.has(stream.pix_fmt);
  // macOS Electron decodes HEVC through VideoToolbox; Windows Chromium lacks a software HEVC decoder and drops the video track (videoWidth=0).
  if (codec === 'hevc') return platform === 'darwin';
  return false;
}

/**
 * What the renderer plays for a video asset. The asset file stays the master (exports, editor, Agent tools read
 * asset.path); a master Chromium cannot decode gets one cached H.264 rendition, made on first request and reused
 * while the master's bytes are unchanged. Alpha is not carried: the bundled FFmpeg has no alpha codec Chromium plays.
 */
export class VideoPlaybackRenditions {
  private readonly decisions = new Map<string, Promise<string>>();

  constructor(
    readonly directory: string,
    private readonly platform: NodeJS.Platform = process.platform,
  ) {}

  async file(asset: Pick<MediaAsset, 'id' | 'path'>): Promise<string> {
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
    const probe = JSON.parse(
      await runMedia('ffprobe', [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_entries',
        'stream=codec_name,pix_fmt',
        '-of',
        'json',
        master,
      ]),
    );
    if (isChromiumPlayableStream(probe.streams?.[0], this.platform)) return master;
    const rendition = path.join(this.directory, `${key}.mp4`);
    if (
      await fs.stat(rendition).then(
        () => true,
        () => false,
      )
    )
      return rendition;
    await fs.mkdir(this.directory, { recursive: true });
    const temporary = path.join(this.directory, `.${key}.${process.pid}.mp4`);
    const encoding = await h264EncoderArgs({ crf: 20, preset: 'fast', pixFmt: 'yuv420p' });
    await runMedia(
      'ffmpeg',
      [
        '-v',
        'error',
        '-nostdin',
        '-y',
        '-i',
        master,
        '-map',
        '0:v:0',
        '-map',
        '0:a:0?',
        '-vf',
        'pad=ceil(iw/2)*2:ceil(ih/2)*2',
        ...encoding,
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-movflags',
        '+faststart',
        temporary,
      ],
      { timeoutMs: 0 },
    );
    await fs.rename(temporary, rendition);
    return rendition;
  }
}
