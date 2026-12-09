import type { GenerationConfig } from '../ipc/types';
import type { DesktopLocale } from '../ipc/desktop-language';
import { desktopMessage } from '../i18n/desktop-i18n';
import { validateProviderInput } from './validate-provider-input';
import { falInputSchemas } from './fal-input-schemas';
import { z } from 'zod';

export const FAL_MUSIC_MODELS = ['mureka/api/generate/song', 'mureka/api/generate/instrumental'] as const;
export const isFalMusic = (model: string) => (FAL_MUSIC_MODELS as readonly string[]).includes(model);
export const isFalAudioEndpoint = (model: string) => model.length <= 200 && /^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_.-]+)+$/.test(model) && !model.includes('..') && !['openkino','workflows','comfy'].includes(model.split('/')[0]);
export function validFalMusicParameters(model: string, parameters: unknown): boolean {
  if (!parameters || typeof parameters !== 'object' || Array.isArray(parameters)) return false;
  // Parameter drafts can omit required fields. Complete input is checked at preflight.
  const safe = (value:unknown):boolean => !value || typeof value !== 'object' || Object.entries(value).every(([key,item])=>
    !/^(?:__proto__|constructor|prototype|api_?key|authorization|access_token|secret|password)$/i.test(key) && safe(item));
  try { return isFalAudioEndpoint(model) && z.json().safeParse(parameters).success && safe(parameters) && JSON.stringify(parameters).length <= 2 * 1024 * 1024; } catch { return false; }
}

/** Preserve caller fields verbatim; reject invalid input instead of truncating it.
 * Connected audio (stem separation, voice changer) fills audio_url, or audio_urls
 * for several; the transport uploads it after this JSON check. */
export function falMusicInput(prompt: string, config: GenerationConfig, audios: readonly { kind?: string; dataUri: unknown }[] = []): Record<string, unknown> {
  if (typeof prompt !== 'string') throw Error('fal 提示词必须为字符串');
  if (!isFalAudioEndpoint(config.model) || config.provider !== 'fal' || config.count !== 1 || config.inpaint)
    throw Error('fal 音频需要有效 endpoint；参考输入请按该端点 schema 放入 parameters');
  if (audios.some(ref => ref.kind !== 'audio')) throw Error('fal 音频端点只接受连入的音频；图片或视频参考请按该端点 schema 放入 parameters');
  const field = audios.length > 1 ? 'audio_urls' : 'audio_url';
  if (audios.length && config.parameters && (Object.hasOwn(config.parameters, 'audio_url') || Object.hasOwn(config.parameters, 'audio_urls')))
    throw Error('已连入音频，parameters 里不要再写 audio_url / audio_urls');
  const input: Record<string, unknown> = { ...(isFalMusic(config.model) ? { model: 'mureka-9.5' } : {}), ...(prompt ? { prompt } : {}), ...config.parameters };
  if (!validFalMusicParameters(config.model,input)) throw Error('音频参数必须为 JSON；凭据只能在供应商设置中配置');
  if (audios.length) input[field] = audios.length > 1 ? audios.map(ref => ref.dataUri) : audios[0].dataUri;
  if (falInputSchemas[config.model]) validateProviderInput(config.model, input);
  if (!isFalMusic(config.model)) return input;
  if (!(typeof input.prompt === 'string' && input.prompt.trim()) &&
      !(config.model.endsWith('/song') && typeof input.lyrics === 'string' && input.lyrics.trim()) &&
      !(config.model.endsWith('/instrumental') && typeof input.instrumental_id === 'string' && input.instrumental_id.trim()))
    throw Error('请提供音乐提示词、歌曲歌词或纯音乐参考 ID');
  if (input.lyrics && input.styles != null) throw Error('fal 歌词模式不支持 styles；请使用 prompt 描述风格');
  return input;
}

/** Official public pricing observed 2026-10-25; estimate, never a billing quote. */
export function falMusicBilling(config: GenerationConfig, locale: DesktopLocale): string {
  const source = `https://fal.ai/models/${config.model}`;
  if (!isFalMusic(config.model)) return desktopMessage(locale, "falAudio.unpricedBilling", { count: config.count, source });
  const version = String(config.parameters?.model ?? 'mureka-9.5');
  const lyrics = typeof config.parameters?.lyrics === 'string' && Boolean(config.parameters.lyrics.trim());
  const price = config.model.endsWith('/song') && !lyrics ? (version === 'mureka-9.5' ? 0.75 : 0.45)
    : version === 'mureka-9.5' ? 0.225 : version === 'mureka-7.6' ? 0.045 : 0.0675;
  return desktopMessage(locale, "falAudio.estimatedBilling", {
    count: config.count, version, total: Number((price * config.count).toFixed(4)), price, date: "2026-10-25", source,
  });
}

export function falAudioPreset(id: string) {
  return { id, aliases: [] as string[], label: isFalMusic(id) ? id.endsWith('/song') ? 'Mureka · 歌曲' : 'Mureka · 纯音乐' : id,
    kind: 'audio' as const, ratios: ['音频'], resolutions: ['模型默认'], durations: [0], counts: [1,2,3,4], modes: ['标准'], references: 'none' as const,
    provider: 'fal' as const, batchMode: 'per-output' as const };
}
