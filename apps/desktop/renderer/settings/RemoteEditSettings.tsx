import { Smartphone } from "lucide-react";
import { useEffect, useState } from "react";
import { desktopHostSettingsCopy } from "../../../../packages/shared/i18n/desktop-host-settings-copy";
import { SettingsRow } from "../canvas/SettingsRow";
import { useDesktopLanguage } from "../shared-ui/desktop-language";
import "../canvas/desktop-power.css";

export function RemoteEditSettings({ projectId, projectName }: { projectId: string; projectName: string }) {
  const { remoteEdit: copy } = desktopHostSettingsCopy(useDesktopLanguage()?.locale ?? "en");
  const [allowed, setAllowed] = useState<boolean>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    setAllowed(undefined);
    window.studio.getRemoteEditAllowed(projectId).then(setAllowed, e => setError(String(e)));
  }, [projectId]);
  const toggle = () => {
    const next = !allowed;
    setError(undefined);
    window.studio.setRemoteEditAllowed(projectId, next).then(
      () => setAllowed(next),
      e => setError(String(e)),
    );
  };
  const meta = allowed === undefined ? copy.reading : undefined;
  return (
    <section className="settings-provider settings-compact desktop-power-settings" aria-label={copy.title}>
      <div className="settings-section-heading">
        <h3>{copy.title}</h3>
      </div>
      <SettingsRow icon={Smartphone} name={copy.allowEdit} meta={meta} hint={copy.hint(projectName)}>
        <button
          type="button"
          className="desktop-power-switch"
          role="switch"
          aria-label={copy.switchLabel}
          aria-checked={allowed === true}
          disabled={allowed === undefined}
          onClick={toggle}
        >
          <span className="desktop-power-switch-track" aria-hidden="true">
            <span />
          </span>
        </button>
      </SettingsRow>
      {error && (
        <div className="desktop-power-error" role="alert">
          <p>{error}</p>
        </div>
      )}
    </section>
  );
}
