import { syncFile } from '../app/durable-fs';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { randomUUID, createHash } from 'node:crypto';
import { deflate, inflate } from 'node:zlib';
import { promisify } from 'node:util';
import sharp from 'sharp';
import {
  compositionDocumentSchema,
  compositionAssetIds,
  type CompositionDocument,
} from '../../../../packages/shared/media/composition/document';
import {
  needsCompositionPixels,
  renderCompositionPixels,
  compositionTrackingFrame,
  sourceMap,
  type CompositionSubjects,
} from './composition-effects';
import {
  codeDraftSchema,
  codeDraftSvg,
  codeDraftMaskSvg,
  type CodeDraft,
} from '../../../../packages/shared/media/code-draft';
import { dualBackgroundMatte } from '../../../../packages/shared/media/dual-background-matte';
import { timed, type CompositionTiming } from './composition-profile';
import { compositionFrameStream } from './composition-frame-stream';
import { renderCompositionParallel, compositionParallelRanges } from './composition-parallel';
import { compositionKernels, compositionKernelBackend } from './composition-kernels';
import { powerSaveBlocker } from 'electron';
import { runMedia, h264EncoderArgs } from '../media/media';
import {
  compositionTiming,
  compositionEncoding,
  compositionPreflight,
  compositionSourceColor,
  contentHash,
  fileHash,
  COMPOSITION_RENDERER_VERSION,
} from './composition-contract';
import {
  compositionRenderRequestSchema,
  type CompositionRenderRequest,
} from '../../../../packages/shared/media/composition/render';
import { prepareCompositionAudio, measureCompositionAudio } from './composition-audio';
import { openBrowserDraft } from '../canvas/browser-draft-renderer';
import {
  assertCompositionSpace,
  checkCompositionVolumes,
  estimateCompositionSpace,
  isDiskFull,
  CompositionDiskFull,
  peakCompositionSourceBytes,
} from './composition-resources';
import { compositionCache } from './composition-cache';

export type CompositionFrames = {
  dir: string;
  startFrame?: number;
  fps?: number;
  timeOffset?: number;
  cacheHits?: number;
  capturedFrames?: number;
  warmupFrames?: number;
  reusedFrames?: number;
  raw?: { file: string; width: number; height: number };
  stream?: { width: number; height: number; readFrame: (frame: number) => Promise<Buffer>; close: () => Promise<void> };
};
export type CompositionInputs = {
  assets: Readonly<Record<string, string>>;
  precomposedVideo?: string;
  precomposedStream?: boolean;
  shotTails?: ReadonlyArray<string | undefined>;
  graphics?: ReadonlyArray<CompositionFrames | undefined>;
  preview?: boolean;
  videoEncoderArgs?: readonly string[];
  audioEncoder?: 'aac_at' | 'aac';
  request?: CompositionRenderRequest;
  audioFile?: string;
  pixelFormat?: string;
  stillOutput?: boolean;
  sourceColors?: Readonly<Record<string, string | undefined>>;
};
const localPath = (file: string) => {
  if (!path.isAbsolute(file) || file.includes('\0')) throw new Error('合成输入输出必须使用本地绝对路径');
  return file;
};
/** Every visual boundary is rounded once to the output frame grid. */
export function buildCompositionGraph(
  input: CompositionDocument,
  inputs: CompositionInputs,
): { args: string[]; filterGraph: string } {
  const doc = compositionDocumentSchema.parse(input);
  if (needsCompositionPixels(doc) && !inputs.precomposedVideo)
    throw new Error('新合成效果需要逐帧处理；请使用 renderComposition 或提供 precomposedVideo');
  const request = { preview: inputs.preview, ...inputs.request };
  const { fps, frames, duration, width, height, start: rangeStart, fullDuration } = compositionTiming(doc, request);
  const fullFrames = Math.round(fullDuration * fps);
  const rangeStartFrame = Math.round(rangeStart * fps);
  const rangeEndFrame = Math.min(fullFrames, rangeStartFrame + frames);
  const args = ['-hide_banner', '-v', 'error', '-nostdin', '-n'],
    filters: string[] = [],
    segments: string[] = [];
  if (inputs.precomposedVideo) args.push('-filter_complex_threads', '1');
  let index = 0,
    cursor = 0;
  const asset = (id: string) => {
    if (!Object.hasOwn(inputs.assets, id)) throw new Error(`合成素材未解析：${id}`);
    return localPath(inputs.assets[id]);
  };
  const blank = (count: number) => {
    if (!count) return;
    const label = `segment${segments.length}`;
    filters.push(
      `color=c=black:s=${width}x${height}:r=${fps}:d=${count / fps},trim=end_frame=${count},setsar=1[${label}]`,
    );
    segments.push(`[${label}]`);
  };
  if (inputs.precomposedVideo) {
    args.push(
      '-f',
      'rawvideo',
      '-pixel_format',
      'rgb24',
      '-video_size',
      `${width}x${height}`,
      '-framerate',
      String(fps),
      '-i',
      inputs.precomposedStream ? 'pipe:0' : localPath(inputs.precomposedVideo),
    );
    filters.push(`[${index++}:v:0]trim=end_frame=${frames},setpts=PTS-STARTPTS,setsar=1[base]`);
  } else {
    // Retain the global frame clock (including seeded grain) without decoding
    // footage before the selection. Per-shot effects still use their original clock.
    blank(rangeStartFrame);
    cursor = rangeStartFrame;
    for (const [shotIndex, shot] of doc.shots.entries()) {
      const start = Math.round(shot.start * fps),
        end = Math.round(shot.end * fps),
        count = end - start;
      if (end <= rangeStartFrame || start >= rangeEndFrame) continue;
      const selectedStart = Math.max(start, rangeStartFrame);
      const selectedEnd = Math.min(end, rangeEndFrame);
      blank(selectedStart - cursor);
      cursor = selectedEnd;
      if (!count) continue;
      const length = count / fps,
        label = `segment${segments.length}`;
      const tail = inputs.shotTails?.[shotIndex];
      args.push(
        '-protocol_whitelist',
        'file,pipe',
        ...(tail
          ? [
              '-f',
              'rawvideo',
              '-pixel_format',
              'rgb24',
              '-video_size',
              `${width}x${height}`,
              '-framerate',
              String(fps),
              '-i',
              localPath(tail),
            ]
          : ['-ss', String(shot.srcIn), '-i', asset(shot.assetId)]),
      );
      const chain = [
        `[${index++}:v:0]setpts=(PTS-STARTPTS)/${shot.speed ?? 1}`,
        ...(tail
          ? [
              'scale=in_range=full:out_color_matrix=bt709:out_range=tv',
              'format=yuv420p',
              'setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709',
            ]
          : [inputs.sourceColors?.[shot.assetId] ?? compositionSourceColor()]),
        `scale=iw*sar:ih`,
        'setsar=1',
        `scale=${width}:${height}:force_original_aspect_ratio=increase`,
        `crop=${width}:${height}`,
        `tpad=stop_mode=clone:stop_duration=${length}`,
        `fps=${fps}`,
        `trim=end_frame=${count}`,
        'setpts=PTS-STARTPTS',
      ];
      if (shot.push)
        chain.push(
          `zoompan=z='1+${shot.push}*on/${Math.max(1, count - 1)}':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=1:s=${width}x${height}:fps=${fps}`,
        );
      // eq is GPL-only; the bundled LGPL runtime grades with lutyuv (contrast around mid-grey, then gamma) and hue (saturation).
      if (shot.grade)
        chain.push(
          `lutyuv=y='clip(pow(clip(((val/maxval)-0.5)*${shot.grade.contrast ?? 1}+0.5,0,1),1/${shot.grade.gamma ?? 1})*maxval,minval,maxval)'`,
          `hue=s=${shot.grade.saturation ?? 1}`,
        );
      if (selectedStart !== start || selectedEnd !== end)
        chain.push(`trim=start_frame=${selectedStart - start}:end_frame=${selectedEnd - start}`, 'setpts=PTS-STARTPTS');
      chain.push('setsar=1', 'format=yuv420p');
      filters.push(`${chain.join(',')}[${label}]`);
      segments.push(`[${label}]`);
    }
    blank(rangeEndFrame - cursor);
    filters.push(`${segments.join('')}concat=n=${segments.length}:v=1:a=0[base]`);
  }
  filters.push(`[base]settb=expr=1/${fps},setpts=N[timedBase]`);
  let video = 'timedBase';
  if (!inputs.precomposedVideo && typeof doc.finish.grain === 'number' && doc.finish.grain > 0) {
    const chain = [...(doc.finish.grain ? [`noise=alls=${doc.finish.grain}:allf=t+u:all_seed=1`] : [])];
    filters.push(`[${video}]${chain.join(',')}[finish]`);
    video = 'finish';
  }
  doc.graphics.forEach((graphic, i) => {
    if (inputs.precomposedVideo) return;
    let start = Math.round(graphic.start * fps);
    const end = Math.round(graphic.end * fps);
    if (end <= Math.round(rangeStart * fps) || start >= Math.round((rangeStart + duration) * fps)) return;
    if (end === start) return;
    const sequence = inputs.graphics?.[i] ?? (graphic.source.kind === 'png_sequence' ? graphic.source : undefined);
    if (!sequence) throw new Error(`代码图形帧未解析：${i}`);
    start += Math.round((('timeOffset' in sequence ? sequence.timeOffset : 0) ?? 0) * fps);
    if (!Number.isSafeInteger(sequence.startFrame ?? 0) || (sequence.startFrame ?? 0) < 0)
      throw new Error('图形起始帧无效');
    const sequenceFps = 'fps' in sequence ? (sequence.fps ?? doc.fps) : doc.fps;
    if (!Number.isFinite(sequenceFps) || sequenceFps <= 0) throw new Error('图形序列帧率无效');
    const raw = 'raw' in sequence ? sequence.raw : undefined;
    args.push(
      '-protocol_whitelist',
      'file,pipe',
      ...(raw
        ? [
            '-f',
            'rawvideo',
            '-pixel_format',
            'rgba',
            '-video_size',
            `${raw.width}x${raw.height}`,
            '-framerate',
            String(sequenceFps),
            '-i',
            localPath(raw.file),
          ]
        : [
            '-framerate',
            String(sequenceFps),
            '-start_number',
            String(sequence.startFrame ?? 0),
            '-i',
            path.join(localPath(sequence.dir), '%05d.png'),
          ]),
    );
    filters.push(
      `[${index++}:v:0]scale=${width}:${height}:out_color_matrix=bt709:out_range=tv,format=yuva420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709,fps=${fps},tpad=stop_mode=clone:stop_duration=${(end - start) / fps},trim=end_frame=${end - start},settb=expr=1/${fps},setpts=N+${start}[g${i}]`,
    );
    filters.push(
      `[${video}][g${i}]overlay=eof_action=pass:repeatlast=0:enable='gte(t,${start / fps})*lt(t,${end / fps})'[overlay${i}]`,
    );
    video = `overlay${i}`;
  });
  filters.push(
    `[${video}]trim=start_frame=${inputs.precomposedVideo ? 0 : Math.round(rangeStart * fps)}:end_frame=${(inputs.precomposedVideo ? 0 : Math.round(rangeStart * fps)) + frames},setpts=PTS-STARTPTS,scale=out_color_matrix=bt709:out_range=tv,format=${inputs.pixelFormat ?? 'yuv420p'}[v]`,
  );
  if (inputs.stillOutput) {
    const filterGraph = filters.join(';');
    args.push(
      '-filter_complex',
      filterGraph,
      '-map',
      '[v]',
      '-an',
      '-frames:v',
      '1',
      '-c:v',
      'rawvideo',
      '-pix_fmt',
      'rgb24',
      '-f',
      'rawvideo',
    );
    return { args, filterGraph };
  }
  if (inputs.audioFile) {
    args.push('-i', localPath(inputs.audioFile));
    filters.push(
      // The prepared full-film master is already loudness-normalized, but it
      // still crosses an AAC encoder here. Keep this direct audio-file exit
      // behind the same 4x true-peak limiter as the mixed-audio branch.
      `[${index++}:a:0]atrim=start=${rangeStart}:duration=${duration},asetpts=PTS-STARTPTS,aresample=192000,alimiter=limit=0.7943282347242815:level=0:latency=1,aresample=48000[a]`,
    );
  } else {
    filters.push(`anullsrc=r=48000:cl=stereo:d=${fullDuration}[silence]`);
    const audioLabels = ['[silence]'];
    doc.audio.forEach((audio, i) => {
      const length = Math.min(
        fullDuration - audio.start,
        (audio.end ?? fullDuration) - audio.start,
        audio.srcOut === undefined ? Infinity : audio.srcOut - (audio.srcIn ?? 0),
      );
      if (length <= 0) return;
      args.push(
        '-protocol_whitelist',
        'file,pipe',
        '-ss',
        String(audio.srcIn ?? 0),
        '-t',
        String(length),
        '-i',
        asset(audio.assetId),
      );
      const chain = [
        `[${index++}:a:0]asetpts=PTS-STARTPTS`,
        'aresample=48000',
        'aformat=channel_layouts=stereo',
        `atrim=duration=${length}`,
        `apad=whole_dur=${length}`,
        `atrim=duration=${length}`,
        `volume=${audio.gain ?? 1}`,
      ];
      if (audio.fadeIn) chain.push(`afade=t=in:st=0:d=${audio.fadeIn}`);
      if (audio.fadeOut) chain.push(`afade=t=out:st=${Math.max(0, length - audio.fadeOut)}:d=${audio.fadeOut}`);
      chain.push(`adelay=${Math.round(audio.start * 48000)}S:all=1`);
      filters.push(`${chain.join(',')}[a${i}]`);
      audioLabels.push(`[a${i}]`);
    });
    const audioEncoder = inputs.audioEncoder ?? 'aac_at',
      tp = doc.finish.audioMastering?.truePeak ?? doc.finish.loudness?.truePeak ?? 0;
    // Leave extra headroom for AAC inter-sample reconstruction at every
    // final audio exit, including the direct (non-parallel) renderer.
    const limit = 10 ** (Math.min(tp, -2) / 20);
    if (doc.finish.audioMastering?.mode === 'normalize' || (!doc.finish.audioMastering && doc.finish.loudness))
      throw Error('normalize requires full-film two-pass audio; use renderComposition');
    // Every final AAC exit uses the same conservative oversampled limiter,
    // including preserve/default mixes whose source is a video's embedded
    // audio track.
    const limiter = `,aresample=192000,alimiter=limit=${limit}:level=0:latency=1,aresample=48000`;
    filters.push(
      `${audioLabels.join('')}amix=inputs=${audioLabels.length}:duration=longest:normalize=0,aresample=48000${limiter},apad=whole_dur=${fullDuration},atrim=start=${rangeStart}:duration=${duration},asetpts=PTS-STARTPTS[a]`,
    );
  }
  const filterGraph = filters.join(';');
  args.push(
    '-filter_complex',
    filterGraph,
    '-map',
    '[v]',
    '-map',
    '[a]',
    '-frames:v',
    String(frames),
    '-t',
    String(duration),
    '-r',
    String(fps),
    ...(inputs.videoEncoderArgs ?? ['-c:v', 'h264_videotoolbox', '-allow_sw', '1', '-q:v', '85']),
    '-colorspace',
    'bt709',
    '-color_primaries',
    'bt709',
    '-color_trc',
    'bt709',
    '-color_range',
    'tv',
    ...((inputs.videoEncoderArgs ?? []).includes('prores_ks')
      ? []
      : ['-bsf:v', 'h264_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1']),
    '-pix_fmt',
    inputs.pixelFormat ?? 'yuv420p',
    '-c:a',
    inputs.audioEncoder ?? 'aac_at',
    '-b:a',
    '256k',
    '-ar',
    '48000',
    '-movflags',
    '+faststart',
    '-progress',
    'pipe:1',
  );
  return { args, filterGraph };
}

/** Local frame adapter; node lookup/authorization stays with the caller. */
export async function renderCodeDraftFrames(options: {
  profile?: CompositionTiming;
  frameData?: { key: string; at: (localTime: number) => unknown };
  draft: CodeDraft;
  images?: ReadonlyMap<string, string>;
  dir: string;
  duration: number;
  fps: number;
  startTime?: number;
  timeBase?: number;
  startTick?: number;
  format?: 'png' | 'raw' | 'stream';
  /** Internal bounded consumer; never persisted in a document or public tool. */
  consumeFrame?: (frame: number, pixels: Buffer) => Promise<void>;
  cacheDir?: string;
  cacheMaxBytes?: number;
  cacheVersion?: string;
  concurrency?: number;
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
  onWarmupProgress?: (done: number) => void;
}): Promise<CompositionFrames> {
  const controller = new AbortController(),
    signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
  const draft = codeDraftSchema.parse(options.draft),
    images = options.images ?? new Map<string, string>();
  if (!Number.isFinite(options.fps) || options.fps <= 0 || !Number.isFinite(options.duration) || options.duration <= 0)
    throw new Error('图形帧时长或帧率无效');
  if (
    !Number.isSafeInteger(Math.round(options.duration * options.fps)) ||
    Math.round(options.duration * options.fps) < 1
  )
    throw new Error('图形帧数必须可精确表示且至少包含一帧');
  localPath(options.dir);
  signal?.throwIfAborted();
  const count = Math.round(options.duration * options.fps),
    startTime = options.startTime ?? 0;
  if (!Number.isFinite(startTime) || startTime < 0) throw Error('图层局部时间无效');
  if (
    (options.timeBase === undefined) !== (options.startTick === undefined) ||
    (options.timeBase !== undefined &&
      (!Number.isFinite(options.timeBase) ||
        options.timeBase <= 0 ||
        !Number.isSafeInteger(options.startTick) ||
        options.startTick! < 0))
  )
    throw Error('图层原时间基或起始 tick 无效');
  // Native glyph raster caches can depend on skipped preceding frames. Keep
  // a layer's timeline serial by default; distinct jobs/layers may still run concurrently.
  const concurrency = options.concurrency ?? 1;
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) throw Error('图形并发必须是正整数');
  const cacheKey = contentHash({
    draft,
    version: options.cacheVersion,
    images: [...images].map(([id, url]) => [id, createHash('sha256').update(url).digest('hex')]).sort(),
    renderer: COMPOSITION_RENDERER_VERSION,
    host: {
      platform: process.platform,
      arch: process.arch,
      electron: process.versions.electron ?? null,
      osRelease: os.release(),
    },
    captureWorkers: draft.browser ? concurrency : 1,
    glyphHistory: 'sequential-v1',
    rasterTimeBase: options.timeBase ?? options.fps,
    frameData: options.frameData?.key,
  });
  if (options.format === 'stream')
    return compositionFrameStream({
      dir: options.dir,
      width: draft.width,
      height: draft.height,
      fps: options.fps,
      timeOffset: startTime,
      count,
      signal,
      produce: (consumeFrame, signal) =>
        renderCodeDraftFrames({ ...options, format: 'raw', concurrency: 1, consumeFrame, signal }),
    });
  const cache = options.cacheDir ? path.join(options.cacheDir, 'graphics', cacheKey) : undefined;
  const zip = promisify(deflate),
    unzip = promisify(inflate),
    size = draft.width * draft.height * 4;
  await fs.mkdir(options.dir, { recursive: true });
  if (cache) await fs.mkdir(cache, { recursive: true });
  if (options.cacheDir) {
    await compositionCache(options.cacheDir).refresh();
    await compositionCache(options.cacheDir).trim(options.cacheMaxBytes);
  }
  if (options.format === 'raw' && !options.consumeFrame) await assertCompositionSpace(options.dir, count * size);
  const renderers: { close: () => void }[] = [];
  let next = 0,
    done = 0,
    cacheHits = 0,
    capturedFrames = 0,
    reusedFrames = 0,
    warmupFrames = 0;
  let original: Buffer | undefined, mask: Buffer | undefined;
  if (draft.mask && draft.sourceAssetId) {
    const source = images.get(draft.sourceAssetId);
    if (!source) throw Error('局部修改草稿缺少原图');
    [original, mask] = await Promise.all([
      sharp(Buffer.from(source.split(',')[1], 'base64'))
        .ensureAlpha()
        .raw()
        .toBuffer(),
      sharp(Buffer.from(codeDraftMaskSvg(draft)))
        .removeAlpha()
        .greyscale()
        .raw()
        .toBuffer(),
    ]);
  }
  const rawFile = path.join(options.dir, 'frames.rgba'),
    raw = options.format === 'raw' && !options.consumeFrame ? await fs.open(rawFile, 'wx') : undefined;
  const generatedFiles = new Set<string>(raw ? [rawFile] : []);
  let complete = false;
  try {
    const worker = async () => {
      let renderer: Awaited<ReturnType<typeof openBrowserDraft>> | undefined;
      let lastRgba: Buffer | undefined;
      let glyphTick = 0;
      const historyFps = options.timeBase ?? options.fps;
      for (;;) {
        const frame = next++;
        if (frame >= count) break;
        signal?.throwIfAborted();
        const sampleTime =
          options.timeBase !== undefined && options.startTick !== undefined
            ? options.timeBase === options.fps
              ? (options.startTick + frame) / options.timeBase
              : (options.startTick + (frame * options.timeBase) / options.fps) / options.timeBase
            : startTime + frame / options.fps;
        const time = Math.min(sampleTime, draft.duration),
          cached = cache ? path.join(cache, `${time.toPrecision(17)}.rgba.deflate`) : undefined;
        let rgba: Buffer | undefined;
        if (cached) {
          try {
            rgba = await unzip(await fs.readFile(cached));
            cacheHits++;
            if (rgba.length !== size) throw Error('图形缓存尺寸不一致');
            await compositionCache(options.cacheDir!).touch(path.relative(options.cacheDir!, cached));
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
          }
        }
        if (!rgba) {
          capturedFrames++;
          let captures: Buffer[];
          if (draft.browser) {
            if (!renderer) {
              renderer = await openBrowserDraft(draft.browser, signal, images, options.profile);
              renderers.push(renderer);
            }
            // Chromium's glyph atlas can differ after a direct seek. Replay
            // prior raster states only on a cache miss, so cold stills match
            // a sequential film render as well as warm-cache stills do.
            while (glyphTick / historyFps < time - 1e-9) {
              signal?.throwIfAborted();
              if (options.frameData) await renderer.setCompositionData(options.frameData.at(glyphTick / historyFps));
              for (const background of ['#000000', '#ffffff'] as const) {
                if (renderer.rgb) await renderer.rgb(glyphTick / historyFps, background);
                else await renderer.png(glyphTick / historyFps, background);
              }
              glyphTick++;
              options.onWarmupProgress?.(++warmupFrames);
            }
            captures = [];
            if (options.frameData) await renderer.setCompositionData(options.frameData.at(time));
            const unchanged = await renderer.unchanged?.(time);
            if (unchanged && lastRgba) {
              rgba = lastRgba;
              capturedFrames--;
              reusedFrames++;
            }
            // Keep both matte passes on the same surface and glyph raster state.
            if (!rgba)
              for (const background of ['#000000', '#ffffff'] as const) {
                captures.push(
                  await (renderer.rgb
                    ? renderer.rgb(time, background)
                    : sharp(await renderer.png(time, background), {
                        ignoreIcc: true,
                      })
                        .removeAlpha()
                        .raw()
                        .toBuffer()),
                );
              }
            glyphTick = Math.floor(time * historyFps + 1e-9) + 1;
          } else
            captures = await Promise.all(
              ['#000000', '#ffffff'].map(background =>
                sharp(Buffer.from(codeDraftSvg({ ...draft, background }, time, id => images.get(id)!)))
                  .removeAlpha()
                  .raw()
                  .toBuffer(),
              ),
            );
          signal?.throwIfAborted();
          rgba ??= timed(
            options.profile,
            'capture.matte',
            () =>
              compositionKernels((captures[0].length / 3) * 4)?.run(7, captures, []) ??
              Buffer.from(dualBackgroundMatte(captures[0], captures[1])),
          );
          lastRgba = rgba;
          if (original && mask) {
            if (original.length !== rgba.length) throw Error('局部修改原图尺寸不一致');
            for (let i = 0; i < mask.length; i++) if (mask[i] === 0) original.copy(rgba, i * 4, i * 4, i * 4 + 4);
          }
          if (cached) {
            const compressed = await zip(rgba, { level: 1 });
            const key = path.relative(options.cacheDir!, cached);
            await compositionCache(options.cacheDir!).publish(
              key,
              [key],
              compressed.length,
              options.cacheMaxBytes,
              async () => {
                const temp = cached + '.' + randomUUID();
                try {
                  await fs.writeFile(temp, compressed, { flag: 'wx' });
                  await fs.link(temp, cached).catch(e => {
                    if (e.code !== 'EEXIST') throw e;
                  });
                } finally {
                  await fs.rm(temp, { force: true });
                }
              },
            );
          }
        }
        if (options.consumeFrame) await options.consumeFrame(frame, rgba);
        else if (raw) {
          let offset = 0;
          while (offset < rgba.length) {
            const result = await raw.write(rgba, offset, rgba.length - offset, frame * size + offset);
            if (!result.bytesWritten) throw Error('图形原始帧写入失败');
            offset += result.bytesWritten;
          }
        } else {
          const file = path.join(options.dir, `${String(frame).padStart(5, '0')}.png`);
          const handle = await fs.open(file, 'wx');
          generatedFiles.add(file);
          try {
            await handle.writeFile(
              await sharp(rgba, {
                raw: { width: draft.width, height: draft.height, channels: 4 },
              })
                .png()
                .toBuffer(),
            );
          } finally {
            await handle.close();
          }
        }
        options.onProgress?.(++done, count);
      }
    };
    // Wait for every worker before closing windows or deleting private files.
    const results = await Promise.allSettled(
      Array.from({ length: Math.min(concurrency, count) }, () =>
        worker().catch(error => {
          controller.abort(error);
          throw error;
        }),
      ),
    );
    for (const result of results) if (result.status === 'rejected') throw result.reason;
    complete = true;
    return {
      dir: options.dir,
      startFrame: 0,
      fps: options.fps,
      timeOffset: startTime,
      cacheHits,
      capturedFrames,
      warmupFrames,
      reusedFrames,
      ...(raw ? { raw: { file: rawFile, width: draft.width, height: draft.height } } : {}),
    };
  } catch (error) {
    if (isDiskFull(error)) throw new CompositionDiskFull(undefined, error);
    throw error;
  } finally {
    await raw?.close();
    for (const renderer of renderers) renderer.close();
    if (!complete) await Promise.all([...generatedFiles].map(file => fs.rm(file, { force: true })));
  }
}

export type CompositionProgress = {
  frame: number;
  totalFrames: number;
  seconds: number;
  ratio: number;
  phase?: string;
  layer?: string;
  shot?: string;
  cumulativeFrames?: number;
  elapsedSeconds?: number;
};
export type CompositionRenderReceipt = {
  storage?: ReturnType<typeof estimateCompositionSpace> & {
    volumes: Awaited<ReturnType<typeof checkCompositionVolumes>>;
  };
  encoding: (
    | ReturnType<typeof compositionEncoding>
    | {
        quality: 'lossless';
        codec: 'png';
        pixelFormat: 'rgb24';
        container: 'png';
        width: number;
        height: number;
        fps: number;
        args: string[];
      }
  ) & {
    actualBitrate?: number;
    actualCodec?: string;
    actualPixelFormat?: string;
    actualFrameRate?: string;
    color?: {
      space?: string;
      primaries?: string;
      transfer?: string;
      range?: string;
    };
  };
  audio?: Record<string, unknown>;
  manifest: Record<string, unknown>;
  manifestHash: string;
  outputSha256?: string;
  graphics?: {
    layer: string;
    cacheHits: number;
    capturedFrames: number;
    warmupFrames?: number;
    reusedFrames?: number;
  }[];
  shots: Awaited<ReturnType<typeof compositionPreflight>>['shots'];
  preflight: Awaited<ReturnType<typeof compositionPreflight>>['issues'];
  frames?: {
    frame: number;
    time: number;
    file: string;
    manifestHash: string;
    outputSha256?: string;
  }[];
};
export type RenderCompositionOptions = CompositionRenderRequest & {
  _serial?: boolean;
  _parallelWorkers?: number;
  _preparedAudioMaster?: Awaited<ReturnType<typeof prepareCompositionAudio>>;
  _pixelClock?: { start: number; offset: number };
  _onPixelFrame?: (pixels: Buffer, time: number) => void;
  _renderActivity?: boolean;
  _validatedPreflight?: Awaited<ReturnType<typeof compositionPreflight>>;
  subjects?: CompositionSubjects;
  doc: CompositionDocument;
  resolveAssetPath: (assetId: string) => string | Promise<string>;
  graphicsFrames?: (
    nodeId: string,
    options: {
      dir: string;
      duration: number;
      fps: number;
      startTime?: number;
      timeBase?: number;
      startTick?: number;
      format?: 'raw' | 'stream';
      cacheDir?: string;
      cacheMaxBytes?: number;
      onProgress?: (done: number, total: number) => void;
      onWarmupProgress?: (done: number) => void;
      signal?: AbortSignal;
      frameData?: { key: string; at: (localTime: number) => unknown };
    },
  ) => Promise<CompositionFrames>;
  dependencies?: unknown;
  graphicsSizes?: Record<string, { width: number; height: number }>;
  cacheDir?: string;
  _stillOutput?: boolean;
  preflightOnly?: boolean;
  preflightIssues?: { kind: string; message: string }[];
  out: string;
  preview?: boolean;
  signal?: AbortSignal;
  onProgress?: (progress: CompositionProgress) => void;
};
export async function renderComposition(options: RenderCompositionOptions): Promise<CompositionRenderReceipt> {
  let activity: number | undefined;
  // A long hidden-window export must remain runnable while its UI is in the
  // background. This app-scoped assertion ends on success, failure and cancel;
  // it does not prevent display sleep or change machine-wide settings.
  if (process.versions.electron)
    try {
      activity = powerSaveBlocker?.start('prevent-app-suspension');
    } catch {}
  try {
    return await renderCompositionLocal({ ...options, _renderActivity: activity !== undefined });
  } finally {
    if (activity !== undefined)
      try {
        if (powerSaveBlocker.isStarted(activity)) powerSaveBlocker.stop(activity);
      } catch {}
  }
}

async function renderCompositionLocal(options: RenderCompositionOptions): Promise<CompositionRenderReceipt> {
  const doc = compositionDocumentSchema.parse(options.doc),
    { signal } = options;
  const request = compositionRenderRequestSchema.parse(
    Object.fromEntries(
      Object.keys(compositionRenderRequestSchema.shape)
        .filter(k => (options as any)[k] !== undefined)
        .map(k => [k, (options as any)[k]]),
    ),
  );
  const cacheDir = request.cacheMode === 'bypass' || request.cacheMaxBytes === 0 ? undefined : options.cacheDir;
  const { fps, frames, duration, width, height, start: rangeStart, end: rangeEnd } = compositionTiming(doc, request);
  const started = performance.now();
  let cumulativeFrames = 0,
    lastRatio = 0;
  const progress = (p: CompositionProgress) => {
    lastRatio = Math.max(lastRatio, p.ratio);
    cumulativeFrames = Math.max(cumulativeFrames, p.cumulativeFrames ?? p.frame);
    options.onProgress?.({
      ...p,
      ratio: request.frames || options._stillOutput ? p.ratio : lastRatio,
      cumulativeFrames,
      elapsedSeconds: (performance.now() - started) / 1000,
    });
  };
  localPath(options.out);
  signal?.throwIfAborted();
  const assets: Record<string, string> = Object.create(null);
  const unresolved: string[] = [];
  for (const id of compositionAssetIds(doc)) {
    signal?.throwIfAborted();
    try {
      assets[id] = localPath(await options.resolveAssetPath(id));
    } catch (e) {
      unresolved.push(`${id}: ${String(e)}`);
    }
  }
  if (unresolved.length && !options.preflightOnly)
    throw Error(`Composition preflight unresolved resources: ${unresolved.join('; ')}`);
  const preflight = options._validatedPreflight
    ? { ...options._validatedPreflight, issues: [...options._validatedPreflight.issues] }
    : await compositionPreflight(doc, assets, signal);
  for (const shot of doc.shots) {
    const behind = doc.graphics.some(g => g.behind && g.start < shot.end && g.end > shot.start);
    const targeted = doc.hits?.some(
      h => (h.punch?.target || h.reframe?.target) && h.time < shot.end && h.time >= shot.start - (shot.offset ?? 0),
    );
    if ((behind || targeted) && !shot.subjectAnalysis)
      preflight.issues.push({
        kind: 'subject_dependency',
        message: `Subject-targeted effects or behind graphics require subjectAnalysis: ${shot.id ?? shot.assetId}`,
      });
    if (!shot.subjectAnalysis) continue;
    const analysis = options.subjects?.[shot.subjectAnalysis.nodeId];
    if (!analysis || analysis.source.assetId !== shot.assetId)
      preflight.issues.push({
        kind: 'subject_dependency',
        message: `Missing or mismatched subject analysis: ${shot.subjectAnalysis.nodeId}`,
      });
    else if (behind && !analysis.samples.some(s => s.matte))
      preflight.issues.push({
        kind: 'subject_dependency',
        message: `behind requires person mattes: analyze ${shot.assetId} with matte:true`,
      });
  }
  preflight.issues.push(...unresolved.map(message => ({ kind: 'unresolved_resource', message })));
  preflight.issues.push(...(options.preflightIssues ?? []));
  const fatal = preflight.issues.filter(i => i.kind !== 'invalid_source_range');
  if (fatal.length && !options.preflightOnly) throw Error(`Composition preflight failed: ${JSON.stringify(fatal)}`);
  if (cacheDir) await compositionCache(cacheDir).refresh();
  const sourceMargin = doc.shots.reduce(
    (margin, s) => Math.max(margin, typeof s.transition === 'object' ? (s.transition.duration ?? 0) / 2 : 0),
    0.5,
  );
  const liveGraphicsBytes = peakCompositionSourceBytes(
    doc.graphics.map(g => {
      const size = g.source.kind === 'code_draft' ? options.graphicsSizes?.[g.source.nodeId] : undefined;
      return {
        start: g.start,
        end: g.end,
        bytes: (size ? size.width * size.height : Math.max(width * height, doc.width * doc.height)) * 4,
      };
    }),
  );
  // A fallback to the existing spool path, never a document/layer limit.
  const streamGraphics =
    needsCompositionPixels(doc) && !options._stillOutput && liveGraphicsBytes * 4 <= 256 * 1024 * 1024;
  const storage = estimateCompositionSpace(doc, request, {
    streamGraphics,
    pixelEffects: needsCompositionPixels(doc),
    still: options._stillOutput,
    graphicsSizes: options.graphicsSizes,
    // Full source decode bounds reverse maps/handles without assuming speed=1.
    sourceBytes: peakCompositionSourceBytes(
      doc.shots.flatMap(shot => {
        if (shot.end + sourceMargin < rangeStart || shot.start - sourceMargin > rangeEnd) return [];
        const a = preflight.assets[shot.assetId];
        if (!a?.hasVideo) return [];
        let minimum = Infinity,
          maximum = -Infinity;
        for (const [, time] of sourceMap(doc, shot)) {
          minimum = Math.min(minimum, time);
          maximum = Math.max(maximum, time);
        }
        const count = Math.max(
          1,
          Math.min(
            a.frames ?? Math.ceil((a.duration ?? duration) * (a.fps ?? fps)),
            Math.ceil((maximum - Math.max(0, minimum)) * (a.fps ?? fps)) + 2,
          ),
        );
        return [
          {
            start: shot.start - sourceMargin,
            end: shot.end + sourceMargin + 1 / fps,
            bytes: (a.width ?? doc.width) * (a.height ?? doc.height) * 3 * count,
          },
        ];
      }),
    ),
    cacheBytes: cacheDir ? await compositionCache(cacheDir).size() : 0,
  });
  const storageChecks = await checkCompositionVolumes([
    { directory: os.tmpdir(), bytes: storage.temporary, role: '临时目录' },
    { directory: path.dirname(options.out), bytes: storage.output * 2, role: '输出及素材目录' },
    ...(cacheDir ? [{ directory: cacheDir, bytes: storage.cache, role: '缓存目录' }] : []),
  ]);
  const encoders = await runMedia('ffmpeg', ['-hide_banner', '-encoders'], {
    signal,
  });
  let encoding: CompositionRenderReceipt['encoding'] =
    request.frames || options._stillOutput
      ? {
          quality: 'lossless',
          codec: 'png',
          pixelFormat: 'rgb24',
          container: 'png',
          width,
          height,
          fps: doc.fps,
          args: [],
        }
      : compositionEncoding(doc, request, encoders);
  const renderer = {
    version: COMPOSITION_RENDERER_VERSION,
    pixelBackend: compositionKernelBackend(),
    preventAppSuspension: options._renderActivity ?? false,
    host: {
      platform: process.platform,
      arch: process.arch,
      electron: process.versions.electron ?? null,
      osRelease: os.release(),
    },
    algorithmHash: contentHash(
      [
        renderComposition,
        renderCompositionLocal,
        buildCompositionGraph,
        renderCompositionPixels,
        renderCodeDraftFrames,
        openBrowserDraft,
        compositionSourceColor,
        compositionEncoding,
        renderCompositionParallel,
        compositionParallelRanges,
      ].map(fn => fn.toString()),
    ),
    ffmpeg: await runMedia('ffmpeg', ['-version'], { signal }),
  };
  const dependencyFingerprint = contentHash({
    compositionHash: contentHash(doc),
    dependencies: options.dependencies ?? null,
    subjects: options.subjects ?? null,
    assets: preflight.assets,
    renderer,
  });
  const manifest: Record<string, unknown> = {
    schemaVersion: 1,
    dependencyFingerprint,
    compositionHash: contentHash(doc),
    composition: doc,
    dependencies: options.dependencies ?? null,
    assets: preflight.assets,
    renderer,
    request,
    range: { start: rangeStart, end: rangeEnd },
    encoding,
  };
  let manifestHash = contentHash(manifest);
  if (options.preflightOnly)
    return {
      encoding,
      manifest,
      manifestHash,
      storage: { ...storage, volumes: storageChecks },
      shots: preflight.shots,
      preflight: preflight.issues,
    };
  if (request.frames) {
    const samples = [],
      graphicStats: NonNullable<CompositionRenderReceipt['graphics']> = [];
    for (const frame of request.frames) {
      signal?.throwIfAborted();
      const file = `${options.out}.frame-${frame}.png`;
      const base = cumulativeFrames;
      const receipt = await renderComposition({
        ...options,
        frames: undefined,
        range: { start: frame, end: frame + 1, unit: 'frames' },
        previewFps: doc.fps,
        _stillOutput: true,
        out: file,
        onProgress: p =>
          progress({
            ...p,
            cumulativeFrames: base + (p.cumulativeFrames ?? p.frame),
          }),
      });
      samples.push({
        frame,
        time: frame / doc.fps,
        file,
        manifestHash: receipt.manifestHash,
        outputSha256: receipt.outputSha256,
      });
      graphicStats.push(...(receipt.graphics ?? []));
    }
    return {
      encoding,
      manifest,
      manifestHash,
      storage: { ...storage, volumes: storageChecks },
      shots: preflight.shots,
      preflight: preflight.issues,
      frames: samples,
      graphics: graphicStats,
    };
  }
  const parallelWorkers =
    options._parallelWorkers ?? (doc.graphics.length ? Math.max(1, Math.min(2, os.availableParallelism() - 1)) : 1);
  if (
    !options._serial &&
    !options._stillOutput &&
    parallelWorkers > 1 &&
    duration >= 8 &&
    fps === doc.fps &&
    needsCompositionPixels(doc) &&
    encoding.codec !== 'prores_ks' &&
    compositionParallelRanges(doc, request).length > 1
  ) {
    try {
      return await renderCompositionParallel({
        options: { ...options, doc },
        request,
        assets,
        preflight,
        workers: parallelWorkers,
        render: renderComposition,
        progress,
        base: {
          encoding,
          manifest,
          manifestHash,
          storage: { ...storage, volumes: storageChecks },
          shots: preflight.shots,
          preflight: preflight.issues,
        },
      });
    } catch (error) {
      signal?.throwIfAborted();
      if (isDiskFull(error)) throw new CompositionDiskFull(undefined, error);
      if (
        !request.codec &&
        ((encoding.codec === 'h264_videotoolbox' && /VideoToolbox|h264_videotoolbox/i.test(String(error))) ||
          (encoding.codec === 'h264_mf' && /h264_mf|MediaFoundation|mfplat/i.test(String(error))))
      )
        return renderComposition({ ...options, _serial: true });
      throw error;
    }
  }
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'canvas-composition-'));
  const temporary = path.join(
    path.dirname(options.out),
    `.composition-${randomUUID()}.${options._stillOutput ? 'png' : encoding.container}`,
  );
  const manifestTemporary = temporary + '.manifest.json';
  let publishedOutput = false,
    publicationComplete = false;
  const graphics: Array<CompositionFrames | undefined> = [];
  const publish = async (receipt: CompositionRenderReceipt) => {
    await fs.writeFile(manifestTemporary, JSON.stringify(receipt, null, 2), { flag: 'wx' });
    await fs.link(temporary, options.out);
    publishedOutput = true;
    await fs.link(manifestTemporary, options.out + '.manifest.json');
    publicationComplete = true;
  };
  try {
    if (cacheDir) await compositionCache(cacheDir).trim(request.cacheMaxBytes);
    progress({
      frame: 0,
      totalFrames: frames,
      seconds: 0,
      ratio: 0,
      phase: 'audio',
    });
    const master = options._stillOutput
      ? undefined
      : (options._preparedAudioMaster ??
        (await prepareCompositionAudio(
          doc,
          assets,
          directory,
          cacheDir,
          signal,
          preflight.assets,
          request.cacheMaxBytes,
        )));
    manifest.audio = master ? { ...master, file: undefined, cacheHit: undefined } : undefined;
    manifestHash = contentHash(manifest);
    await fs.writeFile(path.join(directory, 'input.manifest.json'), JSON.stringify(manifest), { flag: 'wx' });
    const shotTails: Array<string | undefined> = [];
    for (const [i, shot] of doc.shots.entries()) {
      if (needsCompositionPixels(doc)) break;
      if (shot.end <= rangeStart || shot.start >= rangeEnd) continue;
      if (Math.round(shot.end * fps) === Math.round(shot.start * fps)) continue;
      try {
        progress({
          frame: 0,
          totalFrames: frames,
          seconds: 0,
          ratio: 0,
          phase: 'source',
          shot: shot.id ?? String(i),
        });
        let bytes = 0;
        await runMedia(
          'ffmpeg',
          [
            '-v',
            'error',
            '-nostdin',
            '-protocol_whitelist',
            'file,pipe',
            '-ss',
            String(shot.srcIn),
            '-i',
            assets[shot.assetId],
            '-map',
            '0:v:0',
            '-frames:v',
            '1',
            '-vf',
            'scale=2:2',
            '-pix_fmt',
            'rgb24',
            '-f',
            'rawvideo',
            'pipe:1',
          ],
          {
            signal,
            timeoutMs: 0,
            onStdout: chunk => {
              bytes += chunk.length;
            },
          },
        );
        if (bytes) continue;
        // Seeking beyond EOF has no frame for tpad to clone. Decode the source
        // once, retaining only its final complete frame (bounded memory).
        const frame = Buffer.alloc(width * height * 3);
        let offset = 0,
          decoded = false;
        await runMedia(
          'ffmpeg',
          [
            '-v',
            'error',
            '-nostdin',
            '-protocol_whitelist',
            'file,pipe',
            '-i',
            assets[shot.assetId],
            '-map',
            '0:v:0',
            '-vf',
            `${preflight.assets[shot.assetId].colorConversion ?? compositionSourceColor()},scale=iw*sar:ih,setsar=1,scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height}`,
            '-fps_mode',
            'passthrough',
            '-pix_fmt',
            'rgb24',
            '-f',
            'rawvideo',
            'pipe:1',
          ],
          {
            signal,
            timeoutMs: 0,
            onStdout: chunk => {
              for (let from = 0; from < chunk.length;) {
                const count = Math.min(frame.length - offset, chunk.length - from);
                chunk.copy(frame, offset, from, from + count);
                from += count;
                offset += count;
                if (offset === frame.length) {
                  decoded = true;
                  offset = 0;
                }
              }
            },
          },
        );
        if (!decoded || offset) throw new Error('源完全没有可解码视频帧');
        shotTails[i] = path.join(directory, `shot-${i}.rgb`);
        await fs.writeFile(shotTails[i]!, frame, { flag: 'wx' });
      } catch (error) {
        signal?.throwIfAborted();
        throw new Error(
          `合成第 ${i + 1} 个镜头（素材 ${shot.assetId}）无法解码视频帧：${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    const subjectMaps = doc.shots.map(s => sourceMap(doc, s)),
      subjectDataKey = contentHash({ doc, subjects: options.subjects });
    let graphicDone = 0;
    for (const [i, graphic] of doc.graphics.entries()) {
      signal?.throwIfAborted();
      const start = Math.max(Math.round(graphic.start * doc.fps) / doc.fps, rangeStart),
        end = Math.min(Math.round(graphic.end * doc.fps) / doc.fps, rangeEnd);
      if (end <= start) continue;
      if (graphic.source.kind === 'png_sequence') graphics[i] = graphic.source;
      else {
        if (!options.graphicsFrames) throw new Error('代码图形需要本地逐帧渲染回调');
        let warmupDone = 0,
          completed = 0,
          accounted = 0;
        const accountGraphics = () => {
          const next = completed + warmupDone;
          graphicDone += Math.max(0, next - accounted);
          accounted = Math.max(accounted, next);
        };
        progress({
          frame: graphicDone,
          totalFrames: frames,
          seconds: 0,
          ratio: 0,
          phase: 'graphics',
          layer: graphic.id ?? graphic.source.nodeId,
        });
        graphics[i] = await options.graphicsFrames(graphic.source.nodeId, {
          dir: path.join(directory, String(i)),
          duration: end - start,
          startTime: start - Math.round(graphic.start * doc.fps) / doc.fps,
          timeBase: doc.fps,
          startTick: Math.round(start * doc.fps) - Math.round(graphic.start * doc.fps),
          fps,
          format: streamGraphics ? 'stream' : 'raw',
          cacheDir,
          cacheMaxBytes: request.cacheMaxBytes,
          signal,
          ...(graphic.tracking
            ? {
                frameData: {
                  key: subjectDataKey,
                  at: (localTime: number) =>
                    compositionTrackingFrame(
                      doc,
                      localTime + Math.round(graphic.start * doc.fps) / doc.fps,
                      options.subjects,
                      doc.width,
                      doc.height,
                      subjectMaps,
                    ),
                },
              }
            : {}),
          onWarmupProgress: done => {
            warmupDone = Math.max(warmupDone, done);
            accountGraphics();
            progress({
              frame: done,
              totalFrames: Math.max(done, frames),
              seconds: done / doc.fps,
              ratio: 0,
              phase: 'graphics_warmup',
              layer: graphic.id ?? (graphic.source.kind === 'code_draft' ? graphic.source.nodeId : String(i)),
              cumulativeFrames: graphicDone,
            });
          },
          onProgress: (done, total) => {
            completed = Math.max(completed, done);
            accountGraphics();
            progress({
              frame: done,
              totalFrames: total,
              seconds: done / fps,
              ratio: 0,
              phase: 'graphics',
              layer: graphic.id ?? (graphic.source.kind === 'code_draft' ? graphic.source.nodeId : String(i)),
              cumulativeFrames: graphicDone,
            });
          },
        });
        if (!graphics[i]?.stream) {
          completed = Math.max(completed, Math.round((end - start) * fps));
          accountGraphics();
        }
        progress({
          frame: graphicDone,
          totalFrames: Math.max(frames, graphicDone),
          seconds: 0,
          ratio: 0,
          phase: 'graphics',
          layer: graphic.id ?? graphic.source.nodeId,
          cumulativeFrames: graphicDone,
        });
      }
    }
    const portableEncoder = options._stillOutput ? [] : await h264EncoderArgs({ preset: 'fast', crf: 18 });
    const decoders = await runMedia('ffmpeg', ['-hide_banner', '-decoders'], {
      signal,
    });
    // The static LGPL build may omit zlib/PNG decoding. Keep generated PNGs
    // as the internal frame artifact, but feed their lossless RGBA pixels to
    // FFmpeg through a local rawvideo file. Sharp decodes one frame at a time.
    if (!/^\s*V\S*\s+png\s/m.test(decoders))
      for (const [i, sequence] of graphics.entries()) {
        if (!sequence || sequence.raw || sequence.stream) continue;
        const file = path.join(directory, `graphic-${i}.rgba`),
          handle = await fs.open(file, 'wx');
        let size: { width: number; height: number } | undefined;
        try {
          for (let frame = sequence.startFrame ?? 0; ; frame++) {
            signal?.throwIfAborted();
            const png = await fs
              .readFile(path.join(sequence.dir, `${String(frame).padStart(5, '0')}.png`))
              .catch(error => {
                if (error.code === 'ENOENT') return undefined;
                throw error;
              });
            if (!png) break;
            const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
            if (size && (info.width !== size.width || info.height !== size.height)) throw Error('图形帧尺寸不一致');
            size = { width: info.width, height: info.height };
            await handle.writeFile(data);
          }
        } finally {
          await handle.close();
        }
        if (!size) throw Error('图形序列没有可读取的帧');
        graphics[i] = { ...sequence, raw: { file, ...size } };
      }
    const graphicsStats = () =>
      graphics.flatMap((sequence, i) =>
        sequence
          ? [
              {
                layer: doc.graphics[i].id ?? String(i),
                cacheHits: sequence.cacheHits ?? 0,
                capturedFrames: sequence.capturedFrames ?? 0,
                warmupFrames: sequence.warmupFrames ?? 0,
                reusedFrames: sequence.reusedFrames ?? 0,
              },
            ]
          : [],
      );
    const graphicStats = graphicsStats();
    const inputs: CompositionInputs = {
      assets,
      shotTails,
      graphics,
      preview: options.preview,
      request,
      pixelFormat: encoding.pixelFormat,
      stillOutput: options._stillOutput,
      sourceColors: Object.fromEntries(Object.entries(preflight.assets).map(([id, a]) => [id, a.colorConversion])),
      videoEncoderArgs: encoding.args,
      audioEncoder: /\baac_at\b/.test(encoders) ? 'aac_at' : 'aac',
    };
    let pixelFrame = 0;
    const composePixels = (writeFrame?: (frame: Buffer) => Promise<void>, inputSignal?: AbortSignal) =>
      renderCompositionPixels({
        subjects: options.subjects,
        doc,
        assets,
        graphics,
        dir: directory,
        out: path.join(directory, 'composed.rgb'),
        width,
        height,
        fps,
        frames,
        startTime: rangeStart,
        clock: options._pixelClock,
        signal: inputSignal && signal ? AbortSignal.any([inputSignal, signal]) : (inputSignal ?? signal),
        writeFrame: writeFrame
          ? async frame => {
              options._onPixelFrame?.(
                frame,
                (options._pixelClock?.start ?? rangeStart) + ((options._pixelClock?.offset ?? 0) + pixelFrame) / fps,
              );
              await writeFrame(frame);
            }
          : undefined,
        onProgress: frame => {
          pixelFrame = frame;
          progress({
            frame,
            totalFrames: frames,
            seconds: frame / fps,
            ratio: (frame / frames) * 0.9,
            phase: 'pixels',
            shot: preflight.shots.find(s => rangeStart + frame / fps >= s.start && rangeStart + frame / fps < s.end)
              ?.shot,
            cumulativeFrames: graphicDone + frame,
          });
        },
      });
    if (needsCompositionPixels(doc)) {
      // Compose authored pixel effects before the caller-selected encoding.
      inputs.precomposedVideo = path.join(directory, 'composed.rgb');
      if (options._stillOutput)
        await renderCompositionPixels({
          doc,
          subjects: options.subjects,
          assets,
          graphics,
          dir: directory,
          out: inputs.precomposedVideo,
          width,
          height,
          fps,
          frames,
          startTime: rangeStart,
          signal,
          onProgress: frame =>
            progress({
              frame,
              totalFrames: frames,
              seconds: frame / fps,
              ratio: (frame / frames) * 0.9,
              phase: 'pixels',
              shot: preflight.shots.find(s => rangeStart + frame / fps >= s.start && rangeStart + frame / fps < s.end)
                ?.shot,
              cumulativeFrames: graphicDone + frame,
            }),
        });
      else inputs.precomposedStream = true;
    }
    if (options._stillOutput) {
      const raw = inputs.precomposedVideo ?? path.join(directory, 'still.rgb');
      if (!inputs.precomposedVideo)
        await runMedia('ffmpeg', [...buildCompositionGraph(doc, inputs).args, raw], { signal, timeoutMs: 0 });
      const rgb = await fs.readFile(raw);
      await sharp(rgb, { raw: { width, height, channels: 3 } })
        .png()
        .toFile(temporary);
      const receipt = {
        storage: { ...storage, volumes: storageChecks },
        encoding,
        manifest,
        manifestHash,
        shots: preflight.shots,
        preflight: preflight.issues,
        outputSha256: await fileHash(temporary),
        graphics: graphicStats,
      };
      await publish(receipt);
      return receipt;
    }
    inputs.audioFile = master!.file;
    let pending = '',
      frame = 0,
      seconds = 0;
    const onStdout = (chunk: Buffer) => {
      pending += chunk.toString();
      const lines = pending.split('\n');
      pending = lines.pop()!;
      for (const line of lines) {
        const [key, value] = line.trim().split('=');
        if (key === 'frame') frame = Number(value) || 0;
        if (key === 'out_time_us') seconds = Math.max(0, (Number(value) || 0) / 1_000_000);
        if (key === 'progress')
          progress({
            frame: Math.min(frame, frames),
            totalFrames: frames,
            seconds: Math.min(seconds, duration),
            ratio:
              inputs.precomposedVideo && !inputs.precomposedStream
                ? 0.9 + Math.min(frame / frames, 1) * 0.1
                : Math.min(frame / frames, 1),
            phase: 'encode',
            cumulativeFrames:
              graphicDone +
              (inputs.precomposedStream ? pixelFrame : inputs.precomposedVideo ? frames : 0) +
              Math.min(frame, frames),
          });
      }
    };
    while (true) {
      try {
        await runMedia('ffmpeg', [...buildCompositionGraph(doc, inputs).args, temporary], {
          signal,
          onStdout,
          timeoutMs: 0,
          ...(inputs.precomposedStream ? { input: composePixels } : {}),
        });
        break;
      } catch (error) {
        signal?.throwIfAborted();
        const message = error instanceof Error ? error.message : String(error);
        if (isDiskFull(error)) throw error;
        const vtFailure =
          !request.codec &&
          inputs.videoEncoderArgs?.includes('h264_videotoolbox') &&
          portableEncoder.includes('libx264') &&
          /(?:h264_videotoolbox|VideoToolbox).*(?:error|failed|not available|cannot)|(?:error|failed).*(?:h264_videotoolbox|VideoToolbox)/i.test(
            message,
          );
        const mfFailure =
          !request.codec &&
          inputs.videoEncoderArgs?.includes('h264_mf') &&
          encoders.includes('libopenh264') &&
          /(?:h264_mf|MediaFoundation|mfplat|error|failed|cannot|invalid)/i.test(message);
        const videoFailure = vtFailure || mfFailure;
        const audioFailure =
          inputs.audioEncoder === 'aac_at' &&
          /aac_at.*(?:error|failed|not available|cannot)|(?:error|failed).*aac_at/i.test(message);
        if (!videoFailure && !audioFailure) throw error;
        if (videoFailure) {
          encoding = compositionEncoding(doc, { ...request, codec: mfFailure ? 'libopenh264' : 'libx264' }, encoders);
          inputs.videoEncoderArgs = encoding.args;
        }
        if (audioFailure) inputs.audioEncoder = 'aac';
        await fs.rm(temporary, { force: true });
        pending = '';
        frame = 0;
        seconds = 0;
      }
    }
    signal?.throwIfAborted();
    await Promise.all(graphics.map(sequence => sequence?.stream?.close() ?? Promise.resolve()));
    graphicStats.splice(0, graphicStats.length, ...graphicsStats());
    progress({
      frame: frames,
      totalFrames: frames,
      seconds: duration,
      ratio: 1,
      phase: 'verify',
    });
    const measured = await measureCompositionAudio(temporary, signal);
    manifest.encoding = encoding;
    manifest.audio = {
      ...master,
      file: undefined,
      cacheHit: undefined,
      encoder: inputs.audioEncoder,
      bitrate: 256000,
    };
    manifestHash = contentHash(manifest);
    if (!options._validatedPreflight)
      for (const [id, asset] of Object.entries(preflight.assets))
        if ((await fileHash(assets[id])) !== asset.sha256) throw Error(`合成资源在渲染中改变：${id}`);
    const info = JSON.parse(
      await runMedia('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', temporary], { signal }),
    );
    const video = info.streams?.find((stream: { codec_type: string }) => stream.codec_type === 'video');
    if (
      Number(video?.nb_frames) !== frames ||
      !info.streams?.some((stream: { codec_type: string }) => stream.codec_type === 'audio')
    )
      throw new Error('合成输出帧数或音轨不完整；请检查素材入点是否超出可解码范围');
    const actualEncoding = {
      ...encoding,
      actualBitrate: Number(video.bit_rate) || undefined,
      actualCodec: video.codec_name,
      actualPixelFormat: video.pix_fmt,
      actualFrameRate: video.avg_frame_rate,
      color: {
        space: video.color_space,
        primaries: video.color_primaries,
        transfer: video.color_transfer,
        range: video.color_range,
      },
    };
    const sound = info.streams.find((stream: { codec_type: string }) => stream.codec_type === 'audio');
    manifest.encoding = actualEncoding;
    manifestHash = contentHash(manifest);
    const receipt: CompositionRenderReceipt = {
      storage: { ...storage, volumes: storageChecks },
      encoding: actualEncoding,
      audio: {
        ...(manifest.audio as Record<string, unknown>),
        actualCodec: sound.codec_name,
        actualBitrate: Number(sound.bit_rate) || undefined,
        cacheHit: master!.cacheHit,
        measured,
      },
      manifest,
      manifestHash,
      shots: preflight.shots,
      preflight: preflight.issues,
      outputSha256: await fileHash(temporary),
      graphics: graphicStats,
    };
    await syncFile(temporary);
    signal?.throwIfAborted();
    // Exclusive publication preserves an existing user output even on a race.
    await publish(receipt);
    return receipt;
  } catch (error) {
    if (isDiskFull(error)) throw new CompositionDiskFull(undefined, error);
    throw error;
  } finally {
    await Promise.all(graphics.map(sequence => sequence?.stream?.close() ?? Promise.resolve()));
    if (publishedOutput && !publicationComplete) await fs.rm(options.out, { force: true });
    await fs.rm(manifestTemporary, { force: true });
    await fs.rm(temporary, { force: true });
    await fs.rm(directory, { recursive: true, force: true });
  }
}
