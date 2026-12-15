import type { CompositionDocument } from "../../../../packages/shared/media/composition/document";

/** Effect timeOffset is not necessarily the audible song's source clock.
 * Prefer the analysis-bound bed; otherwise all audible beds must agree. */
export function qualitySongClock(doc: CompositionDocument, analysis?: unknown) {
  const source =
    analysis && typeof analysis === "object"
      ? (analysis as { source?: { assetId?: unknown } }).source?.assetId
      : undefined;
  const beds = doc.audio.filter(a => (a.gain ?? 1) > 0 && (typeof source !== "string" || a.assetId === source));
  const offsets = beds.map(a => (a.srcIn ?? 0) - a.start);
  if (offsets.length && offsets.every(v => Math.abs(v - offsets[0]) < 1e-7))
    return {
      offset: offsets[0],
      status: "bound" as const,
      source: typeof source === "string" ? "analysis-bound-audio-srcIn-minus-start" : "audio-srcIn-minus-start",
    };
  if (!doc.audio.length && typeof source !== "string")
    return { offset: doc.timeOffset ?? 0, status: "declared" as const, source: "composition-timeOffset/no-audio-bed" };
  return {
    offset: doc.timeOffset ?? 0,
    status: "ambiguous" as const,
    source: "composition-timeOffset-fallback",
    reason:
      typeof source === "string" && !beds.length
        ? "Analysis source is not an audible song bed in this composition"
        : "Multiple/missing audible song clocks; bind songAnalysis to the intended song asset",
  };
}
