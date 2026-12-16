import { type BeatAnalysis } from "../../../../packages/shared/media/media-analysis/beats";
import { Worker, isMarkedAsUntransferable } from "node:worker_threads";
import { localAsrDataRoot } from "./local-asr-model";
import { existsSync } from "node:fs";
import path from "node:path";
import { isArrayBuffer } from "node:util/types";
import { executable } from "./media";
import type {
  AudioAlignment,
  AlignmentWord,
  AlignmentNear,
  combineAudioAlignment,
} from "../../../../packages/shared/media/media-analysis/alignment";
import type {
  LipSyncOptions,
  LipSyncResult,
  MouthObservation,
} from "../../../../packages/shared/media/media-analysis/lip-sync";
import type {
  LyricAlignmentOptions,
  WordAlignmentOptions,
  SpectralAlignmentOptions,
  BeatAnalysisOptions,
} from "../../../../packages/shared/media/media-analysis/options";
import type { WhisperWords } from "./local-asr";
import type { alignLyrics } from "../../../../packages/shared/media/media-analysis/lyrics";
import type { HitOptions } from "../../../../packages/shared/media/media-analysis/hit-options";
import type { SubjectObservation } from "../../../../packages/shared/media/subject-analysis";
export async function analyzeSubjects(
  source: string,
  subjectOptions: unknown,
  signal?: AbortSignal,
): Promise<SubjectObservation> {
  return fileJob({ job: "subjectsFile", source, subjectOptions }, signal);
}

/** Transfers ownership of PCM to a disposable, cancellable analysis worker. */
export async function analyzePCMBeatsInWorker(
  pcm: Float32Array,
  sampleRate: number,
  signal?: AbortSignal,
  hitOptions?: HitOptions,
  drumPCM?: Float32Array,
  riserPCM?: Float32Array,
  beatOptions?: BeatAnalysisOptions,
): Promise<BeatAnalysis> {
  return analyzeInWorker({ pcm, sampleRate, hitOptions, drumPCM, riserPCM, beatOptions }, signal);
}

export async function alignPCMInWorker(
  pcm: Float32Array,
  reference: Float32Array,
  sampleRate: number,
  signal?: AbortSignal,
  near?: AlignmentNear,
  spectralAlignment?: SpectralAlignmentOptions,
): Promise<AudioAlignment> {
  return analyzeInWorker({ pcm, reference, sampleRate, near, spectralAlignment }, signal);
}

export async function alignWordsInWorker(
  sourceWords: AlignmentWord[],
  referenceWords: AlignmentWord[],
  signal?: AbortSignal,
  near?: AlignmentNear,
  wordAlignment?: WordAlignmentOptions,
): Promise<AudioAlignment> {
  return analyzeInWorker(
    { pcm: new Float32Array(), sampleRate: 8000, sourceWords, referenceWords, near, wordAlignment },
    signal,
  );
}

export async function measureLipSyncInWorker(
  observation: MouthObservation,
  pcm: Float32Array,
  sampleRate: number,
  options: LipSyncOptions,
  signal?: AbortSignal,
): Promise<LipSyncResult> {
  return analyzeInWorker({ job: "lipCurves", observation, pcm, sampleRate, options }, signal);
}

async function analyzeInWorker<T>(
  input: Record<string, unknown> & {
    pcm?: Float32Array;
    reference?: Float32Array;
    drumPCM?: Float32Array;
    riserPCM?: Float32Array;
  },
  signal?: AbortSignal,
): Promise<T> {
  signal?.throwIfAborted();
  const transferable = (pcm: Float32Array) => (isMarkedAsUntransferable(pcm.buffer) ? pcm.slice() : pcm);
  const pcm = input.pcm && transferable(input.pcm),
    reference = input.reference && transferable(input.reference),
    drumPCM = input.drumPCM && transferable(input.drumPCM),
    riserPCM = input.riserPCM && transferable(input.riserPCM);
  const worker = new Worker(analysisWorkerPath(), {
    workerData: { ...input, pcm, reference, drumPCM, riserPCM },
    transferList: [
      ...new Set(
        [pcm?.buffer, reference?.buffer, drumPCM?.buffer, riserPCM?.buffer].filter((buffer): buffer is ArrayBuffer =>
          isArrayBuffer(buffer),
        ),
      ),
    ],
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      // File jobs own subprocesses. Let their AbortController kill and JOIN
      // children before terminating the worker or acknowledging cancellation.
      const abort = () =>
        input.fileJob ? worker.postMessage({ cancel: true }) : reject(signal?.reason ?? new Error("媒体分析已取消"));
      signal?.addEventListener("abort", abort, { once: true });
      const cleanup = () => signal?.removeEventListener("abort", abort);
      worker.once("message", ({ result, error }) => {
        cleanup();
        if (signal?.aborted) reject(signal.reason ?? new Error("媒体分析已取消"));
        else if (error) reject(new Error(error));
        else resolve(result);
      });
      worker.once("error", error => {
        cleanup();
        reject(error);
      });
      worker.once("exit", code => {
        cleanup();
        reject(new Error(`节拍分析工作线程退出（${code}）`));
      });
      if (signal?.aborted) abort();
    });
  } finally {
    const stopped = worker.terminate();
    if (signal?.aborted) {
      // The pure CPU worker cannot commit files/jobs. Acknowledge cancellation
      // immediately while its unconditional stop finishes on the OS scheduler.
      // A delayed thread join must not hold the UI's cancellation receipt open.
      worker.unref();
      void stopped.catch(() => {});
    } else await stopped;
  }
}

function analysisWorkerPath() {
  const adjacent = path.join(
    typeof __dirname === "string" ? __dirname : path.resolve("dist-electron"),
    "media-analysis-worker.cjs",
  );
  return existsSync(adjacent) ? adjacent : path.resolve("dist-electron/media-analysis-worker.cjs");
}

export async function analyzeBeats(
  path: string,
  signal?: AbortSignal,
  preserveTimeline = false,
  hitOptions?: HitOptions,
  drumSource?: string,
  riserSource?: string,
  beatOptions?: BeatAnalysisOptions,
): Promise<BeatAnalysis> {
  return fileJob(
    { job: "beatsFile", source: path, preserveTimeline, hitOptions, drumSource, riserSource, beatOptions },
    signal,
  );
}

async function fileJob<T>(input: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted();
  const ffmpeg = await executable("ffmpeg");
  const base = path.dirname(analysisWorkerPath());
  const asrRoot =
    process.resourcesPath && !process.defaultApp
      ? path.join(process.resourcesPath, "asr")
      : path.resolve(base, "../release/asr");
  return analyzeInWorker(
    {
      ...input,
      fileJob: true,
      mediaBin: path.dirname(ffmpeg),
      asrRoot,
      asrDataRoot: localAsrDataRoot(asrRoot),
      helper: path.join(base, "native", "openkino-vision"),
    },
    signal,
  );
}

export async function alignAudio(
  source: string,
  reference: string,
  signal?: AbortSignal,
  near?: AlignmentNear,
  spectralAlignment?: SpectralAlignmentOptions,
): Promise<AudioAlignment> {
  return fileJob({ job: "alignFiles", source, referenceFile: reference, near, spectralAlignment }, signal);
}

export type AudioAlignmentEvidence = ReturnType<typeof combineAudioAlignment>;
export async function analyzeAudioAlignment(
  source: string,
  reference: string,
  options: {
    near?: AlignmentNear;
    spectralAlignment?: SpectralAlignmentOptions;
    wordAlignment?: WordAlignmentOptions;
    sourceWords?: AlignmentWord[];
    referenceWords?: AlignmentWord[];
  },
  signal?: AbortSignal,
): Promise<AudioAlignmentEvidence> {
  return fileJob({ job: "alignmentEvidence", source, referenceFile: reference, ...options }, signal);
}

/** All decoding, Vision child IO and curve analysis run outside Electron main. */
export async function analyzeLipSync(
  source: string,
  reference: string,
  options: LipSyncOptions,
  signal?: AbortSignal,
): Promise<LipSyncResult> {
  return fileJob({ job: "lipSyncFile", source, referenceFile: reference, options }, signal);
}

export async function transcribeAudioInWorker(
  source: string,
  signal?: AbortSignal,
  preserveTimeline = false,
  hintText?: string[],
): Promise<WhisperWords> {
  return fileJob({ job: "transcribeFile", source, preserveTimeline, ...(hintText ? { hintText } : {}) }, signal);
}

export async function alignLyricsInWorker(
  lyrics: string,
  words: AlignmentWord[],
  signal?: AbortSignal,
  lyricAlignment?: LyricAlignmentOptions,
): Promise<ReturnType<typeof alignLyrics>> {
  return analyzeInWorker({ job: "lyrics", lyrics, words, lyricAlignment }, signal);
}

/** Large per-frame evidence must not be JSON-stringified on Electron main. */
export async function serializeAnalysisInWorker(value: unknown, signal?: AbortSignal): Promise<string> {
  return analyzeInWorker({ job: "serialize", value }, signal);
}
