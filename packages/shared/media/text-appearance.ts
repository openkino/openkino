import type { CanvasNode } from "../ipc/types";

/** Fixed semantic tokens only. The renderer owns all CSS values. */
export const TEXT_THEMES = {
  default: { label: "默认", background: "#161618" },
  yellow: { label: "暖黄", background: "#363323" },
  green: { label: "松绿", background: "#253027" },
  blue: { label: "雾蓝", background: "#222933" },
  pink: { label: "浅粉", background: "#37262e" },
  purple: { label: "暮紫", background: "#312434" },
} as const;
export const TEXT_FONT_SIZES = { small: 13, medium: 16, large: 20 } as const;
export const TEXT_FOREGROUND = "#ededef";
export function textAppearance(node: Pick<CanvasNode, "textAppearance">): NonNullable<CanvasNode["textAppearance"]> {
  return node.textAppearance ?? { theme: "default", fontSize: "small" };
}
