import { desktopMessage } from "../i18n/desktop-i18n";
import type { DesktopLocale } from "../ipc/desktop-language";
import { explicitImageSize } from "./image-size";
import { MOCK_PROVIDER_ENABLED } from "../models/mock-provider";
import type { GenerationConfig } from "../ipc/types";

export function imageResolutionLabel(
  config: GenerationConfig,
  resolution = config.resolution,
  locale: DesktopLocale = "zh-CN",
) {
  const size = explicitImageSize({ ...config, resolution });
  if (!size) return resolution;
  const tier = resolution === "4K" ? desktopMessage(locale, "image.resolution.experimentalLabel") : resolution;
  return `${tier} · ${size.width} × ${size.height}`;
}

export function imageResolutionDescription(config: GenerationConfig, locale: DesktopLocale) {
  if (config.provider === "local_cli") return desktopMessage(locale, "image.resolution.localCli");
  if (MOCK_PROVIDER_ENABLED && config.provider === "mock")
    return locale === "en" ? "Mock output uses a fixed test image." : "Mock 为固定测试素材，不代表实际输出分辨率。";
  const size = explicitImageSize(config);
  if (!size) return desktopMessage(locale, "image.resolution.providerNative");
  return desktopMessage(locale, config.resolution === "4K" ? "image.resolution.experimentalSize" : "image.resolution.requestSize", size);
}
