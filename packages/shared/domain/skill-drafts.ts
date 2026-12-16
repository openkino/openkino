import registry from "../../../skills/registry.json";

export const skillDrafts: Record<string, string> = {
  "talking-head-edit": "帮我精剪这段口播：去掉口癖、停顿和重复，加字幕，导出成片。素材我会拖进来。",
  "screen-demo": "录一段网页产品演示，按点击位置做推近，放进剪辑台并导出成片。网址是：",
  "video-shot-breakdown": "帮我把这段视频拆成镜头并写分镜，先让我导入视频，再分析景别、运镜、画面内容和镜头时长。",
  "storyboard-film": "把我的想法写成分镜，先出关键帧，确认后再生成视频并放到画布。视频生成前等我确认。",
  ...Object.fromEntries(
    registry.skills.map(({ id, title }) => [
      id,
      `使用「${title}」技能（${id}）：请先确认当前项目，再询问我关于${title}的目标和需求。`,
    ]),
  ),
  "openkino-video-report":
    "使用「视频分析网页报告」技能（openkino-video-report）：请分析我拖入的视频，提取逐字稿、关键帧与音频波动，生成带同步播放和可点击跳帧波形曲线的互动网页报告（并可按需导出 9:16 竖屏短视频）。请先等我拖入或导入视频素材。",
};

const marketSkillId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The composer text that hands a Skill market Skill to the agent (manage_skill get). */
export function marketSkillPrompt(id: string, name?: string, english = false): string {
  if (english) return name ? `Use the Skill "${name}" (Skill ID: ${id}): ` : `Use the Skill (Skill ID: ${id}): `;
  return name ? `使用技能「${name}」（Skill ID: ${id}）：` : `使用技能（Skill ID: ${id}）：`;
}

/** The task a Skill page starts: the Skill, then each filled-in input with its local file paths. */
export function skillTaskPrompt({
  id,
  name,
  english,
  person,
  products,
  link,
  notes,
}: {
  id: string;
  name: string;
  english: boolean;
  person?: string;
  products: string[];
  link: string;
  notes: string;
}): string {
  const lines = [marketSkillPrompt(id, name, english).replace(/[:：] ?$/, english ? "." : "。")];
  if (english) {
    if (person) lines.push(`On-camera person photo: ${person}`);
    if (products.length) lines.push(`Product photos: ${products.join(", ")}`);
    if (link.trim()) lines.push(`Product link: ${link.trim()}`);
    if (notes.trim()) lines.push(`Notes: ${notes.trim()}`);
  } else {
    if (person) lines.push(`出镜人物照片：${person}`);
    if (products.length) lines.push(`商品照片：${products.join("、")}`);
    if (link.trim()) lines.push(`商品链接：${link.trim()}`);
    if (notes.trim()) lines.push(`补充说明：${notes.trim()}`);
  }
  return lines.join("\n");
}

export function skillDraftPrompt(id: string): string | undefined {
  if (marketSkillId.test(id)) return marketSkillPrompt(id);
  return Object.hasOwn(skillDrafts, id) ? skillDrafts[id] : undefined;
}
