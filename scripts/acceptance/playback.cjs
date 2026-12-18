/* global q */
// Serialized into one isolated test window. Capture before React handles the
// activation, including players that only mount a video on the first click.
module.exports = function armPlayback(start, player, stop, fixture, fault) {
  const { minimumTimeIncreaseSec, playWaitMs } = fixture;
  const samples = [];
  const signal = new AbortController();
  const on = (type, fn) => document.addEventListener(type, fn, { capture: true, signal: signal.signal });
  const current = () => q(player + ' video');
  let first,
    input,
    frame,
    timer,
    resolve,
    playing = false;
  const progress = new Promise(done => {
    resolve = done;
  });
  const sample = (kind, event) => {
    const v = current();
    if (v) first ??= v;
    const row = {
      kind,
      time: v?.currentTime ?? null,
      // Reuse the time recorded by the document click listener before any DOM probes.
      t: kind === 'click' ? window.events.at(-1).time : performance.now(),
      paused: v?.paused,
      ready: v?.readyState,
      rate: v?.playbackRate,
      seeking: v?.seeking,
      error: v?.error?.code,
      src: v && (v.currentSrc || v.src),
      same: v && v === first,
      trusted: event?.isTrusted,
    };
    samples.push(row);
    return row;
  };
  const tick = () => {
    const row = sample('frame');
    const click = samples[0];
    const elapsed = row.t - click.t;
    const reached =
      playing &&
      row.same &&
      !row.seeking &&
      !row.paused &&
      !row.error &&
      row.ready >= 2 &&
      row.time >= click.baseline + minimumTimeIncreaseSec;
    if (elapsed >= playWaitMs || reached) {
      clearTimeout(timer);
      resolve(elapsed <= playWaitMs && reached);
    } else frame = requestAnimationFrame(tick);
  };
  const deadline = () => {
    // Timers may fire early or late. Only an actual in-window observation counts.
    const left = samples[0].t + playWaitMs - performance.now();
    if (left > 0) timer = setTimeout(deadline, left);
    else {
      cancelAnimationFrame(frame);
      tick();
    }
  };
  for (const type of ['keydown', 'pointerdown'])
    on(type, e => {
      input = { type, key: e.key, trusted: e.isTrusted, t: performance.now(), button: e.target.closest('button') };
    });
  on('click', e => {
    const button = e.target.closest('button');
    const selector = samples.length ? stop : start;
    const row = sample(button?.matches(selector) ? 'click' : 'wrong-target', e);
    if (input?.button && input.button === button) {
      const { type, key, trusted, t } = input;
      row.input = { type, key, trusted, t };
    }
    input = null;
    if (samples.length !== 1) return;
    // The fullscreen action mounts a new zero-based preview, independently
    // of the paused source. A dormant card exposes its position on the range.
    row.baseline = row.time ?? (player === '.media-preview' ? 0 : q(player + ' .video-controls input')?.valueAsNumber);
    if (row.kind !== 'click' || !row.trusted || !row.input?.trusted) return resolve(false);
    frame = requestAnimationFrame(tick);
    timer = setTimeout(deadline, row.t + playWaitMs - performance.now());
  });
  for (const kind of [
    'play',
    'waiting',
    'canplay',
    'playing',
    'stalled',
    'pause',
    'seeking',
    'seeked',
    'error',
    'ended',
    'emptied',
  ]) {
    on(kind, e => {
      if (!samples.length || (e.target !== first && e.target !== current())) return;
      sample(kind, e);
      if (kind === 'playing') playing = true;
      if (['waiting', 'pause', 'seeking', 'error', 'ended', 'emptied'].includes(kind)) playing = false;
    });
  }
  if (fault) {
    // Intercept only the first request for this video. No product hooks.
    const original = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      if (this !== current()) return original.call(this);
      HTMLMediaElement.prototype.play = original;
      const row = sample('injected');
      row.fault = fault;
      if (fault === 'zero') {
        this.playbackRate = 0;
        return original.call(this);
      }
      if (fault === 'short') {
        this.addEventListener('playing', () => setTimeout(() => this.pause(), 95), { once: true });
        return original.call(this);
      }
      return new Promise(done => setTimeout(done, fault)).then(() => original.call(this));
    };
  }
  window.playback = {
    progress: () => (samples.length ? progress : false),
    finish: () => {
      signal.abort();
      clearTimeout(timer);
      cancelAnimationFrame(frame);
      sample('end');
      return samples;
    },
  };
};
