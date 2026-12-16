import { createReadStream, promises as fs } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import os from 'node:os';
import { probe, runMedia } from './media';
import { analyzePCMBeatsInWorker, transcribeAudioInWorker } from './media-analysis';
import { fft } from '../../../../packages/shared/media/media-analysis/fft';
import { inspectCanvasVideo } from '../canvas/canvas-video-preview';
import { videoContactSheet } from './video-contact-sheet';
import sharp from 'sharp';
import { measureCompositionAudio } from '../generation/composition-audio';

export type LocalMediaInspectionInput = {
  /** Caller must authorize and realpath this file against its project/attachment boundary. */
  source: string;
  kind: 'audio' | 'video' | 'document';
  range?: { in: number; out: number };
  pages?: number[];
  includeTranscript?: boolean;
  signal?: AbortSignal;
};
type Block = { type: 'text'; text: string } | { type: 'image'; mimeType: string; data: string };
const MAX_SECONDS = 120;
const MAX_BYTES = 512 * 1024 ** 2;
const signalFor = (signal?: AbortSignal) =>
  signal ? AbortSignal.any([signal, AbortSignal.timeout(180000)]) : AbortSignal.timeout(180000);

async function digestFile(source: string, signal: AbortSignal) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(source)) {
    signal.throwIfAborted();
    hash.update(chunk);
  }
  return hash.digest('hex');
}

async function checkedSource(source: string, signal: AbortSignal) {
  if (!path.isAbsolute(source)) throw Error('本地分析需要已授权的绝对路径');
  const file = await fs.realpath(source),
    before = await fs.stat(file);
  if (!before.isFile() || before.size > MAX_BYTES) throw Error('本地分析仅支持不超过 512 MiB 的文件');
  const sourceDigest = await digestFile(file, signal);
  return {
    file,
    sourceDigest,
    validate: async () => {
      const after = await fs.stat(file);
      if (
        after.size !== before.size ||
        after.mtimeMs !== before.mtimeMs ||
        after.ino !== before.ino ||
        (await digestFile(file, signal)) !== sourceDigest
      )
        throw Error('分析期间源文件已变化，请重新读取；未返回过期分析');
    },
  };
}

/** PCM measurements, never perceptual/aesthetic acceptance. Times are source seconds. */
export function summarizePCM(pcm: Float32Array, sampleRate: number, offset = 0) {
  const duration = pcm.length / sampleRate,
    bins = Math.min(256, Math.max(1, Math.ceil(duration * 10))),
    waveform = [];
  let sum = 0,
    peak = 0;
  const silence: { start: number; end: number }[] = [];
  let silentStart: number | undefined;
  for (let b = 0; b < bins; b++) {
    const start = Math.floor((b * pcm.length) / bins),
      end = Math.floor(((b + 1) * pcm.length) / bins);
    let local = 0,
      min = 0,
      max = 0;
    for (let i = start; i < end; i++) {
      const v = pcm[i];
      sum += v * v;
      local += v * v;
      peak = Math.max(peak, Math.abs(v));
      min = Math.min(min, v);
      max = Math.max(max, v);
    }
    const rms = Math.sqrt(local / Math.max(1, end - start)),
      time = offset + start / sampleRate;
    waveform.push({ time, min, max, rms });
    if (rms < 0.001) {
      silentStart ??= time;
    } else if (silentStart !== undefined) {
      if (time - silentStart >= 0.3) silence.push({ start: silentStart, end: time });
      silentStart = undefined;
    }
  }
  if (silentStart !== undefined && offset + duration - silentStart >= 0.3)
    silence.push({ start: silentStart, end: offset + duration });
  // Average Hann-window spectra over at most 32 evenly distributed windows.
  const size = 2048,
    power = new Float64Array(size / 2),
    windows = Math.max(1, Math.min(32, Math.floor(pcm.length / size)));
  for (let w = 0; w < windows; w++) {
    const re = new Float64Array(size),
      im = new Float64Array(size),
      start = Math.floor((w * Math.max(0, pcm.length - size)) / Math.max(1, windows - 1));
    for (let i = 0; i < size; i++)
      re[i] = (pcm[start + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1)));
    fft(re, im);
    for (let k = 0; k < power.length; k++) power[k] += (re[k] * re[k] + im[k] * im[k]) / windows;
  }
  const spectrum = Array.from({ length: 64 }, (_, b) => {
    const start = Math.floor((b * power.length) / 64),
      end = Math.floor(((b + 1) * power.length) / 64);
    let sum = 0;
    for (let k = start; k < end; k++) sum += power[k];
    return {
      frequencyHz: (((start + end) / 2) * sampleRate) / size,
      powerDb: 10 * Math.log10(Math.max(1e-12, sum / Math.max(1, end - start) / (size * size))),
    };
  });
  return {
    sampleRate,
    duration,
    rmsDbFS: 20 * Math.log10(Math.max(1e-12, Math.sqrt(sum / Math.max(1, pcm.length)))),
    samplePeakDbFS: 20 * Math.log10(Math.max(1e-12, peak)),
    waveform,
    spectrum,
    silence,
    silenceThresholdDbFS: -60,
    silenceMinimumSeconds: 0.3,
    limitations:
      'Mono downmix sample RMS/peak, not LUFS/true peak; silence is bin-quantized, spectrum is averaged sampled windows.',
  };
}

async function audioChart(measurements: ReturnType<typeof summarizePCM>): Promise<Block> {
  const x = (i: number, count: number) => 48 + (i * 944) / Math.max(1, count - 1);
  const waveform = measurements.waveform
    .map(
      (point, i) =>
        `<line x1="${x(i, measurements.waveform.length)}" x2="${x(i, measurements.waveform.length)}" y1="${160 - point.max * 96}" y2="${160 - point.min * 96}" stroke="#5be0ba"/>`,
    )
    .join('');
  const spectrum = measurements.spectrum
    .map(
      (point, i) =>
        `${x(i, measurements.spectrum.length)},${460 - Math.max(0, Math.min(100, point.powerDb + 100)) * 1.2}`,
    )
    .join(' ');
  // Labels are numeric/fixed strings only; no source text enters SVG markup.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="512"><rect width="1024" height="512" fill="#141a22"/><g fill="#e9eef5" font-family="sans-serif" font-size="18"><text x="32" y="30">Mono waveform / amplitude [-1, 1]</text><text x="32" y="292">${measurements.waveform[0]?.time.toFixed(3) ?? 0} s — ${((measurements.waveform[0]?.time ?? 0) + measurements.duration).toFixed(3)} s</text><text x="32" y="324">Average spectrum / 0–8000 Hz / -100–0 dB</text><text x="32" y="496">Sampled local measurements; not perceptual acceptance</text></g><path d="M48 160H992 M48 460H992" stroke="#718096"/>${waveform}<polyline points="${spectrum}" fill="none" stroke="#ffcb75" stroke-width="2"/></svg>`;
  return {
    type: 'image',
    mimeType: 'image/png',
    data: (await sharp(Buffer.from(svg)).png().toBuffer()).toString('base64'),
  };
}

/** loudnorm input_* fields measure the selected source PCM; output is discarded. */
async function audioLoudness(source: string, duration: number, signal: AbortSignal) {
  const method =
    'FFmpeg loudnorm input measurements (EBU R128), original source channels/sample rate, float PCM range; null output only; no saved normalization';
  const unavailable = (reason: string) => ({
    integratedLUFS: null,
    truePeakDbTP: null,
    loudnessRangeLU: null,
    reason,
    method,
  });
  if (duration < 0.4) return unavailable('区间短于 400 ms，无法可靠测量综合响度。');
  try {
    const result = await measureCompositionAudio(source, signal);
    if (result.lufs === null) return unavailable('静音或没有可计量的响度，FFmpeg 返回非有限响度值。');
    return {
      integratedLUFS: result.lufs,
      truePeakDbTP: result.truePeak,
      loudnessRangeLU: duration >= 3 ? result.lra : null,
      ...(result.truePeak === null ? { truePeakReason: 'FFmpeg 未返回有限真峰值。' } : {}),
      ...(duration < 3
        ? { loudnessRangeReason: '区间短于 3 秒，不报告短期响度范围。' }
        : result.lra === null
          ? { loudnessRangeReason: 'FFmpeg 未返回有限响度范围。' }
          : {}),
      method,
    };
  } catch (error) {
    signal.throwIfAborted();
    return unavailable(
      `本地响度测量不可用（滤镜缺失或分析失败）：${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

async function audioEvidence(input: LocalMediaInspectionInput, source: string, signal: AbortSignal) {
  if (
    input.range &&
    (!Number.isFinite(input.range.in) ||
      !Number.isFinite(input.range.out) ||
      input.range.in < 0 ||
      input.range.out <= input.range.in)
  )
    throw Error('分析区间无效');
  const metadata = await probe(source, { signal, timeoutMs: 30000 });
  if (!metadata.audio) return { available: false, reason: '来源没有音轨', metadata };
  const duration = metadata.duration;
  if (!duration || !Number.isFinite(duration) || duration <= 0) throw Error('音频时长无效');
  const start = input.range?.in ?? 0,
    end = Math.min(input.range?.out ?? duration, duration, start + MAX_SECONDS);
  if (
    !Number.isFinite(start) ||
    start < 0 ||
    !Number.isFinite(end) ||
    end <= start ||
    (input.range && input.range.out <= input.range.in)
  )
    throw Error('分析区间无效或超出音频范围');
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'openkino-inspect-'));
  try {
    const wav = path.join(directory, 'range.wav');
    await runMedia(
      'ffmpeg',
      [
        '-v',
        'error',
        '-nostdin',
        '-i',
        source,
        '-vn',
        '-af',
        `aresample=async=1:first_pts=0,atrim=start=${start}:end=${end},asetpts=PTS-STARTPTS`,
        '-c:a',
        'pcm_f32le',
        wav,
      ],
      { signal, timeoutMs: 60000 },
    );
    const loudness = await audioLoudness(wav, end - start, signal);
    const chunks: Buffer[] = [];
    let bytes = 0;
    await runMedia('ffmpeg', ['-v', 'error', '-nostdin', '-i', wav, '-ac', '1', '-ar', '16000', '-f', 'f32le', '-'], {
      signal,
      timeoutMs: 30000,
      onStdout: chunk => {
        bytes += chunk.length;
        if (bytes > 16000 * (MAX_SECONDS + 1) * 4) throw Error('音频解码超出读取限制');
        chunks.push(chunk);
      },
    });
    const raw = Buffer.concat(chunks),
      pcm = Float32Array.from({ length: raw.length / 4 }, (_, i) => raw.readFloatLE(i * 4));
    const measurements = summarizePCM(pcm, 16000, start);
    const beats = await analyzePCMBeatsInWorker(pcm, 16000, signal);
    let transcript: Record<string, unknown> = { available: false, reason: '本次未请求转写' };
    if (input.includeTranscript !== false) {
      try {
        const result = await transcribeAudioInWorker(wav, signal, true);
        transcript = {
          available: true,
          language: result.language,
          model: result.model,
          words: result.words.slice(0, 1500).map(w => ({ ...w, start: w.start + start, end: w.end + start })),
          segments: result.segments.slice(0, 300).map(s => ({ ...s, start: s.start + start, end: s.end + start })),
          truncated: result.words.length > 1500 || result.segments.length > 300,
          note: '本地 Whisper 识别与时间戳可能有误，非人工核验。',
        };
      } catch (error) {
        signal.throwIfAborted();
        transcript = {
          available: false,
          code: 'LOCAL_ASR_UNAVAILABLE',
          reason: error instanceof Error ? error.message : String(error),
          note: '这里只做短区间本地分析。整段本地转写请先用 canvas_import_files 把文件存成画布节点，再对该节点用 canvas_transcription engine=auto。',
        };
      }
    }
    return {
      available: true,
      metadata,
      range: { in: start, out: end },
      coverage: {
        complete: start === 0 && end >= duration,
        truncated: end < (input.range?.out ?? duration),
        maxSeconds: MAX_SECONDS,
      },
      measurements,
      loudness,
      beats: {
        bpm: beats.bpm,
        confidence: beats.confidence,
        beats: beats.beats.map(t => t + start),
        downbeats: beats.downbeats.map(t => t + start),
        note: '节奏候选，不是人工确认的节拍或乐谱',
      },
      transcript,
    };
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}

export async function loadPdf(source: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const canvas = await import('@napi-rs/canvas');
  // pdf.js Node initialization uses these web geometry primitives.
  Object.assign(globalThis, { DOMMatrix: canvas.DOMMatrix, ImageData: canvas.ImageData, Path2D: canvas.Path2D });
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = pdfjs.getDocument({
    data: new Uint8Array(await fs.readFile(source)),
    useSystemFonts: true,
    disableFontFace: true,
    enableXfa: false,
  });
  const cancel = () => {
    void task.destroy();
  };
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const document = await task.promise;
    signal.throwIfAborted();
    return {
      document,
      canvas,
      dispose: async () => {
        signal.removeEventListener('abort', cancel);
        await task.destroy();
      },
    };
  } catch (error) {
    signal.removeEventListener('abort', cancel);
    await task.destroy();
    signal.throwIfAborted();
    if ((error as Error)?.name === 'PasswordException')
      throw Object.assign(Error('PDF 已加密，需要密码；本地分析不会提取或绕过密码。'), {
        code: 'PDF_PASSWORD_REQUIRED',
      });
    throw error;
  }
}
export async function inspectLocalPdf(source: string, signal?: AbortSignal) {
  const scope = signalFor(signal),
    checked = await checkedSource(source, scope),
    pdf = await loadPdf(checked.file, scope);
  try {
    await checked.validate();
    return { pageCount: pdf.document.numPages, encrypted: false, sourceDigest: checked.sourceDigest };
  } finally {
    await pdf.dispose();
  }
}

async function documentEvidence(input: LocalMediaInspectionInput, source: string, signal: AbortSignal) {
  const pdf = await loadPdf(source, signal);
  try {
    const pages = input.pages ?? Array.from({ length: Math.min(4, pdf.document.numPages) }, (_, i) => i + 1);
    if (
      !pages.length ||
      pages.length > 4 ||
      new Set(pages).size !== pages.length ||
      pages.some(p => !Number.isInteger(p) || p < 1 || p > pdf.document.numPages)
    )
      throw Error('每次选择 1–4 个有效 PDF 页码（从 1 开始）');
    const images: Block[] = [],
      rows = [];
    for (const number of pages) {
      signal.throwIfAborted();
      const page = await pdf.document.getPage(number),
        natural = page.getViewport({ scale: 1 }),
        scale = Math.min(2, 1568 / Math.max(natural.width, natural.height));
      const viewport = page.getViewport({ scale }),
        canvas = pdf.canvas.createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      const text = await page.getTextContent(),
        fullText = text.items
          .map(item => ('str' in item ? item.str + ('hasEOL' in item && item.hasEOL ? '\n' : ' ') : ''))
          .join('');
      const render = page.render({
        canvas: canvas as unknown as HTMLCanvasElement,
        canvasContext: canvas.getContext('2d') as unknown as CanvasRenderingContext2D,
        viewport,
      });
      const cancel = () => render.cancel();
      signal.addEventListener('abort', cancel, { once: true });
      try {
        await render.promise;
        signal.throwIfAborted();
      } finally {
        signal.removeEventListener('abort', cancel);
      }
      rows.push({
        page: number,
        width: natural.width,
        height: natural.height,
        text: fullText.slice(0, 12000),
        textTruncated: fullText.length > 12000,
        renderedWidth: canvas.width,
        renderedHeight: canvas.height,
      });
      images.push({ type: 'image', mimeType: 'image/png', data: canvas.toBuffer('image/png').toString('base64') });
      page.cleanup();
    }
    return {
      receipt: {
        pageCount: pdf.document.numPages,
        pages: rows,
        coverage: {
          complete: pages.length === pdf.document.numPages,
          truncated: pages.length < pdf.document.numPages,
          maxPages: 4,
        },
        note: '文字来自 PDF 文本层；扫描页可能没有文字，图片是实际本地页渲染。',
      },
      images,
    };
  } finally {
    await pdf.dispose();
  }
}

/** Free, read-only host analysis shared by project tools and authorized chat attachments. */
export async function inspectLocalMedia(input: LocalMediaInspectionInput): Promise<{ content: Block[] }> {
  const signal = signalFor(input.signal),
    checked = await checkedSource(input.source, signal);
  const receipt: Record<string, unknown> = {
    kind: input.kind,
    fileName: path.basename(checked.file),
    route: 'derived',
    sourceDigest: checked.sourceDigest,
    paid: false,
    localOnly: true,
    note:
      input.kind === 'video'
        ? '抽帧+转写，不是完整视听理解；分析证据不是人工验收。'
        : '免费本地分析证据，不是人工验收。',
  };
  const images: Block[] = [];
  if (input.kind === 'document') {
    if (input.range || input.includeTranscript !== undefined) throw Error('PDF 不接受音频区间或转写参数');
    const result = await documentEvidence(input, checked.file, signal);
    Object.assign(receipt, result.receipt);
    images.push(...result.images);
  } else {
    if (input.pages) throw Error('音频/视频不接受 PDF 页码');
    const audio = await audioEvidence(input, checked.file, signal);
    Object.assign(receipt, { audio });
    if (audio.available && 'measurements' in audio && audio.measurements)
      images.push(await audioChart(audio.measurements));
    if (input.kind === 'video') {
      const result = await inspectCanvasVideo({
        asset: {
          id: 'attachment',
          path: checked.file,
          kind: 'video',
          name: path.basename(checked.file),
          url: '',
          createdAt: new Date().toISOString(),
          source: 'import',
        },
        assetRoot: path.dirname(checked.file),
        sampling: { count: 8, ...(input.range ? { range: input.range } : {}) },
        previewEdge: 480,
        signal,
      });
      const sheet = await videoContactSheet(result.frames, signal);
      Object.assign(receipt, {
        metadata: result.metadata,
        coverage: result.coverage,
        frames: result.frames.map(({ data, ...frame }) => frame),
      });
      images.push({ type: 'image', mimeType: sheet.mimeType, data: sheet.data });
    }
  }
  await checked.validate();
  signal.throwIfAborted();
  return { content: [{ type: 'text', text: JSON.stringify(receipt) }, ...images] };
}
export async function analyzeLocalMedia(input: LocalMediaInspectionInput) {
  const { content } = await inspectLocalMedia(input);
  return {
    receipt: JSON.parse((content[0] as { text: string }).text) as Record<string, unknown>,
    blocks: content.map(block =>
      block.type === 'text'
        ? block
        : { type: 'image' as const, source: { type: 'base64' as const, media_type: block.mimeType, data: block.data } },
    ),
  };
}
