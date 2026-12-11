import { desktopMessage } from "../i18n/desktop-i18n";
import type { DesktopLocale } from "../ipc/desktop-language";
import { explicitImageSize } from "./image-size";
import { MOCK_PROVIDER_ENABLED } from "../models/mock-provider";
import type { GenerationConfig } from "../ipc/types";

const isOpenKinoImage = (config: GenerationConfig) =>
  config.provider === "byok" && config.model.startsWith("openkino/");

function nativeResolutionLabel(resolution: string, locale: DesktopLocale) {
  if (resolution === "auto") return locale === "en" ? "Auto" : "自动";
  if (resolution === "768sq") return locale === "en" ? "768px (0.5K)" : "768px（0.5K）";
  return resolution;
}

export function imageResolutionLabel(
  config: GenerationConfig,
  resolution = config.resolution,
  locale: DesktopLocale = "zh-CN",
) {
  if (isOpenKinoImage(config)) return nativeResolutionLabel(resolution, locale);
  const size = explicitImageSize({ ...config, resolution });
  if (!size) return nativeResolutionLabel(resolution, locale);
  const tier = resolution === "4K" ? desktopMessage(locale, "image.resolution.experimentalLabel") : resolution;
  return `${tier} · ${size.width} × ${size.height}`;
}

export function imageResolutionDescription(config: GenerationConfig, locale: DesktopLocale) {
  if (config.provider === "local_cli") return desktopMessage(locale, "image.resolution.localCli");
  if (MOCK_PROVIDER_ENABLED && config.provider === "mock")
    return locale === "en" ? "Mock output uses a fixed test image." : "Mock 为固定测试素材，不代表实际输出分辨率。";
  if (isOpenKinoImage(config)) {
    if (config.resolution === "auto") {
      return locale === "en"
        ? "The model chooses output dimensions automatically for the selected aspect ratio."
        : "由模型按所选比例自动决定输出尺寸，实际像素以生成素材为准。";
    }
    return desktopMessage(locale, "image.resolution.providerNative");
  }
  const size = explicitImageSize(config);
  if (!size) return desktopMessage(locale, "image.resolution.providerNative");
  return desktopMessage(locale, config.resolution === "4K" ? "image.resolution.experimentalSize" : "image.resolution.requestSize", size);
}
