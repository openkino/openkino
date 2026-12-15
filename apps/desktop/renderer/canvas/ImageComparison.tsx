import { resolveMediaUrl } from "../../../../packages/shared/media/media-url";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { MediaAsset } from "../../../../packages/shared/ipc/types";
import { useDesktopMessage } from "../shared-ui/desktop-language";
import { Select } from "../shared-ui/Select";
import { Modal } from "./ui";
import "./image-comparison.css";

export function ImageComparison({
  before,
  after,
  onClose,
}: {
  before: MediaAsset;
  after: MediaAsset;
  onClose: () => void;
}) {
  const t = useDesktopMessage();
  const [zoom, setZoom] = useState(1);
  const [sizes, setSizes] = useState<Record<number, { width: number; height: number }>>({});
  const zoomControl = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const ownDialog = zoomControl.current?.closest('[role="dialog"]');
    const previousFocus = document.activeElement as HTMLElement | null;
    const covered = [...document.querySelectorAll<HTMLElement>('[role="dialog"]')]
      .filter(dialog => dialog !== ownDialog)
      .map(dialog => ({
        dialog,
        hidden: dialog.getAttribute("aria-hidden"),
        modal: dialog.getAttribute("aria-modal"),
      }));
    for (const { dialog } of covered) {
      dialog.setAttribute("aria-hidden", "true");
      dialog.setAttribute("aria-modal", "false");
    }
    zoomControl.current?.focus();
    return () => {
      for (const { dialog, hidden, modal } of covered) {
        if (hidden === null) dialog.removeAttribute("aria-hidden");
        else dialog.setAttribute("aria-hidden", hidden);
        if (modal === null) dialog.removeAttribute("aria-modal");
        else dialog.setAttribute("aria-modal", modal);
      }
      previousFocus?.focus();
    };
  }, []);
  useEffect(() => {
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        onClose();
      }
    };
    document.addEventListener("keydown", close, true);
    return () => document.removeEventListener("keydown", close, true);
  }, [onClose]);
  const panes = useRef<(HTMLDivElement | null)[]>([]);
  const synchronize = (index: number) => {
    const source = panes.current[index],
      target = panes.current[1 - index];
    if (!source || !target) return;
    const x = source.scrollLeft / Math.max(1, source.scrollWidth - source.clientWidth);
    const y = source.scrollTop / Math.max(1, source.scrollHeight - source.clientHeight);
    const left = x * (target.scrollWidth - target.clientWidth),
      top = y * (target.scrollHeight - target.clientHeight);
    if (Math.abs(target.scrollLeft - left) > 1) target.scrollLeft = left;
    if (Math.abs(target.scrollTop - top) > 1) target.scrollTop = top;
  };
  return createPortal(
    <Modal title={t("mediaVersions.comparisonTitle")} wide onClose={onClose}>
      <div className="image-comparison">
        <label className="image-comparison-zoom">
          <span>{t("mediaVersions.zoom")}</span>
          <Select
            triggerRef={zoomControl}
            size="sm"
            aria-label={t("mediaVersions.zoom")}
            value={String(zoom)}
            onChange={next => setZoom(Number(next))}
            options={[
              { value: "1", label: t("mediaVersions.fitWindow") },
              { value: "2", label: t("mediaVersions.zoomFactor", { factor: 2 }) },
              { value: "4", label: t("mediaVersions.zoomFactor", { factor: 4 }) },
            ]}
          />
        </label>
        <div className="image-comparison-grid">
          {(
            [
              [t("mediaVersions.current"), before],
              [t("mediaVersions.selected"), after],
            ] as const
          ).map(([label, asset], index) => {
            const size = sizes[index] ?? asset;
            return (
              <figure key={index}>
                <figcaption title={`${label} · ${asset.name} · ${size.width} × ${size.height}`}>{label}</figcaption>
                <div
                  className="image-comparison-pane"
                  ref={element => {
                    panes.current[index] = element;
                  }}
                  onScroll={() => synchronize(index)}
                >
                  <div style={{ width: `${zoom * 100}%`, height: `${zoom * 100}%` }}>
                    <img
                      src={resolveMediaUrl(asset.url)}
                      alt={t("mediaVersions.comparisonImage", { label, name: asset.name })}
                      onLoad={event => {
                        const image = event.currentTarget;
                        if (image.naturalWidth && image.naturalHeight)
                          setSizes(sizes => ({
                            ...sizes,
                            [index]: { width: image.naturalWidth, height: image.naturalHeight },
                          }));
                      }}
                    />
                  </div>
                </div>
              </figure>
            );
          })}
        </div>
      </div>
    </Modal>,
    document.body,
  );
}
