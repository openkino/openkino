import type { ReactNode } from "react";
import { Check, Download, RotateCw, X, type LucideIcon } from "lucide-react";
import { useDesktopCopy, useDesktopLanguage } from "../shared-ui/desktop-language";

/** LibTV's settings row: name, a grey line saying what it does, and the control (with any status) on the right. */
/** `mark`: a brand mark drawn in the icon's place (an Agent's own logo). */
export function SettingsRow({
  icon: Icon,
  mark,
  name,
  meta,
  hint,
  children,
}: {
  icon?: LucideIcon;
  mark?: ReactNode;
  name: string;
  meta?: ReactNode;
  hint?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="settings-row">
      {(mark || Icon) && (
        <span className="settings-row-icon" aria-hidden="true">
          {mark ?? (Icon && <Icon size={18} />)}
        </span>
      )}
      <span className="settings-row-main">
        <span className="settings-row-name">{name}</span>
        {hint && <span className="settings-row-desc">{hint}</span>}
      </span>
      <span className="settings-row-control">
        {meta && <small role="status">{meta}</small>}
        {children}
      </span>
    </div>
  );
}

export function DownloadControl({
  label,
  state,
  downloadedBytes,
  totalBytes,
  showTransferSize = true,
  busy,
  onDownload,
  onCancel,
}: {
  label: string;
  state: "missing" | "downloading" | "verifying" | "ready" | "cancelled" | "error";
  downloadedBytes: number;
  totalBytes: number;
  showTransferSize?: boolean;
  busy: boolean;
  onDownload: () => void;
  onCancel: () => void;
}) {
  const copy = useDesktopCopy().localResourceSettings;
  const zh = (useDesktopLanguage()?.locale ?? "en") === "zh-CN";
  if (state === "ready")
    return (
      <span
        className="settings-row-done"
        role="img"
        aria-label={copy.installed(label)}
        title={copy.installedVerified(label)}
      >
        <Check size={16} />
      </span>
    );
  const downloading = state === "downloading" || state === "verifying";
  const retry = state === "error" || state === "cancelled";
  const action = downloading ? copy.cancelDownload(label) : retry ? copy.retryDownload(label) : copy.download(label);
  const safeTotal = totalBytes > 0 ? totalBytes : 1;
  const pct = state === "verifying" ? 100 : Math.max(0, Math.min(100, Math.round((downloadedBytes / safeTotal) * 100)));
  const indeterminate = state === "verifying" || (state === "downloading" && downloadedBytes === 0);
  const statusText =
    state === "verifying"
      ? zh
        ? "正在校验与解压…"
        : "Verifying & extracting…"
      : downloadedBytes === 0
        ? zh
          ? "正在连接…"
          : "Connecting…"
        : showTransferSize
          ? `${(downloadedBytes / 1e6).toFixed(1)} / ${(totalBytes / 1e6).toFixed(1)} MB`
          : zh
            ? "正在下载…"
            : "Downloading…";
  return (
    <>
      {downloading && (
        <div
          className="settings-download-progress"
          data-state={state}
          data-indeterminate={indeterminate ? "true" : undefined}
        >
          <div className="settings-download-progress-meta">
            <span className="settings-download-progress-detail">{statusText}</span>
            <strong className="settings-download-progress-pct">{pct}%</strong>
          </div>
          <div
            className="settings-download-progress-track"
            role="progressbar"
            aria-label={copy.downloadProgress(label)}
            aria-valuemin={0}
            aria-valuemax={totalBytes}
            aria-valuenow={state === "verifying" ? totalBytes : downloadedBytes}
            title={statusText}
          >
            <span
              className="settings-download-progress-fill"
              style={indeterminate ? undefined : { width: `${pct}%` }}
            />
          </div>
        </div>
      )}
      <button
        type="button"
        className="settings-icon-action"
        aria-label={action}
        title={action}
        disabled={busy}
        onClick={downloading ? onCancel : onDownload}
      >
        {downloading ? <X size={16} /> : retry ? <RotateCw size={16} /> : <Download size={16} />}
      </button>
    </>
  );
}
