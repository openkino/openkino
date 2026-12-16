import { z } from 'zod';

// Provider timing is milliseconds. Strip unknown keys (especially remote URLs)
// and bound collections before retaining optional music metadata.
const time = z.number().int().nonnegative().max(86_400_000).nullish();
const word = z.object({ start: time, end: time, text: z.string().max(500).nullish() });
const line = z.object({
  start: time,
  end: time,
  text: z.string().max(5000).nullish(),
  words: z.array(word).max(1000).nullish(),
});
const section = z.object({
  section_type: z.string().max(80).nullish(),
  start: time,
  end: time,
  lines: z.array(line).max(200).nullish(),
});
export const platformAudioMetadataSchema = z.object({
  song_id: z.string().min(1).max(256).nullish(),
  duration: time,
  lyrics_sections: z.array(section).max(100).nullish(),
  providerMetadata: z
    .record(z.string(), z.json())
    .refine(value => JSON.stringify(value).length <= 2 * 1024 * 1024, 'Audio metadata too large')
    .optional(),
});
export type PlatformAudioMetadata = z.infer<typeof platformAudioMetadataSchema>;
