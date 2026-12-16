import type { HostedField } from './capability';
import { openkinoCatalog, onOpenkinoCatalogChanged, type OpenkinoCatalogModel } from './openkino-catalog';
export type OpenkinoPromptRefStyle = 'at-en' | 'at-zh' | 'plain-zh' | 'default';
export const OPENKINO_MEDIA_UPLOAD_MAX_BYTES = 64 * 1024 * 1024;
export const MUSE_COMBINED_REF_MAX_BYTES = 11 * 1024 * 1024;

export interface OpenkinoModelSpec {
  readonly id: string;
  readonly kind: 'image' | 'video' | 'audio';
  readonly modes: readonly string[];
  readonly resolutions: readonly string[];
  readonly defaultResolution: string;
  readonly ratios: readonly string[];
  readonly defaultRatio?: string;
  readonly modeRatios?: Readonly<Record<string, readonly string[]>>;
  readonly durations: readonly number[];
  readonly defaultDuration: number;
  readonly counts: readonly number[];
  readonly references: 'none' | 'images' | 'multimodal';
  readonly maxImages: number;
  readonly freeImageRefs?: number;
  readonly maxVideos: number;
  readonly maxAudios: number;
  readonly maxDocuments?: number;
  readonly maxTotalReferences?: number;
  readonly maxKeyframes?: number;
  readonly maxPromptChars?: number;
  readonly defaultAudio?: boolean;
  readonly maxVideoRefSeconds?: number;
  readonly maxAudioRefSeconds?: number;
  readonly minAudioClipSeconds?: number;
  readonly maxAudioClipSeconds?: number;
  readonly maxCombinedRefBytes?: number;
  readonly allowEmptyPromptWithMedia?: boolean;
  readonly allowEmptyPromptModes?: readonly string[];
  readonly promptRefStyle: OpenkinoPromptRefStyle;
  readonly fields: readonly HostedField[];
}

export function intRange(min: number, max: number): readonly number[] {
  return Array.from({ length: max - min + 1 }, (_, index) => min + index);
}

// Reference token spelling and media-file admission follow each upstream wire protocol.
// These constraints are not yet published by the gateway's capabilities contract.
function referenceProtocol(id: string): Partial<OpenkinoModelSpec> & Pick<OpenkinoModelSpec, 'promptRefStyle'> {
  if (id === 'happywan')
    return {
      promptRefStyle: 'plain-zh',
      maxVideoRefSeconds: 45,
      maxAudioRefSeconds: 45,
      minAudioClipSeconds: 2,
      maxAudioClipSeconds: 45,
      allowEmptyPromptWithMedia: true,
    };
  if (id.startsWith('seedance-'))
    return {
      promptRefStyle: 'at-zh',
      maxVideoRefSeconds: 30,
      maxAudioRefSeconds: 30,
      minAudioClipSeconds: 2,
      maxAudioClipSeconds: 30,
    };
  if (id === 'magi-2')
    return {
      promptRefStyle: 'at-en',
      maxVideoRefSeconds: 30,
      maxAudioRefSeconds: 30,
      minAudioClipSeconds: 2,
      maxAudioClipSeconds: 30,
    };
  if (id === 'minimax-h3' || id === 'minimax-h3-max')
    return {
      promptRefStyle: 'at-en',
      maxVideoRefSeconds: 15,
      maxAudioRefSeconds: 15,
      minAudioClipSeconds: 2,
      maxAudioClipSeconds: 15,
    };
  if (id === 'kling-4.0')
    return {
      promptRefStyle: 'at-en',
      maxVideoRefSeconds: 30,
      minAudioClipSeconds: 5,
      maxAudioClipSeconds: 30,
      allowEmptyPromptWithMedia: true,
      allowEmptyPromptModes: ['首尾帧', '关键帧'],
    };
  if (id === 'kling-4.0-flash')
    return {
      promptRefStyle: 'at-en',
      maxVideoRefSeconds: 20,
      allowEmptyPromptWithMedia: true,
      allowEmptyPromptModes: ['首帧'],
    };
  if (id === 'kling-image-4') return { promptRefStyle: 'at-en' };
  if (id.startsWith('muse-')) return { promptRefStyle: 'default', maxCombinedRefBytes: MUSE_COMBINED_REF_MAX_BYTES };
  if (id === 'seed-voice')
    return {
      promptRefStyle: 'at-zh',
      maxVideoRefSeconds: 360,
      maxAudioRefSeconds: 180,
      minAudioClipSeconds: 2,
      maxAudioClipSeconds: 30,
    };
  if (id === 'seed-stems') return { promptRefStyle: 'default', allowEmptyPromptWithMedia: true };
  if (id === 'vidu-q3-pro') return { promptRefStyle: 'default', allowEmptyPromptWithMedia: true };
  return { promptRefStyle: 'default' };
}

/** Translate wire operations into the existing composer vocabulary. No model capability table. */
function specFromCatalog(model: OpenkinoCatalogModel): OpenkinoModelSpec {
  const c = model.capabilities!;
  const video = model.kind === 'video';
  const audio = model.kind === 'audio';
  const modes = video
    ? [
        ...(c.modes.includes('dubbing') ? ['视频配音'] : []),
        ...(c.modes.includes('reference') ? ['全能参考'] : []),
        ...(c.modes.includes('text_to_video') ? ['标准'] : []),
        ...(c.supports_first_frame ? [c.supports_last_frame ? '首尾帧' : '首帧'] : []),
        ...(c.supports_keyframes ? ['关键帧'] : []),
        ...(c.modes.includes('edit') ? ['视频编辑'] : []),
        ...(c.modes.includes('extend') ? ['视频续写'] : []),
      ]
    : audio
      ? c.modes.includes('generate')
        ? ['语音生成']
        : c.modes.includes('separate')
          ? ['音轨分离']
          : c.modes.includes('text_to_speech')
            ? ['配音']
            : c.modes.includes('lyrics')
              ? ['歌词成曲']
              : c.modes.includes('sound_effect')
                ? ['音效']
                : ['描述成曲', ...(c.modes.includes('custom') ? ['歌词成曲'] : [])]
      : ['标准'];
  const fields: HostedField[] = [];
  if (c.supports_audio_toggle) fields.push({ key: 'generate_audio', label: '生成音频', type: 'boolean' });
  if (c.supports_return_last_frame) fields.push({ key: 'return_last_frame', label: '返回尾帧', type: 'boolean' });
  if (c.supports_draft)
    fields.push(
      { key: 'draft', label: '草稿预演', type: 'boolean' },
      { key: 'draft_task_id', label: '草稿任务 ID → 成片', type: 'text' },
    );
  if (c.output_formats && !audio)
    fields.push({ key: 'output_format', label: '输出格式', type: 'select', options: c.output_formats });
  if (c.output_formats?.includes('svg') && c.supports_markup)
    fields.push({ key: 'svg_model', label: 'SVG 作者模型', type: 'text' });
  if (c.versions) fields.push({ key: 'version', label: '版本', type: 'select', options: c.versions });
  const tasks = [
    ...(c.modes.includes('upscale') ? ['upscale'] : []),
    ...(c.modes.some(mode => mode === 'svg' || mode === 'svg_layering') && !c.supports_markup ? ['svg'] : []),
  ];
  if (tasks.length) fields.push({ key: 'task', label: '专项任务', type: 'select', options: tasks });
  if (c.modes.includes('layer_decomposition'))
    fields.push({ key: 'layer_decomposition', label: '图层拆解', type: 'boolean' });
  if (c.modes.includes('instrumental')) fields.push({ key: 'instrumental', label: '纯音乐', type: 'boolean' });
  if (c.modes.includes('max_mode')) fields.push({ key: 'max_mode', label: 'Max 模式', type: 'boolean' });
  if (c.voices)
    fields.push(
      { key: 'voice_id', label: '音色', type: 'select', options: c.voices },
      { key: 'speed', label: '语速', type: 'number', min: 0.5, max: 2 },
      { key: 'vol', label: '音量', type: 'number', min: 0.01, max: 10 },
      { key: 'pitch', label: '音调', type: 'number', min: -12, max: 12 },
    );
  if (c.emotions) fields.push({ key: 'emotion', label: '情绪', type: 'select', options: c.emotions });
  if (c.languages) fields.push({ key: 'language_boost', label: '语言增强', type: 'select', options: c.languages });
  if (c.target_languages)
    fields.push({ key: 'target_language', label: '目标语言', type: 'select', options: c.target_languages });
  if (c.dialogue_enhancements)
    fields.push({ key: 'dialogue_enhancement', label: '对白增强', type: 'select', options: c.dialogue_enhancements });
  if (c.musical_keys) fields.push({ key: 'key', label: '调性', type: 'select', options: c.musical_keys });
  if (c.modes.includes('lyrics'))
    fields.push(
      { key: 'lyrics', label: '歌词', type: 'textarea' },
      { key: 'duration', label: '时长（秒）', type: 'number', min: c.min_duration_sec, max: c.max_duration_sec },
      { key: 'seed', label: '随机种子', type: 'number' },
    );
  if (c.sound_types)
    fields.push(
      { key: 'type', label: '音效类型', type: 'select', options: c.sound_types },
      { key: 'bpm', label: 'BPM', type: 'number', min: 1, max: 300 },
    );
  if (audio && c.modes.includes('generate'))
    fields.push(
      { key: 'speech_rate', label: '语速', type: 'number', min: -50, max: 100 },
      { key: 'pitch_rate', label: '音调', type: 'number', min: -12, max: 12 },
      { key: 'loudness_rate', label: '音量', type: 'number', min: -50, max: 100 },
    );
  if (audio && c.modes.includes('custom'))
    fields.push(
      { key: 'style', label: '音乐风格', type: 'text' },
      { key: 'title', label: '歌名', type: 'text' },
      { key: 'duration', label: '时长（秒）', type: 'number', min: c.min_duration_sec, max: c.max_duration_sec },
    );
  const wireRatios = c.aspect_ratios ?? [];
  // auto is the composer's omission choice: it does not invent an upstream ratio.
  const ratios = audio
    ? ['原声']
    : wireRatios.includes('auto') || wireRatios.includes('adaptive')
      ? [...wireRatios]
      : ['auto', ...wireRatios];
  const resolutions = audio ? [...c.output_formats!] : c.resolutions!.length ? [...c.resolutions!] : ['auto'];
  return {
    id: `openkino/${model.id}`,
    kind: model.kind as OpenkinoModelSpec['kind'],
    modes,
    ratios,
    defaultRatio: audio ? '原声' : c.default_aspect_ratio == null ? 'auto' : c.default_aspect_ratio,
    resolutions,
    defaultResolution: audio ? c.output_formats![0] : c.default_resolution === null ? 'auto' : c.default_resolution!,
    durations: c.target_languages
      ? [-1]
      : video
        ? [...(c.supports_auto_duration ? [-1] : []), ...intRange(c.min_duration_sec!, c.max_duration_sec!)]
        : [0],
    defaultDuration: video ? c.default_duration_sec! : 0,
    counts: intRange(1, c.max_n!),
    references: c.max_video_refs || c.max_audio_refs ? 'multimodal' : c.max_image_refs ? 'images' : 'none',
    maxImages: c.max_image_refs,
    freeImageRefs: c.free_image_refs,
    maxVideos: c.max_video_refs,
    maxAudios: c.max_audio_refs,
    maxDocuments: c.max_document_refs,
    maxTotalReferences: c.max_total_refs,
    maxKeyframes: c.max_keyframes,
    maxPromptChars: c.max_prompt_chars,
    defaultAudio: c.default_audio,
    ...referenceProtocol(model.id),
    fields,
    ...(c.target_languages ? { allowEmptyPromptWithMedia: true, maxVideoRefSeconds: c.max_duration_sec } : {}),
  };
}

function specsFromCatalog(): Record<string, OpenkinoModelSpec> {
  return Object.fromEntries(
    openkinoCatalog()
      .data.filter(model => model.kind !== 'chat')
      .map(model => {
        const spec = specFromCatalog(model);
        return [spec.id, spec];
      }),
  );
}

export let OPENKINO_MODEL_SPECS: Readonly<Record<string, OpenkinoModelSpec>> = specsFromCatalog();
onOpenkinoCatalogChanged(() => {
  OPENKINO_MODEL_SPECS = specsFromCatalog();
});
export function openkinoModelSpec(modelId: string): OpenkinoModelSpec | undefined {
  return OPENKINO_MODEL_SPECS[modelId];
}
