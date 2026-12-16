import type { CanvasNode, NodeKind } from "../../../../../packages/shared/ipc/types";
import type { ShareLocale } from "./parts";
/** Any kind a desktop has published; kinds newer than this bundle render as a titled card. */
export type ReadonlyCardKind = NodeKind | (string & {});
export interface ReadonlyCardNode {
  kind: ReadonlyCardKind;
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  /** `url` is the picture an image or video card shows (a video without a poster has none) or an audio card's file;
   * `play` is a video's playable file. */
  media?: {
    url?: string;
    /** An already-fetched softer tier, shown while `url` decodes. */ fallback?: string;
    play?: string;
  };
  text?: string;
  noteColor?: CanvasNode["noteColor"];
  textStyle?: CanvasNode["textStyle"];
  textFormat?: CanvasNode["textFormat"];
  textAppearance?: CanvasNode["textAppearance"];
  collapsed?: boolean;
  /** A webpage node's served page. */
  pageUrl?: string;
  /** A captured webpage snapshot shown before the live page is ready. */
  pagePoster?: string;
}
export interface ReadonlyCardOptions {
  zoom?: number;
  commentCount?: number;
  /** Title scale follows the --canvas-* world variables, like the desktop live viewport. */ live?: boolean;
  selected?: boolean;
  locale?: ShareLocale;
  /** A webpage card grows to the content height its page reports, like the desktop card. */ onPageHeight?: (
    height: number,
  ) => void;
  /** Opens the card's preview, from the video transport's full-screen button. */ onPreview?: () => void;
  /** Each increment toggles a video card's inline playback: the canvas's single click on the card, as on the desktop. */ playRequest?: number;
}
