import { promises as fs } from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { runMedia, probe } from './media';
import { constrainWhisperSpeechTails } from './local-asr-boundaries';
import { localAsrModels } from './local-asr-model';

export type WhisperWords = {
  language: string;
  model: string;
  words: { text: string; start: number; end: number; p: number }[];
  segments: { text: string; start: number; end: number }[];
};

/** Han, kana and Hangul are written without spaces; each such token is its own word. */
const cjk = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]+$/u;
/** whisper.cpp DTW alignment heads exist only for its stock models. */
const dtwPresets = new Set([
  'tiny',
  'tiny.en',
  'base',
  'base.en',
  'small',
  'small.en',
  'medium',
  'medium.en',
  'large.v1',
  'large.v2',
  'large.v3',
  'large.v3.turbo',
]);

/** Full JSON offsets are milliseconds; DTW times (t_dtw, centiseconds) start words when present.
 * Word confidence is the mean token probability. */
export function whisperJsonWords(value: unknown, model: string): WhisperWords {
  const json = value as { result?: { language?: unknown }; transcription?: unknown[] };
  if (typeof json?.result?.language !== 'string' || !Array.isArray(json.transcription))
    throw new Error('逐词识别结果无效');
  const result: WhisperWords = { language: json.result.language, model, words: [], segments: [] };
  const range = (offsets: unknown, within?: { start: number; end: number }) => {
    const r = offsets as { from: number; to: number };
    if (!r || !Number.isSafeInteger(r.from) || !Number.isSafeInteger(r.to) || r.from < 0 || r.to < 0)
      throw new Error('逐词识别时间无效');
    const at = (ms: number) => (within ? Math.min(Math.max(ms / 1000, within.start), within.end) : ms / 1000);
    const time = { start: at(r.from), end: at(r.to) };
    if (time.end < time.start) throw new Error('逐词识别时间无效');
    return time;
  };
  for (const entry of json.transcription) {
    const row = entry as { text?: unknown; offsets?: unknown; tokens?: unknown[] };
    if (typeof row?.text !== 'string' || !Array.isArray(row.tokens)) throw new Error('逐词识别文字无效');
    const segment = range(row.offsets);
    result.segments.push({ text: row.text.trim(), ...segment });
    let word: WhisperWords['words'][number] | undefined,
      count = 0,
      lastTime = segment.end;
    let lexicalTokens = 0,
      invalidTimes = 0,
      reversed = false;
    const first = result.words.length;
    const flush = () => {
      if (word) result.words.push({ ...word, p: word.p / count });
      word = undefined;
      count = 0;
    };
    for (const entry of row.tokens) {
      const token = entry as { text?: unknown; p?: unknown; offsets?: unknown; t_dtw?: unknown };
      if (typeof token?.text !== 'string') throw new Error('逐词识别 token 无效');
      if (/^\s*(?:\[_[^\]]*\]|<\|[^|]*\|>)\s*$/u.test(token.text)) continue;
      const text = token.text.trim(),
        own = cjk.test(text);
      if (/^\s/u.test(token.text) || own || (word && cjk.test(word.text))) flush();
      if (!text) continue;
      lexicalTokens++;
      if (typeof token.p !== 'number' || !Number.isFinite(token.p) || token.p < 0 || token.p > 1)
        throw new Error('逐词识别置信度无效');
      let time: { start: number; end: number };
      // whisper.cpp's token-level heuristic clamps a token's start up to its segment start but can leave the
      // token's end before it (continuation segments without [_BEG_]); such a segment's token times are unusable.
      const raw = token.offsets as { from?: unknown; to?: unknown } | undefined;
      if (typeof raw?.from === 'number' && typeof raw.to === 'number' && raw.to < raw.from) reversed = true;
      try {
        time = range(token.offsets, segment);
      } catch {
        invalidTimes++;
        time = { start: lastTime, end: lastTime };
      }
      if (typeof token.t_dtw === 'number' && Number.isFinite(token.t_dtw) && token.t_dtw >= 0)
        time.start = Math.min(token.t_dtw / 100, time.end);
      if (time.end < time.start) {
        invalidTimes++;
        time.end = time.start;
      }
      lastTime = time.end;
      if (word) {
        word.text += text;
        word.start = Math.min(word.start, time.start);
        word.end = Math.max(word.end, time.end);
        word.p += token.p;
      } else word = { text, ...time, p: token.p };
      count++;
    }
    flush();
    // The segment span is decoded and validated; spread its words across it in reading order by text length.
    if (reversed) {
      const words = result.words.slice(first),
        total = words.reduce((n, w) => n + Array.from(w.text).length, 0),
        span = segment.end - segment.start;
      let done = 0;
      for (const w of words) {
        w.start = segment.start + (span * done) / total;
        done += Array.from(w.text).length;
        w.end = segment.start + (span * done) / total;
      }
    }
    if (invalidTimes > Math.max(3, Math.ceil(lexicalTokens / 4))) throw new Error('逐词识别时间无效');
  }
  return result;
}

/** Chinese text in the expected words: recognize as Mandarin and bias whisper to Simplified script. */
export function asrHintFor(texts: string[]): { language?: string; prompt?: string } {
  return texts.some(text => /\p{Script=Han}/u.test(text)) ? { language: 'zh', prompt: '以下是普通话的歌词。' } : {};
}

export async function transcribeWords(input: {
  source: string;
  signal: AbortSignal;
  language?: string;
  prompt?: string;
  vad?: boolean;
  model?: string;
  preserveTimeline?: boolean;
  runtimeRoot?: string;
  dataRoot?: string;
}): Promise<WhisperWords> {
  input.signal.throwIfAborted();
  let model = input.model ?? 'base';
  const language = input.language ?? 'auto';
  if (!/^[a-z0-9]+(?:[.-][a-z0-9_]+)*$/i.test(model)) throw new Error('本地识别模型名称无效');
  if (!/^[a-z]+(?:-[a-z]+)*$/i.test(language)) throw new Error('识别语言无效');
  const app = !input.runtimeRoot && process.versions.electron ? (await import('electron')).app : undefined;
  const runtime =
    input.runtimeRoot ??
    (app
      ? app.isPackaged
        ? path.join(process.resourcesPath, 'asr')
        : path.join(app.getAppPath(), 'release', 'asr')
      : process.resourcesPath
        ? path.join(process.resourcesPath, 'asr')
        : path.resolve('release', 'asr'));
  const models = localAsrModels(runtime, input.dataRoot);
  const selected = !input.model
    ? await models.resolve(undefined, input.signal)
    : input.model === 'base'
      ? await models.resolve('base', input.signal)
      : ['large-v3-turbo', 'large-v3-turbo-q5_0'].includes(input.model)
        ? await models.resolve('large-v3-turbo', input.signal)
        : undefined;
  if (selected) model = selected.model;
  const whisperBin = process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli';
  const binary = path.join(runtime, 'bin', whisperBin),
    modelFile = selected?.file ?? path.join(runtime, `ggml-${model}.bin`),
    vad = path.join(runtime, 'ggml-silero-v6.2.0.bin');
  try {
    await fs.access(binary, 1);
  } catch {
    throw new Error('此安装包未包含本地逐词识别引擎，请先准备或安装字幕引擎。');
  }
  try {
    await fs.access(modelFile);
  } catch {
    throw new Error(`未找到本地识别模型 ggml-${model}.bin，请先准备所选模型。`);
  }
  if (input.vad)
    try {
      await fs.access(vad);
    } catch {
      throw new Error('未找到本地语音活动检测模型，请先准备字幕引擎或关闭 VAD。');
    }
  const source = await fs.realpath(input.source),
    info = await probe(source, { signal: input.signal, timeoutMs: 30000 });
  if (!info.audio || !Number.isFinite(info.duration) || !info.duration || info.duration <= 0)
    throw new Error('请选择有声音且时长有效的本地素材');
  const timeoutMs = Math.max(1800000, info.duration * 10000);
  input.signal.throwIfAborted();
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'word-asr-'));
  try {
    const wav = path.join(directory, 'source.wav'),
      output = path.join(directory, 'result');
    await runMedia(
      'ffmpeg',
      [
        '-v',
        'error',
        '-nostdin',
        '-i',
        source,
        '-vn',
        ...(input.preserveTimeline ? ['-af', 'aresample=async=1:first_pts=0'] : []),
        '-ar',
        '16000',
        '-ac',
        '1',
        '-c:a',
        'pcm_s16le',
        wav,
      ],
      { signal: input.signal, timeoutMs },
    );
    input.signal.throwIfAborted();
    const args = ['-m', modelFile, '-f', wav, '-l', language, '-ojf', '-of', output, '-np', '-ng', '-t', '4'];
    if (input.vad) args.push('--vad', '-vm', vad);
    const dtw = model.startsWith('large-v3-turbo') ? 'large.v3.turbo' : model;
    if (dtwPresets.has(dtw)) args.push('-dtw', dtw, '-nfa'); // DTW token times need flash attention off.
    if (input.prompt) args.push('--prompt', input.prompt);
    const run = (list: string[]) =>
      runMedia(binary, list, { signal: input.signal, timeoutMs }).catch(error => {
        if (error instanceof Error && error.message === `${binary} 超时`)
          throw new Error('本地逐词识别超时，已停止处理，请检查素材或选择其他本地模型后重试。');
        throw error;
      });
    try {
      await run(args);
    } catch (error) {
      // whisper.cpp 1.9.4 can abort inside DTW on some clips that decode fine without it;
      // token offsets still give word times, just less tight.
      const dtwAt = args.indexOf('-dtw');
      if (dtwAt < 0 || input.signal.aborted || (error instanceof Error && error.message.startsWith('本地逐词识别超时')))
        throw error;
      await run(args.filter((arg, index) => index !== dtwAt && index !== dtwAt + 1 && arg !== '-nfa'));
    }
    input.signal.throwIfAborted();
    const content = await fs.readFile(output + '.json', 'utf8');
    let json: unknown;
    try {
      json = JSON.parse(content);
    } catch {
      throw new Error('逐词识别 JSON 结果无效');
    }
    const result = whisperJsonWords(json, model);
    input.signal.throwIfAborted();
    return result;
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

/** Whisper offsets are measured full-source milliseconds, never inferred from script length. */
export function whisperSourceSrt(value: unknown, duration: number): string {
  const rows = (value as { transcription?: unknown[] })?.transcription;
  if (!Array.isArray(rows) || rows.length > 1000 || !Number.isFinite(duration) || duration <= 0)
    throw new Error('识别结果无效');
  let previous = 0,
    serial = 0;
  const stamp = (ms: number) => {
    const n = Math.round(ms);
    return `${String(Math.floor(n / 3600000)).padStart(2, '0')}:${String(Math.floor(n / 60000) % 60).padStart(2, '0')}:${String(Math.floor(n / 1000) % 60).padStart(2, '0')},${String(n % 1000).padStart(3, '0')}`;
  };
  return rows
    .map(row => {
      const r = row as { offsets?: { from?: number; to?: number }; text?: string };
      const from = r?.offsets?.from,
        to = r?.offsets?.to,
        text = r?.text?.trim();
      if (
        typeof from !== 'number' ||
        typeof to !== 'number' ||
        !Number.isSafeInteger(from) ||
        !Number.isSafeInteger(to) ||
        from < previous ||
        to <= from ||
        to > duration * 1000 + 100 ||
        !text ||
        text.length > 500 ||
        /[\0\r\n]/.test(text)
      )
        throw new Error('识别文字或时间不合法，请改用 SRT 导入');
      previous = to;
      // Whisper's standalone sound/music annotations are not spoken dialogue.
      // User-authored SRT imports remain unchanged; only automatic recognition is filtered.
      if (/^(?:\[[^\[\]]+\]|\([^()]+\)|（[^（）]+）|【[^【】]+】)$/u.test(text)) return '';
      return `${++serial}\n${stamp(from)} --> ${stamp(Math.min(to, Math.floor(duration * 1000)))}\n${text}\n`;
    })
    .filter(Boolean)
    .join('\n');
}

export interface SourceTranscription {
  srt: string;
  model: string;
}
export type SourceTranscriptionInput = {
  source: string;
  assetRoot: string;
  runtimeRoot: string;
  tempRoot: string;
  dataRoot?: string;
  signal: AbortSignal;
  validate: () => void;
};
export async function transcribeSource(input: SourceTranscriptionInput): Promise<string> {
  return (await transcribeSourceResult(input)).srt;
}
export async function transcribeSourceResult(input: SourceTranscriptionInput): Promise<SourceTranscription> {
  input.validate();
  input.signal.throwIfAborted();
  const source = await fs.realpath(input.source),
    root = await fs.realpath(input.assetRoot);
  const rel = path.relative(root, source);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('来源不在当前项目素材目录');
  const selected = await localAsrModels(input.runtimeRoot, input.dataRoot).resolve(undefined, input.signal);
  const binary = path.join(input.runtimeRoot, 'bin', process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli'),
    model = selected.file,
    vad = path.join(input.runtimeRoot, 'ggml-silero-v6.2.0.bin');
  try {
    await fs.access(binary, 1);
    await fs.access(model);
    await fs.access(vad);
  } catch {
    throw new Error('此安装包未包含完整本地字幕引擎。请安装包含字幕引擎的桌面版本，或导入 SRT。');
  }
  const info = await probe(source, { signal: input.signal, timeoutMs: 30000 });
  input.validate();
  input.signal.throwIfAborted();
  if (!info.audio || !info.duration || info.duration > 3600)
    throw new Error('请选择有声音且不超过 60 分钟的视频或旁白');
  await fs.mkdir(input.tempRoot, { recursive: true });
  const directory = await fs.mkdtemp(path.join(input.tempRoot, 'caption-asr-'));
  try {
    const wav = path.join(directory, 'source.wav'),
      output = path.join(directory, 'result');
    await runMedia(
      'ffmpeg',
      ['-v', 'error', '-nostdin', '-i', source, '-vn', '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', wav],
      { signal: input.signal, timeoutMs: 180000 },
    );
    input.validate();
    try {
      await runMedia(
        binary,
        [
          '-m',
          model,
          '-f',
          wav,
          '-l',
          'auto',
          '-ojf',
          '-of',
          output,
          '-np',
          '-ng',
          '-t',
          '4',
          '-ml',
          '80',
          '--vad',
          '-vm',
          vad,
        ],
        { signal: input.signal, timeoutMs: 1800000 },
      );
    } catch (error) {
      if (error instanceof Error && error.message === `${binary} 超时`)
        throw new Error('本地字幕识别超时，已停止处理。请缩短素材后重新识别，或导入 SRT。');
      throw error;
    }
    input.signal.throwIfAborted();
    input.validate();
    const file = path.join(directory, 'result.json'),
      stat = await fs.stat(file);
    if (stat.size > 16_000_000) throw new Error('识别结果过大，请缩短源素材或导入 SRT');
    const srt = whisperSourceSrt(
      constrainWhisperSpeechTails(JSON.parse(await fs.readFile(file, 'utf8')), info.duration),
      info.duration,
    );
    if (!srt) throw new Error('未识别到可核对的对白，请试听原声或导入 SRT');
    input.validate();
    return { srt, model: selected.model };
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}
