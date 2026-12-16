import type { AlignmentWord } from './alignment';
import { lyricAlignmentOptionsSchema, type LyricAlignmentOptions } from './options';

/** Ordered fuzzy lyric matching; execute in media-analysis worker. */
export function alignLyrics(lyrics: string, words: AlignmentWord[], options: LyricAlignmentOptions = {}) {
  const policy = lyricAlignmentOptionsSchema.parse(options);
  const normalized = (text: string) =>
    text
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]/gu, '');
  const chars: { value: string; word: number }[] = words.flatMap((word, index) =>
    Array.from(normalized(word.text), value => ({ value, word: index })),
  );
  let cursor = 0;
  return lyrics
    .split(/\r?\n/)
    .filter(line => line.trim())
    .map(text => {
      const needle = Array.from(normalized(text));
      if (!needle.length) return { text, matched: false };
      let costs = Array(chars.length - cursor + 1).fill(0),
        starts = costs.map((_, i) => cursor + i);
      for (let i = 0; i < needle.length; i++) {
        const next = [i + 1],
          nextStarts = [cursor];
        for (let j = 1; j < costs.length; j++) {
          const candidates = [
            costs[j - 1] + (needle[i] === chars[cursor + j - 1].value ? 0 : 1),
            costs[j] + 1,
            next[j - 1] + policy.insertionCost,
          ];
          const best = Math.min(...candidates),
            which = candidates.indexOf(best);
          next.push(best);
          nextStarts.push(which === 0 ? starts[j - 1] : which === 1 ? starts[j] : nextStarts[j - 1]);
        }
        costs = next;
        starts = nextStarts;
      }
      let end = 0;
      for (let j = 1; j < costs.length; j++) if (costs[j] < costs[end]) end = j;
      const start = starts[end],
        last = cursor + end - 1;
      if (costs[end] > needle.length * policy.maxEditRatio || last < start || !chars[last])
        return { text, matched: false };
      const firstWord = chars[start].word,
        lastWord = chars[last].word;
      cursor = last + 1;
      return { text, matched: true, start: words[firstWord].start, end: words[lastWord].end };
    });
}
