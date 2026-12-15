import { WebpageIcon } from "../WebpageIcon";
import { Image, SquarePlay, AlignLeft, AudioLines, Clapperboard, Group, Layers, Box, File } from "lucide-react";
import type { NodeKind } from "../../../../../packages/shared/ipc/types";
import type { DesktopMessageId } from "../../../../../packages/shared/i18n/locales/desktop.en";

export const nodeKindMessages = {
  image: "desktop.image",
  video: "desktop.video",
  text: "desktop.text",
  audio: "desktop.audio",
  html: "reference.kind.html",
  playlist: "nodeCard.timeline",
  group: "nodeCard.group",
  stack: "nodeCard.stack",
} as const satisfies Record<NodeKind, DesktopMessageId>;

export type ShareLocale = "zh" | "en";
/** The shared canvas carries its own small label set instead of the desktop's full locale tables. */
export const shareCardLabels = {
  zh: {
    kinds: {
      image: "图片",
      video: "视频",
      text: "文本",
      html: "网页",
      audio: "音频",
      playlist: "剪辑时间线",
      group: "分组",
      stack: "堆叠",
    } satisfies Record<NodeKind, string>,
    sticky: "便签",
    node: (kind: string) => `${kind}节点`,
    textBody: "文本内容",
    webpageBody: "网页正文",
    markdown: {
      deepNesting: "此段嵌套较深，以下保留源码。",
      failed: "此段格式无法预览，以下保留源码。",
      excerpt: "画布显示开头部分 · 打开可阅读完整正文",
      pagination: "长文预览分页",
      previousPage: "上一页",
      nextPage: "下一页",
      page: (current: number, total: number) => `${current} / ${total} · 分页预览，跨页 Markdown 可在源码中查看`,
    },
    close: "关闭",
    emptyText: "无文本内容",
    audio: {
      position: "音频进度",
      back: "后退 5 秒",
      forward: "前进 5 秒",
      play: "播放",
      pause: "暂停",
      playbackFailed: "音频无法播放，请重试",
    },
    video: {
      play: "播放视频",
      pause: "暂停",
      mute: "静音",
      unmute: "取消静音",
      progress: "视频进度",
      preview: "全屏查看",
      posterMissing: "封面不可用 · 仍可尝试播放",
    },
  },
  en: {
    kinds: {
      image: "Image",
      video: "Video",
      text: "Text",
      html: "Webpage",
      audio: "Audio",
      playlist: "Edit timeline",
      group: "Group",
      stack: "Stack",
    } satisfies Record<NodeKind, string>,
    sticky: "Sticky Note",
    node: (kind: string) => `${kind} node`,
    textBody: "Text content",
    webpageBody: "Webpage content",
    markdown: {
      deepNesting: "This section is deeply nested. Its source is shown below.",
      failed: "This section couldn’t be previewed. Its source is shown below.",
      excerpt: "The canvas shows an excerpt. Open it to read the full text.",
      pagination: "Document preview pages",
      previousPage: "Previous page",
      nextPage: "Next page",
      page: (current: number, total: number) =>
        `${current} / ${total} · Open the source to see Markdown that spans pages.`,
    },
    close: "Close",
    emptyText: "No text",
    audio: {
      position: "Audio position",
      back: "Back 5 seconds",
      forward: "Forward 5 seconds",
      play: "Play",
      pause: "Pause",
      playbackFailed: "Audio could not play. Try again.",
    },
    video: {
      play: "Play video",
      pause: "Pause",
      mute: "Mute",
      unmute: "Unmute",
      progress: "Video progress",
      preview: "View full screen",
      posterMissing: "Poster unavailable · You can still play the video",
    },
  },
};
const kindIcons = {
  image: Image,
  video: SquarePlay,
  text: AlignLeft,
  html: WebpageIcon,
  audio: AudioLines,
  playlist: Clapperboard,
  group: Group,
  stack: Layers,
  three: Box,
};
/** "three" is the 3D icon for a code node with a Three.js draft, not a node kind.
 * A shared canvas can hold kinds from a newer desktop; those get a generic icon. */
export function KindIcon({ kind, size = 14 }: { kind: NodeKind | "three" | (string & {}); size?: number }) {
  const Icon = kindIcons[kind as NodeKind] ?? File;
  return <Icon size={size} />;
}
