import type { CompositionFrames } from "./composition-render";

/** One-frame rendezvous between a serial browser timeline and its consumer.
 * Independent layers can run concurrently, but each glyph history stays serial.
 * A local encoder retry can rewind by constructing a fresh producer. */
export function compositionFrameStream(options: {
  dir: string;
  width: number;
  height: number;
  fps: number;
  timeOffset: number;
  count: number;
  signal?: AbortSignal;
  produce: (
    consume: (frame: number, pixels: Buffer) => Promise<void>,
    signal: AbortSignal,
  ) => Promise<CompositionFrames>;
}): CompositionFrames {
  let state: ReturnType<typeof start> | undefined,
    closed = false;
  const receipt: CompositionFrames = {
    dir: options.dir,
    fps: options.fps,
    timeOffset: options.timeOffset,
  };
  function start() {
    const controller = new AbortController(),
      signal = options.signal
        ? AbortSignal.any([controller.signal, options.signal])
        : controller.signal;
    let request:
      | {
          frame: number;
          resolve: (pixels: Buffer) => void;
          reject: (error: unknown) => void;
        }
      | undefined;
    let wake: (() => void) | undefined,
      last = -1,
      pixels: Buffer | undefined,
      failure: unknown,
      finished = false;
    const abort = () => {
      failure = signal.reason;
      request?.reject(failure);
      request = undefined;
      wake?.();
    };
    signal.addEventListener("abort", abort, { once: true });
    const task = options
      .produce(async (frame, data) => {
        while (!request) {
          signal.throwIfAborted();
          await new Promise<void>((resolve) => {
            wake = resolve;
          });
          wake = undefined;
        }
        signal.throwIfAborted();
        if (frame < request.frame) return;
        if (frame !== request.frame)
          throw Error("Graphics stream frame clock mismatch");
        last = frame;
        pixels = data;
        const pending = request;
        request = undefined;
        pending.resolve(data);
      }, signal)
      .then(
        (stats) => {
          receipt.cacheHits = stats.cacheHits;
          receipt.capturedFrames = stats.capturedFrames;
          receipt.warmupFrames = stats.warmupFrames;
          receipt.reusedFrames = stats.reusedFrames;
        },
        (error) => {
          failure = error;
          request?.reject(error);
          request = undefined;
        },
      )
      .finally(() => {
        finished = true;
        if (request) {
          failure ??= Error("Graphics stream ended before requested frame");
          request.reject(failure);
          request = undefined;
        }
        signal.removeEventListener("abort", abort);
        wake?.();
      });
    return {
      get last() {
        return last;
      },
      read(frame: number) {
        signal.throwIfAborted();
        if (failure) throw failure;
        if (frame === last && pixels) return Promise.resolve(pixels);
        if (finished)
          throw Error("Graphics stream ended before requested frame");
        if (request) throw Error("Graphics stream already reading a frame");
        return new Promise<Buffer>((resolve, reject) => {
          request = { frame, resolve, reject };
          wake?.();
        });
      },
      async stop() {
        controller.abort(Error("Graphics stream closed"));
        wake?.();
        await task;
      },
      task,
    };
  }
  receipt.stream = {
    width: options.width,
    height: options.height,
    async readFrame(frame) {
      if (closed) throw Error("Graphics stream is closed");
      if (!Number.isSafeInteger(frame) || frame < 0)
        throw Error("Invalid graphics stream frame");
      const n = Math.min(frame, options.count - 1);
      if (state && n < state.last) {
        await state.stop();
        state = undefined;
      }
      state ??= start();
      return state.read(n);
    },
    async close() {
      if (closed) return;
      closed = true;
      if (state) {
        if (state.last === options.count - 1) await state.task;
        else await state.stop();
      }
    },
  };
  return receipt;
}
