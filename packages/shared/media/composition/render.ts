import { z } from "zod";

const positive = z.number().finite().positive();
export const compositionRenderFields = {
  newOutput: z.boolean().optional().describe("For a complete edit-node film, create another independent output video. Default adds a version to its bound output. Preview/range/frames remain internal working files."),
  cacheMaxBytes: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER).optional().describe(
    "Resource protection, not an Agent/count limit. Total composition cache budget in bytes; default 1073741824 (1 GiB), 0 disables new cache writes. Complete graphics/audio entries use LRU eviction. ENOSPC preflight sums output/temp/cache allocations per volume; free space then explicitly resume the SAME runId, preserving completed operation receipts. See docs/render-disk-resilience.md for estimates.",
  ),
  cacheMode: z
    .enum(["reuse", "bypass"])
    .optional()
    .describe(
      "Default reuse verifies/reuses whole-film audio and unchanged graphics frames. Cold uncached browser samples replay preceding raster states to preserve exact glyph transparency; receipts report warmupFrames and progress phase=graphics_warmup. bypass regenerates locally without reading or overwriting old caches; use it to recover from corrupt cache receipts. No provider call.",
    ),
  preview: z
    .boolean()
    .optional()
    .describe(
      "Low resolution preview; preserves document aspect ratio and fps by default. Independent previewSize/previewFps overrides are available.",
    ),
  quality: z
    .enum(["preview", "final", "master"])
    .optional()
    .describe(
      "Encoding preset, default final (preview when preview=true). final/master preserve fine graphics and grain; receipt includes actual codec/quality/bitrate/pixel format.",
    ),
  codec: z
    .enum(["h264_videotoolbox", "libx264", "h264_mf", "libopenh264", "prores_ks"])
    .optional()
    .describe(
      "Explicit installed encoder; unavailable explicit codecs fail before rendering. master defaults to very high quality H264; prores_ks produces a MOV intermediate.",
    ),
  bitrate: positive
    .int()
    .optional()
    .describe(
      "Target average bits/second, replaces preset quality mode; actual bitrate is measured in the receipt. Preview preset bitrate scales with output pixels and fps. ProRes uses encoderQuality/profile instead.",
    ),
  encoderQuality: z
    .number()
    .finite()
    .min(0)
    .max(100)
    .optional()
    .describe(
      "0..100 quality (higher is better); mapped to native quality or x264 CRF. Mutually exclusive with bitrate.",
    ),
  previewSize: z
    .object({ width: positive.int(), height: positive.int() })
    .strict()
    .optional()
    .describe(
      "Fit within this box preserving document aspect ratio; independent of fps.",
    ),
  previewFps: positive
    .optional()
    .describe(
      "Optional output sampling fps. Effects retain document-time durations; omitted preserves document fps.",
    ),
  range: z
    .object({
      start: z.number().finite().nonnegative(),
      end: positive,
      unit: z.enum(["seconds", "frames"]).optional(),
    })
    .strict()
    .optional()
    .describe(
      "Original document interval [start,end), seconds by default or document frames. Rounds once to document frame grid, preserves transition handles, graphics local clocks and whole-film audio mastering.",
    ),
  frames: z
    .array(z.number().int().nonnegative())
    .min(1)
    .optional()
    .describe(
      "Original document frame indices for lossless PNG stills. No MP4 is generated; output receipt lists exact frame/PTS and dependency fingerprint. Mutually exclusive with range.",
    ),
};
export const compositionRenderRequestSchema = z
  .object(compositionRenderFields)
  .strict()
  .superRefine((v, ctx) => {
    if (
      v.frames &&
      (v.codec !== undefined ||
        v.bitrate !== undefined ||
        v.encoderQuality !== undefined)
    )
      ctx.addIssue({
        code: "custom",
        path: ["frames"],
        message:
          "frames outputs lossless PNG; codec/bitrate/encoderQuality apply to video only",
      });
    if (v.frames && new Set(v.frames).size !== v.frames.length)
      ctx.addIssue({
        code: "custom",
        path: ["frames"],
        message: "Frame indices must be unique",
      });
    if (v.range && v.range.end <= v.range.start)
      ctx.addIssue({
        code: "custom",
        path: ["range"],
        message: "end must exceed start",
      });
    if (
      v.range?.unit === "frames" &&
      (!Number.isInteger(v.range.start) || !Number.isInteger(v.range.end))
    )
      ctx.addIssue({
        code: "custom",
        path: ["range"],
        message: "Frame range must use integer document frames",
      });
    if (v.frames && v.range)
      ctx.addIssue({
        code: "custom",
        path: ["frames"],
        message: "frames and range are mutually exclusive",
      });
    if (v.bitrate !== undefined && v.encoderQuality !== undefined)
      ctx.addIssue({
        code: "custom",
        path: ["bitrate"],
        message: "Choose bitrate or encoderQuality",
      });
  });
export type CompositionRenderRequest = z.infer<
  typeof compositionRenderRequestSchema
>;
