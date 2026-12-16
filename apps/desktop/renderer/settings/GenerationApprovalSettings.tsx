import { Clapperboard, Sparkles } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { GenerationApprovals } from '../../../../packages/shared/models/generation-authorization';
import { desktopHostSettingsCopy } from '../../../../packages/shared/i18n/desktop-host-settings-copy';
import { SettingsRow } from '../canvas/SettingsRow';
import { useDesktopLanguage } from '../shared-ui/desktop-language';
import '../canvas/desktop-power.css';

/** The user's standing approvals: turned on here, by hand, they replace the per-run confirmation. */
export function GenerationApprovalSettings() {
  const { generationApproval: copy } = desktopHostSettingsCopy(useDesktopLanguage()?.locale ?? 'en');
  const [approvals, setApprovals] = useState<GenerationApprovals>();
  const [error, setError] = useState<string>();
  useEffect(() => {
    window.studio.getGenerationApprovals().then(setApprovals, e => setError(String(e)));
  }, []);
  const toggle = (kind: keyof GenerationApprovals) => {
    setError(undefined);
    window.studio.setGenerationApproval(kind, !approvals![kind]).then(setApprovals, e => setError(String(e)));
  };
  const row = (kind: keyof GenerationApprovals, icon: typeof Sparkles, name: string, hint: string) => (
    <SettingsRow icon={icon} name={name} meta={approvals === undefined ? copy.reading : undefined} hint={hint}>
      <button
        type='button'
        className='desktop-power-switch'
        role='switch'
        aria-label={name}
        data-testid={`generation-approval-${kind}`}
        aria-checked={approvals?.[kind] === true}
        disabled={approvals === undefined}
        onClick={() => toggle(kind)}
      >
        <span className='desktop-power-switch-track' aria-hidden='true'>
          <span />
        </span>
      </button>
    </SettingsRow>
  );
  return (
    <section className='settings-provider settings-compact desktop-power-settings' aria-label={copy.title}>
      <div className='settings-section-heading'>
        <h3>{copy.title}</h3>
      </div>
      {row('nonVideo', Sparkles, copy.nonVideo, copy.nonVideoHint)}
      {row('video', Clapperboard, copy.video, copy.videoHint)}
      {error && (
        <div className='desktop-power-error' role='alert'>
          <p>{error}</p>
        </div>
      )}
    </section>
  );
}
