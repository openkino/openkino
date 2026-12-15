import { useCallback, useEffect, useState } from "react";
import {
  BarChart3,
  Download,
  Film,
  FolderCheck,
  HardDrive,
  LoaderCircle,
  Network,
  Plug,
  RefreshCw,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";
import type {
  DiagnosticCheckId,
  DiagnosticCheckItem,
  DiagnosticsReport,
} from "../../../../packages/shared/ipc/desktop-diagnostics";
import { SettingsRow } from "../canvas/SettingsRow";
import { useDesktopLanguage } from "../shared-ui/desktop-language";
import "../canvas/desktop-power.css";

const CHECK_ORDER: readonly DiagnosticCheckId[] = [
  "dataDir",
  "diskSpace",
  "ffmpeg",
  "mcpBridge",
  "secureStorage",
  "networkProxy",
];

const CHECK_ICONS: Record<DiagnosticCheckId, LucideIcon> = {
  dataDir: FolderCheck,
  diskSpace: HardDrive,
  ffmpeg: Film,
  mcpBridge: Plug,
  secureStorage: ShieldCheck,
  networkProxy: Network,
};

const CHECK_LABELS: Record<DiagnosticCheckId, { en: string; zh: string }> = {
  dataDir: { en: "Data directory & write access", zh: "数据目录与写入权限" },
  diskSpace: { en: "Free disk space", zh: "磁盘可用空间" },
  ffmpeg: { en: "Media engine (FFmpeg)", zh: "媒体引擎 (FFmpeg)" },
  mcpBridge: { en: "Local MCP bridge", zh: "本地 MCP 桥接" },
  secureStorage: { en: "OS secure storage", zh: "系统安全存储" },
  networkProxy: { en: "Network & proxy", zh: "网络与代理" },
};

const STATUS_LABELS: Record<DiagnosticCheckItem["status"], { en: string; zh: string }> = {
  ok: { en: "Normal", zh: "正常" },
  warn: { en: "Warning", zh: "注意" },
  error: { en: "Error", zh: "异常" },
};

export function DiagnosticsSettings() {
  const locale = useDesktopLanguage()?.locale ?? "en";
  const en = locale === "en";
  const [report, setReport] = useState<DiagnosticsReport>();
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState<string>();
  const [exporting, setExporting] = useState(false);
  const [exported, setExported] = useState(false);
  const [exportError, setExportError] = useState<string>();
  const [telemetryEnabled, setTelemetryEnabled] = useState<boolean>();
  const [telemetryBusy, setTelemetryBusy] = useState(false);
  const [telemetryError, setTelemetryError] = useState<string>();

  useEffect(() => {
    let active = true;
    void window.studio.getSettings().then(
      settings => {
        if (active) setTelemetryEnabled(settings.telemetryEnabled !== false);
      },
      () => {
        if (active) setTelemetryEnabled(true);
      },
    );
    return () => {
      active = false;
    };
  }, []);

  const toggleTelemetry = async () => {
    if (telemetryBusy || telemetryEnabled === undefined) return;
    const next = !telemetryEnabled;
    setTelemetryBusy(true);
    setTelemetryError(undefined);
    try {
      const saved = await window.studio.saveSettings({ telemetryEnabled: next });
      setTelemetryEnabled(saved.telemetryEnabled !== false);
    } catch (cause) {
      setTelemetryError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setTelemetryBusy(false);
    }
  };

  const runChecks = useCallback(async () => {
    setChecking(true);
    setCheckError(undefined);
    try {
      const next = await window.studio.runDiagnostics();
      setReport(next);
    } catch (cause) {
      setCheckError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    setChecking(true);
    setCheckError(undefined);
    void window.studio
      .runDiagnostics()
      .then(
        next => {
          if (active) setReport(next);
        },
        cause => {
          if (active) setCheckError(cause instanceof Error ? cause.message : String(cause));
        },
      )
      .finally(() => {
        if (active) setChecking(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleExport = async () => {
    if (exporting) return;
    setExporting(true);
    setExported(false);
    setExportError(undefined);
    try {
      await window.studio.createFeedbackBundle("Diagnostic export", []);
      setExported(true);
    } catch (cause) {
      setExportError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setExporting(false);
    }
  };

  const checksById = new Map(report?.checks.map(item => [item.id, item]) ?? []);
  const orderedChecks = report
    ? [
        ...CHECK_ORDER.map(id => checksById.get(id)).filter((item): item is DiagnosticCheckItem => Boolean(item)),
        ...report.checks.filter(item => !CHECK_ORDER.includes(item.id)),
      ]
    : [];

  const telemetryTitle = en ? "Anonymous usage telemetry" : "匿名产品体验统计";
  const telemetryHint = en
    ? "Send anonymous feature and generation stats to help improve OpenKino. Prompts, files, paths, and credentials are never collected."
    : "仅发送匿名功能使用与生成统计以帮助改进 OpenKino，绝不收集提示词、文件、路径或登录凭据。";

  return (
    <div className="settings-diagnostics">
      <section className="settings-provider settings-compact desktop-power-settings" aria-label={telemetryTitle}>
        <div className="settings-section-heading">
          <h3>{telemetryTitle}</h3>
        </div>
        <SettingsRow
          icon={BarChart3}
          name={telemetryTitle}
          meta={telemetryEnabled === undefined ? (en ? "Reading…" : "读取中…") : undefined}
          hint={telemetryHint}
        >
          <button
            type="button"
            className="desktop-power-switch"
            role="switch"
            aria-label={telemetryTitle}
            aria-checked={telemetryEnabled === true}
            disabled={telemetryBusy || telemetryEnabled === undefined}
            onClick={() => {
              void toggleTelemetry();
            }}
          >
            {telemetryBusy ? (
              <LoaderCircle size={18} className="spin" aria-hidden="true" />
            ) : (
              <span className="desktop-power-switch-track" aria-hidden="true">
                <span />
              </span>
            )}
          </button>
        </SettingsRow>
        {telemetryError && (
          <p className="settings-row-error" role="alert">
            {telemetryError}
          </p>
        )}
      </section>

      <section
        className="settings-card settings-diag-export"
        aria-label={en ? "Export diagnostic bundle" : "一键导出诊断包"}
      >
        <div className="settings-diag-export-copy">
          <h3>{en ? "Export diagnostic bundle" : "一键导出诊断包"}</h3>
          <p>
            {en
              ? "Bundles recent redacted logs and environment metadata. credentials, cookies, local user paths, and media files are never included."
              : "打包近期脱敏日志与运行环境信息，绝不包含 登录凭据、Cookie、本机用户路径或媒体文件。"}
          </p>
          {exported && (
            <p className="settings-diag-exported" role="status">
              {en
                ? window.studio.platformFeatures.macChrome
                  ? "Saved and revealed in Finder."
                  : "Saved and revealed in File Explorer."
                : window.studio.platformFeatures.macChrome
                  ? "已导出并在访达中定位。"
                  : "已导出并在文件资源管理器中定位。"}
            </p>
          )}
          {exportError && (
            <p className="settings-row-error" role="alert">
              {exportError}
            </p>
          )}
        </div>
        <button
          type="button"
          className="primary settings-diag-export-btn"
          disabled={exporting}
          onClick={() => {
            void handleExport();
          }}
        >
          {exporting ? (
            <LoaderCircle size={14} className="spin" aria-hidden="true" />
          ) : (
            <Download size={14} aria-hidden="true" />
          )}
          <span>{exporting ? (en ? "Exporting…" : "导出中…") : en ? "Export ZIP" : "导出诊断包"}</span>
        </button>
      </section>

      <section className="settings-diag-section" aria-label={en ? "Environment self-check" : "环境自检"}>
        <div className="settings-diag-header">
          <h3>{en ? "Environment self-check" : "环境自检"}</h3>
          <button
            type="button"
            className="settings-card-action"
            disabled={checking}
            onClick={() => {
              void runChecks();
            }}
          >
            <RefreshCw size={14} className={checking ? "spin" : undefined} aria-hidden="true" />
            <span>{en ? "Re-run check" : "重新检查"}</span>
          </button>
        </div>

        {checkError && (
          <p className="settings-row-error" role="alert">
            {checkError}
          </p>
        )}

        {!report && checking ? (
          <p className="settings-diag-loading" role="status">
            {en ? "Running environment checks…" : "正在检测运行环境…"}
          </p>
        ) : (
          <ul className="settings-diag-list">
            {orderedChecks.map(item => {
              const Icon = CHECK_ICONS[item.id];
              const label = CHECK_LABELS[item.id];
              const statusLabel = STATUS_LABELS[item.status];
              return (
                <li className="settings-diag-item" key={item.id}>
                  <span className="settings-row-icon" aria-hidden="true">
                    <Icon size={16} />
                  </span>
                  <span className="settings-diag-item-main">
                    <span className="settings-diag-item-name">{en ? label.en : label.zh}</span>
                    <span className="settings-diag-item-detail" title={item.detail}>
                      {item.detail}
                    </span>
                  </span>
                  <span className="settings-diag-badge" data-status={item.status}>
                    {en ? statusLabel.en : statusLabel.zh}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
