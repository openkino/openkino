import { z } from 'zod';

export const loudnessEditSchema = z
  .object({
    operation: z.literal('loudness'),
    mode: z
      .enum(['normalize', 'gain'])
      .describe(
        'normalize targets -14 LUFS and at most -1 dBTP using two-pass loudnorm; gain applies a fixed dB change.',
      ),
    gainDb: z
      .number()
      .int()
      .min(-12)
      .max(12)
      .optional()
      .describe('Required only for gain mode; integer decibels from -12 to +12.'),
  })
  .strict()
  .superRefine((edit, ctx) => {
    if (edit.mode === 'gain' ? edit.gainDb === undefined : edit.gainDb !== undefined)
      ctx.addIssue({ code: 'custom', path: ['gainDb'], message: 'gainDb is required only for gain mode' });
  });
export type LoudnessEdit = z.infer<typeof loudnessEditSchema>;
