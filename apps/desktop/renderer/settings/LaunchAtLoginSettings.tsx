import { useEffect, useState } from "react";
import { LoaderCircle, Power } from "lucide-react";
import type { LoginItemStatus } from "../../../../packages/shared/ipc/desktop-diagnostics";
import { SettingsRow } from "../canvas/SettingsRow";
import { useDesktopLanguage } from "../shared-ui/desktop-language";
import "../canvas/desktop-power.css";

export function LaunchAtLoginSettings() {
  const locale = useDesktopLanguage()?.locale ?? "en";
  const en = locale === "en";
  const [status, setStatus] = useState<LoginItemStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  useEffect(() => {
    let active = true;
    void window.studio.getLoginItem().then(
      next => {
        if (active) {
          setStatus(next);
          setError(undefined);
        }
      },
      cause => {
        if (active) setError(cause instanceof Error ? cause.message : String(cause));
      },
    );
    return () => {
      active = false;
    };
  }, []);

  const toggle = async () => {
    if (!status?.supported || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      setStatus(await window.studio.setLoginItem(!status.openAtLogin));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  };

  const title = en ? "Launch at login" : "开机自启动";
  const hint = en ? "Automatically start OpenKino when you sign in to your computer." : "登录系统后自动启动 OpenKino。";
  const meta = busy
    ? undefined
    : !status
      ? en
        ? "Reading…"
        : "读取中…"
      : !status.supported
        ? en
          ? "Unavailable"
          : "当前环境不支持"
        : undefined;

  return (
    <section className="settings-provider settings-compact desktop-power-settings" aria-label={title}>
      <div className="settings-section-heading">
        <h3>{title}</h3>
      </div>
      <SettingsRow icon={Power} name={title} meta={meta} hint={hint}>
        <button
          type="button"
          className="desktop-power-switch"
          role="switch"
          aria-label={title}
          aria-checked={status?.openAtLogin === true}
          disabled={busy || !status?.supported}
          onClick={() => {
            void toggle();
          }}
        >
          {busy ? (
            <LoaderCircle size={18} className="spin" aria-hidden="true" />
          ) : (
            <span className="desktop-power-switch-track" aria-hidden="true">
              <span />
            </span>
          )}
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
