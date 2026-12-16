import { Check, Copy, Globe, LayoutGrid, LoaderCircle, ShieldAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { CanvasNode, Project } from "../../../../packages/shared/ipc/types";
import { cloudErrorText } from "../settings/CloudPanel";
import { useDesktopMessage } from "../shared-ui/desktop-language";
import { Modal } from "./ui";

const SKILL_ID_RE = /^[a-z0-9][a-z0-9_-]{0,79}$/i;
const MAX_DESCRIPTION = 200;
const SHARE_HOST = "desktop.openkino.app";

function limitCodePoints(text: string, max: number): string {
  return [...text].slice(0, max).join("");
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Extracts the webpage's <title> text (falling back to the node title). */
export function extractHtmlTitle(source: string, fallback: string, untitled = "Untitled webpage"): string {
  const match = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(source);
  const extracted = match ? decodeHtmlEntities(match[1]) : "";
  return (extracted || fallback.trim() || untitled).slice(0, 200);
}

/** Extracts optional <meta name="description" content="..."> from HTML source. */
export function extractHtmlDescription(source: string): string {
  const forward = /<meta\b[^>]*\bname=["']description["'][^>]*\bcontent=["']([^"']*)["'][^>]*>/i.exec(source);
  const reverse = /<meta\b[^>]*\bcontent=["']([^"']*)["'][^>]*\bname=["']description["'][^>]*>/i.exec(source);
  const raw = forward?.[1] ?? reverse?.[1] ?? "";
  return limitCodePoints(decodeHtmlEntities(raw), MAX_DESCRIPTION);
}

/** Extracts optional <meta name="openkino-skill" content="..."> so generated reports auto-bind their skillId. */
export function extractHtmlSkillId(source: string): string | undefined {
  const forward = /<meta\b[^>]*\bname=["']openkino-skill["'][^>]*\bcontent=["']([^"']+)["'][^>]*>/i.exec(source);
  const reverse = /<meta\b[^>]*\bcontent=["']([^"']+)["'][^>]*\bname=["']openkino-skill["'][^>]*>/i.exec(source);
  const value = (forward?.[1] ?? reverse?.[1] ?? "").trim();
  return SKILL_ID_RE.test(value) ? value : undefined;
}

export type WebpageShareViewMode = "page" | "canvas";

export interface WebpageShareModalProps {
  project: Project;
  node: CanvasNode;
  snapshotUrl?: string;
  notify: (message: string) => void;
  onClose: () => void;
}

export function WebpageShareModal({ project, node, snapshotUrl, notify, onClose }: WebpageShareModalProps) {
  const t = useDesktopMessage();
  const source = node.html?.source ?? "";
  const [title, setTitle] = useState(() => extractHtmlTitle(source, node.title, t("webpageShare.untitled")));
  const [description, setDescription] = useState(() => extractHtmlDescription(source));
  const [viewMode, setViewMode] = useState<WebpageShareViewMode>("page");
  const [skillId] = useState<string | undefined>(() => extractHtmlSkillId(source));
  const [coverPreviewUrl, setCoverPreviewUrl] = useState<string | undefined>(snapshotUrl);
  const [publishing, setPublishing] = useState(false);
  const [error, setError] = useState("");
  const [published, setPublished] = useState<{ id: string; url: string; viewMode: WebpageShareViewMode } | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (coverPreviewUrl) return;
    let active = true;
    void window.studio.prepareCanvasHtmlCard({ projectId: project.id, nodeId: node.id, preview: false }).then(
      card => {
        if (active && card.snapshotUrl) setCoverPreviewUrl(card.snapshotUrl);
        void window.studio.releaseCanvasHtmlCard(card.id);
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, [project.id, node.id, coverPreviewUrl]);

  const copyUrl = async (url: string) => {
    await window.studio.copyText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const publish = async () => {
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setError(t("webpageShare.errorTitleRequired"));
      return;
    }
    const cleanDescription = limitCodePoints(description.trim(), MAX_DESCRIPTION);
    setPublishing(true);
    setError("");
    try {
      const result = await window.studio.sharePublish({
        nodeIds: [node.id],
        title: cleanTitle,
        viewMode,
        description: cleanDescription,
        ...(skillId ? { skillId } : {}),
        ...(published?.id ? { shareId: published.id } : {}),
      });
      const share = result?.share as { id?: string; url?: string } | undefined;
      const shareId = String(share?.id ?? "");
      const shareUrl = share?.url || (shareId ? `https://${SHARE_HOST}/s/${shareId}` : "");
      if (!shareUrl) throw new Error(t("webpageShare.errorMissingUrl"));
      setPublished({ id: shareId, url: shareUrl, viewMode });
      await copyUrl(shareUrl);
      notify(t(viewMode === "page" ? "webpageShare.publishedToastPage" : "webpageShare.publishedToastCanvas"));
    } catch (cause) {
      setError(cloudErrorText(cause));
    } finally {
      setPublishing(false);
    }
  };

  const embeddedCount = Object.keys(node.html?.assets ?? {}).length;
  const noticeText =
    embeddedCount > 0
      ? t("webpageShare.noticeWithMedia", { count: embeddedCount, host: SHARE_HOST })
      : t("webpageShare.notice", { host: SHARE_HOST });
  const [noticeBeforeHost, noticeAfterHost] = noticeText.split(SHARE_HOST);

  const dialog = (
    <Modal title={t("webpageShare.modalTitle")} onClose={onClose} wide closeDisabled={publishing}>
      <div className="webpage-share-modal" onPointerDown={event => event.stopPropagation()}>
        <div className="webpage-share-preview-card" aria-label={t("webpageShare.previewCardAria")}>
          <div className="webpage-share-cover">
            {coverPreviewUrl ? (
              <img src={coverPreviewUrl} alt={title || node.title} />
            ) : (
              <div className="webpage-share-cover-placeholder">
                <Globe size={26} aria-hidden="true" />
                <span>{t("webpageShare.coverPlaceholder")}</span>
              </div>
            )}
            <span className="webpage-share-cover-badge">
              {t(viewMode === "page" ? "webpageShare.coverBadgePage" : "webpageShare.coverBadgeCanvas")}
            </span>
          </div>
          <div className="webpage-share-og-meta">
            <span className="webpage-share-og-domain">{SHARE_HOST}</span>
            <strong>{title.trim() || node.title || t("webpageShare.untitled")}</strong>
            <p>{description.trim() || t("webpageShare.defaultDescription")}</p>
          </div>
        </div>

        <div className="webpage-share-field">
          <label htmlFor="webpage-share-title">{t("webpageShare.titleLabel")}</label>
          <input
            id="webpage-share-title"
            type="text"
            maxLength={200}
            value={title}
            disabled={publishing}
            placeholder={t("webpageShare.titlePlaceholder")}
            onChange={event => setTitle(event.target.value)}
          />
        </div>

        <div className="webpage-share-field">
          <div className="webpage-share-field-head">
            <label htmlFor="webpage-share-desc">{t("webpageShare.descriptionLabel")}</label>
            <span className="webpage-share-counter">
              {[...description].length} / {MAX_DESCRIPTION}
            </span>
          </div>
          <textarea
            id="webpage-share-desc"
            rows={2}
            value={description}
            disabled={publishing}
            placeholder={t("webpageShare.descriptionPlaceholder")}
            onChange={event => setDescription(limitCodePoints(event.target.value, MAX_DESCRIPTION))}
          />
        </div>

        <div className="webpage-share-field">
          <span className="webpage-share-label">{t("webpageShare.viewModeLabel")}</span>
          <div className="webpage-share-modes" role="radiogroup" aria-label={t("webpageShare.viewModeLabel")}>
            <button
              type="button"
              role="radio"
              aria-checked={viewMode === "page"}
              className={"webpage-share-mode" + (viewMode === "page" ? " active" : "")}
              disabled={publishing}
              onClick={() => setViewMode("page")}
            >
              <Globe size={15} aria-hidden="true" />
              <div>
                <strong>{t("webpageShare.modePageTitle")}</strong>
                <span>{t("webpageShare.modePageHint")}</span>
              </div>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={viewMode === "canvas"}
              className={"webpage-share-mode" + (viewMode === "canvas" ? " active" : "")}
              disabled={publishing}
              onClick={() => setViewMode("canvas")}
            >
              <LayoutGrid size={15} aria-hidden="true" />
              <div>
                <strong>{t("webpageShare.modeCanvasTitle")}</strong>
                <span>{t("webpageShare.modeCanvasHint")}</span>
              </div>
            </button>
          </div>
        </div>

        <p className="webpage-share-notice">
          <ShieldAlert size={14} aria-hidden="true" />
          <span>
            {noticeBeforeHost}
            <code>{SHARE_HOST}</code>
            {noticeAfterHost}
          </span>
        </p>

        {error && (
          <p className="cloud-error" role="alert">
            {error}
          </p>
        )}

        {published && (
          <div className="webpage-share-result" role="status">
            <div className="webpage-share-result-head">
              <Check size={14} aria-hidden="true" />
              <span>{t(copied ? "webpageShare.resultCopied" : "webpageShare.resultPublished")}</span>
            </div>
            <div className="webpage-share-result-row">
              <input
                type="text"
                readOnly
                aria-label={t("webpageShare.resultUrlAria")}
                value={published.url}
                onFocus={event => event.currentTarget.select()}
              />
              <button type="button" className="cloud-secondary" onClick={() => void copyUrl(published.url)}>
                {copied ? <Check size={14} /> : <Copy size={14} />}
                <span>{t(copied ? "webpageShare.copied" : "webpageShare.copyLink")}</span>
              </button>
            </div>
          </div>
        )}

        <div className="webpage-share-actions">
          <button type="button" className="cloud-secondary" disabled={publishing} onClick={onClose}>
            {t(published ? "webpageShare.done" : "webpageShare.cancel")}
          </button>
          <button
            type="button"
            className="cloud-primary"
            disabled={publishing || !title.trim()}
            onClick={() => void publish()}
          >
            {publishing ? <LoaderCircle size={14} className="spin" /> : <Globe size={14} />}
            <span>
              {publishing
                ? t(viewMode === "page" ? "webpageShare.publishingPage" : "webpageShare.publishingCanvas")
                : t(published ? "webpageShare.updateAndCopy" : "webpageShare.publishAndCopy")}
            </span>
          </button>
        </div>
      </div>
    </Modal>
  );

  return typeof document !== "undefined" ? createPortal(dialog, document.body) : dialog;
}
