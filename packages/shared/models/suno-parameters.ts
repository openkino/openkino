/** Wire fields that Suno accepts only with custom=true. */
export const SUNO_CUSTOM_PARAMETERS: ReadonlySet<string> = new Set([
  'title',
  'style',
  'negative_tags',
  'auto_lyrics',
  'persona_id',
  'duration',
  'max_mode',
]);

/** An explicit composer mode switch removes controls unavailable in that mode. */
export function sunoModeParameters(mode: string, parameters: Record<string, unknown>): Record<string, unknown> {
  return mode === '歌词成曲'
    ? parameters
    : Object.fromEntries(Object.entries(parameters).filter(([key]) => !SUNO_CUSTOM_PARAMETERS.has(key)));
}
