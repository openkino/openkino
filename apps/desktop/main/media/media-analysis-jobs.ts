// File IO, native/ASR subprocesses, JSON parsing and PCM buffers stay in this
// worker. Nested disposable CPU workers keep its cancellation handler live.
import { endianness } from 'node:os';
import { runMedia, probe } from './media';
import { transcribeWords, asrHintFor } from './local-asr';
import { nativeMouthFrames } from './native-vision-lips';
import { nativeSubjectFrames } from './native-vision-subjects';
import {
  alignPCMInWorker,
  alignWordsInWorker,
  analyzePCMBeatsInWorker,
  measureLipSyncInWorker,
} from './media-analysis';
import { combineAudioAlignment } from '../../../../packages/shared/media/media-analysis/alignment';
import type {
  WordAlignmentOptions,
  SpectralAlignmentOptions,
  BeatAnalysisOptions,
} from '../../../../packages/shared/media/media-analysis/options';
import type { AlignmentNear, AlignmentWord } from '../../../../packages/shared/media/media-analysis/alignment';
import type { LipSyncOptions, LipSyncResult } from '../../../../packages/shared/media/media-analysis/lip-sync';
import type { HitOptions } from '../../../../packages/shared/media/media-analysis/hit-options';

export async function decodeAnalysisPCM(
  source: string,
  sampleRate: number,
  signal: AbortSignal,
  preserveTimeline = true,
  range?: { start: number; end: number },
  meanChannels = false,
) {
  const chunks: Buffer[] = [];
  const filters: string[] = [];
  if (meanChannels) {
    // V7 read_audio(...).mean(0), not FFmpeg's +3dB stereo downmix.
    // Log-spectrum pop/impact strength is not invariant to that gain change.
    const info = JSON.parse(
      await runMedia(
        'ffprobe',
        ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=channels', '-of', 'json', source],
        { signal, timeoutMs: 0 },
      ),
    );
    const channels = info.streams?.[0]?.channels;
    if (!Number.isInteger(channels) || channels < 1) throw Error('音频声道信息无效');
    filters.push(`pan=mono|c0=${Array.from({ length: channels }, (_, i) => `${1 / channels}*c${i}`).join('+')}`);
  }
  if (preserveTimeline || range) filters.push('aresample=async=1:first_pts=0');
  if (range) filters.push(`atrim=start=${range.start}:end=${range.end}`, 'asetpts=PTS-STARTPTS');
  await runMedia(
    'ffmpeg',
    [
      '-v',
      'error',
      '-nostdin',
      '-i',
      source,
      '-vn',
      ...(meanChannels ? ['-map', '0:a:0'] : []),
      ...(filters.length ? ['-af', filters.join(',')] : []),
      '-ac',
      '1',
      '-ar',
      String(sampleRate),
      '-f',
      'f32le',
      '-',
    ],
    { signal, timeoutMs: 0, onStdout: chunk => chunks.push(chunk) },
  );
  signal.throwIfAborted();
  const bytes = Buffer.concat(chunks);
  if (bytes.length % 4) throw Error('音频采样数据不完整');
  return endianness() === 'LE'
    ? new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4)
    : Float32Array.from({ length: bytes.length / 4 }, (_, i) => bytes.readFloatLE(i * 4));
}

interface FileJob {
  job: string;
  hintText?: string[];
  subjectOptions?: unknown;
  beatOptions?: BeatAnalysisOptions;
  source: string;
  referenceFile?: string;
  near?: AlignmentNear;
  spectralAlignment?: SpectralAlignmentOptions;
  wordAlignment?: WordAlignmentOptions;
  sourceWords?: AlignmentWord[];
  referenceWords?: AlignmentWord[];
  asrRoot: string;
  asrDataRoot?: string;
  helper: string;
  options?: LipSyncOptions;
  preserveTimeline?: boolean;
  hitOptions?: HitOptions;
  drumSource?: string;
  riserSource?: string;
}
export async function runAnalysisFileJob(job: FileJob, signal: AbortSignal) {
  signal.throwIfAborted();
  if (job.job === 'subjectsFile') return nativeSubjectFrames(job.source, job.helper, job.subjectOptions ?? {}, signal);
  if (job.job === 'transcribeFile')
    return transcribeWords({
      source: job.source,
      signal,
      vad: false,
      preserveTimeline: !!job.preserveTimeline,
      runtimeRoot: job.asrRoot,
      dataRoot: job.asrDataRoot,
      ...asrHintFor(job.hintText ?? []),
    });
  if (job.job === 'beatsFile') {
    const pcm = await decodeAnalysisPCM(job.source, 44100, signal, !!job.preserveTimeline, undefined, true);
    const drums = job.drumSource
      ? await decodeAnalysisPCM(job.drumSource, 44100, signal, !!job.preserveTimeline, undefined, true)
      : undefined;
    const riser = job.riserSource
      ? await decodeAnalysisPCM(job.riserSource, 44100, signal, !!job.preserveTimeline, undefined, true)
      : undefined;
    return analyzePCMBeatsInWorker(pcm, 44100, signal, job.hitOptions, drums, riser, job.beatOptions);
  }
  if (job.job === 'lipSyncFile') {
    const info = await probe(job.source, { signal, timeoutMs: 0 }),
      ref = job.referenceFile ?? job.source,
      options = job.options ?? {};
    const start = options.start ?? 0,
      end = options.end ?? info.duration ?? 0,
      referenceStart = options.referenceStart ?? start;
    if (!info.width || !info.fps) throw Error('口型测量需要视频素材');
    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start < 0 ||
      end <= start ||
      end > (info.duration ?? 0) + 1e-5 ||
      !Number.isFinite(referenceStart) ||
      referenceStart < 0
    )
      throw Error('口型测量区间超出素材时间');
    const referenceInfo = ref === job.source ? info : await probe(ref, { signal, timeoutMs: 0 });
    if (!referenceInfo.audio || referenceStart + end - start > (referenceInfo.duration ?? 0) + 1 / info.fps)
      throw Error('参考人声区间超出音轨时间');
    let mouth;
    try {
      mouth = await nativeMouthFrames(job.source, job.helper, start, end, signal);
    } catch (error) {
      signal.throwIfAborted();
      const result: LipSyncResult = {
        method: 'vision-aperture-vocal-envelope-v1',
        status: 'unavailable',
        offsetFrames: null,
        offsetSeconds: null,
        confidence: 0,
        fps: info.fps,
        range: { start, end, referenceStart },
        uncertaintyFrames: null,
        qualityGate: {
          thresholdFrames: options.qualityThresholdFrames ?? null,
          status: 'indeterminate',
          reason: 'Native visual evidence unavailable.',
        },
        warnings: [error instanceof Error ? error.message : String(error)],
      };
      return result;
    }
    const pcm = await decodeAnalysisPCM(ref, 8000, signal, true, {
      start: referenceStart,
      end: referenceStart + end - start,
    });
    return measureLipSyncInWorker(mouth, pcm, 8000, { ...options, start, end, referenceStart }, signal);
  }
  if (!job.referenceFile) throw Error('缺少参考音频');
  const pcm = await decodeAnalysisPCM(job.source, 8000, signal),
    ref = await decodeAnalysisPCM(job.referenceFile, 8000, signal);
  const spectral = await alignPCMInWorker(pcm, ref, 8000, signal, job.near, job.spectralAlignment);
  if (job.job === 'alignFiles') return spectral;
  let wordEvidence, asrWarning;
  try {
    const hint = asrHintFor([...(job.sourceWords ?? []), ...(job.referenceWords ?? [])].map(word => word.text));
    const sourceWords =
      job.sourceWords ??
      (
        await transcribeWords({
          source: job.source,
          signal,
          vad: false,
          preserveTimeline: true,
          runtimeRoot: job.asrRoot,
          dataRoot: job.asrDataRoot,
          ...hint,
        })
      ).words;
    const referenceWords =
      job.referenceWords ??
      (
        await transcribeWords({
          source: job.referenceFile,
          signal,
          vad: false,
          preserveTimeline: true,
          runtimeRoot: job.asrRoot,
          dataRoot: job.asrDataRoot,
          ...hint,
        })
      ).words;
    wordEvidence = await alignWordsInWorker(sourceWords, referenceWords, signal, job.near, job.wordAlignment);
  } catch (error) {
    signal.throwIfAborted();
    asrWarning = error instanceof Error ? error.message : String(error);
  }
  return combineAudioAlignment(spectral, wordEvidence, asrWarning, job.wordAlignment);
}
