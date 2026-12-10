import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { transcribeWords, type WhisperWords } from "../media/local-asr";
import { runMedia } from "../media/media";
import { calibrateTranscriptWords, pcmToPeaks } from "../media/transcript-calibration";
import type { TranscriptionPart } from "../../../../packages/shared/domain/canvas-transcript";

const LANGUAGE_SAMPLE_SECONDS = 30;
/** Whisper's sound annotations, such as [Music] or （音乐）, are not speech. */
const soundAnnotation = /^(?:\[[^\[\]]*\]|\([^()]*\)|（[^（）]*）|【[^【】]*】|♪+)$/u;

/**
 * Whisper writes Chinese in whichever script its first tokens land on, usually
 * Traditional. A Simplified prompt fixes that but hurts other languages, so the
 * language is detected on a short sample first.
 */
export type TranscriptionEngine = "auto" | "cloud" | "local";
export type TranscriptionProvider = "platform-scribe" | "local";
export type RoutedWhisperWords = WhisperWords & { metadata?: { engine: "cloud" | "local"; provider: TranscriptionProvider; fallbackReason?: string }; parts?: TranscriptionPart[] };

function recognizedPart(result: RoutedWhisperWords, start: number, end: number): TranscriptionPart {
  const provider = result.metadata!.provider;
  const engines = { local: "local:whisper", "platform-scribe": "cloud:scribe-v2" } as const;
  return { start: Math.round(start * 1000), end: Math.round(end * 1000), engine: engines[provider] };
}

async function calibrate(file: string, result: WhisperWords, signal: AbortSignal): Promise<WhisperWords> {
  if (!result.words.length) return result;
  try {
    const info = await (await import("../media/media")).probe(file, { signal, timeoutMs: 30000 });
    if (!info.duration || !Number.isFinite(info.duration)) return result;
    const chunks: Buffer[] = [];
    await runMedia("ffmpeg", ["-v", "error", "-nostdin", "-i", file, "-vn", "-ac", "1", "-ar", "8000", "-f", "f32le", "-"], { signal, timeoutMs: 180000, onStdout: c => chunks.push(c) });
    const bytes = Buffer.concat(chunks);
    const pcm = new Float32Array(bytes.buffer, bytes.byteOffset, Math.floor(bytes.length / 4));
    const words = calibrateTranscriptWords(result.words, pcmToPeaks(pcm, 8000, info.duration), info.duration);
    return { ...result, words };
  } catch (error) {
    if (signal.aborted) throw error;
    // Calibration is an optional timing refinement; keep a valid transcript
    // when a source is unavailable or cannot be decoded by the local media runtime.
    return result;
  }
}

/** fal Scribe V2 rejects audio over 1200 s (audio_duration_too_long); parts stay a minute under so encoder padding never crosses it. */
export const TRANSCRIPTION_PART_SECONDS = 1140;

// The real ten-minute Whisper run returned a 600.640 s tail for a 600.000 s
// source. Keep recognizer/encoder padding out of the source and next part.
function sourceDuration(result: RoutedWhisperWords, duration: number): RoutedWhisperWords {
  return { ...result,
    words: result.words.filter(word => word.start < duration).map(word => ({ ...word, end: Math.min(word.end, duration) })),
    segments: result.segments.filter(segment => segment.start < duration).map(segment => ({ ...segment, end: Math.min(segment.end, duration) })),
  };
}

/** Splits sources longer than one request into 16 kHz mono parts, transcribes them in order and offsets each part onto the source timeline. */
export async function transcribeForEditor(input: Parameters<typeof transcribeOnce>[0]): Promise<RoutedWhisperWords> {
  const { probe } = await import("../media/media");
  const info = await probe(input.file, { signal: input.signal, timeoutMs: 30000 });
  if (!info.duration) throw new Error("转写素材时长无效");
  if (info.duration <= TRANSCRIPTION_PART_SECONDS) {
    const result = sourceDuration(await transcribeOnce(input), info.duration);
    return { ...result, parts: [recognizedPart(result, 0, info.duration)] };
  }
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), "editor-asr-parts-"));
  try {
    const parts: TranscriptionPart[] = [];
    const merged: RoutedWhisperWords = { language: input.language ?? "", model: "", words: [], segments: [], parts };
    let engine = input.engine;
    for (let start = 0; start < info.duration; start += TRANSCRIPTION_PART_SECONDS) {
      const part = path.join(directory, `part-${start}.m4a`);
      await runMedia("ffmpeg", ["-v", "error", "-nostdin", "-ss", String(start), "-t", String(TRANSCRIPTION_PART_SECONDS), "-i", input.file, "-vn", "-ar", "16000", "-ac", "1", "-c:a", "aac", "-b:a", "64k", part], { signal: input.signal, timeoutMs: 600000 });
      const end = Math.min(start + TRANSCRIPTION_PART_SECONDS, info.duration);
      const result = sourceDuration(await transcribeOnce({ ...input, engine, file: part }), end - start);
      parts.push(recognizedPart(result, start, end));
      if (result.metadata!.engine === "local") engine = "local";
      merged.language ||= result.language; merged.model = result.model;
      merged.metadata = { ...result.metadata!, ...(merged.metadata?.fallbackReason ? { fallbackReason: merged.metadata.fallbackReason } : {}) };
      merged.words.push(...result.words.map(word => ({ ...word, start: word.start + start, end: word.end + start })));
      merged.segments.push(...result.segments.map(segment => ({ ...segment, start: segment.start + start, end: segment.end + start })));
    }
    return merged;
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

async function transcribeOnce(input: { file: string; language?: string; engine?: TranscriptionEngine; runtimeRoot: string; dataRoot: string; signal: AbortSignal; cloud?: (input: { file: string; language?: string; signal: AbortSignal }) => Promise<WhisperWords> }): Promise<RoutedWhisperWords> {
  const { file, runtimeRoot, dataRoot, signal } = input;
  const engine = input.engine ?? "auto";
  signal.throwIfAborted();
  if (!input.cloud && engine === "cloud") throw new Error("云端转写不可用：请先登录平台账号");
  const cloudInput = { file, language: input.language, signal };
  const mark = (result: WhisperWords, selected: "cloud" | "local", fallbackReason?: string): RoutedWhisperWords => ({
    ...result,
    segments: splitTranscriptSegments(result.words, result.segments),
    metadata: { engine: selected, provider: selected === "local" ? "local" : "platform-scribe", ...(fallbackReason ? { fallbackReason } : {}) },
  });
  if (engine !== "local" && input.cloud) {
    try { return mark(await calibrate(file, await input.cloud(cloudInput), signal), "cloud"); }
    catch (cloudError) {
      if (signal.aborted || (cloudError instanceof Error && cloudError.name === "AbortError")) throw cloudError;
      if (engine === "cloud") throw cloudError;
      // auto intentionally falls back for auth, billing, network and timeout errors.
      // The local attempt below also handles malformed/unsupported cloud responses.
      const reason = cloudError instanceof Error ? cloudError.message : String(cloudError);
      console.error("云端转写失败，改用本地识别", cloudError);
      try { return await transcribeLocal({ ...input, engine: "local" }, reason); }
      catch (localError) {
        const local = localError instanceof Error ? localError.message : String(localError);
        throw new Error(`本地转写失败：${local}\n云端转写失败：${reason}\n请检查登录状态、网络和素材后重试。`);
      }
    }
  }
  return transcribeLocal(input, undefined);

  async function transcribeLocal(localInput: typeof input, fallbackReason?: string): Promise<RoutedWhisperWords> {
    const { signal } = localInput;
  const common = { signal, vad: false, preserveTimeline: true, runtimeRoot, dataRoot };
  let language = input.language;
  if (!language) {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), "editor-asr-"));
    try {
      const sample = path.join(directory, "sample.wav");
      await runMedia("ffmpeg", ["-v", "error", "-nostdin", "-t", String(LANGUAGE_SAMPLE_SECONDS), "-i", file, "-vn", "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", sample], { signal });
      ({ language } = await transcribeWords({ ...common, source: sample, model: "base" }));
    } catch (error) {
      throw error;
    } finally {
      await fs.rm(directory, { recursive: true, force: true });
    }
  }
  try {
    const result = await transcribeWords({ ...common, source: file, ...(language === "zh" ? { language, prompt: "以下是普通话的句子。" } : language ? { language } : {}) });
    return mark(await calibrate(file, withChinesePunctuation(withoutSoundAnnotations(result)), signal), "local", fallbackReason);
  } catch (localError) {
    throw localError;
  }
  }
}

export function cloudTranscriptWords(transcript: { text?: unknown; language_code?: unknown; words?: unknown[] }): WhisperWords {
  // ElevenLabs answers ISO 639-3 ("zho", "cmn"); the editor keys on 639-1.
  const code = typeof transcript.language_code === "string" ? transcript.language_code.toLowerCase() : "";
  const language = ({ zho: "zh", cmn: "zh", yue: "zh", eng: "en", jpn: "ja", kor: "ko" } as Record<string, string>)[code] ?? (code || "en");
  // Spaces come back as separate "spacing" items; carry them as a leading space on the next word, as Whisper does.
  const words: WhisperWords["words"] = [];
  let spaced = false;
  for (const item of transcript.words ?? []) {
    const row = item as { text?: unknown; start?: unknown; end?: unknown; type?: unknown };
    if (row.type === "spacing") { spaced = words.length > 0; continue; }
    if (row.type === "word" && typeof row.text === "string" && typeof row.start === "number" && typeof row.end === "number" && row.end >= row.start) {
      words.push({ text: (spaced ? " " : "") + row.text, start: row.start, end: row.end, p: 1 });
      spaced = false;
    }
  }
  const punctuated = withChinesePunctuation({ language, model: "openkino-cloud/elevenlabs-scribe", words, segments: [] });
  return { ...punctuated, segments: splitTranscriptSegments(punctuated.words) };
}

type TranscriptWord = WhisperWords["words"][number];
type TranscriptSegment = WhisperWords["segments"][number];

const PAUSE_SPLIT_SECONDS = 0.5;
const MAX_CJK_SEGMENT_CHARS = 12;
const MAX_LATIN_SEGMENT_CHARS = 42;
const CJK_CHAR = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u;
const NO_SPACE_AFTER = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}，。？！：；、（）【】《》“”‘’]/u;
const LEADING_PUNCT = /^[,.?!:;，。？！：；、)\]）】》”’]/u;
const SENTENCE_END_PUNCT = /[。！？.!?]$/u;
const CLAUSE_PUNCT = /[，、；,;]$/u;
const TRAILING_CUE_PUNCT = /[，、；。,;]+$/u;
const RAW_SPLIT_PUNCT = /([。！？；，、!?;,]+|\.(?!\d))/gu;
const punctuationOnly = /^[,.?!:;，。？！：；、]+$/u;

const segmentLimit = (text: string) => CJK_CHAR.test(text) ? MAX_CJK_SEGMENT_CHARS : MAX_LATIN_SEGMENT_CHARS;
const charCount = (text: string) => Array.from(text).length;
const cleanCueText = (text: string) => text.replace(TRAILING_CUE_PUNCT, "").trim();

function appendWordText(current: string, wordText: string): string {
  if (!current) return wordText.trimStart();
  if (/^\s/u.test(wordText)) return current + wordText;
  const lastChar = Array.from(current).at(-1) ?? "";
  const firstChar = Array.from(wordText)[0] ?? "";
  if (!NO_SPACE_AFTER.test(lastChar) && !CJK_CHAR.test(firstChar) && !LEADING_PUNCT.test(wordText)) {
    return `${current} ${wordText}`;
  }
  return current + wordText;
}

function joinWordsText(words: readonly TranscriptWord[]): string {
  let text = "";
  for (const word of words) text = appendWordText(text, word.text);
  return text;
}

function sliceByChars(text: string, limit: number): string[] {
  const chars = Array.from(text);
  const chunks: string[] = [];
  let offset = 0;
  while (offset < chars.length) {
    let take = Math.min(limit, chars.length - offset);
    if (offset + take < chars.length && take > 1 && LEADING_PUNCT.test(chars[offset + take])) take -= 1;
    chunks.push(chars.slice(offset, offset + take).join("").trim());
    offset += take;
  }
  return chunks.filter(Boolean);
}

function splitLongText(text: string): string[] {
  const trimmed = cleanCueText(text);
  if (!trimmed) return [];
  const limit = segmentLimit(trimmed);
  if (charCount(trimmed) <= limit) return [trimmed];
  if (!CJK_CHAR.test(trimmed) && /\s/u.test(trimmed)) {
    const chunks: string[] = [];
    let current = "";
    for (const token of trimmed.split(/\s+/u)) {
      const candidate = current ? `${current} ${token}` : token;
      if (current && charCount(cleanCueText(candidate)) > limit) {
        chunks.push(current);
        current = token;
      } else {
        current = candidate;
      }
    }
    if (current) chunks.push(current);
    return chunks
      .flatMap(chunk => charCount(cleanCueText(chunk)) > limit ? sliceByChars(chunk, limit) : [chunk])
      .map(cleanCueText)
      .filter(Boolean);
  }
  return sliceByChars(trimmed, limit).map(cleanCueText).filter(Boolean);
}

function splitRawSegmentText(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  const parts = trimmed.split(RAW_SPLIT_PUNCT);
  const clauses: string[] = [];
  for (let i = 0; i < parts.length; i += 2) {
    const combined = ((parts[i] ?? "") + (parts[i + 1] ?? "")).trim();
    if (combined) clauses.push(combined);
  }
  const merged: string[] = [];
  for (const clause of clauses) {
    const prev = merged.at(-1);
    if (prev && !SENTENCE_END_PUNCT.test(prev)) {
      const limit = segmentLimit(prev + clause);
      const joined = appendWordText(prev, clause);
      if (charCount(cleanCueText(prev)) < Math.floor(limit / 2) && charCount(cleanCueText(joined)) <= limit) {
        merged[merged.length - 1] = joined;
        continue;
      }
    }
    merged.push(clause);
  }
  return merged.flatMap(splitLongText);
}

/**
 * Splits transcript words (or raw segments when word timing is unavailable) into
 * short subtitle cues shared by both local Whisper and cloud ASR.
 */
export function splitTranscriptSegments(
  words: readonly TranscriptWord[],
  rawSegments: readonly TranscriptSegment[] = [],
): TranscriptSegment[] {
  const usableWords = words.filter(word => word.text.trim().length > 0);
  if (usableWords.length > 0) {
    const segments: TranscriptSegment[] = [];
    let buffer: TranscriptWord[] = [];
    let text = "";

    const flush = (chunk: readonly TranscriptWord[], chunkText = joinWordsText(chunk)) => {
      const cleaned = cleanCueText(chunkText);
      if (!chunk.length || !cleaned) return;
      const start = chunk[0].start;
      const end = chunk.reduce((max, item) => Math.max(max, item.end), start);
      segments.push({ text: cleaned, start, end });
    };

    for (const word of usableWords) {
      const previous = buffer.at(-1);
      const isPunct = punctuationOnly.test(word.text.trim());

      if (previous && !isPunct && word.start - previous.end > PAUSE_SPLIT_SECONDS) {
        flush(buffer, text);
        buffer = [];
        text = "";
      }

      if (buffer.length > 0 && !isPunct) {
        const candidate = appendWordText(text, word.text);
        if (charCount(cleanCueText(candidate)) > segmentLimit(candidate)) {
          let clauseBreak = -1;
          for (let i = buffer.length - 2; i >= 0; i--) {
            if (CLAUSE_PUNCT.test(buffer[i].text.trim())) { clauseBreak = i; break; }
          }
          if (clauseBreak >= 0) {
            flush(buffer.slice(0, clauseBreak + 1));
            buffer = buffer.slice(clauseBreak + 1);
            text = joinWordsText(buffer);
          }
          const retry = appendWordText(text, word.text);
          if (buffer.length > 0 && charCount(cleanCueText(retry)) > segmentLimit(retry)) {
            flush(buffer, text);
            buffer = [];
            text = "";
          }
        }
      }

      buffer.push(word);
      text = appendWordText(text, word.text);

      const trimmed = word.text.trim();
      const limit = segmentLimit(text);
      if (SENTENCE_END_PUNCT.test(trimmed) || (CLAUSE_PUNCT.test(trimmed) && charCount(cleanCueText(text)) >= Math.floor(limit / 2))) {
        flush(buffer, text);
        buffer = [];
        text = "";
      }
    }
    flush(buffer, text);
    return segments;
  }

  const segments: TranscriptSegment[] = [];
  for (const raw of rawSegments) {
    if (raw.end <= raw.start) continue;
    const chunks = splitRawSegmentText(raw.text);
    if (!chunks.length) continue;
    if (chunks.length === 1) {
      segments.push({ text: chunks[0], start: raw.start, end: raw.end });
      continue;
    }
    const weights = chunks.map(chunk => Math.max(1, charCount(chunk)));
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    const span = raw.end - raw.start;
    let done = 0;
    let prevEnd = raw.start;
    for (let i = 0; i < chunks.length; i++) {
      done += weights[i];
      const end = i === chunks.length - 1 ? raw.end : raw.start + (span * done) / total;
      segments.push({ text: chunks[i], start: prevEnd, end });
      prevEnd = end;
    }
  }
  return segments;
}

const chinesePunctuation: Record<string, string> = { ",": "，", ".": "。", "?": "？", "!": "！", ":": "：", ";": "；" };
const toChinesePunctuation = (text: string) =>
  text.replace(/(?<=[\u3400-\u9fff])[,.?!:;]/gu, mark => chinesePunctuation[mark]!);

/**
 * Whisper punctuates Chinese with ASCII marks in tokens of their own, while the
 * caption layout breaks pages on full-width marks attached to a word. Without
 * this, cues run across sentences and split in the middle of a clause.
 */
export function withChinesePunctuation(result: WhisperWords): WhisperWords {
  if (!result.language.startsWith("zh")) return result;
  const words: WhisperWords["words"] = [];
  for (const word of result.words) {
    const previous = words.at(-1);
    if (previous && punctuationOnly.test(word.text)) {
      previous.text = toChinesePunctuation(previous.text + word.text);
      previous.end = Math.max(previous.end, word.end);
    } else {
      words.push({ ...word, text: toChinesePunctuation(word.text) });
    }
  }
  return { ...result, words, segments: result.segments.map(segment => ({ ...segment, text: toChinesePunctuation(segment.text) })) };
}

export function withoutSoundAnnotations(result: WhisperWords): WhisperWords {
  const segments = result.segments.filter(segment => !soundAnnotation.test(segment.text.trim()));
  const spoken = (word: WhisperWords["words"][number]) => !soundAnnotation.test(word.text.trim()) &&
    segments.some(segment => word.start >= segment.start - 0.05 && word.start < segment.end + 0.05);
  return { ...result, segments, words: result.words.filter(spoken) };
}

// Whisper words are in seconds; OpenKino's desktopTranscriptionResultSchema takes milliseconds.
export const editorTranscriptionResult = (words: RoutedWhisperWords) => ({
  languageCode: words.language || null,
  parts: words.parts,
  utterances: words.segments.map(segment => ({
    start: Math.round(segment.start * 1000),
    end: Math.round(segment.end * 1000),
    text: segment.text,
    speaker: null,
    words: words.words
      .filter(word => (word.end > segment.start || word.start === segment.start) && word.start < segment.end && word.text.trim())
      // Whisper emits zero-length tokens for quickly spoken words. Keep them so the words match the text,
      // spanning up to the next word (or segment end) so cutting that word removes real frames.
      .reduce<{ start: number; end: number; text: string }[]>((kept, word, index, list) => {
        const ms = (seconds: number) => Math.round(seconds * 1000);
        // A word never starts before the previous one ends, so same-start tokens keep their spoken order.
        const start = Math.max(ms(word.start), kept.at(-1)?.end ?? 0), measured = ms(word.end);
        const end = measured > start ? measured : Math.max(start + 1, Math.min(ms(list[index + 1]?.start ?? segment.end), ms(segment.end)));
        kept.push({ start, end, text: word.text });
        return kept;
      }, []),
  })).filter(utterance => utterance.words.length > 0 && utterance.end > utterance.start),
});
