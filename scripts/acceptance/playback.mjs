// Recompute the verdict from renderer timestamps, not from the driver's
// completion signal. A later pause, seek or edit navigation is not evidence
// that the player advanced inside the action's time window.
export function inspectPlayback(samples, f, keyboard = false) {
  const activation = row =>
    row.trusted &&
    row.input?.trusted &&
    row.input.t <= row.t &&
    (keyboard ? row.input.type === 'keydown' && row.input.key === ' ' : row.input.type === 'pointerdown');
  const first = samples?.[0];
  if (
    first?.kind !== 'click' ||
    !activation(first) ||
    !Number.isFinite(first.baseline) ||
    (first.time !== null && (!first.paused || first.time !== first.baseline))
  )
    return 'activation';
  const src = samples.find(row => row.src)?.src;
  let play = false,
    playing = false,
    reached = false,
    stopped = false,
    pause;
  for (const [i, row] of samples.entries()) {
    const { kind, t, time } = row;
    if (!Number.isFinite(t) || (i && t < samples[i - 1].t)) return 'order';
    if (kind === 'wrong-target' || (i && kind === 'click' && !activation(row))) return 'activation';
    if (row.error || ['error', 'ended', 'emptied'].includes(kind)) return 'media error';
    if (row.seeking || kind === 'seeking' || kind === 'seeked') return 'unexpected seek';
    if (time === null) {
      if (play || (i && samples[i - 1].time !== null)) return 'lost media';
      continue;
    }
    if (!Number.isFinite(time) || !src || row.src !== src || !row.same) return 'changed media';
    if (kind === 'play') {
      if (play || !row.trusted) return 'unexpected play';
      play = true;
    }
    if (kind === 'waiting') playing = false;
    if (kind === 'playing') {
      if (!play || !row.trusted) return 'unexpected playing';
      playing = true;
    }
    if (kind === 'pause') {
      if (!stopped || !row.trusted || pause) return 'premature pause';
      pause = row;
    }
    if (pause && (!row.paused || time > pause.time + f.maxPauseDriftSec || time < pause.time - f.maxPauseDriftSec))
      return 'pause drift';
    if (
      !reached &&
      kind === 'frame' &&
      playing &&
      !row.paused &&
      row.ready >= 2 &&
      t - first.t <= f.playWaitMs &&
      time >= first.baseline + f.minimumTimeIncreaseSec
    )
      reached = true;
    if (i && kind === 'click') {
      if (!reached) return 'clock';
      if (row.paused || stopped) return 'pause target';
      stopped = true;
    }
  }
  if (!reached) return 'clock';
  const last = samples.at(-1);
  if (!pause || last.kind !== 'end' || last.t - pause.t < f.pauseWaitMs) return 'pause';
  return null;
}
