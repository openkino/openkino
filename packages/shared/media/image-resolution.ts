import { desktopMessage } from '../i18n/desktop-i18n';
import type { DesktopLocale } from '../ipc/desktop-language';
import { MOCK_PROVIDER_ENABLED } from '../models/mock-provider';
import type { GenerationConfig } from '../ipc/types';

function nativeResolutionLabel(resolution: string, locale: DesktopLocale) {
  if (resolution === 'auto') return locale === 'en' ? 'Auto' : '自动';
  if (resolution === '768sq') return locale === 'en' ? '768px (0.5K)' : '768px（0.5K）';
  return resolution;
}

export function imageResolutionLabel(
  config: GenerationConfig,
  resolution = config.resolution,
  locale: DesktopLocale = 'zh-CN',
) {
  return nativeResolutionLabel(resolution, locale);
}

export function imageResolutionDescription(config: GenerationConfig, locale: DesktopLocale) {
  if (config.provider === 'local_cli') return desktopMessage(locale, 'image.resolution.localCli');
  if (MOCK_PROVIDER_ENABLED && config.provider === 'mock')
    return locale === 'en' ? 'Mock output uses a fixed test image.' : 'Mock 为固定测试素材，不代表实际输出分辨率。';
  if (config.resolution === 'auto') {
    return locale === 'en'
      ? 'The model chooses output dimensions automatically for the selected aspect ratio.'
      : '由模型按所选比例自动决定输出尺寸，实际像素以生成素材为准。';
  }
  return desktopMessage(locale, 'image.resolution.providerNative');
}
