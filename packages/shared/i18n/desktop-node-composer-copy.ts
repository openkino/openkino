import { desktopMessage } from "./desktop-i18n";
import { desktopCopy } from "./desktop-copy";
import type { DesktopLocale } from "../ipc/desktop-language";

const en = {
  loadingModels: desktopMessage("en", "desktop.node.composer.loadingModels"), signInForModels: desktopMessage("en", "desktop.node.composer.signInForModels"), noModels: desktopMessage("en", "desktop.node.composer.noModels"), reloadModels: desktopMessage("en", "desktop.node.composer.reloadModels"), signIn: desktopMessage("en", "desktop.node.composer.signIn"),
  local: desktopMessage("en", "desktop.node.composer.local"), withAudio: desktopMessage("en", "desktop.node.composer.withAudio"), changeModel: desktopMessage("en", "desktop.node.composer.changeModel"), useDefault: desktopMessage("en", "desktop.node.composer.useDefault"), configureModel: desktopMessage("en", "desktop.node.composer.configureModel"),
  localTextHint: desktopMessage("en", "desktop.node.composer.localTextHint"), providerTerms: desktopMessage("en", "desktop.node.composer.providerTerms"),
  generationMode: desktopMessage("en", "desktop.node.composer.generationMode"), voice: desktopMessage("en", "desktop.node.composer.voice"), mode: desktopMessage("en", "desktop.node.composer.mode"), aspectRatio: desktopMessage("en", "desktop.node.composer.aspectRatio"), resolution: desktopMessage("en", "desktop.node.composer.resolution"), resolutionControl: desktopMessage("en", "desktop.node.composer.resolutionControl"), duration: desktopMessage("en", "desktop.node.composer.duration"),
  draftRatio: desktopMessage("en", "desktop.node.composer.draftRatio"), adaptive: desktopMessage("en", "desktop.node.composer.adaptive"), autoRatio: desktopMessage("en", "desktop.node.composer.autoRatio"), sourceDuration: desktopMessage("en", "desktop.node.composer.sourceDuration"), outputCount: desktopMessage("en", "desktop.node.composer.outputCount"), pickReference: desktopMessage("en", "desktop.node.composer.pickReference"),
  completeDraft: desktopMessage("en", "desktop.node.composer.completeDraft"),
  draftMode: desktopMessage("en", "desktop.node.composer.draftMode"), draftModeHint: desktopMessage("en", "desktop.node.composer.draftModeHint"),
  editingDuration: (seconds: number) => desktopMessage("en", "desktop.node.composer.editingDuration", { seconds }),
  audioSettingsHint: desktopMessage("en", "desktop.node.composer.audioSettingsHint"),
  localImageHint: (cli: string) => desktopMessage("en", "desktop.node.composer.localImageHint", { cli }),
  imageHint: (model: string, noImages: boolean, sizes: string) => `${model}: ${noImages ? "Supports text to image and text references" : "Supports text to image and editing with reference images"}. Sizes: ${sizes}. Generate 1–4 images at a time. Reference limits and available settings depend on the model. The selected model's account is billed.`,
  localVideoHint: (cli: string) => desktopMessage("en", "desktop.node.composer.localVideoHint", { cli }),
  bytePlusHint: desktopMessage("en", "desktop.node.composer.bytePlusHint"),
  klingHint: desktopMessage("en", "desktop.node.composer.klingHint"),
  seedanceHint: desktopMessage("en", "desktop.node.composer.seedanceHint"),
  seedanceUsHint: desktopMessage("en", "desktop.node.composer.seedanceUsHint"),
  editingHint: desktopMessage("en", "desktop.node.composer.editingHint"),
  multimodalHint: desktopMessage("en", "desktop.node.composer.multimodalHint"),
  firstFrameHint: desktopMessage("en", "desktop.node.composer.firstFrameHint"),
  textToImageHint: desktopMessage("en", "desktop.node.composer.textToImageHint"),
  moreSettings: desktopMessage("en", "desktop.node.composer.moreSettings"), modelDefault: desktopMessage("en", "desktop.node.composer.modelDefault"), on: desktopMessage("en", "desktop.node.composer.on"), off: desktopMessage("en", "desktop.node.composer.off"), applying: desktopMessage("en", "desktop.node.composer.applying"), applySettings: desktopMessage("en", "desktop.node.composer.applySettings"),
  unapplied: desktopMessage("en", "desktop.node.composer.unapplied"), murekaHint: desktopMessage("en", "desktop.node.composer.murekaHint"),
  durationNumber: desktopMessage("en", "desktop.node.composer.durationNumber"), durationSlider: desktopMessage("en", "desktop.node.composer.durationSlider"), durationValue: (seconds: number) => desktopMessage("en", "desktop.node.composer.durationValue", { seconds }), durationValues: (seconds: readonly number[]) => `Duration (seconds): ${seconds.join(", ")}`,
  generateAudio: desktopMessage("en", "desktop.node.composer.generateAudio"), voicePresets: desktopMessage("en", "desktop.node.composer.voicePresets"), keyframeTime: (index: number) => desktopMessage("en", "desktop.node.composer.keyframeTime", { index }),
};

const zh: typeof en = {
  loadingModels: desktopMessage("zh-CN", "desktop.node.composer.loadingModels"), signInForModels: desktopMessage("zh-CN", "desktop.node.composer.signInForModels"), noModels: desktopMessage("zh-CN", "desktop.node.composer.noModels"), reloadModels: desktopMessage("zh-CN", "desktop.node.composer.reloadModels"), signIn: desktopMessage("zh-CN", "desktop.node.composer.signIn"),
  local: desktopMessage("zh-CN", "desktop.node.composer.local"), withAudio: desktopMessage("zh-CN", "desktop.node.composer.withAudio"), changeModel: desktopMessage("zh-CN", "desktop.node.composer.changeModel"), useDefault: desktopMessage("zh-CN", "desktop.node.composer.useDefault"), configureModel: desktopMessage("zh-CN", "desktop.node.composer.configureModel"),
  localTextHint: desktopMessage("zh-CN", "desktop.node.composer.localTextHint"), providerTerms: desktopMessage("zh-CN", "desktop.node.composer.providerTerms"),
  generationMode: desktopMessage("zh-CN", "desktop.node.composer.generationMode"), voice: desktopMessage("zh-CN", "desktop.node.composer.voice"), mode: desktopMessage("zh-CN", "desktop.node.composer.mode"), aspectRatio: desktopMessage("zh-CN", "desktop.node.composer.aspectRatio"), resolution: desktopMessage("zh-CN", "desktop.node.composer.resolution"), resolutionControl: desktopMessage("zh-CN", "desktop.node.composer.resolutionControl"), duration: desktopMessage("zh-CN", "desktop.node.composer.duration"),
  draftRatio: desktopMessage("zh-CN", "desktop.node.composer.draftRatio"), adaptive: desktopMessage("zh-CN", "desktop.node.composer.adaptive"), autoRatio: desktopMessage("zh-CN", "desktop.node.composer.autoRatio"), sourceDuration: desktopMessage("zh-CN", "desktop.node.composer.sourceDuration"), outputCount: desktopMessage("zh-CN", "desktop.node.composer.outputCount"), pickReference: desktopMessage("zh-CN", "desktop.node.composer.pickReference"),
  completeDraft: desktopMessage("zh-CN", "desktop.node.composer.completeDraft"),
  draftMode: desktopMessage("zh-CN", "desktop.node.composer.draftMode"), draftModeHint: desktopMessage("zh-CN", "desktop.node.composer.draftModeHint"),
  editingDuration: seconds => desktopMessage("zh-CN", "desktop.node.composer.editingDuration", { seconds }),
  audioSettingsHint: desktopMessage("zh-CN", "desktop.node.composer.audioSettingsHint"),
  localImageHint: cli => desktopMessage("zh-CN", "desktop.node.composer.localImageHint", { cli }),
  imageHint: (model, noImages, sizes) => `${model}：${noImages ? "支持文生图与文本参考" : "支持文生图和参考图编辑"}。支持 ${sizes}，一次生成 1–4 张；参考数量及可用规格由模型能力决定，费用由所选模型的账户承担。`,
  localVideoHint: cli => desktopMessage("zh-CN", "desktop.node.composer.localVideoHint", { cli }),
  bytePlusHint: desktopMessage("zh-CN", "desktop.node.composer.bytePlusHint"),
  klingHint: desktopMessage("zh-CN", "desktop.node.composer.klingHint"),
  seedanceHint: desktopMessage("zh-CN", "desktop.node.composer.seedanceHint"),
  seedanceUsHint: desktopMessage("zh-CN", "desktop.node.composer.seedanceUsHint"),
  editingHint: desktopMessage("zh-CN", "desktop.node.composer.editingHint"),
  multimodalHint: desktopMessage("zh-CN", "desktop.node.composer.multimodalHint"),
  firstFrameHint: desktopMessage("zh-CN", "desktop.node.composer.firstFrameHint"),
  textToImageHint: desktopMessage("zh-CN", "desktop.node.composer.textToImageHint"),
  moreSettings: desktopMessage("zh-CN", "desktop.node.composer.moreSettings"), modelDefault: desktopMessage("zh-CN", "desktop.node.composer.modelDefault"), on: desktopMessage("zh-CN", "desktop.node.composer.on"), off: desktopMessage("zh-CN", "desktop.node.composer.off"), applying: desktopMessage("zh-CN", "desktop.node.composer.applying"), applySettings: desktopMessage("zh-CN", "desktop.node.composer.applySettings"),
  unapplied: desktopMessage("zh-CN", "desktop.node.composer.unapplied"), murekaHint: desktopMessage("zh-CN", "desktop.node.composer.murekaHint"),
  durationNumber: desktopMessage("zh-CN", "desktop.node.composer.durationNumber"), durationSlider: desktopMessage("zh-CN", "desktop.node.composer.durationSlider"), durationValue: seconds => desktopMessage("zh-CN", "desktop.node.composer.durationValue", { seconds }), durationValues: seconds => `时长（秒）：${seconds.join("、")}`,
  generateAudio: desktopMessage("zh-CN", "desktop.node.composer.generateAudio"), voicePresets: desktopMessage("zh-CN", "desktop.node.composer.voicePresets"), keyframeTime: index => desktopMessage("zh-CN", "desktop.node.composer.keyframeTime", { index }),
};

const englishModelGroups = new Map(Object.entries({
  视频生成: "Video generation", 视频编辑: "Video editing", 画质增强: "Enhancement", 数字人与口型: "Avatars and lip sync", 配乐: "Soundtrack",
  图片生成: "Image generation", 图片编辑: "Image editing", 配音: "Voice", 音乐: "Music", 音效: "Sound effects", 音频处理: "Audio processing", 文本模型: "Text models",
}));

const englishOptions = new Map(Object.entries({
  auto: desktopMessage("en", "desktop.node.composer.autoRatio"), adaptive: desktopMessage("en", "desktop.node.composer.adaptive"),
  参考生视频: "Reference to video", 音频驱动: "Audio-driven", 歌曲: "Song", 纯音乐: "Instrumental",
  歌词成曲: "Lyrics to song", 描述成曲: "Description to song",
}));

// Translate OpenKino catalog annotations without changing model or provider names.
const englishModelNotes = new Map(Object.entries({
  首帧视频: "First-frame video", 图生视频: "Image to video", 参考图视频: "Image reference video", 参考图: "Image reference", 抢先体验: "Early access",
  "全能参考（非 US）": "Multimodal reference (non-US)", 多图角色参考: "Multi-image character reference", 数字人: "Avatar", 视频: "Video",
  视频配乐: "Video soundtrack", "视频超分（保真，推荐）": "Video upscaling (fidelity, recommended)", 视频补帧: "Video interpolation", "视频超分（生成型）": "Generative video upscaling",
  视频去背景: "Video background removal", 文字分割视频: "Text-prompted video segmentation", 视频译制: "Video translation", 视频口型同步: "Video lip sync", 视频扩画: "Video reframe",
  写歌: "Songwriting", 多人对话: "Multi-speaker dialogue", 人声分离: "Voice isolation", 声音克隆与试听: "Voice cloning and preview", 音频降噪: "Audio cleanup",
}));

const englishBlockers = new Map(Object.entries({
  需要图片输入: "Image input required", 需要视频输入: "Video input required", 需要音频输入: "Audio input required",
  "首尾帧模式只接受图片和文本，请先移除视频或音频引用。": "First and last frames accept only images and text. Remove any video or audio references first.",
  "切换后会产生重复引用，已保留原输入；请先手动调整重复来源。": "Switching would duplicate a reference. Existing inputs were kept. Adjust the duplicate sources first.",
}));

const englishHostedLabels = new Map(Object.entries({
  随机种子: "Random seed", 生成音频: "Generate audio", 视频编码: "Video codec", 视频码率: "Video bitrate", 提示词扩写: "Prompt expansion", 输出内容: "Output content",
  生成字幕: "Generate captions", 动作风格: "Motion style", 负面提示词: "Negative prompt", 生成步数: "Generation steps",
  放大倍数: "Upscale factor", 输出帧率: "Output frame rate", 胶片颗粒: "Film grain", "H264 输出": "H264 output", 慢动作倍数: "Slow-motion factor", 噪声: "Noise",
  输出格式: "Output format", 质量: "Quality", 写入模式: "Write mode", 背景颜色: "Background color", 容器与编码: "Container and codec", 保留音轨: "Keep audio track", 自动裁切: "Auto-crop",
  应用蒙版: "Apply mask", 检测阈值: "Detection threshold", 最多目标数: "Maximum objects", 目标语言: "Target language", 仅翻译音轨: "Translate audio only", 说话人数: "Number of speakers",
  生成字幕文件: "Generate caption file", 移除原背景音乐: "Remove original background music", 增强替换语音: "Enhance replacement speech", 保留原视频人声: "Keep original dialogue",
  图片格式: "Image format", 图片质量: "Image quality", 图片背景: "Image background", 联网搜索: "Web search", 思考级别: "Thinking level",
  音色: "Voice", 歌词: "Lyrics", "歌词（歌曲模式必填）": "Lyrics (required in Song mode)", 曲风: "Style", "曲风（歌词成曲）": "Style (Lyrics to song)",
  "歌名（歌词成曲）": "Song title (Lyrics to song)", "不要的风格（歌词成曲）": "Styles to avoid (Lyrics to song)", 人声性别: "Vocal gender",
  "我确认这是我本人的声音，或已获得本人授权": "I confirm this is my voice or I have permission from the person whose voice is used.",
}));

const identity = (value: string) => value;

export function desktopNodeComposerCopy(locale: DesktopLocale) {
  const english = locale === "en";
  const option = (value: string) => (english ? englishOptions.get(value) : undefined) ?? desktopCopy(locale).generationOption(value);
  return {
    ...(english ? en : zh),
    option,
    modelGroup: english ? (group: string) => englishModelGroups.get(group) ?? group : identity,
    modelName: english ? (name: string) => name === "Codex 生图" ? "Codex Image" : name.split(" · ").map(part => englishModelNotes.get(part) ?? englishModelGroups.get(part) ?? option(part)).join(" · ") : identity,
    localRoute: (name: string) => name.startsWith("本机 ") ? desktopMessage(locale, "desktop.node.composer.localRoute", { name: name.slice(3) }) : name,
    inputBlock: english ? (message: string) => englishBlockers.get(message) ?? message : identity,
    hostedLabel: english ? (label: string) => englishHostedLabels.get(label) ?? label : identity,
  };
}
