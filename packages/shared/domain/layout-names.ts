import type { CanvasNode } from "../ipc/types";

// Local, conservative title matching. Do not use prompts or paid semantic calls.
function normalizedTitle(title: string): string {
  return title
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\.(png|jpe?g|webp|gif|mp4|mov|wav|mp3)$/u, "")
    .replace(/[\p{P}\p{S}_]+/gu, " ")
    .trim()
    .replace(/(?:\s*(?:副本|copy|版本|version|ver|v)?\s*\d+|\s+(?:副本|copy))$/u, "")
    .replace(/\s+/gu, " ")
    .trim();
}

/** Only repeated meaningful names form a family; default labels stay temporal. */
export function layoutNameFamilies(nodes: CanvasNode[]): Map<string, string> {
  const candidates = new Map<string, string[]>();
  for (const node of nodes) {
    const title = normalizedTitle(node.title);
    if (
      !title ||
      /^(图片|视频|音频|文本|分组|堆叠|剪辑时间线|image|video|audio|text|group|stack|untitled)$/u.test(title)
    )
      continue;
    const keys = new Set([title]);
    const chars = Array.from(title);
    const minimum = Math.max(3, Math.ceil(chars.filter(char => char !== " ").length * 0.6));
    // A substantial common prefix, at a word boundary for Latin names.
    for (let length = minimum; length < chars.length; length++) {
      const prefix = chars.slice(0, length).join("").trim();
      if (
        Array.from(prefix.replace(/ /gu, "")).length >= minimum &&
        (chars[length] === " " || /\p{Script=Han}/u.test(chars[length - 1]))
      )
        keys.add(prefix);
    }
    for (const key of keys) candidates.set(key, [...(candidates.get(key) ?? []), node.id]);
  }
  const families = new Map<string, string>();
  // Longest shared names win, without transitive fuzzy matches merging topics.
  const ordered = [...candidates]
    .filter(([, ids]) => ids.length > 1)
    .sort(([a], [b]) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0));
  for (const [key, ids] of ordered) {
    const available = ids.filter(id => !families.has(id));
    if (available.length < 2) continue;
    for (const id of available) families.set(id, key);
  }
  return families;
}
