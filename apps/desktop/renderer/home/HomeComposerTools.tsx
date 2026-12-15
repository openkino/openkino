import { useDesktopCopy } from "../shared-ui/desktop-language";
import { createPortal } from "react-dom";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Plus, FileImage, Film, FileText, Music, X } from "lucide-react";
import type { HomeFilePreview } from "../../../../packages/shared/ipc/types";
import { referencePreviewPosition } from "../generation/reference-preview";
import { HoverPreviewBody, hoverPreviewPosition, type HoverMedia } from "../generation/reference-hover-preview";
import "../generation/reference-strip.css";

// Home sits under a large heading, so a smaller frame still fits above the chip instead of covering the composer.
const HOME_PREVIEW = { width: 240, height: 180 };

function homeHoverMedia(item: HomeFilePreview, title: string): HoverMedia {
  if (item.kind === "text") return { kind: "text", title, text: item.text };
  if (item.kind === "audio") return { kind: "audio", title, duration: item.duration };
  return { kind: item.kind === "video" ? "video" : "image", title, url: item.url };
}

export function HomeAttachmentChips({
  paths,
  busy,
  remove,
}: {
  paths: string[];
  busy: boolean;
  remove: (path: string) => void;
}) {
  const copy = useDesktopCopy();
  const [previews, setPreviews] = useState<HomeFilePreview[]>([]);
  const [preview, setPreview] = useState<{
    media: HoverMedia;
    left: number;
    top: number;
    width: number;
    height: number;
  }>();
  useEffect(() => {
    let current = true;
    void window.studio.previewHomeFiles(paths).then(items => {
      if (current) setPreviews(items);
    });
    return () => {
      current = false;
    };
  }, [paths]);
  const previewByPath = new Map(previews.map(item => [item.path, item]));
  return paths.length ? (
    <div className="home-attachments" aria-label={copy.addedAttachments}>
      {paths.map(path => {
        const name = path.split(/[\\/]/).pop() || path;
        const item = previewByPath.get(path);
        const media = item && homeHoverMedia(item, name);
        const Icon =
          item?.kind === "audio"
            ? Music
            : item?.kind === "video"
              ? Film
              : item?.kind === "image"
                ? FileImage
                : FileText;
        return (
          <span
            className="home-attachment"
            key={path}
            title={path}
            data-kind={item?.kind}
            onPointerEnter={event => {
              if (!media || event.buttons || event.pointerType === "touch") return;
              const anchor = event.currentTarget.getBoundingClientRect();
              setPreview({
                media,
                ...(media.kind === "image" || media.kind === "video"
                  ? referencePreviewPosition(
                      anchor,
                      { width: window.innerWidth, height: window.innerHeight },
                      HOME_PREVIEW,
                    )
                  : hoverPreviewPosition(media, anchor)),
              });
            }}
            onPointerLeave={() => setPreview(undefined)}
            onPointerDown={() => setPreview(undefined)}
          >
            {item?.kind === "image" || item?.kind === "document" ? (
              <img src={item.url} alt="" />
            ) : item?.kind === "video" ? (
              <video src={item.url} muted preload="metadata" />
            ) : (
              <Icon size={15} aria-hidden="true" />
            )}
            <span>{name}</span>
            <button type="button" disabled={busy} aria-label={copy.removeAttachment(name)} onClick={() => remove(path)}>
              <X size={12} />
            </button>
          </span>
        );
      })}
      {preview &&
        createPortal(
          <div
            role="tooltip"
            className="reference-strip-preview"
            style={{ left: preview.left, top: preview.top, width: preview.width, height: preview.height }}
          >
            <HoverPreviewBody media={preview.media} onError={() => setPreview(undefined)} />
          </div>,
          document.body,
        )}
    </div>
  ) : null;
}

export function HomeComposerTools({ busy, add, children }: { busy: boolean; add: () => void; children: ReactNode }) {
  const copy = useDesktopCopy();
  const [menu, setMenu] = useState<"add" | null>(null);
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (busy) setMenu(null);
  }, [busy]);
  useEffect(() => {
    if (!menu) return;
    const dismiss = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) setMenu(null);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [menu]);
  const toggle = (value: "add", button: HTMLButtonElement) => {
    trigger.current = button;
    setMenu(menu === value ? null : value);
  };
  return (
    <div
      className="home-composer-tools"
      ref={container}
      onKeyDown={event => {
        if (event.key === "Escape") {
          setMenu(null);
          trigger.current?.focus();
        }
      }}
    >
      <div className="home-model-picker">
        <button
          type="button"
          className="home-tool-button"
          aria-label={copy.addAttachments}
          aria-haspopup="menu"
          aria-expanded={menu === "add"}
          disabled={busy}
          onClick={event => toggle("add", event.currentTarget)}
        >
          <Plus size={17} />
        </button>
        {menu === "add" && (
          <div className="home-model-menu home-tools-menu" role="menu" aria-label={copy.attachments}>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setMenu(null);
                add();
              }}
            >
              {copy.pickImportFiles}…
            </button>
          </div>
        )}
      </div>
      {children}
    </div>
  );
}
