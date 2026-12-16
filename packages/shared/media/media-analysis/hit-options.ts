import { z } from "zod";

export const musicHitKinds = [
  "kick",
  "snare",
  "hat",
  "impact",
  "riser_end",
  "fill",
  "tape_stop",
  "cut",
  "stutter",
  "key_change",
] as const;
export const musicHitSchema = z
  .object({
    time: z.number().finite().nonnegative(),
    kind: z.enum(musicHitKinds),
    strength: z.number().finite().min(0).max(1),
  })
  .strict();
export const hitOptionsSchema = z
  .object({
    sectionEnergy: z
      .array(z.object({ match: z.string().min(1), energy: z.number().min(0).max(1) }).strict())
      .optional()
      .describe(
        "Ordered name rules for section energy, case-insensitive substring; the first match wins and unmatched names use measured RMS. Styles supply these (e.g. a preset's energy rules); no rules means energy is measured.",
      ),
    sections: z
      .array(
        z
          .object({
            start: z.number().finite().nonnegative(),
            end: z.number().finite().positive(),
            name: z.string().optional(),
          })
          .strict()
          .refine(s => s.end > s.start, "段落结束必须晚于开始"),
      )
      .refine(ss => ss.every((s, i) => !i || s.start >= ss[i - 1].end), "段落必须按序且不重叠")
      .optional()
      .describe(
        "Optional confirmed section ranges in source seconds. Boundaries guide fill/riser analysis. Energy comes from measured mix RMS unless sectionEnergy rules (usually from a style preset) map names to energy. Omit for mix-energy novelty sections with no invented verse/chorus labels.",
      ),
    annotations: z
      .array(musicHitSchema)
      .optional()
      .describe(
        "Optional confirmed/manual or post-report events {time,kind,strength:0..1} in source seconds. tape_stop/cut/stutter/key_change are NEVER inferred from mix audio. Equal kind/time annotations replace detections within 1ms; provenance is retained separately.",
      ),
    annotationMode: z
      .enum(["replace", "append"])
      .optional()
      .describe(
        "Default replace overrides same-kind detections within 1ms. append preserves layered events at the same time, matching v7's post-report merge (e.g. detected and authored riser_end together). Neither mode claims annotation events were detected.",
      ),
  })
  .strict();
export type MusicHit = z.infer<typeof musicHitSchema>;
export type HitOptions = z.infer<typeof hitOptionsSchema>;
