import { z } from 'zod';

// Provider timing is milliseconds. Strip unknown keys (especially remote URLs)
// and bound collections before retaining optional music metadata.
const time=z.number().int().nonnegative().max(86_400_000).nullish();
const word=z.object({start:time,end:time,text:z.string().max(500).nullish()});
const line=z.object({start:time,end:time,text:z.string().max(5000).nullish(),words:z.array(word).max(1000).nullish()});
const section=z.object({section_type:z.string().max(80).nullish(),start:time,end:time,lines:z.array(line).max(200).nullish()});
export const platformAudioMetadataSchema=z.object({
  song_id:z.string().min(1).max(256).nullish(),duration:time,lyrics_sections:z.array(section).max(100).nullish(),
  providerMetadata:z.record(z.string(),z.json()).refine(value=>JSON.stringify(value).length<=2*1024*1024,'Audio metadata too large').optional(),
});
export type PlatformAudioMetadata=z.infer<typeof platformAudioMetadataSchema>;

/** Keep provider-specific lyrics/alignment/timing without guessing their units.
 * Remote file locations and credential-like fields are not project metadata. */
export function falAudioMetadata(value: Record<string, unknown>, mureka = false): PlatformAudioMetadata {
  const clean = (input: unknown, depth = 0): unknown => {
    if (depth > 40) throw Error('Audio metadata nesting too deep');
    if (Array.isArray(input)) return input.map(item=>clean(item,depth+1));
    if (input && typeof input === 'object') return Object.fromEntries(Object.entries(input)
      .filter(([key])=>!/^(?:url|uri|.*_urls?|audio|audio_file|audios|audio_files|outputs|results|files|custom_voice_id|api_key|authorization|access_token|refresh_token|secret|password|__proto__|constructor)$/i.test(key))
      .map(([key,item])=>[key,clean(item,depth+1)]));
    return input;
  };
  const canonical = mureka ? platformAudioMetadataSchema.parse(value) : {};
  return platformAudioMetadataSchema.parse({...canonical,providerMetadata:clean(value)});
}
