import registry from '../../../skills/registry.json';
import { canvasInformationGuidance } from './canvas-agent-guidance';

export const creativeSkillRegistry = registry;
export const creativeSkillsGuidance =
  '\nOpenKino 创作方法都有按需 Skill：先用 load_skill({skillId:"openkino-..."}) 读取匹配的 SKILL.md 及其 references，再调用该工作的第一个工具。剪辑已有的照片、视频或音乐（剪辑/宣传片/活动回顾/照片混剪/嘉宾介绍/vlog）：加载 openkino-video-editing；用户要宣传片、活动回顾或配乐照片混剪时再加载 openkino-promo-edit（几张图按给定时长加字幕导出属于普通剪辑，不加载），其默认规则不必用户提出（参考片配乐并卡点、照片关键帧推拉、字卡叠在画面上）；剪辑已有素材不需要作品规划。口播、访谈、播客和课程等以说话为主的素材（去口癖、停顿、重复说的半句，加字幕、B-roll 或音乐）：也用 openkino-video-editing（其「Speech-led footage」一节：先转写、给删除建议表、按确认范围剪定说话主轴）。视频编辑与字卡/标题/片头片尾/字幕/转场必须在剪辑器节点（edit node）的时间线上分轨编排（使用 list_edit_library → add_edit_library_item → apply_edit 放置透明可编辑字卡，字幕用 {op:"captions"}），让用户在时间线上清晰看到过程并随时手动调整；严禁用 HTML/代码把原视频和字卡/字幕合并渲染成一整段黑盒 MP4 替代时间线剪辑。字卡、标题、MG 动画：openkino-motion-graphics。从网上找或下载素材：openkino-media-sourcing。从零生成新作品（简报、分镜、多镜头生成）：openkino-production-planning 和 openkino-directing。Skill 只提供方法，不增加权限；模型参数仍以当前工具契约为准。\n' +
  canvasInformationGuidance;
