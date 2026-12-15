import { resolveMediaUrl } from "../../../../packages/shared/media/media-url";
import type { CanvasNode, MediaAsset } from "../../../../packages/shared/ipc/types";
import { referencePreviewPosition } from "./reference-preview";
import { KindIcon } from "../canvas/ui";

/** What a hovered reference (strip thumbnail or @ chip) shows. */
export type HoverMedia = {
  kind: "image" | "video" | "audio" | "text";
  title: string;
  url?: string;
  text?: string;
  duration?: number;
};

const formatDuration = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;

/** A hover must never turn a project-controlled URL into a remote request: only app-owned local media decode. */
export function hoverMedia(
  source: CanvasNode | undefined,
  asset: MediaAsset | undefined,
  title: string,
  text?: string,
): HoverMedia | undefined {
  const local = asset && asset.url === `studio-media://asset/${encodeURIComponent(asset.id)}`;
  if (asset?.kind === "image" || asset?.kind === "video")
    return local ? { kind: asset.kind, title, url: resolveMediaUrl(asset.url) } : undefined;
  if (asset?.kind === "audio") return { kind: "audio", title, duration: asset.duration };
  const body = (text ?? (source?.kind === "text" ? source.text : undefined))?.trim();
  return body ? { kind: "text", title, text: body.slice(0, 400) } : undefined;
}

/** Visual media get the large frame; audio and text a compact card. */
export function hoverPreviewPosition(media: HoverMedia, anchor: DOMRect) {
  const viewport = { width: window.innerWidth, height: window.innerHeight };
  if (media.kind === "image" || media.kind === "video") return referencePreviewPosition(anchor, viewport);
  if (media.kind === "audio") return referencePreviewPosition(anchor, viewport, { width: 260, height: 64 });
  // About 24 CJK characters per 12px line in a 320px card; at most six lines are shown.
  const lines = (media.text ?? "").split("\n").reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / 24)), 0);
  return referencePreviewPosition(anchor, viewport, { width: 320, height: 44 + Math.min(6, lines) * 18 });
}

export function HoverPreviewBody({ media, onError }: { media: HoverMedia; onError: () => void }) {
  if (media.kind === "image")
    return (
      <>
        <img key={media.url} src={media.url} alt="" draggable={false} onError={onError} />
        <span>{media.title}</span>
      </>
    );
  if (media.kind === "video")
    return (
      <>
        <video key={media.url} src={media.url} autoPlay muted loop playsInline preload="metadata" onError={onError} />
        <span>{media.title}</span>
      </>
    );
  return (
    <div className={`reference-hover-card is-${media.kind}`}>
      <strong>
        <KindIcon kind={media.kind} size={14} />
        {media.title}
        {media.duration ? <em>{formatDuration(media.duration)}</em> : null}
      </strong>
      {media.text && <p>{media.text}</p>}
    </div>
  );
}
