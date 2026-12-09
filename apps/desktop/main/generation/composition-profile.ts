/** Optional local wall-clock diagnostics. Concurrent/nested stages overlap;
 * no pixels, paths or project content enter these measurements. */
export type CompositionTiming = (stage: string, milliseconds: number) => void;
export function timed<T>(
  profile: CompositionTiming | undefined,
  stage: string,
  work: () => T,
): T {
  if (!profile) return work();
  const start = performance.now();
  try {
    return work();
  } finally {
    profile(stage, performance.now() - start);
  }
}
export async function timedAsync<T>(
  profile: CompositionTiming | undefined,
  stage: string,
  work: () => Promise<T>,
): Promise<T> {
  if (!profile) return work();
  const start = performance.now();
  try {
    return await work();
  } finally {
    profile(stage, performance.now() - start);
  }
}
