import { z } from 'zod';
import { MOCK_PROVIDER_ENABLED } from '../models/mock-provider';
import { outputPlacementSchema } from './canvas-output-placement';
import { MIN_VIDEO_CLIP_SECONDS, validTrim, validAudioTrim } from '../media/media-edits';
import { doodleMarksSchema, doodleElements, doodleActionsSchema, patchDoodleMarks } from '../media/image-doodle';
import type { MediaAsset } from '../ipc/types';
import { imageCoordinateSpaceSchema } from '../media/image-editing';
import {
  imageCropEditSchema,
  imageResizeEditSchema,
  imageTransformEditSchema,
  imageConvertEditSchema,
} from '../media/image-batch';
import { cutoutEditSchema } from '../media/image-cutout';
import { imageUpscaleEditSchema, UPSCALE_INPUT_PIXELS, UPSCALE_OUTPUT_PIXELS } from '../media/image-upscale';
import { loudnessEditSchema } from '../media/media-loudness';

const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/);
const seconds = z.number().finite().min(0).max(86400);
export const canvasFrameSelectorSchema = z.union([
  z.enum(['first', 'middle', 'last']),
  z.object({ time: seconds }).strict(),
]);
const range = z
  .object({
    in: seconds.describe('Absolute start time in seconds in this source.'),
    out: seconds.describe(
      'Absolute exclusive end time, NOT duration. From 1 to 1.5 seconds means {in:1,out:1.5}, producing 0.5 seconds.',
    ),
  })
  .strict();
export const canvasMediaEditSchema = z
  .object({
    output: outputPlacementSchema.optional(),
    operationId: id,
    nodeId: id,
    expectedVersion: z.string().length(64).optional(),
    edit: z.discriminatedUnion('operation', [
      cutoutEditSchema,
      imageUpscaleEditSchema,
      z.object({ operation: z.literal('doodle'), marks: doodleMarksSchema }).strict(),
      z.object({ operation: z.literal('doodle_patch'), actions: doodleActionsSchema }).strict(),
      z
        .object({ operation: z.literal('capture_frames'), frames: z.array(canvasFrameSelectorSchema).min(1).max(4) })
        .strict(),
      imageCropEditSchema,
      imageResizeEditSchema,
      z
        .object({
          operation: z.literal('split_image'),
          coordinateSpace: imageCoordinateSpaceSchema.optional(),
          grid: z.union([z.literal(2), z.literal(3), z.literal(4)]),
        })
        .strict(),
      imageTransformEditSchema,
      imageConvertEditSchema,
      z.object({ operation: z.literal('trim_video'), range }).strict(),
      z.object({ operation: z.literal('trim_audio'), range }).strict(),
      z.object({ operation: z.literal('extract_audio') }).strict(),
      z.object({ operation: z.literal('reframe_video'), aspectRatio: z.enum(['9:16', '1:1', '4:5']) }).strict(),
      z
        .object({
          operation: z.literal('person_cutout_video'),
          background: z.enum(['transparent', 'green']).default('transparent'),
        })
        .strict(),
      z.object({ operation: z.literal('denoise') }).strict(),
      loudnessEditSchema,
      z.object({ operation: z.literal('interpolate_video_local') }).strict(),
      z.object({ operation: z.literal('split_video'), segments: z.array(range).min(2).max(64) }).strict(),
    ]),
  })
  .strict()
  .superRefine((request, ctx) => {
    if (request.edit.operation === 'loudness' && request.output)
      ctx.addIssue({
        code: 'custom',
        path: ['output'],
        message: 'Loudness saves a new version on the same node; output placement is not supported.',
      });
  });
export type CanvasMediaEdit = z.infer<typeof canvasMediaEditSchema>['edit'];
export type CanvasFrameSelector = z.infer<typeof canvasFrameSelectorSchema>;

/** These positions use the same container timeline as the native toolbar. */
export function canvasFrameTime(frame: CanvasFrameSelector, asset: MediaAsset) {
  const duration = asset.duration;
  if (!Number.isFinite(duration) || duration! <= 0) throw new Error('视频时长不可用，请重新导入素材');
  const time = frame === 'first' ? 0 : frame === 'middle' ? duration! / 2 : frame === 'last' ? duration! : frame.time;
  if (!Number.isFinite(time) || time < 0 || time > duration!) throw new Error('抽帧时间不能超出视频时长');
  return time;
}

/** Deterministic mistakes fail before approval or a durable operation receipt. */
export function validateCanvasMediaEdit(asset: MediaAsset, edit: CanvasMediaEdit) {
  const image = [
    'crop',
    'resize',
    'split_image',
    'doodle',
    'doodle_patch',
    'transform',
    'convert',
    'cutout',
    'upscale_image',
  ].includes(edit.operation);
  if (
    ['denoise', 'loudness'].includes(edit.operation)
      ? !['audio', 'video'].includes(asset.kind)
      : asset.kind !== (image ? 'image' : edit.operation === 'trim_audio' ? 'audio' : 'video')
  )
    throw new Error('此编辑操作与素材类型不符');
  if (image && (!asset.width || !asset.height)) throw new Error('图片尺寸不可用，请重新导入素材');
  if (edit.operation === 'doodle') {
    if (!edit.marks.length && !asset.doodleLayer) throw new Error('请先添加标注');
    doodleElements(edit.marks);
  }
  if (edit.operation === 'doodle_patch') {
    if (!asset.doodleLayer) throw new Error('图片没有可编辑标注层');
    patchDoodleMarks(asset.doodleLayer.marks, edit.actions, { validateOnly: true });
  }
  if (edit.operation === 'crop') {
    const fits = (width: number, height: number) => edit.x + edit.width <= width && edit.y + edit.height <= height;
    // Old assets do not store EXIF. Native decoding checks the exact display bounds.
    if (
      !fits(asset.width!, asset.height!) &&
      !(edit.coordinateSpace === 'display' && fits(asset.height!, asset.width!))
    )
      throw new Error('裁剪超出图片边界');
  }
  if (edit.operation === 'resize' && edit.width * edit.height > 100_000_000) throw new Error('图片总像素超过 1 亿');
  if (
    edit.operation === 'cutout' &&
    (asset.width! * asset.height! > 24_000_000 || Math.max(asset.width!, asset.height!) > 16384)
  )
    throw Error('本地抠图最多2400万像素，单边最多16384；请先调整像素');
  if (
    edit.operation === 'upscale_image' &&
    (asset.width! * asset.height! > UPSCALE_INPUT_PIXELS ||
      Math.max(asset.width!, asset.height!) > 4096 ||
      asset.width! * asset.height! * edit.scale ** 2 > UPSCALE_OUTPUT_PIXELS)
  )
    throw Error('本地增强输入最多400万、输出最多1600万像素，输入单边最多4096；请选2倍或先调整像素');
  if (edit.operation === 'upscale_image' && edit.protectedRegions?.length) {
    const fits = (width: number, height: number) =>
      edit.protectedRegions!.every(r => r.x + r.width <= width && r.y + r.height <= height);
    if (!fits(asset.width!, asset.height!) && !fits(asset.height!, asset.width!)) throw Error('保护区域超出原图边界');
  }
  if (edit.operation === 'split_image' && Math.min(asset.width!, asset.height!) < edit.grid)
    throw new Error('图片尺寸不能小于网格');
  if (edit.operation === 'capture_frames') edit.frames.forEach(frame => canvasFrameTime(frame, asset));
  if (edit.operation === 'trim_video' && !validTrim(edit.range, asset.duration ?? 0))
    throw new Error(`裁切范围无效，至少保留 ${MIN_VIDEO_CLIP_SECONDS} 秒且不能超出视频时长`);
  if (edit.operation === 'trim_audio' && !validAudioTrim(edit.range, asset.duration ?? 0))
    throw new Error('INVALID_RANGE: 音频截取至少保留 0.1 秒且不能超出音频时长');
  if (
    edit.operation === 'split_video' &&
    (edit.segments.some(
      (segment, index) =>
        !validTrim(segment, asset.duration ?? 0) || segment.in !== (index ? edit.segments[index - 1].out : 0),
    ) ||
      edit.segments.at(-1)!.out !== asset.duration)
  )
    throw new Error(`镜头范围必须连续覆盖完整视频，每段至少 ${MIN_VIDEO_CLIP_SECONDS} 秒且不能重叠`);
}

export const canvasMediaCapabilities = {
  offlineMedia: {
    tool: 'canvas_edit_media',
    operations: ['reframe_video', 'person_cutout_video', 'denoise', 'interpolate_video_local'],
    local: true,
    paid: false,
    upload: false,
    interpolation: {
      system: 'macOS26+ supported Apple Silicon; runtime checked before processing',
      experimental: true,
      method: 'VideoToolbox frame rate conversion,2x FPS,max120fps',
      limits: 'CFR conversion,even≤1920x1080,≤300s; raw intermediates≤2GB; rotation metadata rejected',
      superResolution: 'research only; system model not ready, never automatically downloaded',
    },
    reframe: {
      ratios: ['9:16', '1:1', '4:5'],
      method: 'Apple Vision faces, nearest identity, smooth bounded-speed camera; center fallback',
      limits: 'MP4/MOV, ≤300s,4K,60fps',
    },
    personCutout: {
      system: 'macOS14+',
      quality: 'accurate, temporally smoothed',
      outputs: ['ProRes4444 MOV alpha', 'green MP4'],
      limits: 'MP4/MOV,≤60s,1080p,60fps',
      preview: 'alpha canvas preview unverified; export to alpha-capable editor',
    },
    denoise: { method: 'pinned BSD RNNoise/arnndn; weaker afftdn fallback reported', inputs: ['audio', 'video'] },
    verification:
      'New persisted assets/nodes, source preserved. Actual engine/analysis in localProcessing, effectReview=not_reviewed. Technical completion does not establish human quality.',
  },
  localEdits: {
    tool: 'canvas_edit_media',
    operations: [
      'capture_frames',
      'crop',
      'resize',
      'split_image',
      'transform',
      'convert',
      'doodle',
      'doodle_patch',
      'cutout',
      'upscale_image',
      'trim_video',
      'trim_audio',
      'extract_audio',
      'split_video',
      'reframe_video',
      'person_cutout_video',
      'denoise',
      'loudness',
      'interpolate_video_local',
    ],
    loudness: {
      inputs: ['audio', 'video'],
      modes: ['normalize', 'gain'],
      normalize: 'Two-pass loudnorm; -14 LUFS, <=-1 dBTP',
      gain: 'Integer -12..12 dB',
      output: 'Same node, immutable new version; audio PCM24 WAV, video stream copy with PCM24 audio in MOV',
      restore: 'canvas_adopt_media_version',
    },
    imageEnhancement: {
      operation: 'upscale_image',
      scale: [2, 4],
      strength: '0..1, default .5; zero is explicit Lanczos-only and does not run AI',
      model: 'Offline pinned Real-ESRGAN x4plus 20220424, macOS bundled runtime',
      limits: '4M input pixels, input edge<=4096,16M output pixels,80MiB input; one model lane,2 pending,240s timeout',
      alpha:
        'EXIF oriented; original alpha resized with Lanczos independently, AI blend tapers at soft edges; new flattened PNG, source preserved',
      quality:
        'Reconstructs texture; text/logos and faces may change. Must visually compare; not forensic restoration.',
      recovery:
        "Stable operationId, existing receipt/status/cancel. Never auto-retry or resume model on restart; persisted imageEnhancement recipe is returned by read_nodes fields=['asset'].",
    },
    cutout: {
      system: 'macOS14+ for initial inference; saved masks can be re-edited locally',
      local: true,
      quality: 'Requires visual review; fine hair/translucency/white fringes not guaranteed',
      ui: 'Interactive preview, keep/remove brush, undo/redo, edge controls, backgrounds and alpha view; fit/2x/4x previews plus unscaled 100% original-pixel region view and painting',
      editing:
        'Persisted original image + raw mask + stable-ID strokes; use strokeActions for add/update/remove/reorder without downloading untouched geometry. Read points with pagination; omitted fields inherit. Reopen same instance selection reuses mask.',
      limits:
        '24M pixels, 80MiB input, 200 strokes/20000 points, cumulative brush raster area <=256M pixels; preview expires10min, 2 concurrent editors, 256MiB source/raw-mask/result buffer cache (decoder working memory excluded)',
      coordinates:
        'points 0..1000 per oriented axis; size=diameter in 1/1000 shorter side; inspected regions use oriented original pixels',
    },
    doodleAlignment: {
      action: 'align',
      operation: 'doodle_patch',
      ids: '2–100 unique existing selected mark IDs',
      alignment: ['left', 'center', 'right', 'top', 'middle', 'bottom'],
      reference:
        'selected collective visible ink extent; native saved-PNG renderer includes text/strokes/arrowheads, translations rounded to source pixels; <=1px difference',
      limits:
        'padded canvas <=24 million pixels; sum of selected padded canvases <=256 million pixels; oversized or clipped/unmeasurable ink rejects without publishing',
      multiEdit: 'one actions array with transform/update/remove per mark; one immutable result and undo step',
    },
    imageFormats: {
      operation: 'convert',
      formats: ['png', 'jpeg', 'webp'],
      quality: '1–100; default90; jpeg/webp only',
      jpegBackground: '#RRGGBB; default white; transparency flattened only for JPEG',
      orientation: 'EXIF applied; source preserved',
    },
    doodle: {
      tools: ['brush', 'rectangle', 'ellipse', 'text', 'arrow'],
      coordinates:
        'Unframed: normalized 0–1000 per displayed EXIF-oriented image axis. Framed v2: points stay local; frame.aspect is local SVG height/width, frame.targetAspect is current height/width; matrix maps local 1000-width SVG units to current SVG units. Width and text size=width*5 are local and transform with the glyph.',
      limits:
        '0–500 marks, <=10000 points per brush, <=50000 points total; rectangle/ellipse/arrow exactly 2 controls; text 1 anchor and 1–200 characters. color=#RRGGBB, width=1–100, dashed optional. Legacy points 0–1000; framed local points bounded -100000..100000 for inverse endpoint edits. Empty only clears an existing layer.',
      output:
        'Persisted clean base plus editable stable marks. Crop/resize/rotate/flip/convert/split retain v2 matrices and off-frame geometry. Repaint retains v2 PNG/JPEG/WebP recipe; v1 defaults PNG. Exported raster alone is flattened; portable project retains layers.',
      editing:
        "Read canvas_read_nodes fields=['doodle'] (paged, geometry optional). doodle_patch actions add/update/remove/transform by ID; move_into_frame takes 1–100 IDs and native actual ink measurement, minimum shared translation or oversized-center without scaling. reorder takes ALL current mark IDs once, back-to-front. Read every page first, preserve frame metadata. New immutable output; source preserved.",
    },
    audioClip: {
      minSeconds: 0.1,
      format: 'WAV PCM16',
      range: '[in,out) seconds in the audio node',
      workflow: 'extract_audio on video, then trim_audio on the returned audio node',
    },
    frameSelectors: ['first', 'middle', 'last', '{time: seconds}'],
    maxFrames: 4,
    maxShots: 64,
    paid: false,
    permission:
      'edit; image output also requires image grant, video output also requires video grant; audio extraction requires edit only',
    frameTimeline:
      'Container seconds, matching the native toolbar. middle=duration/2; last decodes the true final video frame, including audio-tail containers. A time in an audio-only interval fails explicitly.',
    imageCoordinates:
      'crop/resize/split_image: coordinateSpace=display applies EXIF before editing; omitted/stored preserves the legacy stored-pixel contract. transform always applies EXIF, then clockwise rotation=0/90/180/270, then horizontal/vertical flips. Unframed doodles use normalized displayed coordinates; v2 framed points remain local and map into current coordinates. Geometric edits retain editable v2 marks and a separately transformed clean base. V2 repaint preserves its PNG/JPEG/WebP output recipe; convert explicitly chooses a new format/quality/background. Plain image geometry defaults to PNG. Standalone raster exports are flattened; portable projects retain editable layers. Original versions remain available.',
  },
  editHistory: {
    tool: 'canvas_edit_history',
    actions: ['read', 'undo', 'redo'],
    scope: 'project document; expectedRevision required for writes; history resets on restart',
    paid: false,
  },
  inspect: {
    tool: 'canvas_inspect_media',
    kinds: ['image', 'video', 'draft'],
    videoTimes: '1–4 explicit seconds; sampled visual evidence only',
  },
  videoOverview: {
    tool: 'canvas_video_overview',
    maxFrames: 12,
    defaultFrames: 8,
    output: 'One numbered time-labelled contact sheet; uniform samples, not complete video review',
    paid: false,
  },
  videoDetail: {
    tool: 'canvas_video_inspect',
    selectors: ['frameRef', 'times', 'range', 'mode'],
    cache: 'Content-bound derived disk cache, maximum 256 MiB / 512 entries',
    paid: false,
  },
  ...(MOCK_PROVIDER_ENABLED ? { mockOnlyImageMenus: ['relight', 'angle'] } : {}),
  pendingImageMenus: [],
  otherTools: ['canvas_set_references', 'canvas_view', 'canvas_manage_nodes', 'canvas_generate_media'],
  pending: ['native clipboard'],
} as const;
