import type { CanvasNode, GenerationConfig } from "../ipc/types";
import { normalizeFavoriteTitle } from "../domain/favorite-title";

const clean = (value: string) =>
  value
    .replace(/[*#`▎【】]/g, "")
    .replace(/[\r\n_]+/g, "")
    .trim()
    .slice(0, 40);
/** Local deterministic extraction: never sends a prompt to another model. */
export function promptNodeTitle(prompt: string, config?: GenerationConfig): string | undefined {
  const normalized = prompt.replace(/\\_/g, "_").split("\n").map(normalizeFavoriteTitle).join("\n");
  const explicit = normalized.match(/集\d+_场\d+_组\d+_[^\r\n]+/);
  if (explicit) {
    const parts = explicit[0]
      .replace(/[*`]+$/g, "")
      .trim()
      .split("_")
      .map(clean)
      .filter(Boolean);
    if (parts.length >= 4) {
      if (config?.duration && /^\d+(?:\.\d+)?秒$/.test(parts[3])) parts[3] = `${config.duration}秒`;
      return parts.join("_").slice(0, 300);
    }
  }
  const field = (names: string) =>
    clean(
      normalized.match(new RegExp(`(?:^|[\\n])\\s*(?:[-*#]+\\s*)?(?:${names})[：:]\\s*([^\\n]+)`))?.[1] ?? "",
    ).replace(/[。；;].*$/, "");
  const number = (prefix: string, aliases: string) => {
    const found = normalized.match(new RegExp(`(?:${aliases})\\s*[：:]?\\s*(\\d+)|第\\s*(\\d+)\\s*${prefix}`));
    return found ? `${prefix}${(found[1] ?? found[2]).padStart(2, "0")}` : `${prefix}未标`;
  };
  const scene = field("景别|镜头景别");
  const motion = field("运镜手法|运镜|镜头运动");
  const depth = field("景深|焦段|焦距");
  const action = field("镜头摘要|内容摘要|动作摘要|主体动作");
  const temperature = normalized
    .match(/\b\d{3,5}\s*K\b/i)?.[0]
    .replace(/\s/g, "")
    .toUpperCase();
  const audio = /纯拟音|仅保留同期声|仅同期声/.test(normalized) ? "纯拟音" : field("声音|音轨|音效");
  if (![scene, motion, depth, action, temperature, audio].some(Boolean)) return undefined;
  return [
    number("集", "集号|集"),
    number("场", "场号|场"),
    number("组", "镜头组号|镜头组|组号|组|镜号|分镜|镜|\\bG"),
    config?.duration ? `${config.duration}秒` : field("时长") || "时长未标",
    scene || "景别未标",
    motion || "运镜未标",
    depth || "景深未标",
    temperature || "色温未标",
    action || "动作未标",
    audio || "声音未标",
  ].join("_");
}

/** Give ordinary image prompts a readable local title without another model call. */
export function imagePromptTitle(prompt: string): string | undefined {
  const lines = prompt
    .replace(/\\_/g, "_")
    .split(/\r?\n/)
    .map(line =>
      line
        .replace(/^[\s#*`>-]+/, "")
        .replace(/@/g, "")
        .trim(),
    )
    .filter(line => line && !/^[【\[].+[】\]]$/.test(line));
  const named = lines.find(line => /^(?:标题|主题|画面内容|画面描述|内容摘要)[：:]/.test(line));
  const first = (named ?? lines[0])
    ?.replace(/^(?:标题|主题|画面内容|画面描述|内容摘要)[：:]\s*/, "")
    .split(/[。；;!?！？]/, 1)[0]
    .replace(/\s+/g, " ")
    .trim();
  if (!first) return undefined;
  const characters = Array.from(first);
  return characters.length > 32 ? `${characters.slice(0, 32).join("")}…` : first;
}

export function generationNodeTitle(node: CanvasNode, prompt: string, config: GenerationConfig): string {
  // Authored names are deliberately never overwritten.
  if (!/^(?:Image|Video|图片|视频)(?:\s*·\s*(?:生成结果|新一版|\d+\/\d+))*$/.test(node.title)) return node.title;
  return node.kind === "image"
    ? (imagePromptTitle(prompt) ?? node.title)
    : (promptNodeTitle(prompt, config) ?? node.title);
}
