import { AsyncLocalStorage } from "node:async_hooks";

interface MediaOperationScope {
  signal: AbortSignal;
  pending: Set<Promise<unknown>>;
}
const scopes = new AsyncLocalStorage<MediaOperationScope>();

export function mediaOperationSignal(): AbortSignal | undefined {
  return scopes.getStore()?.signal;
}

export function throwIfMediaOperationAborted(): void {
  mediaOperationSignal()?.throwIfAborted();
}

/** Track the entire pipeline, including its finally/rollback, not only its child processes. */
export function trackMediaOperation<T>(
  operation: () => Promise<T>,
): Promise<T> {
  const scope = scopes.getStore();
  const pending = Promise.resolve().then(() => {
    scope?.signal.throwIfAborted();
    return operation();
  });
  if (scope) {
    scope.pending.add(pending);
    void pending.then(
      () => scope.pending.delete(pending),
      () => scope.pending.delete(pending),
    );
  }
  return pending;
}

/** A cancelled caller cannot release its directories while native work can still publish. */
export function withMediaOperationScope<T>(
  signal: AbortSignal,
  operation: () => Promise<T>,
): Promise<T> {
  const parentSignal = mediaOperationSignal();
  const effectiveSignal = parentSignal
    ? AbortSignal.any([parentSignal, signal])
    : signal;
  const scope: MediaOperationScope = {
    signal: effectiveSignal,
    pending: new Set(),
  };
  // A nested caller may add cancellation, but cannot escape its parent's lifetime.
  return trackMediaOperation(() =>
    scopes.run(scope, async () => {
      try {
        effectiveSignal.throwIfAborted();
        return await operation();
      } finally {
        while (scope.pending.size) {
          await Promise.allSettled([...scope.pending]);
        }
      }
    }),
  );
}
