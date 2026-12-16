import { spawn } from 'node:child_process';
import { promises as fs, constants } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { runMedia } from './media';

async function helperPath() {
  for (const candidate of [
    path.join(__dirname, 'native/openkino-vt-video'),
    process.resourcesPath && path.join(process.resourcesPath, 'native/openkino-vt-video'),
  ].filter((p): p is string => Boolean(p))) {
    try {
      await fs.access(candidate, 1);
      return candidate;
    } catch {
      /* next */
    }
  }
  throw new Error('本地补帧组件未安装，请重新构建桌面应用');
}

async function native(args: string[], signal?: AbortSignal): Promise<Record<string, unknown>> {
  signal?.throwIfAborted();
  const helper = await helperPath();
  return await new Promise((resolve, reject) => {
    const child = spawn(helper, args, { shell: false, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '',
      errors = '',
      aborted = false,
      timedOut = false;
    const timer = setTimeout(
      () => {
        timedOut = true;
        child.kill('SIGKILL');
      },
      args[0] === '--capabilities' ? 5000 : 10 * 60_000,
    );
    const abort = () => {
      aborted = true;
      child.kill('SIGKILL');
    };
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    child.stdout.on('data', chunk => {
      output = (output + chunk).slice(-100000);
    });
    child.stderr.on('data', chunk => {
      errors = (errors + chunk).slice(-8000);
    });
    child.on('error', reject);
    child.on('close', code => {
      signal?.removeEventListener('abort', abort);
      clearTimeout(timer);
      if (aborted) return reject(signal?.reason ?? new Error('本地补帧已取消'));
      if (timedOut) return reject(new Error('本地补帧超时'));
      if (code !== 0) return reject(new Error(errors || output || '本地补帧失败'));
      try {
        resolve(JSON.parse(output));
      } catch {
        reject(new Error('本地补帧返回无效结果'));
      }
    });
  });
}

export async function localVTAvailability(signal?: AbortSignal): Promise<{ supported: boolean; reason?: string }> {
  signal?.throwIfAborted();
  if (process.platform !== 'darwin' || Number(os.release().split('.')[0]) < 25)
    return { supported: false, reason: '本地实验补帧需要 macOS 26 或更新版本及受支持的 Apple 芯片' };
  try {
    const result = await native(['--capabilities'], signal);
    return result.supported === true
      ? { supported: true }
      : { supported: false, reason: '此设备不支持 VideoToolbox ML 补帧' };
  } catch (error) {
    signal?.throwIfAborted();
    return { supported: false, reason: error instanceof Error ? error.message : String(error) };
  }
}
export function validateVTOutput(
  info: {
    streams?: Array<{
      codec_type?: string;
      width?: number;
      height?: number;
      avg_frame_rate?: string;
      nb_frames?: string;
    }>;
    format?: { duration?: string };
  },
  expected: { width: number; height: number; fps: number; duration: number; frames: number; hasAudio: boolean },
) {
  const video = info.streams?.find(stream => stream.codec_type === 'video');
  const [n, d] = String(video?.avg_frame_rate).split('/').map(Number);
  if (
    video?.width !== expected.width ||
    video?.height !== expected.height ||
    !Number.isFinite(n / d) ||
    Math.abs(n / d - expected.fps) > 0.001 ||
    Number(video?.nb_frames) !== expected.frames ||
    !Number.isFinite(Number(info.format?.duration)) ||
    Math.abs(Number(info.format?.duration) - expected.duration) > Math.max(0.1, 2 / expected.fps) ||
    (expected.hasAudio && !info.streams?.some(stream => stream.codec_type === 'audio'))
  )
    throw new Error('补帧输出的尺寸、帧率、时长、帧数或音频校验失败');
}
export function localVTIntermediateBytes(width: number, height: number, fps: number, duration: number) {
  const bytes = Math.ceil(duration * fps + 2) * width * height * 1.5 * 3;
  if (!Number.isFinite(bytes) || bytes <= 0 || bytes > 2_000_000_000)
    throw new Error('实验补帧临时文件预计超过 2GB，请先截取较短片段');
  return bytes;
}
/** Experimental fixed 2× ML interpolation; no frame duplication fallback. */
export async function renderLocalVTVideo(options: {
  source: string;
  destination: string;
  operation: 'interpolate_video_local';
  signal?: AbortSignal;
}) {
  const { signal } = options;
  signal?.throwIfAborted();
  if (options.operation !== 'interpolate_video_local') throw new Error('本地超分尚未验收，当前仅支持实验补帧');
  const available = await localVTAvailability(signal);
  if (!available.supported) throw new Error(available.reason);
  const source = path.resolve(options.source),
    destination = path.resolve(options.destination);
  if (source === destination) throw new Error('补帧输出不能覆盖原文件');
  const info = JSON.parse(
    await runMedia('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', source], { signal }),
  );
  const video = info.streams?.find((stream: { codec_type?: string }) => stream.codec_type === 'video'),
    width = Number(video?.width),
    height = Number(video?.height);
  const [num, den] = String(video?.avg_frame_rate).split('/').map(Number),
    fps = num / den,
    duration = Number(info.format?.duration);
  if (
    !Number.isSafeInteger(num) ||
    !Number.isSafeInteger(den) ||
    num < 1 ||
    num > 1_000_000 ||
    den < 1 ||
    den > 1_000_000
  )
    throw new Error('实验补帧不支持此视频的帧率时间基准');
  if (
    ![width, height, fps, duration].every(Number.isFinite) ||
    width < 2 ||
    height < 2 ||
    width % 2 ||
    height % 2 ||
    width > 1920 ||
    height > 1080 ||
    fps <= 0 ||
    fps > 60 ||
    duration <= 0 ||
    duration > 300
  )
    throw new Error('实验补帧支持偶数尺寸、最高 1920×1080、60fps、5 分钟的视频');
  if (video.side_data_list?.some((side: { rotation?: number }) => Number(side.rotation ?? 0) !== 0))
    throw new Error('实验补帧暂不支持带旋转标记的视频，请先旋转并导出副本');
  const intermediateBytes = localVTIntermediateBytes(width, height, fps, duration);
  const disk = await fs.statfs(os.tmpdir());
  if (disk.bavail * disk.bsize < intermediateBytes + 1_000_000_000) throw new Error('实验补帧临时磁盘空间不足');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'openkino-vt-'));
  try {
    const input = path.join(directory, 'input.nv12'),
      output = path.join(directory, 'output.nv12'),
      rendered = path.join(directory, 'validated.mp4');
    await runMedia(
      'ffmpeg',
      [
        '-hide_banner',
        '-nostdin',
        '-n',
        '-noautorotate',
        '-i',
        source,
        '-map',
        '0:v:0',
        '-an',
        '-vf',
        `fps=${num}/${den}`,
        '-pix_fmt',
        'nv12',
        '-f',
        'rawvideo',
        input,
      ],
      { signal, timeoutMs: 0 },
    );
    const analysis = await native([input, output, String(width), String(height), String(num), String(den)], signal);
    await runMedia(
      'ffmpeg',
      [
        '-hide_banner',
        '-nostdin',
        '-n',
        '-f',
        'rawvideo',
        '-pixel_format',
        'nv12',
        '-video_size',
        `${width}x${height}`,
        '-framerate',
        `${num * 2}/${den}`,
        '-i',
        output,
        '-i',
        source,
        '-map',
        '0:v:0',
        '-map',
        '1:a:0?',
        '-c:v',
        'h264_videotoolbox',
        '-allow_sw',
        '1',
        '-q:v',
        '70',
        '-bf',
        '0',
        '-c:a',
        'copy',
        '-map_metadata',
        '1',
        '-movflags',
        '+faststart',
        rendered,
      ],
      { signal, timeoutMs: 0 },
    );
    const outputInfo = JSON.parse(
      await runMedia('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', rendered], { signal }),
    );
    validateVTOutput(outputInfo, {
      width,
      height,
      fps: fps * 2,
      duration,
      frames: Number(analysis.outputFrames),
      hasAudio: info.streams.some((stream: { codec_type?: string }) => stream.codec_type === 'audio'),
    });
    signal?.throwIfAborted();
    await fs.copyFile(rendered, destination, constants.COPYFILE_EXCL);
    return {
      width,
      height,
      durationMs: duration * 1000,
      fps: fps * 2,
      frameCount: Number(analysis.outputFrames),
      engine: 'apple-vt-frame-rate-conversion',
      experimental: true,
      analysis,
    };
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}
