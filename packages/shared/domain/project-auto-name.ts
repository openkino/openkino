const DEFAULT_PROJECT_NAME = /^(?:untitled project|my first project|未命名项目|我的第一个项目)(?:\s+\d+)?$/i;

const TRIVIAL_PROMPTS = new Set([
  "hi",
  "hello",
  "hey",
  "ok",
  "okay",
  "yes",
  "no",
  "test",
  "ping",
  "你好",
  "您好",
  "哈喽",
  "在吗",
  "测试",
  "好的",
  "好",
  "嗯",
]);

const MEANINGLESS_FILE_STEM =
  /^(?:(?:img|vid|mov|dsc|dcim|pxl|dji|mvi|gopr|gx|gh|rpreplay|wx_camera|screen[\s_-]*recording|screenshot|cleanshot|录屏|屏幕录制|截屏)(?:[\s_.-]+(?:at\b)?|\d)*|(?:untitled|video|audio|image|clip|download|recording|未命名)(?:[\s_-]*\d+)?|\d[\d\s_.:-]*|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{16,})$/i;

const EDGE_PUNCTUATION =
  /^[\s"'`“”‘’《》「」『』【】()（）[\].,!?;:，。！？；：、·~-]+|[\s"'`“”‘’《》「」『』【】()（）[\].,!?;:，。！？；：、·~-]+$/g;

function truncateLabel(value: string, maxChars: number): string {
  const chars = Array.from(value);
  if (chars.length <= maxChars) return value;
  const raw = chars.slice(0, maxChars).join("");
  const sliced = raw.trimEnd();
  // Avoid cutting an ASCII word in half when the boundary falls inside one word.
  if (/[A-Za-z0-9]$/.test(raw) && /^[A-Za-z0-9]/.test(chars[maxChars] ?? "")) {
    const lastSpace = sliced.lastIndexOf(" ");
    if (lastSpace >= Math.floor(maxChars * 0.6)) return sliced.slice(0, lastSpace).trimEnd();
  }
  return sliced;
}

/** True only for OpenKino's built-in untitled defaults (with optional numeric suffix). */
export function isDefaultProjectName(name: string): boolean {
  return DEFAULT_PROJECT_NAME.test(name.trim());
}

/** Derive a concise tab/project name from a user prompt; returns undefined for empty or trivial greetings. */
export function deriveProjectNameFromPrompt(text: string, maxChars = 24): string | undefined {
  const cleaned = text
    .replace(/\[([^\]]+)\]\((?:https?|openkino):\/\/[^)]+\)/g, "$1")
    .replace(/(?:https?|openkino):\/\/\S+/g, " ")
    .replace(/@(?:Image|Video|Audio)\d+\b/g, " ");
  const firstLine = cleaned
    .split(/\r?\n/)
    .map(line => line.replace(/\s+/g, " ").trim())
    .find(Boolean);
  if (!firstLine) return undefined;
  const clauseMatch = firstLine.match(/^(.+?)(?:[。！？!?]|(?:\.\s))/);
  const candidate = (clauseMatch && Array.from(clauseMatch[1].trim()).length >= 6 ? clauseMatch[1] : firstLine)
    .replace(EDGE_PUNCTUATION, "")
    .trim();
  if (!candidate || Array.from(candidate).length < 2) return undefined;
  if (TRIVIAL_PROMPTS.has(candidate.toLowerCase()) || /^\d+$/.test(candidate)) return undefined;
  return truncateLabel(candidate, maxChars) || undefined;
}

/** Derive a project name from a meaningful local filename; skips camera, screen-recording, timestamp, and hash names. */
export function deriveProjectNameFromFile(fileNameOrPath: string, maxChars = 24): string | undefined {
  const base = fileNameOrPath.split(/[\\/]/).pop()?.trim() ?? "";
  if (!base) return undefined;
  const dot = base.lastIndexOf(".");
  const stem = (dot > 0 ? base.slice(0, dot) : base).trim();
  if (!stem || MEANINGLESS_FILE_STEM.test(stem)) return undefined;
  const normalized = stem
    .replace(/[_\s]+/g, " ")
    .replace(EDGE_PUNCTUATION, "")
    .trim();
  if (!normalized || Array.from(normalized).length < 2 || MEANINGLESS_FILE_STEM.test(normalized)) return undefined;
  return truncateLabel(normalized, maxChars) || undefined;
}
