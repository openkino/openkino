import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { executable, runMedia } from './media';

export const RNNOISE_MODEL_SHA256 = '6b8943dc4a9b6b24425873992a44f29c0577503276456af46a8854774faeb294';
export interface LocalDenoiseResult {
  engine: 'rnnoise' | 'afftdn';
  modelSha256?: string;
  warning?: string;
}

async function modelDirectory(): Promise<string | undefined> {
  const candidates = [
    process.resourcesPath && path.join(process.resourcesPath, 'local-audio-denoise'),
    path.resolve(__dirname, '../assets/local-audio-denoise'),
  ].filter((value): value is string => Boolean(value));
  for (const directory of candidates) {
    try {
      const model = await fs.readFile(path.join(directory, 'std.rnnn'));
      if (createHash('sha256').update(model).digest('hex') === RNNOISE_MODEL_SHA256) return directory;
    } catch {
      /* Missing/unverified model uses the explicitly labelled conventional fallback. */
    }
  }
  return undefined;
}

/** Main-process renderer; callers own asset persistence, receipts and unfinished-file cleanup. */
export async function renderLocalDenoise(options: {
  source: string;
  destination: string;
  kind: 'audio' | 'video';
  signal?: AbortSignal;
}): Promise<LocalDenoiseResult> {
  const { source, destination, kind, signal } = options;
  signal?.throwIfAborted();
  if (path.resolve(source) === path.resolve(destination)) throw new Error('降噪输出不能覆盖原文件');
  if (kind !== 'audio' && kind !== 'video') throw new Error('本地降噪只支持音频或视频');
  const binary = await executable('ffmpeg');
  const filters = await runMedia(binary, ['-hide_banner', '-filters'], { signal });
  const directory = /\barnndn\b/.test(filters) ? await modelDirectory() : undefined;
  const engine = directory ? 'rnnoise' : 'afftdn';
  if (!directory && !/\bafftdn\b/.test(filters)) throw new Error('当前媒体运行时没有可用的音频降噪滤镜');
  // Relative model name with cwd avoids FFmpeg filter escaping of user/application paths.
  // At 48 kHz afftdn delays the waveform by 1200 samples. Pad before filtering
  // to flush the tail, then remove the delay while preserving the source PTS.
  const delaySamples = 2 * (48000 / 80);
  const filter = directory
    ? 'aresample=48000,arnndn=m=std.rnnn:mix=1'
    : `aresample=48000,apad=pad_len=${delaySamples},afftdn=nr=12:nf=-50:tn=1,atrim=start_sample=${delaySamples},asetpts=PTS-${delaySamples}/SR/TB`;
  const args = ['-hide_banner', '-nostdin', '-n', '-i', path.resolve(source)];
  if (kind === 'video') args.push('-map', '0:v:0', '-map', '0:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k');
  else args.push('-map', '0:a:0', '-vn', '-c:a', 'pcm_s16le');
  args.push('-af', filter, '-map_metadata', '0', path.resolve(destination));
  await runMedia(binary, args, { signal, timeoutMs: 0, cwd: directory });
  signal?.throwIfAborted();
  if ((await fs.stat(destination)).size === 0) throw new Error('降噪输出为空');
  return directory
    ? { engine, modelSha256: RNNOISE_MODEL_SHA256 }
    : {
        engine,
        warning: 'RNNoise 模型或滤镜不可用，已使用较弱的传统 FFT 降噪（afftdn），不是 AI 人声降噪。',
      };
}
