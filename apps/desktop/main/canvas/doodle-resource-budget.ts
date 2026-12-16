import { promises as fs } from 'node:fs';

const BYTES_PER_PIXEL = 32n;
const DISK_RESERVE_BYTES = 256n * 1024n * 1024n;

interface DoodleResourceRequest {
  directory: string;
  width: number;
  height: number;
  signal?: AbortSignal;
}

interface Waiter {
  signal?: AbortSignal;
  abort: () => void;
  resolve: (release: () => void) => void;
  reject: (reason: unknown) => void;
}

// This process-local gate covers annotation composition temporary resources.
// It does not bound unrelated image operations or the application's total RAM.
let active = false;
const waiting: Waiter[] = [];
const cancellation = (signal: AbortSignal) => signal.reason ?? new DOMException('标注合成已取消', 'AbortError');

function check(signal?: AbortSignal) {
  if (signal?.aborted) throw cancellation(signal);
}

function admitNext() {
  if (active) return;
  while (waiting.length) {
    const waiter = waiting.shift()!;
    waiter.signal?.removeEventListener('abort', waiter.abort);
    if (waiter.signal?.aborted) {
      waiter.reject(cancellation(waiter.signal));
      continue;
    }
    active = true;
    let released = false;
    waiter.resolve(() => {
      if (released) return;
      released = true;
      active = false;
      admitNext();
    });
    return;
  }
}

function acquire(signal?: AbortSignal): Promise<() => void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(cancellation(signal));
      return;
    }
    const waiter: Waiter = {
      signal,
      resolve,
      reject,
      abort: () => {
        const index = waiting.indexOf(waiter);
        if (index < 0) return;
        waiting.splice(index, 1);
        signal?.removeEventListener('abort', waiter.abort);
        reject(cancellation(signal!));
        admitNext();
      },
    };
    waiting.push(waiter);
    signal?.addEventListener('abort', waiter.abort, { once: true });
    if (signal?.aborted) waiter.abort();
    else admitNext();
  });
}

/** Serialize composition and preflight the destination volume after admission. */
export async function withDoodleResourceBudget<T>(request: DoodleResourceRequest, work: () => Promise<T>): Promise<T> {
  const { directory, width, height, signal } = request;
  if (!Number.isSafeInteger(width) || width <= 0 || !Number.isSafeInteger(height) || height <= 0)
    throw new Error('标注合成尺寸无效');
  check(signal);
  const requiredBytes = BigInt(width) * BigInt(height) * BYTES_PER_PIXEL + DISK_RESERVE_BYTES;
  const release = await acquire(signal);
  try {
    check(signal);
    const space = await fs.statfs(directory, { bigint: true });
    check(signal);
    if (space.bsize <= 0n) throw new Error('无法确认标注合成目标磁盘的可用空间');
    const availableBytes = (space.bavail > 0n ? space.bavail : 0n) * space.bsize;
    if (availableBytes < requiredBytes) {
      throw Object.assign(new Error('磁盘可用空间不足，未启动标注合成；请释放空间后重试'), {
        code: 'DOODLE_INSUFFICIENT_DISK_SPACE',
        requiredBytes: requiredBytes.toString(),
        availableBytes: availableBytes.toString(),
      });
    }
    check(signal);
    // Cancellation of admitted work remains the caller's responsibility. Keep
    // the slot until it settles, including its cleanup, rather than overlap it.
    return await work();
  } finally {
    release();
  }
}
