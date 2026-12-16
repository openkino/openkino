import { parentPort, workerData } from 'node:worker_threads';
import { analyzePCMBeats } from '../../../../packages/shared/media/media-analysis/beats';
import { alignPCM, alignWordTimes } from '../../../../packages/shared/media/media-analysis/alignment';
import { measureLipSync } from '../../../../packages/shared/media/media-analysis/lip-sync';
import { runAnalysisFileJob } from './media-analysis-jobs';
import { alignLyrics } from '../../../../packages/shared/media/media-analysis/lyrics';

const controller = new AbortController();
parentPort!.on('message', message => {
  if (message.cancel) controller.abort(Error('媒体分析已取消'));
});

async function main() {
  try {
    if (workerData.mediaBin) process.env.OPENKINO_MEDIA_BIN = workerData.mediaBin;
    const result = workerData.fileJob
      ? await runAnalysisFileJob(workerData, controller.signal)
      : workerData.job === 'serialize'
        ? JSON.stringify(workerData.value, null, 2)
        : workerData.job === 'lyrics'
          ? alignLyrics(workerData.lyrics, workerData.words, workerData.lyricAlignment)
          : workerData.job === 'lipCurves'
            ? measureLipSync(workerData.observation, workerData.pcm, workerData.sampleRate, workerData.options)
            : workerData.sourceWords
              ? alignWordTimes(
                  workerData.sourceWords,
                  workerData.referenceWords,
                  workerData.near,
                  workerData.wordAlignment,
                )
              : workerData.reference
                ? alignPCM(
                    workerData.pcm,
                    workerData.reference,
                    workerData.sampleRate,
                    workerData.near,
                    workerData.spectralAlignment,
                  )
                : analyzePCMBeats(
                    workerData.pcm,
                    workerData.sampleRate,
                    workerData.hitOptions,
                    workerData.drumPCM,
                    workerData.riserPCM,
                    workerData.beatOptions,
                  );
    controller.signal.throwIfAborted();
    parentPort!.postMessage({ result });
  } catch (error) {
    parentPort!.postMessage({ error: error instanceof Error ? error.message : String(error) });
  } finally {
    parentPort!.close();
  }
}

void main();
