import { useCallback, useSyncExternalStore } from "react";

import type { generationSubmissionStage } from "../../../../packages/shared/models/generation-submission";

type PreparationStage =
  "generation.card.savingDraft" | "desktop.checkingInputs" | ReturnType<typeof generationSubmissionStage>;
type Preparation = { stage: PreparationStage; createdAt: string };
type Entry = { token: symbol; value: Preparation };
const entries = new Map<string, Entry>();
const listeners = new Map<string, Set<() => void>>();
const keyFor = (projectId: string, nodeId: string) => JSON.stringify([projectId, nodeId]);
const emit = (key: string) => listeners.get(key)?.forEach(listener => listener());

/** Renderer-only feedback for the save/admission gap. Never a persisted task or
 * evidence of a provider submission. Ownership survives composer remounts. */
export function beginGenerationPreparation(projectId: string, nodeId: string) {
  const key = keyFor(projectId, nodeId);
  if (entries.has(key)) return undefined;
  const entry: Entry = {
    token: Symbol(),
    value: { stage: "generation.card.savingDraft", createdAt: new Date().toISOString() },
  };
  entries.set(key, entry);
  emit(key);
  return {
    stage(stage: PreparationStage) {
      if (entries.get(key)?.token !== entry.token || entry.value.stage === stage) return;
      entry.value = { ...entry.value, stage };
      emit(key);
    },
    finish() {
      if (entries.get(key)?.token !== entry.token) return;
      entries.delete(key);
      emit(key);
    },
  };
}

export function useGenerationPreparation(projectId: string, nodeId: string) {
  const key = keyFor(projectId, nodeId);
  const subscribe = useCallback(
    (listener: () => void) => {
      let set = listeners.get(key);
      if (!set) listeners.set(key, (set = new Set()));
      set.add(listener);
      return () => {
        set.delete(listener);
        if (!set.size) listeners.delete(key);
      };
    },
    [key],
  );
  return useSyncExternalStore(
    subscribe,
    useCallback(() => entries.get(key)?.value, [key]),
  );
}
