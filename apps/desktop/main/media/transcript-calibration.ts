/**
 * Local RMS-peak boundary calibration for word-timed ASR transcripts.
 * Gently trims leading/trailing silence within a bounded window while
 * preserving monotonic, non-overlapping word timestamps.
 */
export const PEAKS_PER_SECOND = 100;

type Word = { text: string; start: number; end: number; p?: number };

export function calibrateTranscriptWords<T extends Word>(
  words: T[],
  peaks: number[],
  duration: number,
): T[] {
  if (!words.length || !peaks.length || duration <= 0) {
    return words.map(w => ({ ...w }));
  }

  let maxPeak = 0;
  for (let i = 0; i < peaks.length; i++) {
    if (peaks[i] > maxPeak) maxPeak = peaks[i];
  }
  if (maxPeak <= 1e-6) return words.map(w => ({ ...w }));

  const silenceThreshold = maxPeak * 0.04;
  const maxShiftBins = Math.round(0.12 * PEAKS_PER_SECOND);
  const toBin = (sec: number) =>
    Math.max(0, Math.min(peaks.length - 1, Math.round((sec / duration) * (peaks.length - 1))));
  const toSec = (bin: number) => (bin / Math.max(1, peaks.length - 1)) * duration;

  const result = words.map(w => ({ ...w }));
  for (let i = 0; i < result.length; i++) {
    const word = result[i];
    const minStart = i > 0 ? result[i - 1].end : 0;
    const maxEnd = i + 1 < result.length ? result[i + 1].start : duration;

    let startBin = toBin(Math.max(minStart, word.start));
    let endBin = toBin(Math.min(maxEnd, word.end));
    if (endBin <= startBin) continue;

    // Trim leading silence inside the word span (bounded by maxShiftBins)
    const startLimit = Math.min(endBin - 1, startBin + maxShiftBins);
    while (startBin < startLimit && peaks[startBin] < silenceThreshold) {
      startBin++;
    }
    // Trim trailing silence inside the word span (bounded by maxShiftBins)
    const endLimit = Math.max(startBin + 1, endBin - maxShiftBins);
    while (endBin > endLimit && peaks[endBin] < silenceThreshold) {
      endBin--;
    }

    const nextStart = Math.max(minStart, Math.min(word.end, toSec(startBin)));
    const nextEnd = Math.min(maxEnd, Math.max(nextStart, toSec(endBin)));
    word.start = Math.round(nextStart * 1000) / 1000;
    word.end = Math.round(nextEnd * 1000) / 1000;
  }

  return result;
}

export function pcmToPeaks(
  pcm: Float32Array,
  sampleRate: number,
  duration = pcm.length / sampleRate,
): number[] {
  const bins = Math.max(1, Math.ceil(duration * PEAKS_PER_SECOND));
  const out: number[] = [];
  for (let b = 0; b < bins; b++) {
    const a = Math.floor((b * pcm.length) / bins);
    const z = Math.max(a + 1, Math.floor(((b + 1) * pcm.length) / bins));
    let sum = 0;
    for (let i = a; i < z; i++) sum += pcm[i] * pcm[i];
    out.push(Math.sqrt(sum / Math.max(1, z - a)));
  }
  return out;
}
