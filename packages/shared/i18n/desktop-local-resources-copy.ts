import { desktopMessage } from "./desktop-i18n";
import type { RuntimeResourceId } from "../ipc/runtime-resources";

export const enLocalResources = {
  asrTitle: desktopMessage("en", "desktop.local.resources.asrTitle"), asrHintLabel: desktopMessage("en", "desktop.local.resources.asrHintLabel"), asrHint: desktopMessage("en", "desktop.local.resources.asrHint"),
  preferredModel: desktopMessage("en", "desktop.local.resources.preferredModel"), preferredModelLabel: desktopMessage("en", "desktop.local.resources.preferredModelLabel"), currentModel: (name: string) => desktopMessage("en", "desktop.local.resources.currentModel", { name }),
  modelNotDownloaded: desktopMessage("en", "desktop.local.resources.modelNotDownloaded"), baseModel: desktopMessage("en", "desktop.local.resources.baseModel"), turboModel: desktopMessage("en", "desktop.local.resources.turboModel"),
  runtimeTitle: desktopMessage("en", "desktop.local.resources.runtimeTitle"), runtimeHintLabel: desktopMessage("en", "desktop.local.resources.runtimeHintLabel"), runtimeHint: desktopMessage("en", "desktop.local.resources.runtimeHint"),
  agentRuntimeTitle: desktopMessage("en", "desktop.local.resources.agentRuntimeTitle"), agentRuntimeHint: desktopMessage("en", "desktop.local.resources.agentRuntimeHint"),
  runtimeLabel: (id: RuntimeResourceId, _label: string) => ({ upscale: "AI upscaling", denoise: "Voice denoise", claude: "Local Claude Code Agent", codex: "Local Codex Agent", antigravity: "Local Antigravity Agent", ytdlp: "Web video (yt-dlp)" })[id],
  runtimeSizes: (download: string, installed: string, license: string) => desktopMessage("en", "desktop.local.resources.runtimeSizes", { download, installed, license }),
  verifying: desktopMessage("en", "desktop.local.resources.verifying"), cancelled: desktopMessage("en", "desktop.local.resources.cancelled"), rowHintLabel: (name: string) => desktopMessage("en", "desktop.local.resources.rowHintLabel", { name }),
  installed: (label: string) => desktopMessage("en", "desktop.local.resources.installed", { label }), installedVerified: (label: string) => desktopMessage("en", "desktop.local.resources.installedVerified", { label }),
  cancelDownload: (label: string) => desktopMessage("en", "desktop.local.resources.cancelDownload", { label }), retryDownload: (label: string) => desktopMessage("en", "desktop.local.resources.retryDownload", { label }),
  download: (label: string) => desktopMessage("en", "desktop.local.resources.download", { label }), downloadProgress: (label: string) => desktopMessage("en", "desktop.local.resources.downloadProgress", { label }), verifyingDownload: desktopMessage("en", "desktop.local.resources.verifyingDownload"),
};

export const zhLocalResources: typeof enLocalResources = {
  asrTitle: desktopMessage("zh-CN", "desktop.local.resources.asrTitle"), asrHintLabel: desktopMessage("zh-CN", "desktop.local.resources.asrHintLabel"), asrHint: desktopMessage("zh-CN", "desktop.local.resources.asrHint"),
  preferredModel: desktopMessage("zh-CN", "desktop.local.resources.preferredModel"), preferredModelLabel: desktopMessage("zh-CN", "desktop.local.resources.preferredModelLabel"), currentModel: name => desktopMessage("zh-CN", "desktop.local.resources.currentModel", { name }),
  modelNotDownloaded: desktopMessage("zh-CN", "desktop.local.resources.modelNotDownloaded"), baseModel: desktopMessage("zh-CN", "desktop.local.resources.baseModel"), turboModel: desktopMessage("zh-CN", "desktop.local.resources.turboModel"),
  runtimeTitle: desktopMessage("zh-CN", "desktop.local.resources.runtimeTitle"), runtimeHintLabel: desktopMessage("zh-CN", "desktop.local.resources.runtimeHintLabel"), runtimeHint: desktopMessage("zh-CN", "desktop.local.resources.runtimeHint"),
  agentRuntimeTitle: desktopMessage("zh-CN", "desktop.local.resources.agentRuntimeTitle"), agentRuntimeHint: desktopMessage("zh-CN", "desktop.local.resources.agentRuntimeHint"),
  runtimeLabel: (_id, label) => label, runtimeSizes: (download, installed, license) => desktopMessage("zh-CN", "desktop.local.resources.runtimeSizes", { download, installed, license }),
  verifying: desktopMessage("zh-CN", "desktop.local.resources.verifying"), cancelled: desktopMessage("zh-CN", "desktop.local.resources.cancelled"), rowHintLabel: name => desktopMessage("zh-CN", "desktop.local.resources.rowHintLabel", { name }),
  installed: label => desktopMessage("zh-CN", "desktop.local.resources.installed", { label }), installedVerified: label => desktopMessage("zh-CN", "desktop.local.resources.installedVerified", { label }),
  cancelDownload: label => desktopMessage("zh-CN", "desktop.local.resources.cancelDownload", { label }), retryDownload: label => desktopMessage("zh-CN", "desktop.local.resources.retryDownload", { label }),
  download: label => desktopMessage("zh-CN", "desktop.local.resources.download", { label }), downloadProgress: label => desktopMessage("zh-CN", "desktop.local.resources.downloadProgress", { label }), verifyingDownload: desktopMessage("zh-CN", "desktop.local.resources.verifyingDownload"),
};
