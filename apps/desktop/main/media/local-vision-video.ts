import { spawn } from 'node:child_process';
import { constants } from 'node:fs';
import { copyFile, mkdir, mkdtemp, open, rm, stat, statfs, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { h264EncoderArgs, runMedia } from './media';

export interface LocalVisionVideoInput {
  source: string;
  destination: string;
  operation: 'reframe_video' | 'person_cutout_video';
  aspectRatio?: '9:16' | '1:1' | '4:5';
  background?: 'transparent' | 'green';
  signal?: AbortSignal;
  helper?: string;
}
export interface LocalVisionVideoResult {
  width: number;
  height: number;
  durationMs: number;
  frameCount: number;
  hasAudio: boolean;
  mimeType: 'video/mp4' | 'video/quicktime';
  analysis: { detectedFrames: number; totalFrames: number; curveSamples?: number; method: string };
}
const faceSchema = z.tuple([z.number().min(0).max(1), z.number().min(0).max(1), z.number().min(0).max(1)]);
const sampleSchema = z.object({ seconds: z.number().min(0).max(301), faces: z.array(faceSchema).max(100) });
const nativeSchema = z.object({
  width: z.number().int().positive().max(3840),
  height: z.number().int().positive().max(3840),
  durationMs: z.number().positive().max(300001),
  fps: z.number().positive().max(60),
  frameCount: z.number().int().positive().max(18000),
  detectedFrames: z.number().int().nonnegative(),
  totalFrames: z.number().int().nonnegative(),
  samples: z.array(sampleSchema).max(3001),
});
type Sample = z.infer<typeof sampleSchema>;

/** Continuous camera centre: nearest face retains identity; missing faces hold.
 * Exponential smoothing and a 20%-of-source-per-second speed limit prevent jumps. */
export function buildReframeCurve(samples: Sample[], width: number, height: number, ratio: '9:16' | '1:1' | '4:5') {
  const [rw, rh] = ratio.split(':').map(Number),
    aspect = rw / rh;
  const cropWidth = Math.max(2, Math.floor(Math.min(width, height * aspect) / 2) * 2);
  const cropHeight = Math.max(2, Math.floor(Math.min(height, width / aspect) / 2) * 2);
  let cx = width / 2,
    cy = height / 2,
    targetX = cx,
    targetY = cy,
    last = 0;
  const points = samples.map((s, i) => {
    const dt = Math.max(0, s.seconds - last);
    last = s.seconds;
    if (s.faces.length) {
      const selected = [...s.faces].sort((a, b) =>
        i === 0
          ? b[2] - a[2]
          : Math.hypot(a[0] * width - targetX, a[1] * height - targetY) -
            Math.hypot(b[0] * width - targetX, b[1] * height - targetY),
      )[0];
      targetX = selected[0] * width;
      // Place eyes/face above centre while retaining headroom.
      targetY = selected[1] * height + cropHeight * 0.12;
      if (i === 0) {
        cx = targetX;
        cy = targetY;
      }
    }
    const follow = (current: number, target: number, dimension: number) =>
      current +
      Math.max(-dimension * 0.2 * dt, Math.min(dimension * 0.2 * dt, (target - current) * (1 - Math.exp(-dt / 0.35))));
    cx = follow(cx, targetX, width);
    cy = follow(cy, targetY, height);
    cx = Math.max(cropWidth / 2, Math.min(width - cropWidth / 2, cx));
    cy = Math.max(cropHeight / 2, Math.min(height - cropHeight / 2, cy));
    return { seconds: s.seconds, x: cx - cropWidth / 2, y: cy - cropHeight / 2 };
  });
  if (!points.length) points.push({ seconds: 0, x: (width - cropWidth) / 2, y: (height - cropHeight) / 2 });
  return { cropWidth, cropHeight, points };
}

async function runNative(helper: string, source: string, request: unknown, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const handle = await open(source, 'r');
  try {
    return await new Promise<unknown>((resolve, reject) => {
      const child = spawn(helper, [], { stdio: ['pipe', 'pipe', 'pipe', handle.fd], shell: false });
      let output = '',
        errors = '',
        failure: Error | undefined;
      const stop = (error: Error) => {
        failure ??= error;
        child.kill('SIGKILL');
      };
      const abort = () => stop(signal?.reason instanceof Error ? signal.reason : new Error('本地视频处理已取消'));
      const timer = setTimeout(() => stop(new Error('本地视频处理超时')), 30 * 60_000);
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) abort();
      child.stdout!.on('data', (b: Buffer) => {
        output += b.toString();
        if (output.length > 4_000_000) stop(new Error('本地分析结果超出限制'));
      });
      child.stderr!.on('data', (b: Buffer) => {
        errors = (errors + b.toString()).slice(-8000);
      });
      child.stdin!.on('error', () => {});
      child.on('error', error => {
        failure ??= error;
      });
      child.on('close', code => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        if (failure || code !== 0) reject(failure ?? new Error(errors || `本地视频处理失败 (${code})`));
        else {
          try {
            resolve(JSON.parse(output));
          } catch {
            reject(new Error('本地视频返回无效结果'));
          }
        }
      });
      child.stdin!.end(JSON.stringify(request));
    });
  } finally {
    await handle.close();
  }
}

export async function renderLocalVisionVideo(input: LocalVisionVideoInput): Promise<LocalVisionVideoResult> {
  input.signal?.throwIfAborted();
  if (!['reframe_video', 'person_cutout_video'].includes(input.operation)) throw new Error('无效本地视频操作');
  if (input.aspectRatio && !['9:16', '1:1', '4:5'].includes(input.aspectRatio)) throw new Error('不支持的画幅');
  if (input.background && !['transparent', 'green'].includes(input.background)) throw new Error('不支持的背景');
  if (process.platform !== 'darwin') throw new Error('本地人脸跟随和人物抠像需要macOS 14或更新版本');
  const source = path.resolve(input.source),
    destination = path.resolve(input.destination);
  if (source === destination) throw new Error('输出不能覆盖源视频');
  const sourceInfo = await stat(source);
  if (!sourceInfo.isFile() || sourceInfo.size > 4 * 1024 ** 3) throw new Error('无效源视频或视频超过4GB');
  await mkdir(path.dirname(destination), { recursive: true });
  const temporary = await mkdtemp(path.join(path.dirname(destination), '.local-vision-video-'));
  try {
    const probe = JSON.parse(
      await runMedia('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', source], {
        signal: input.signal,
      }),
    );
    const duration = Number(probe.format?.duration);
    if (
      !Number.isFinite(duration) ||
      duration <= 0 ||
      duration > (input.operation === 'person_cutout_video' ? 60 : 300)
    )
      throw new Error('视频时长超出本地处理限制');
    const hasAudio = (probe.streams as { codec_type: string }[]).some(s => s.codec_type === 'audio');
    const sourceVideo = (
      probe.streams as { codec_type: string; width?: number; height?: number; avg_frame_rate?: string }[]
    ).find(s => s.codec_type === 'video');
    if (!sourceVideo?.width || !sourceVideo.height) throw new Error('源视频缺少有效画面');
    const space = await statfs(temporary);
    // Peak includes native ProRes, muxed output, and exclusive final copy. A
    // conservative 2bytes/pixel/frame budget leaves room for noisy alpha and
    // ProRes overhead, plus 1GiB kept free for the rest of the desktop.
    const [rateNumerator, rateDenominator] = String(sourceVideo.avg_frame_rate ?? '60/1')
      .split('/')
      .map(Number);
    const sourceRate = rateNumerator / rateDenominator;
    const estimatedFrames = Math.ceil(
      duration * (Number.isFinite(sourceRate) && sourceRate > 0 ? Math.min(60, sourceRate) : 60),
    );
    const peakBytes =
      input.operation === 'person_cutout_video'
        ? sourceVideo.width * sourceVideo.height * estimatedFrames * 2 * 3
        : Math.max(sourceInfo.size * 3, sourceVideo.width * sourceVideo.height * duration * 3);
    if (Number(space.bavail) * Number(space.bsize) < peakBytes + 1024 ** 3)
      throw new Error('可用磁盘空间不足，请缩短视频或降低分辨率后重试');
    const formatName = String(probe.format?.format_name ?? '');
    if (!formatName.includes('mov') && !formatName.includes('mp4')) throw new Error('请先转换为MP4或MOV视频');
    const alpha = path.join(temporary, 'alpha.mov');
    const helper =
      input.helper ??
      path.join(
        typeof __dirname === 'string' ? __dirname : path.resolve('dist-electron'),
        'native',
        'openkino-local-video',
      );
    const result = nativeSchema.parse(
      await runNative(
        helper,
        source,
        {
          action: input.operation,
          mime: path.extname(source).toLowerCase() === '.mov' ? 'video/quicktime' : 'video/mp4',
          output: alpha,
        },
        input.signal,
      ),
    );
    input.signal?.throwIfAborted();
    const transparent = input.operation === 'person_cutout_video' && input.background !== 'green';
    const output = path.join(temporary, transparent ? 'output.mov' : 'output.mp4');
    let width = result.width,
      height = result.height,
      curveSamples: number | undefined;
    const args = ['-hide_banner', '-v', 'error', '-nostdin', '-threads', '2'];
    if (input.operation === 'reframe_video') {
      const curve = buildReframeCurve(result.samples, width, height, input.aspectRatio ?? '9:16');
      width = curve.cropWidth;
      height = curve.cropHeight;
      curveSamples = curve.points.length;
      // Interpolate the bounded analysis curve at each source nominal frame.
      const lines: string[] = [];
      let index = 0;
      for (let frame = 0; frame < Math.ceil((result.durationMs / 1000) * result.fps); frame++) {
        const seconds = frame / result.fps;
        while (index + 1 < curve.points.length && curve.points[index + 1].seconds <= seconds) index++;
        const a = curve.points[index],
          b = curve.points[Math.min(index + 1, curve.points.length - 1)];
        const mix =
          b.seconds > a.seconds ? Math.max(0, Math.min(1, (seconds - a.seconds) / (b.seconds - a.seconds))) : 0;
        lines.push(
          `${seconds.toFixed(6)} crop@follow x ${(a.x + (b.x - a.x) * mix).toFixed(3)}, crop@follow y ${(a.y + (b.y - a.y) * mix).toFixed(3)};`,
        );
      }
      await writeFile(path.join(temporary, 'curve.txt'), lines.join('\n'));
      args.push(
        '-i',
        source,
        '-filter_threads',
        '2',
        '-vf',
        `sendcmd=f=curve.txt,crop@follow=${width}:${height}:${curve.points[0].x}:${curve.points[0].y}`,
        '-map',
        '0:v:0',
        '-map',
        '0:a?',
        ...(await h264EncoderArgs({ crf: 18, preset: 'fast', pixFmt: 'yuv420p' })),
        '-threads',
        '2',
      );
    } else {
      args.push('-i', alpha, '-i', source);
      if (transparent) args.push('-map', '0:v:0', '-map', '1:a?', '-c:v', 'copy');
      else
        args.push(
          '-filter_complex_threads',
          '2',
          '-filter_complex',
          `[0:v]split[fg][base];[base]lutrgb=r=0:g=255:b=0,lut=a=255[bg];[bg][fg]overlay=shortest=1:format=auto[v]`,
          '-map',
          '[v]',
          '-map',
          '1:a?',
          ...(await h264EncoderArgs({ crf: 18, preset: 'fast', pixFmt: 'yuv420p' })),
          '-threads',
          '2',
        );
    }
    args.push('-c:a', 'aac', '-b:a', '192k', '-t', String(result.durationMs / 1000), '-movflags', '+faststart', output);
    await runMedia('ffmpeg', args, { signal: input.signal, cwd: temporary, timeoutMs: 30 * 60_000 });
    input.signal?.throwIfAborted();
    const verified = JSON.parse(
      await runMedia('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', output], {
        signal: input.signal,
      }),
    );
    const streams = verified.streams as { codec_type: string; width?: number; height?: number; pix_fmt?: string }[];
    const video = streams.find(s => s.codec_type === 'video');
    if (
      !video ||
      video.width !== width ||
      video.height !== height ||
      (hasAudio && !streams.some(s => s.codec_type === 'audio')) ||
      (transparent && !video.pix_fmt?.includes('a')) ||
      Math.abs(Number(verified.format?.duration) - duration) > 0.25
    )
      throw new Error('输出视频校验失败');
    await copyFile(output, destination, constants.COPYFILE_EXCL);
    return {
      width,
      height,
      durationMs: result.durationMs,
      frameCount: result.frameCount,
      hasAudio,
      mimeType: transparent ? 'video/quicktime' : 'video/mp4',
      analysis: {
        detectedFrames: result.detectedFrames,
        totalFrames: result.totalFrames,
        curveSamples,
        method:
          input.operation === 'reframe_video'
            ? 'apple-vision-face-speed-limited-v1'
            : 'apple-vision-person-accurate-temporal-v1',
      },
    };
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}
