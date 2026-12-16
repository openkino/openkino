import { z } from 'zod';

const identifier = z.string().min(1).max(160);
const milliseconds = z.number().int().nonnegative();
const transcriptionPart = z
  .object({
    start: milliseconds,
    end: milliseconds,
    engine: z.enum(['cloud:scribe-v2', 'cloud:assemblyai', 'local:whisper']),
  })
  .strict()
  .refine(part => part.end > part.start);
export type TranscriptionPart = z.infer<typeof transcriptionPart>;
const timedText = z
  .object({ start: milliseconds, end: milliseconds, text: z.string().min(1) })
  .refine(cue => cue.end > cue.start);
const utterance = z
  .object({
    start: milliseconds,
    end: milliseconds,
    text: z.string().min(1),
    words: z.array(timedText),
  })
  .refine(cue => cue.end > cue.start);
const source = { sourceAssetId: identifier, operationId: identifier };
export const canvasTranscriptSchema = z.discriminatedUnion('status', [
  z.object({ ...source, status: z.literal('running') }).strict(),
  z.object({ ...source, status: z.literal('cancelled') }).strict(),
  z.object({ ...source, status: z.literal('failed'), error: z.string().min(1) }).strict(),
  z
    .object({
      ...source,
      status: z.literal('complete'),
      engine: z.enum(['cloud', 'local']),
      model: z.string().min(1).optional(),
      fallbackReason: z.string().min(1).optional(),
      parts: z.array(transcriptionPart).nonempty().optional(),
      languageCode: z.string().nullable(),
      original: z.array(utterance),
    })
    .strict(),
]);
export type CanvasTranscript = z.infer<typeof canvasTranscriptSchema>;
export type TranscriptCue = z.infer<typeof timedText>;
export const canvasTranscriptionRequest = z
  .object({
    projectId: identifier,
    nodeId: identifier,
    assetId: identifier,
    operationId: identifier,
    engine: z.literal('local').default('local'),
  })
  .strict();
export type CanvasTranscriptionInput = z.input<typeof canvasTranscriptionRequest>;
export type CanvasTranscriptionReceipt = {
  nodeId: string;
  status: CanvasTranscript['status'];
  reused: boolean;
  engine?: 'cloud' | 'local';
  model?: string;
  fallbackReason?: string;
  parts?: TranscriptionPart[];
  error?: string;
};

function srtTime(milliseconds: number) {
  const totalSeconds = Math.floor(milliseconds / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const seconds = totalSeconds % 60;
  return (
    [hours, minutes, seconds].map(value => String(value).padStart(2, '0')).join(':') +
    ',' +
    String(milliseconds % 1000).padStart(3, '0')
  );
}

export function formatCanvasTranscript(cues: readonly TranscriptCue[]) {
  return cues
    .map((cue, index) => `${index + 1}\n${srtTime(cue.start)} --> ${srtTime(cue.end)}\n${cue.text.trim()}`)
    .join('\n\n');
}

const time = '(\\d{2,}):([0-5]\\d):([0-5]\\d)[,.](\\d{3})';
const timeRange = new RegExp(`^${time}\\s+-->\\s+${time}$`);

export function parseCanvasTranscript(text: string): TranscriptCue[] {
  if (!text.trim()) return [];
  return text
    .trim()
    .split(/\r?\n[ \t]*\r?\n/)
    .map((block, index) => {
      const [number, range, ...lines] = block.split(/\r?\n/);
      const match = range?.trim().match(timeRange);
      if (!/^\d+$/.test(number) || !match) throw new Error(`转写稿第 ${index + 1} 段缺少有效的 SRT 时间码`);
      const values = match.slice(1).map(Number);
      const start = ((values[0] * 60 + values[1]) * 60 + values[2]) * 1000 + values[3];
      const end = ((values[4] * 60 + values[5]) * 60 + values[6]) * 1000 + values[7];
      return timedText.parse({ start, end, text: lines.join('\n').trim() });
    });
}

/** The authored body is authoritative. A one-for-one correction retains measured word boundaries. */
export function canvasTranscriptResult(transcript: Extract<CanvasTranscript, { status: 'complete' }>, text: string) {
  const originals = new Map(transcript.original.map(cue => [`${cue.start}:${cue.end}`, cue]));
  return {
    languageCode: transcript.languageCode,
    parts: transcript.parts,
    utterances: parseCanvasTranscript(text).map(cue => {
      const original = originals.get(`${cue.start}:${cue.end}`);
      let words = [cue];
      if (original?.text.trim() === cue.text) words = original.words;
      else if (original) {
        const tokens = cue.text.split(/\s+/u);
        if (
          tokens.length === original.words.length &&
          original.words.map(word => word.text.trim()).join(' ') === original.text.trim().replace(/\s+/gu, ' ')
        )
          words = original.words.map((word, index) => ({ ...word, text: tokens[index] }));
      }
      return { ...cue, speaker: null, words };
    }),
  };
}
