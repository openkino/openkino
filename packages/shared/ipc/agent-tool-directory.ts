import type { Tool } from "@modelcontextprotocol/sdk/types.js";

// Discovery hints only. Runtime schemas remain the sole authority for arguments.
const entries: Record<string, [string, string, string[]]> = {
  export_edit: ["media", "Export an edit node's film to MP4 as its next canvas version.", ["导出", "成片", "渲染", "export", "render video"]],
  apply_edit: ["media", "Edit an edit node's film with Studio ops: insert, trim, move, split, remove, volume, speed, fades, captions, size.", ["剪辑", "裁剪", "分割", "删除片段", "调音量", "变速", "淡入淡出", "字幕", "trim", "split", "cut", "edit timeline"]],
  read_edit: ["media", "Read an edit node's film: tracks, clips and its revision.", ["读取剪辑", "时间线", "轨道", "片段", "read timeline", "clips"]],
  add_canvas_media: ["media", "Add canvas media to an existing edit node's media pool without touching its timeline.", ["加入剪辑", "导入素材", "媒体池", "画布素材", "add to edit", "media pool"]],
  load_skill: ["find", "Load one bundled OpenKino creative Skill and its declared references into the conversation; loading a Skill does not grant project access or paid submission authority.", ["Skill", "技能", "workflow", "工作流", "creative skill", "load skill"]],
  canvas_browser: ["media", "Drive the built-in browser tabs the person sees (their logins), or record pages with isolated accounts.", ["浏览器", "内置浏览器", "标签页", "登录账号", "多账号", "上网", "搜索网页", "找素材", "找参考", "网页截图", "browser", "accounts", "web search", "headless browser", "可见窗口", "有头浏览器", "visible browser"]],
  render_webpage_video: ["media", "Render a saved webpage animation to MP4 and add it to an edit media pool.", ["网页动画", "渲染为视频", "HTML animation", "Three.js"]],
  capture_webpage_still: ["media", "Add a saved webpage viewport as a PNG to an edit media pool.", ["网页截图", "网页加入剪辑", "webpage still", "HTML capture"]],
  create_from_nodes: ["media", "Create an edit node (a film) from canvas media, then read_edit → apply_edit → export_edit.", ["剪成片", "剪辑节点", "多轨剪辑", "新建剪辑", "edit node", "assemble", "rough cut"]],
  list_edits: ["media", "List the project's edit nodes and which one the user has open.", ["剪辑节点", "剪辑工程", "edit nodes"]],
  canvas_transcription: ["media", "Transcribe a canvas audio/video source to a linked editable timed text node; start or check the original task.", ["转写", "语音识别", "转录", "转写稿", "transcript", "speech to text", "ASR"]],
  open_edit: ["media", "Open the edit node's editor for the user when explicitly requested.", ["打开剪辑", "剪辑台", "open edit"]],
  canvas_fonts: ["media", "Search and prepare bundled/cached/Google fonts with license receipts.", ["字体", "安装字体", "导入字体", "中文字体", "得意黑", "鸿蒙黑体", "抖音美好体", "思源黑体", "字体下载", "Google Fonts", "font", "fonts", "font family", "license"]],
  canvas_preview_generation: ["generate", "Read compiled image/video/text prompts, or fal audio endpoint inputSchema, preflight and billing without generating.", ["最终提示词", "文本指引", "字数", "音频模型", "fal schema", "audio", "TTS", "Suno", "Mureka", "prompt preview", "text guidance", "character count"]],
  canvas_platform: ['media',"Discover platform models (capability=music|isolation|transcribe, kind=audio), quotes, credits and jobs (recover/import); media_runtime lists local ffmpeg filters/encoders and the app Node runtime.",['music','BGM','background music','音乐','配乐','歌曲','Mureka','Suno','isolation','人声分离','云端降噪','voice isolation','transcribe','云端转写','speech to text','Scribe','audio','音频模型','media_runtime','本地媒体运行时','媒体能力','ffmpeg','ffprobe','OPENKINO_NODE','node','codec','filters','local media runtime','平台模型','积分','充值','账单','平台任务','价格','platform models','prices','pricing','checkout','credits','wallet','billing','generation recovery','导入平台结果','import platform job','operationId']],
  desktop_release: ["connect", "Release a desktop binding.", ["disconnect", "release"]],
  desktop_language: ["connect", "Read or set the language of the OpenKino desktop interface.", ["桌面语言", "界面语言", "language", "locale"]],
  desktop_open_view: ["connect", "Open OpenKino beside the chat in the built-in browser. An edit binding opens the full editable canvas and video editor; a read binding opens a live read-only view.", ["打开画布", "侧边画布", "实时画布", "浏览器", "open view", "browser", "live canvas", "watch canvas"]],
  desktop_confirm: ["connect", "After the user agrees in chat, approve a CONFIRMATION_REQUIRED request; then repeat the original call.", ["确认", "确认码", "批准", "confirm", "approve"]],
  target_project: ["connect", "Bind one project (use list_projects first) and return a bindingId for later calls; access=edit asks the user once in OpenKino.", ["连接项目", "绑定项目", "编辑授权", "connect", "bind", "project", "access"]],
  canvas_production_plan: ["organize", "Plan a work from a brief, whole canvas or existing cut; read/update/archive exact persistent intent without generating media.", ["制作计划", "作品规划", "素材盘点", "production plan", "brief", "inventory"]],
  canvas_edit_history: ["organize", "Read or perform one revision-checked native document undo/redo; never undo blindly after uncertain completion.", ["撤销", "重做", "undo", "redo", "edit history"]],
  canvas_adopt_media_version: ["media", "Adopt or restore a saved image/video/audio version on the same node, preserving originals and history.", ["采用版本", "恢复版本", "回退", "历史版本", "adopt", "restore version", "history"]],
  list_projects: ["connect", "List local OpenKino projects.", ["项目", "project", "list"]],
  get_active_project: ["connect", "Read the active project snapshot.", ["项目", "active", "project"]],
  create_project: ["connect", "Create a local OpenKino project.", ["项目", "create", "project"]],
  canvas_get_context: ["find", "Use overview for counts, selection, grants/models; read favorites/templates/elements/library/trash by collection.", ["概览", "模型", "权限", "模板", "收藏", "资料库", "回收站", "context", "overview", "models", "templates", "favorites", "library"]],
  canvas_query: ["find", "Find unknown nodes by title, prompt, tags, media type, OCR or graph relationships; combine filters.", ["搜索", "查找", "标题", "提示词", "标签", "拓扑", "连线", "文字", "search", "query", "filter", "ocr"]],
  canvas_read_nodes: ["find", "Read known IDs/fields/versions/links directly; fields edit and editOutput verify editable source state and finished-video output bindings/export receipts. Large text, analysis JSON and composition: contentPage provides lossless offset/limit pages with totalLength/contentHash and expectedVersion guards.", ["分页", "全文", "分析数据", "读取合成文档", "剪辑状态", "成片回执", "edit", "editOutput", "contentPage", "compositionPage", "composition readback", "analysis", "读取", "详情", "版本", "链接", "提示词状态", "待生成", "prompt status", "read", "version", "link"]],
  canvas_manage_nodes: ["organize", "Organize canvas nodes: one-click auto-layout with action=organize (canvas, selection or group), plus group, stack, rename, duplicate and more. Preview first, then apply_plan.", ["一键整理", "一键整理画布", "整理", "分组", "叠放", "堆叠", "排列", "编号", "复制", "删除", "恢复", "organize", "group", "stack", "rename", "duplicate", "layout"]],
  canvas_batch_edit: ["organize", "Edit multiple nodes' fields/references in one commit. For numbered rename or organization prefer manage_nodes presets.", ["Pin", "颜色标记", "pins", "批量", "移动", "尺寸", "收藏", "参数", "batch", "move", "resize", "favorite"]],
  canvas_update_node: ["organize", "Edit one node by its version: rename, move, change text/Markdown/appearance, prompt/config, pins, favorites, or save a composition or compositionPatch. Prefer batch_edit for many nodes and manage_nodes for presets.", ["合成", "局部修改", "镜头修改", "图形层", "compositionPatch", "composition", "shot", "graphics", "单个", "改名", "移动", "提示词", "Markdown", "文本格式", "文档主题", "阅读字号", "背景色", "标题", "粗体", "列表", "update", "rename", "move", "theme", "font size"]],
  canvas_set_references: ["organize", "Replace one node's ordered generation references, preserving roles and saved media identity.", ["参考", "首帧参考", "尾帧参考", "连线", "连接节点", "reference", "inputs", "connect", "link", "edge"]],
  canvas_view: ["organize", "Control the canvas view: locate, select, focus or zoom nodes, open panels or folders, and compare two videos frame-synchronized (video_compare); no saved edits.", ["定位", "缩放", "选中", "视图", "打开审片", "切换集", "审片视图", "候选比较", "播放头", "同步对比", "逐帧", "音源", "video_compare", "locate", "zoom", "select", "focus", "episode view", "comparison", "playhead"]],
  multicam_sync: ["verify", "Sync multiple camera recordings (multicam) by aligning their audio clocks to one reference; local, read-only, free.", ["多机位同步", "多机位", "multicam", "multicam_sync", "multi-camera", "camera sync", "对齐音频", "音频对齐"]],
  canvas_request_form: ["context", "Ask the user to choose preview images or attach local files / @ canvas media, then continue with structured IDs and local file copies.", ["表单", "预览选择", "文件输入", "用户选择", "form", "preview", "file input", "ask user"]],
  canvas_import_files: ["media", "Import local files; derivedFrom binds source versions and creates derived edges atomically. output names/groups results.", ["导入", "文件", "派生", "derivedFrom", "import", "files"]],
  canvas_download_url: ["media", "Download media URLs (direct image/video/audio files, or video pages via yt-dlp) into the canvas, optionally keeping only start..end seconds.", ["下载链接", "链接下载", "远程下载", "视频链接", "网址下载", "yt-dlp", "URL download", "download URL", "media URL", "批量下载", "下载图片", "原图", "相册"]],
  canvas_stage_assets:["media","Stage read-only media/text/analysis data with hashes, measured duration and renewable leases; pin running local tasks, recover expired paths. No dialog.",["暂存素材","本地路径","stage assets","ffmpeg","renew","pin","lease","analysisFile","续租","暂存文本"]],
  canvas_create_node: ["media", "Create text or HTML webpage nodes, media placeholders, or nodes that reuse saved assets. Optional output names and places results.", ["创建", "文本", "网页", "HTML", "复用", "create", "reuse"]],
  canvas_rename_project: ["organize", "Rename the current canvas using its revision and a stable operation ID.", ["画布改名", "画布重命名", "rename canvas", "rename project"]],
  canvas_edit_media: ["media", "Local image enhancement/upscale, crop/resize/split, rotate/flip, formats, editable cutout and annotations; audio/video edits. For audio sequences use run_steps.", ["图片增强","超分","放大图片","enhance","upscale","抠图", "蒙版", "cutout", "mask", "remove background", "对齐", "多选标注", "align", "图层", "置顶", "置底", "reorder", "layer", "转换格式", "图片格式", "convert", "jpeg", "webp", "旋转", "翻转", "rotate", "flip", "画笔涂鸦", "涂鸦", "画笔", "标注", "矩形", "椭圆", "文字", "doodle", "brush", "annotate", "音频", "截取", "提取", "抽帧", "首帧", "尾帧", "中间帧", "裁剪", "分割", "audio", "trim", "extract", "frames", "crop", "split"]],
  canvas_run_steps: ["media", "Run durable local media analysis, processing, composition and batch editing steps.", ["analyze_subjects","主体分析","人物蒙版","跟踪框","follow","behind","quality_report","质量报告","质量卡口","QC","safe area","lyric timing","analyze_audio","process_media","render_composition","合成","风格化后期","节拍","响度","口型","音频分析","滤镜","MG","composition","beat","loudness","lip sync","media-post","图片批处理","批量编辑图片","批量图片","批量转换","批量增强","batch image","image workflow","提取音频后截取", "抽出音频再截取", "批量音频", "串行", "多步", "sequence", "workflow", "extract audio trim", "batch audio"]],
  canvas_video_overview: ["verify", "Start video reading with one time-labelled contact sheet; then inspect a frame or interval.", ["视频概览", "视频读帧", "联系表", "video overview", "contact sheet", "storyboard"]],
  canvas_video_inspect: ["verify", "Inspect a referenced frame or denser video interval with cached actual timestamps.", ["区间细查", "帧引用", "视频细节", "video interval", "frameRef", "drill down"]],
  canvas_capture_webpage: ["media", "Convert a saved webpage viewport to a PNG image node; original webpage stays editable.", ["网页转图", "网页截图", "HTML to PNG", "webpage"]],
  canvas_inspect_media: ["verify", "Inspect saved media locally for free: view image/video frames, analyze audio (transcript, beats, loudness, waveform), read PDF/text, render a saved webpage, or preview composition frames.", ["查看", "验收", "预览", "版面自检", "布局检查", "layout check", "inspect", "preview", "review","composition frame","精确帧","局部预览","音频分析","免费转写","PDF","文档","波形","频谱","静音","LUFS","audio analysis","transcript","document"]],
  canvas_generate_media: ["generate", "Submit authorized image/video/audio/text generation once on a node. Text uses an installed CLI selected from canvas_get_context detail=full. OpenKino Cloud media models run keyless through the signed-in OpenKino account using config.provider='byok' and config.model='openkino/<id>' (no API key or platformQuote required). Discover live models, modes, limits, parameters, and credit rates via canvas_get_context detail=full or canvas_platform action=models. Additional BYOK services (fal/*, openrouter/*, openai-compatible/*) also use config.provider='byok'; direct fal/BytePlus/xAI/local_cli use their own configured providers. Non-video AI uses edit access and one explicit first-use authorization; video generation requires human confirmation every time. Never auto-resubmit.", ["生成", "图片生成", "视频生成", "音频生成", "文本生成", "text generation", "音乐", "歌曲", "音频", "TTS", "音效", "HappyWan", "MAGI-2", "Seedance", "Kling", "Nano Banana", "Suno", "fal", "generate", "generation", "平台模型", "积分生成", "对口型", "音频参考", "lip sync", "audio reference", "platform model"]],
  track_progress: ["verify", "Read, wait, cancel, recover tasks, inspect an operation receipt, or check edit-node generation/transcription/upload/export progress (target) without submitting a new operation.", ["状态", "进度", "等待", "取消", "恢复", "回执", "task", "status", "wait", "cancel", "recover", "receipt", "operation", "uncertain", "转写进度", "上传进度", "track progress"]],
  canvas_record_review: ["verify", "Record observations for the exact inspected asset version; technical completion alone is not visual acceptance.", ["验收记录", "评价", "review", "acceptance"]],
};
entries.canvas_edit_media[2].push("跟脸", "横转竖", "reframe_video", "人像视频抠图", "person_cutout_video", "降噪", "denoise", "RNNoise", "本机免费", "补帧", "插帧", "interpolate_video_local");
entries.canvas_edit_media[2].push("响度", "音量", "增益", "标准化", "loudness", "normalize", "gain", "LUFS");
export const directoryKey = "openkino/directory";
entries.canvas_generate_media[2].push("Veo", "Google", "Grok", "xAI", "首尾帧", "参考生视频");
export function readToolDirectory(tool: Tool) {
  return tool._meta?.[directoryKey];
}
export function directoryDescription(name: string, detail: string) {
  const entry = entries[name];
  return entry ? `${entry[1]}\n${detail}` : detail;
}
// Always sent to the model; every other tool is loaded on demand through Claude Code ToolSearch.
// read_edit starts every edit; loading it through ToolSearch cost extra requests per edit.
const alwaysLoadTools = new Set(["target_project", "canvas_query", "track_progress", "load_skill", "read_edit"]);
export function withToolDirectory(tool: Tool): Tool {
  readToolDirectory(tool);
  const entry = entries[tool.name];
  return entry ? { ...tool, description: directoryDescription(tool.name, tool.description ?? ""),
    _meta: { ...tool._meta, [directoryKey]: { category: entry[0], summary: entry[1], keywords: entry[2] },
      "anthropic/searchHint": entry[2].join(" "), ...alwaysLoadTools.has(tool.name) ? { "anthropic/alwaysLoad": true } : {} } } : tool;
}
