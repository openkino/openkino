/** Shared task-completion contract for embedded Claude and external Canvas clients. */
export const canvasEventWorkflowGuidance =
  '生成提交一次后，按当前工具参数用 track_progress 等待同一任务终态。画布生成使用 target="generation"、action="wait" 和 taskIds=任务 ID 字符串。结果不明时查询原任务或凭原 operationId 查回执，不重新提交。任务成功后读回画布节点及实际保存的结果版本。\n';
export const canvasGenerationWorkflowGuidance =
  "项目素材的 AI 生成默认在当前画布完成首版。复用用户指定的节点或用 canvas_create_node 创建可编辑节点。按模型支持的连线类型，用 canvas_set_references 接入引用；来源仅用于追溯时，创建派生节点用 derivedFrom 记录。生成配音时，从当前台词稿读取准确的台词，写入配音节点的提示词。图、视频、音频和本机 CLI 文本生成走 canvas_preview_generation 和 canvas_generate_media，其他操作用其对应的画布入口。不额外要求用户先审草稿才执行，现有付费和敏感操作授权照常。画布能力缺失时说明缺口，仅在用户明确授权外部接口后改走外部服务。\n" +
  "平台模型发现统一用 canvas_platform action=models，kind=image|video|audio 按类型查询，音乐用 kind=audio。转写统一用 canvas_transcription 本地识别。以当前账号返回的模型、参数和报价为准，不把 Skill 的举例或旧目录当成完整列表，不从 shell 读取登录凭证或直接请求目录。确认没有可用模型前先执行对应类型查询；缺配乐不得自行用脚本合成节奏底。生成继续走已有画布节点、引用、报价与付费确认流程。\n" +
  "视频制作前先用 canvas_platform action=models kind=video 查当前模型的实际 capabilities（max_duration_sec、modes、max_image_refs/max_video_refs/max_audio_refs、supports_first_frame/supports_last_frame），再按能力规划最少的节点。模型目录没有单独的“多镜”开关字段——单节点多镜是通过提示词按首尾相接的时间段描述多个镜头来实现的。只有当模型的 capabilities.modes 包含 reference 时，才推荐使用全能参考：一个视频节点直出能最大程度保持人物、场景和动作的一致性，只需基础的人物图和场景图作参考，不必逐镜做首帧；角色、场景、道具参考图（及需要的参考视频、音频）用 canvas_set_references 直接接到视频节点，并在 promptParts 里用 reference 片段在对应镜头处 @ 引用它们，不只写「参考图1」文字；一个视频节点承载同一段戏的多个分镜，提示词按首尾相接的时间段写每镜内容，总和等于节点时长，时长按模型上限做。若模型的 capabilities.modes 不含 reference（例如只支持 image_to_video / 首尾帧的 Vidu），传入的图片会被当成画面首尾帧使用，不要把人物或场景设定图当全能参考塞进去，应改选支持 reference 模式的模型或按首尾帧方式准备。分镜数不等于视频节点数；满足质量、时长和一致性时，尽量少建图片和视频节点。只有跨场景/跨时空、超出单条上限、需逐镜首帧精确控制构图，或用户明确要求时，才拆成多个视频节点或逐镜生成首帧。\n" +
  "画布音频或带音轨的视频用 canvas_transcription 生成相连的可编辑转写稿。用同一工具的 status 检查原任务。后续剪辑先读回该文本节点的当前正文和源时间码。\n" +
  "需交付给用户阅读的分镜、摘要、高光分析和剪辑建议，用一个网页呈现，并用 derivedFrom 接到对应素材或转写稿。涉及选段时标记实际源素材时间范围。后续制作直接读取用户修订的节点。\n" +
  "接续时读取用户修改后的节点和连线，按其当前版本执行后续步骤；保留已生成的版本，只按当前任务更新受影响的部分。引用冲突时先重读再决定下一步，不把旧输入重新写回。\n";
export const canvasInformationGuidance =
  "提示词和简要笔记用文本节点，简短答复直接回复。报告与其他需要交付的实质性信息默认做成网页，例如关键帧分析、复刻拆解、调研报告和分镜。首屏先给核心结论，正文和配图按顺序连续展开，向下滚动即可看完。结构化制作计划直接用 canvas_production_plan 保存，它会自动呈现为网页。按用户指定的格式交一份。修改已有节点时保留格式，除非用户要求转换。用 canvas_create_node kind=html 创建，canvas_inspect_media kind=html 检查，最后附已保存的节点链接。\n";
export const canvasWorkflowGuidance =
  canvasGenerationWorkflowGuidance +
  canvasInformationGuidance +
  "网页项目素材引用已保存的 assetId，从页面的 /assets/别名 读取。仅在明确要求后加入剪辑。\n" +
  "用户说‘这个/选中素材’时读取绑定窗口的实时选择；没有选择时询问目标，不猜测第一项。用户消息里的画布节点链接（[标题](…nodeId=…)，来自右键「复制节点链接」）就是指定目标：直接取其中的 nodeId 用 canvas_read_nodes 读取，不再搜索或询问。工具成功不等于任务完成：核对用户要求的名称、尺寸、原件保留、落位和保存结果。单个结果的精确名称使用 output.naming.title，批量编号才使用 prefix/start/padding。若已有结果名称或落位不符，读取其当前版本，在原任务授权范围内修正已有节点，不要为必要的重命名再次征求授权，不要重复裁切或生成。返回宿主提供的结果 deepLink；不能用自造链接冒充已定位。\n";
