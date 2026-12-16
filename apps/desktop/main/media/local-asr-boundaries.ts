type Range = { from: number; to: number };
type Token = { text?: string; offsets?: Range };
type Row = { text?: string; offsets?: Range; tokens?: Token[] };
/** Correct only an official mapped final word snapped across a long removed VAD gap.
 * No text-length timing, word reallocation, or change to imported SRT. The 200ms
 * tail margin is acoustic padding, and the result remains a human-reviewed proposal.
 */
export function constrainWhisperSpeechTails(value: unknown, duration: number): unknown {
  const json = value as { token_time_space?: string; vad_segments?: { offsets?: Range }[]; transcription?: Row[] };
  if (json?.token_time_space !== 'original-source' || !json.vad_segments?.length) return value;
  if (!Array.isArray(json.vad_segments) || json.vad_segments.length > 20000 || !Array.isArray(json.transcription))
    throw new Error('语音时间证据无效，请导入 SRT');
  const windows: Range[] = [];
  let previous = 0;
  for (const entry of json.vad_segments) {
    const r = entry?.offsets;
    if (
      !r ||
      !Number.isSafeInteger(r.from) ||
      !Number.isSafeInteger(r.to) ||
      r.from < previous ||
      r.to <= r.from ||
      r.to > duration * 1000 + 100
    )
      throw new Error('语音时间证据无效，请导入 SRT');
    windows.push(r);
    previous = r.to;
  }
  return {
    ...json,
    transcription: json.transcription.map(row => {
      if (!row?.offsets || !Array.isArray(row.tokens) || row.tokens.length > 10000) return row;
      const words = row.tokens.filter(
        t => typeof t.text === 'string' && !/^\[_/.test(t.text) && /[\p{L}\p{N}]/u.test(t.text),
      );
      if (!words.length) return row;
      const last = words.at(-1)!.offsets;
      if (!last || !Number.isSafeInteger(last.from) || !Number.isSafeInteger(last.to) || last.to <= last.from)
        return row;
      const index = windows.findIndex(w => last.from >= w.from && last.from < w.to),
        window = windows[index],
        next = windows[index + 1];
      if (!window || !next || next.from - window.to < 1000 || Math.abs(last.to - next.from) > 10) return row;
      // Earlier lexical tokens in this caption must not belong to the next speech
      // window: an uncertain/mixed result keeps the recognizer's original boundary.
      if (
        words.some(
          t =>
            !t.offsets ||
            !Number.isSafeInteger(t.offsets.from) ||
            !Number.isSafeInteger(t.offsets.to) ||
            t.offsets.from < 0 ||
            t.offsets.from >= next.from ||
            t.offsets.to > next.from + 10 ||
            t.offsets.to <= t.offsets.from,
        )
      )
        return row;
      const end = Math.min(row.offsets.to, window.to + 200);
      if (!Number.isSafeInteger(row.offsets.from) || end <= row.offsets.from) return row;
      return { ...row, offsets: { ...row.offsets, to: end } };
    }),
  };
}
