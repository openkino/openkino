export interface SkillDraft {
  skillId: string;
  prompt: string;
}

let bufferedDraft: SkillDraft | null = null;
let inFlightTake: Promise<void> | null = null;

/**
 * Pulls a pending deep-link skill draft from the main-process inbox (if any) and delivers it
 * to `onDraft` only when `isActive()` returns true.
 *
 * Buffers the fetched draft at module scope across React StrictMode mount -> cleanup -> remount
 * cycles and deduplicates concurrent in-flight `takeSkillDraft()` calls, clearing the buffer
 * only once an active caller consumes it.
 */
export async function consumePendingSkillDraft(
  takeSkillDraft: (() => Promise<SkillDraft | null>) | undefined,
  onDraft: (draft: SkillDraft) => void,
  isActive: () => boolean = () => true,
): Promise<boolean> {
  if (!bufferedDraft) {
    if (!takeSkillDraft) return false;
    if (!inFlightTake) {
      const pending = takeSkillDraft()
        .then(fetched => {
          if (fetched?.prompt && !bufferedDraft) bufferedDraft = fetched;
        })
        .finally(() => {
          if (inFlightTake === pending) inFlightTake = null;
        });
      inFlightTake = pending;
    }
    await inFlightTake;
  }
  if (!bufferedDraft || !isActive()) return false;
  const draft = bufferedDraft;
  bufferedDraft = null;
  onDraft(draft);
  return true;
}

/** Resets module-level draft buffer and in-flight state (for tests). */
export function resetPendingSkillDraftConsumer(): void {
  bufferedDraft = null;
  inFlightTake = null;
}
