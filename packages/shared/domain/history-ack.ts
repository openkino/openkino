import { HISTORY_SKIP_REASONS, selectionFromHistory } from "./history";
import type { HistoryRestoreResult, HistorySelection } from "./history";

export type HistoryApplyResult = Pick<
  HistoryRestoreResult,
  "appliedSelections" | "skipped" | "warnings"
>;
export const historySelectionIdentity = (selection: HistorySelection) =>
  JSON.stringify([
    selection.sourceProjectId,
    selection.taskId,
    selection.assetId ?? null,
  ]);
export const historySelectionVersion = (selection: HistorySelection) =>
  JSON.stringify([historySelectionIdentity(selection), selection.fingerprint]);

/** A response partitions the original requested versions exactly once. Never
 * consume a newer selection or silently retry an already-restored result. */
export function reconcileHistoryApply(
  request: HistorySelection[],
  result: HistoryApplyResult,
): { applied: Set<string>; failed: HistorySelection[] } {
  if (
    !result ||
    !Array.isArray(result.appliedSelections) ||
    !Array.isArray(result.skipped)
  )
    throw new Error("Invalid history acknowledgement");
  const requested = new Set(request.map(historySelectionVersion)),
    accounted = new Set<string>();
  const add = (selection: HistorySelection) => {
    const key = historySelectionVersion(selection);
    if (!requested.has(key) || accounted.has(key))
      throw new Error("Unmatched history acknowledgement");
    accounted.add(key);
  };
  result.appliedSelections.forEach(add);
  result.skipped.forEach(({ selection, reason }) => {
    if (!HISTORY_SKIP_REASONS.includes(reason))
      throw new Error("Invalid history reason");
    add(selection);
  });
  if (requested.size !== request.length || accounted.size !== requested.size)
    throw new Error("Incomplete history acknowledgement");
  return {
    applied: new Set(result.appliedSelections.map(historySelectionVersion)),
    failed: result.skipped.map(({ selection }) =>
      selectionFromHistory(selection),
    ),
  };
}
