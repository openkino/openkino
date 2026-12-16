import { useEffect, useState } from 'react';
import { Laptop, LoaderCircle } from 'lucide-react';
import { desktopHostSettingsCopy } from '../../../../packages/shared/i18n/desktop-host-settings-copy';
import type { DesktopPowerStatus } from '../../../../packages/shared/ipc/desktop-power';
import { SettingsRow } from '../canvas/SettingsRow';
import { useDesktopLanguage } from '../shared-ui/desktop-language';
import '../canvas/desktop-power.css';

export function DesktopPowerSettings() {
  const { desktopPower: copy } = desktopHostSettingsCopy(useDesktopLanguage()?.locale ?? 'en');
  const [status, setStatus] = useState<DesktopPowerStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const refresh = async () => {
    try {
      setStatus(await window.studio.desktopPower({ action: 'status' }));
      setError(undefined);
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    }
  };
  useEffect(() => {
    void refresh();
    const focused = () => {
      void refresh();
    };
    window.addEventListener('focus', focused);
    return () => window.removeEventListener('focus', focused);
  }, []);
  const toggle = async () => {
    setBusy(true);
    setError(undefined);
    try {
      setStatus(await window.studio.desktopPower({ action: status!.enabled ? 'disable' : 'enable' }));
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };
  const meta = busy ? copy.awaitingApproval : !status ? copy.reading : !status.supported ? copy.unsupported : undefined;
  return (
    <section className='settings-provider settings-compact desktop-power-settings' aria-label={copy.title}>
      <div className='settings-section-heading'>
        <h3>{copy.title}</h3>
      </div>
      <SettingsRow icon={Laptop} name={copy.keepRunning} meta={meta} hint={copy.hint}>
        <button
          type='button'
          className='desktop-power-switch'
          role='switch'
          aria-label={copy.keepRunning}
          aria-checked={status?.enabled === true}
          disabled={busy || !status?.supported}
          onClick={() => {
            void toggle();
          }}
        >
          {busy ? (
            <LoaderCircle size={18} className='spin' />
          ) : (
            <span className='desktop-power-switch-track' aria-hidden='true'>
              <span />
            </span>
          )}
        </button>
      </SettingsRow>
      {status?.systemSleepDisabled && (!status.enabled || status.previouslyEnabled) && (
        <p className='settings-row-note'>{copy.alreadyAwake}</p>
      )}
      {error && (
        <div className='desktop-power-error' role='alert'>
          <p>{error}</p>
          <button
            type='button'
            className='secondary'
            onClick={() => {
              void refresh();
            }}
          >
            {copy.refresh}
          </button>
        </div>
      )}
    </section>
  );
}
