import { z } from 'zod';

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/);
const side = z.object({ assetId: id, in: z.number().finite().nonnegative() }).strict();
export const videoComparisonConfigSchema = z
  .object({
    left: side,
    right: side,
    duration: z.number().finite().positive(),
    fps: z.number().finite().positive(),
    audioSource: z.enum(['left', 'right', 'mute']),
  })
  .strict();
export type VideoComparisonConfig = z.infer<typeof videoComparisonConfigSchema>;
const identity = { comparisonId: id };
export const videoComparisonRequestSchema = z.discriminatedUnion('command', [
  z.object({ command: z.literal('open'), ...identity, ...videoComparisonConfigSchema.shape }).strict(),
  z.object({ command: z.literal('read'), ...identity }).strict(),
  z.object({ command: z.literal('play'), ...identity }).strict(),
  z.object({ command: z.literal('pause'), ...identity }).strict(),
  z.object({ command: z.literal('close'), ...identity }).strict(),
  z.object({ command: z.literal('seek'), ...identity, frame: z.number().int().nonnegative() }).strict(),
  z.object({ command: z.literal('step'), ...identity, direction: z.union([z.literal(-1), z.literal(1)]) }).strict(),
  z
    .object({
      command: z.literal('set_audio'),
      ...identity,
      audioSource: videoComparisonConfigSchema.shape.audioSource,
    })
    .strict(),
]);
export type VideoComparisonRequest = z.infer<typeof videoComparisonRequestSchema>;
const mediaState = z
  .object({
    currentTime: z.number().finite(),
    pts: z.number().finite().nullable(),
    paused: z.boolean(),
    seeking: z.boolean(),
    readyState: z.number().int(),
  })
  .strict();
export const videoComparisonStateSchema = z
  .object({
    comparisonId: id,
    open: z.boolean(),
    config: videoComparisonConfigSchema,
    frame: z.number().int().nonnegative(),
    time: z.number().finite().nonnegative(),
    playing: z.boolean(),
    starting: z.boolean(),
    ready: z.boolean(),
    synchronized: z.boolean(),
    driftFrames: z.number().finite().nullable(),
    left: mediaState,
    right: mediaState,
    error: z.string(),
  })
  .strict();
export type VideoComparisonState = z.infer<typeof videoComparisonStateSchema>;
export const lastComparisonFrame = (duration: number, fps: number) => Math.max(0, Math.ceil(duration * fps - 1e-7) - 1);
export const comparisonFrame = (frame: number, duration: number, fps: number) =>
  Math.max(0, Math.min(lastComparisonFrame(duration, fps), Math.round(frame)));
export function validateComparisonAssets(
  config: VideoComparisonConfig,
  assets: Record<string, { kind: string; duration?: number }>,
) {
  videoComparisonConfigSchema.parse(config);
  for (const key of ['left', 'right'] as const) {
    const asset = assets[config[key].assetId];
    if (asset?.kind !== 'video') throw Error('同步比较必须使用当前项目的两个视频资产');
    if (asset.duration !== undefined && config[key].in + config.duration > asset.duration + 1e-6)
      throw Error('比较范围超出视频时长，请缩短时长或调整起点');
  }
}
