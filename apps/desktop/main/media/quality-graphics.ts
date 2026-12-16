import sharp from "sharp";
import type { CompositionDocument } from "../../../../packages/shared/media/composition/document";
import type { QualityEvidence, QualityOptions } from "../../../../packages/shared/media/quality-report";
import { dualBackgroundMatte } from "../../../../packages/shared/media/dual-background-matte";
import {
  alphaBounds,
  evaluateSafeArea,
  extractStyleData,
  type GraphicInput,
  type SafeSample,
} from "../generation/composition-quality";
import { qualitySongClock } from "./quality-clock";
import type {
  GraphicQualityMode,
  GraphicRoleInventory,
} from "../../../../packages/shared/media/quality-graphic-capture";

export function graphicQualitySchedule(graphic: GraphicInput, fps: number) {
  const frames = new Set<number>(),
    fullFrames = new Set<number>();
  const end = Math.round(graphic.end * fps) - Math.round(graphic.start * fps);
  const add = (t: number) => {
    const f = Math.round(t * fps);
    if (f >= 0 && f < end) frames.add(f);
  };
  add(0);
  add((end - 1) / fps);
  let scheduled = false;
  try {
    const data = extractStyleData(graphic.draft.browser?.script ?? ""),
      offset = Number(data.timeOffset) || 0;
    if (
      !Array.isArray(data.qualitySampleTimes) ||
      !data.qualitySampleTimes.every(t => typeof t === "number" && Number.isFinite(t))
    )
      throw Error("Missing explicit quality sample schedule");
    for (const t of data.qualitySampleTimes as number[]) add(t - offset);
    for (const interval of Array.isArray(data.qualityFullFrameIntervals)
      ? (data.qualityFullFrameIntervals as { start: number; end: number }[])
      : []) {
      if (!Number.isFinite(interval.start) || !Number.isFinite(interval.end) || interval.end <= interval.start)
        throw Error("Invalid quality interval");
      for (
        let f = Math.max(0, Math.floor((interval.start - offset) * fps));
        f < Math.min(end, Math.ceil((interval.end - offset) * fps));
        f++
      )
        fullFrames.add(f);
    }
    scheduled = true;
  } catch {
    /* Preserve endpoints and report incomplete schedule. */
  }
  const source = `${graphic.draft.browser?.markup}\n${graphic.draft.browser?.script}`;
  const explicitFullFrame = fullFrames.size > 0 || /data-quality-role\s*=\s*["']fullFrame["']/.test(source);
  if (explicitFullFrame && !fullFrames.size) for (let f = 0; f < end; f++) fullFrames.add(f);
  if (explicitFullFrame) for (const f of frames) fullFrames.add(f);
  return {
    content: [...frames].sort((a, b) => a - b),
    fullFrame: explicitFullFrame ? [...fullFrames].sort((a, b) => a - b) : [],
    scheduled,
  };
}

export type QualityGraphicRenderer = {
  qualityPng(
    time: number,
    background: "#000000" | "#ffffff",
    mode: GraphicQualityMode,
    padding: number,
  ): Promise<{ png: Buffer; inventory: GraphicRoleInventory }>;
  close(): void;
};

/** Actual content-only screenshots, not authored/DOM bounding boxes. Only the
 * explicit template role contract may exclude pixels; CSS class guesses cannot. */
export async function measureGraphicSafety(options: {
  doc: CompositionDocument;
  graphics: GraphicInput[];
  thresholds: QualityOptions["thresholds"];
  signal: AbortSignal;
  images?: ReadonlyMap<string, string>;
  songOffset?: number;
  progress?: (done: number, total: number) => void;
  openRenderer?: (graphic: GraphicInput) => Promise<QualityGraphicRenderer>;
}) {
  const { doc, signal } = options,
    samples: SafeSample[] = [],
    missing: QualityEvidence[] = [],
    warnings: QualityEvidence[] = [];
  const songOffset = options.songOffset ?? qualitySongClock(doc).offset;
  if (!options.thresholds.safeArea) return evaluateSafeArea([], undefined, doc.width, doc.height);
  const schedules = options.graphics.map(graphic => {
    const browser = graphic.draft.browser;
    if (!browser) missing.push({ layerId: graphic.id, reason: "No browser graphic capture evidence" });
    const schedule = graphicQualitySchedule(graphic, doc.fps);
    if (!schedule.scheduled)
      missing.push({ layerId: graphic.id, reason: "No cue keyframe schedule; only endpoints sampled" });
    return { graphic, schedule };
  });
  let total = schedules.reduce((sum, s) => sum + s.schedule.content.length + s.schedule.fullFrame.length, 0),
    done = 0;
  for (const { graphic, schedule } of schedules) {
    if (!graphic.draft.browser) continue;
    signal.throwIfAborted();
    const browser = graphic.draft.browser!;
    // The same saved source renders in the existing sandbox. Excluding marked
    // decoration is a measurement-only CSS change, never a saved draft edit.
    let renderer: QualityGraphicRenderer | undefined,
      warned = false;
    const padding = Math.ceil(Math.max(browser.width, browser.height) * 0.15);
    try {
      renderer = options.openRenderer
        ? await options.openRenderer(graphic)
        : await (await import("../canvas/browser-draft-renderer")).openBrowserDraft(browser, signal, options.images);
      for (const mode of ["content", "fullFrame"] as const)
        for (const frame of schedule[mode]) {
          signal.throwIfAborted();
          const t = frame / doc.fps;
          const black = await renderer.qualityPng(t, "#000000", mode, padding),
            white = await renderer.qualityPng(t, "#ffffff", mode, padding);
          // Dynamic templates may create roles without a literal markup string.
          // Once observed, require full-frame coverage rather than silently
          // omitting those pixels from a content-only capture.
          if (mode === "content" && black.inventory.fullFrame.length && !schedule.fullFrame.length) {
            schedule.fullFrame = Array.from(
              { length: Math.round(graphic.end * doc.fps) - Math.round(graphic.start * doc.fps) },
              (_, i) => i,
            );
            total += schedule.fullFrame.length;
          }
          const [b, w] = await Promise.all(
            [black.png, white.png].map(png => sharp(png, { ignoreIcc: true }).removeAlpha().raw().toBuffer()),
          );
          const width = browser.width + 2 * padding,
            height = browser.height + 2 * padding;
          const bounds = alphaBounds(dualBackgroundMatte(b, w), width, height);
          const localFrame = Math.round(graphic.start * doc.fps) + frame,
            time = localFrame / doc.fps + songOffset;
          const shot = doc.shots.find(
            s => localFrame >= Math.round(s.start * doc.fps) && localFrame < Math.round(s.end * doc.fps),
          );
          samples.push({
            layerId: graphic.id,
            time,
            frame: localFrame,
            bounds,
            width: browser.width,
            height: browser.height,
            shotId: shot?.id,
            role: mode,
            roles: black.inventory[mode],
            padding,
            overscanClipped:
              !!bounds && (bounds.left === 0 || bounds.top === 0 || bounds.right === width || bounds.bottom === height),
          });
          if (!warned && black.inventory.unmarked) {
            warnings.push({
              layerId: graphic.id,
              reason:
                "Unmarked graphic elements treated as content (safe margins); add data-quality-role/type to declare intent",
              count: black.inventory.unmarked,
            });
            warned = true;
          }
          if (mode === "fullFrame" && bounds && !black.inventory.unclippedStage)
            missing.push({
              layerId: graphic.id,
              frame: localFrame,
              time,
              reason: "No data-quality-stage: internal viewport clipping cannot be ruled out",
            });
          options.progress?.(++done, total);
        }
    } catch (error) {
      signal.throwIfAborted();
      missing.push({
        layerId: graphic.id,
        time: graphic.start + songOffset,
        frame: Math.round(graphic.start * doc.fps),
        reason: `Graphic capture unavailable: ${error instanceof Error ? error.message : String(error)}`,
      });
    } finally {
      renderer?.close();
    }
  }
  if (samples.length && !samples.some(s => s.bounds))
    missing.push({ reason: "All content samples transparent; visible text coverage not demonstrated" });
  return evaluateSafeArea(samples, options.thresholds.safeArea, doc.width, doc.height, missing, warnings);
}
