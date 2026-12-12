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
  openkinoVideoHint: "Supports text to video and reference inputs for the selected mode. Aspect ratio, resolution, duration, and audio depend on the model.",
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
  openkinoVideoHint: "支持文生视频及所选模式的参考输入；比例、分辨率、时长与音频能力以当前模型为准。",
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

const zhOptions = new Map(Object.entries({
  auto: "自动", adaptive: desktopMessage("zh-CN", "desktop.node.composer.adaptive"),
  "768sq": "768px（0.5K）", "1.5K": "1.5K", "480P": "480p", "720P": "720p", "1080P": "1080p", "4k": "4K", "8K": "8K",
  视频续写: "视频续写", 描述成曲: "描述成曲", 歌词成曲: "歌词成曲",
  mp3: "MP3", m4a: "M4A", wav: "WAV", png: "PNG", jpeg: "JPEG", webp: "WebP", gif: "GIF", svg: "SVG", mp4: "MP4", mov: "MOV",
  standard: "标准", transparent: "透明", opaque: "不透明", origin: "原声",
  minimal: "极简", low: "低", medium: "中", high: "高", xhigh: "极高", max: "最高", ultra_high: "超高",
  off: "关闭", normal: "正常", extra: "增强",
  generate: "生成", upscale: "超分放大", enabled: "开启", disabled: "关闭",
  male: "男声", female: "女声", Male: "男声", Female: "女声",
}));

const englishOptions = new Map(Object.entries({
  auto: "Auto", adaptive: desktopMessage("en", "desktop.node.composer.adaptive"),
  "768sq": "768px (0.5K)", "1.5K": "1.5K", "480P": "480p", "720P": "720p", "1080P": "1080p", "4k": "4K", "8K": "8K",
  关键帧: "Keyframes", 参考生视频: "Reference to video", 视频续写: "Video extension", 音频驱动: "Audio-driven", 歌曲: "Song", 纯音乐: "Instrumental",
  歌词成曲: "Lyrics to song", 描述成曲: "Description to song",
  mp3: "MP3", m4a: "M4A", wav: "WAV", png: "PNG", jpeg: "JPEG", webp: "WebP", gif: "GIF", svg: "SVG", mp4: "MP4", mov: "MOV",
  standard: "Standard", transparent: "Transparent", opaque: "Opaque", origin: "Original",
  minimal: "Minimal", low: "Low", medium: "Medium", high: "High", xhigh: "Extra high", max: "Max", ultra_high: "Ultra high",
  off: "Off", normal: "Normal", extra: "Extra",
  generate: "Generate", upscale: "Upscale", enabled: "Enabled", disabled: "Disabled",
  male: "Male", female: "Female", Male: "Male", Female: "Female",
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

const zhHostedLabels = new Map(Object.entries({
  draft:"草稿预演（480p）",draft_task_id:"草稿 ID → 成片（清空提示与参考）",svg_model:"SVG 作者模型",
  seed: "随机种子", generate_audio: "生成音频", negative_prompt: "负面提示词",
  enhance_prompt: "提示词优化", return_last_frame: "返回尾帧", watermark: "添加水印",
  web_search: "联网搜索", audio_setting: "音频设置", thinking_level: "思考级别",
  output_format: "输出格式", quality: "质量", complexity: "画面复杂度",
  grounding: "联网依据", safety_tolerance: "安全容忍度",
  sequential_image_generation: "连续组图", background: "背景", task: "任务模式",
  google_search: "Google 搜索", version: "模型版本", instrumental: "纯音乐",
  style: "曲风", title: "歌名", negative_tags: "排除风格",
  vocal_gender: "人声性别", duration: "时长（秒）",
  max_mode: "Max 模式", auto_lyrics: "自动改写歌词", variety: "风格变化",
  media_resolution: "参考图解析度", layer_decomposition: "图层拆解", google_image_search: "Google 图片搜索",
  sequential_max_images: "组图张数", output_compression: "压缩质量", moderation: "审核级别",
}));

const englishHostedLabels = new Map(Object.entries({
  draft:"Draft preview (480p)",draft_task_id:"Draft task ID to final video (clear prompt and references)",svg_model:"SVG author model",
  seed: "Random seed", generate_audio: "Generate audio", negative_prompt: "Negative prompt",
  enhance_prompt: "Enhance prompt", return_last_frame: "Return last frame", watermark: "Watermark",
  web_search: "Web search", audio_setting: "Audio setting", thinking_level: "Thinking level",
  output_format: "Output format", quality: "Quality", complexity: "Complexity",
  grounding: "Grounding", safety_tolerance: "Safety tolerance",
  sequential_image_generation: "Sequential generation", background: "Background", task: "Task",
  google_search: "Google Search", version: "Version", instrumental: "Instrumental",
  style: "Style", title: "Title", negative_tags: "Negative tags",
  vocal_gender: "Vocal gender", duration: "Duration (s)",
  max_mode: "Max mode", auto_lyrics: "Auto lyrics", variety: "Variety",
  media_resolution: "Media resolution", layer_decomposition: "Layer decomposition", google_image_search: "Google Image Search",
  sequential_max_images: "Series max images", output_compression: "Output compression", moderation: "Moderation",
  "Max 模式": "Max mode", 自动改写歌词: "Auto lyrics", 风格变化: "Variety",
  参考图解析度: "Media resolution", 图层拆解: "Layer decomposition", "Google 图片搜索": "Google Image Search",
  组图张数: "Series max images", 压缩质量: "Output compression", 审核级别: "Moderation",
  随机种子: "Random seed", 生成音频: "Generate audio", 视频编码: "Video codec", 视频码率: "Video bitrate", 提示词扩写: "Prompt expansion", 提示词优化: "Enhance prompt", 优化提示词: "Enhance prompt", 输出内容: "Output content",
  返回尾帧: "Return last frame", 输出尾帧: "Return last frame", 添加水印: "Watermark", 水印: "Watermark", 音频设置: "Audio setting", 声音设置: "Audio setting",
  画面复杂度: "Complexity", 复杂度: "Complexity", 联网依据: "Grounding", 联网增强: "Grounding", 事实检索: "Grounding", 安全容忍度: "Safety tolerance", 安全级别: "Safety tolerance",
  连续组图: "Sequential generation", 连续出图: "Sequential generation", 组图生成: "Sequential generation", 背景: "Background", 专项任务: "Task", 任务模式: "Task", 任务类型: "Task", 任务: "Task", 画质: "Quality",
  "Google 搜索": "Google Search", 谷歌搜索: "Google Search", 模型版本: "Version", 版本: "Version", 纯音乐: "Instrumental", 仅伴奏: "Instrumental",
  风格: "Style", 音乐风格: "Style", 歌名: "Title", 歌曲标题: "Title", 标题: "Title", 排除风格: "Negative tags", 不要的风格: "Negative tags", 负面标签: "Negative tags",
  "时长（秒）": "Duration (s)", 时长: "Duration (s)", 音频时长: "Duration (s)",
  生成字幕: "Generate captions", 动作风格: "Motion style", 负面提示词: "Negative prompt", 生成步数: "Generation steps",
  放大倍数: "Upscale factor", 输出帧率: "Output frame rate", 胶片颗粒: "Film grain", "H264 输出": "H264 output", 慢动作倍数: "Slow-motion factor", 噪声: "Noise",
  输出格式: "Output format", 质量: "Quality", 写入模式: "Write mode", 背景颜色: "Background color", 容器与编码: "Container and codec", 保留音轨: "Keep audio track", 自动裁切: "Auto-crop",
  应用蒙版: "Apply mask", 检测阈值: "Detection threshold", 最多目标数: "Maximum objects", 目标语言: "Target language", 仅翻译音轨: "Translate audio only", 说话人数: "Number of speakers",
  生成字幕文件: "Generate caption file", 移除原背景音乐: "Remove original background music", 增强替换语音: "Enhance replacement speech", 保留原视频人声: "Keep original dialogue",
  图片格式: "Image format", 图片质量: "Image quality", 图片背景: "Image background", 联网搜索: "Web search", 网络搜索: "Web search", 思考级别: "Thinking level", 思考深度: "Thinking level",
  音色: "Voice", 歌词: "Lyrics", "歌词（歌曲模式必填）": "Lyrics (required in Song mode)", 曲风: "Style", "曲风（歌词成曲）": "Style (Lyrics to song)",
  "歌名（歌词成曲）": "Song title (Lyrics to song)", "不要的风格（歌词成曲）": "Styles to avoid (Lyrics to song)", 人声性别: "Vocal gender",
  "我确认这是我本人的声音，或已获得本人授权": "I confirm this is my voice or I have permission from the person whose voice is used.",
}));

const identity = (value: string) => value;

export function desktopNodeComposerCopy(locale: DesktopLocale) {
  const english = locale === "en";
  const option = (value: string) =>
    (english ? englishOptions.get(value) : zhOptions.get(value)) ??
    desktopCopy(locale).generationOption(value);
  return {
    ...(english ? en : zh),
    option,
    modelGroup: english ? (group: string) => englishModelGroups.get(group) ?? group : identity,
    modelName: english ? (name: string) => name === "Codex 生图" ? "Codex Image" : name.split(" · ").map(part => englishModelNotes.get(part) ?? englishModelGroups.get(part) ?? option(part)).join(" · ") : identity,
    localRoute: (name: string) => name.startsWith("本机 ") ? desktopMessage(locale, "desktop.node.composer.localRoute", { name: name.slice(3) }) : name,
    inputBlock: english ? (message: string) => englishBlockers.get(message) ?? message : identity,
    hostedLabel: (label: string, key?: string) =>
      english
        ? englishHostedLabels.get(label) ?? (key ? englishHostedLabels.get(key) : undefined) ?? label
        : zhHostedLabels.get(label) ?? (key && /^[a-z0-9_]+$/i.test(label) ? zhHostedLabels.get(key) : undefined) ?? label,
  };
}
