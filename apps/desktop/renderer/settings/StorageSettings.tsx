import { useEffect, useState } from "react";
import { FolderOpen, HardDrive, LoaderCircle, Trash2 } from "lucide-react";
import type { StorageSummary } from "../../../../packages/shared/ipc/desktop-diagnostics";
import { SettingsRow } from "../canvas/SettingsRow";
import { useDesktopLanguage } from "../shared-ui/desktop-language";

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"] as const;
  let value = bytes;
  let index = 0;
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024;
    index += 1;
  }
  return index === 0 ? `${Math.round(value)} B` : `${value.toFixed(1)} ${units[index]}`;
}

export function StorageSettings() {
  const locale = useDesktopLanguage()?.locale ?? "en";
  const en = locale === "en";
  const [summary, setSummary] = useState<StorageSummary>();
  const [opening, setOpening] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [freedBytes, setFreedBytes] = useState<number | null>(null);
  const [error, setError] = useState<string>();

  useEffect(() => {
    let active = true;
    void window.studio.getStorageSummary().then(
      (next) => {
        if (active) {
          setSummary(next);
          setError(undefined);
        }
      },
      (cause) => {
        if (active) setError(cause instanceof Error ? cause.message : String(cause));
      },
    );
    return () => {
      active = false;
    };
  }, []);

  const handleOpenFolder = async () => {
    if (opening) return;
    setOpening(true);
    setError(undefined);
    try {
      await window.studio.openDataDirectory();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setOpening(false);
    }
  };

  const handleClearCache = async () => {
    if (clearing) return;
    setClearing(true);
    setError(undefined);
    try {
      const result = await window.studio.clearTempCache();
      setSummary(result.summary);
      setFreedBytes(result.freedBytes);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setClearing(false);
    }
  };

  const heading = en ? "Storage & cache" : "存储与缓存";

  const workspaceHint = summary ? (
    <span className="settings-storage-meta">
      <code className="settings-storage-path" title={summary.dataDir}>
        {summary.dataDir}
      </code>
      <span className="settings-storage-usage">
        {en
          ? `Data used: ${formatBytes(summary.dataBytes)} · ${formatBytes(summary.freeBytes)} free`
          : `数据占用 ${formatBytes(summary.dataBytes)} · 磁盘可用 ${formatBytes(summary.freeBytes)}`}
      </span>
    </span>
  ) : en ? (
    "Calculating storage usage…"
  ) : (
    "正在统计存储占用…"
  );

  const cacheHint = summary
    ? freedBytes !== null
      ? en
        ? `Cache size: ${formatBytes(summary.cacheBytes)} · Cleared ${formatBytes(freedBytes)}`
        : `缓存占用：${formatBytes(summary.cacheBytes)} · 已释放 ${formatBytes(freedBytes)}`
      : en
        ? `Cache size: ${formatBytes(summary.cacheBytes)}`
        : `缓存占用：${formatBytes(summary.cacheBytes)}`
    : en
      ? "Reading cache size…"
      : "正在统计缓存大小…";

  return (
    <section className="settings-card settings-storage" aria-label={heading}>
      <div className="settings-card-header">
        <h3>{heading}</h3>
      </div>
      <SettingsRow
        icon={HardDrive}
        name={en ? "Workspace directory" : "工作区目录"}
        hint={workspaceHint}
      >
        <button
          type="button"
          className="settings-card-action"
          disabled={opening || !summary}
          onClick={() => {
            void handleOpenFolder();
          }}
        >
          <FolderOpen size={14} aria-hidden="true" />
          <span>{en ? "Open folder" : "打开目录"}</span>
        </button>
      </SettingsRow>
      <SettingsRow
        icon={Trash2}
        name={en ? "Temporary cache & logs" : "临时缓存与日志"}
        hint={cacheHint}
      >
        <button
          type="button"
          className="settings-card-action"
          disabled={clearing || !summary}
          onClick={() => {
            void handleClearCache();
          }}
        >
          {clearing ? (
            <LoaderCircle size={14} className="spin" aria-hidden="true" />
          ) : (
            <Trash2 size={14} aria-hidden="true" />
          )}
          <span>
            {clearing
              ? en ? "Clearing…" : "清理中…"
              : en ? "Clear cache" : "清理缓存"}
          </span>
        </button>
      </SettingsRow>
      {error && (
        <p className="settings-row-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
