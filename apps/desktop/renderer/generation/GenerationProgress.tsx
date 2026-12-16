import type { GenerationConfig, TaskStatus } from '../../../../packages/shared/ipc/types';
import { LOCAL_GENERATION_RECOVERY_STAGE } from '../../../../packages/shared/models/generation-submission';
import { MOCK_PROVIDER_ENABLED } from '../../../../packages/shared/models/mock-provider';
import { useEffect, useState } from 'react';
import { useDesktopLanguage, useDesktopMessage } from '../shared-ui/desktop-language';
import { generationStageLabel } from '../../../../packages/shared/models/generation-stage';
import './generation-progress.css';

export function GenerationProgress({
  progress,
  status,
  config,
  stage,
  createdAt,
}: {
  progress: number;
  status: TaskStatus;
  config: Pick<GenerationConfig, 'provider'>;
  stage?: string;
  createdAt?: string;
}) {
  const t = useDesktopMessage();
  const locale = useDesktopLanguage()?.locale ?? 'en';
  const [now, setNow] = useState(Date.now);
  const busy = status === 'running' || status === 'queued';
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [busy]);
  // Provider values are local lifecycle milestones, not measured model percentages.
  const measured = MOCK_PROVIDER_ENABLED && config.provider === 'mock';
  const value =
    status === 'succeeded'
      ? 100
      : Math.max(status === 'running' && !measured ? 5 : 0, Math.min(100, Number.isFinite(progress) ? progress : 0));
  const recoveringLocal = busy && stage === LOCAL_GENERATION_RECOVERY_STAGE;
  const label =
    busy && stage
      ? generationStageLabel(locale, stage)
      : t(
          status === 'succeeded'
            ? 'history.status.succeeded'
            : status === 'queued'
              ? 'history.progress.queued'
              : value >= 90
                ? 'history.progress.saving'
                : value <= 5 && !measured
                  ? 'history.progress.preparing'
                  : 'history.status.running',
        );
  const seconds = createdAt ? Math.max(0, Math.floor((now - Date.parse(createdAt)) / 1000)) : 0;
  const time = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  const timed = !measured && !recoveringLocal && Boolean(createdAt) && busy && Number.isFinite(seconds);
  const detail = measured
    ? t('history.progress.mock', { value })
    : timed
      ? t('history.progress.elapsed', { label, time })
      : label;
  return (
    <span className='generation-progress-group' title={measured ? detail : t('history.progress.hint')}>
      <span
        className='generation-progress'
        data-indeterminate={(!measured && busy) || undefined}
        role='progressbar'
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={measured || !busy ? value : undefined}
        aria-valuetext={detail}
      >
        <span style={{ width: `${value}%` }} />
      </span>
      {/* Stage and time are separate pieces so a narrow card wraps the time below instead of truncating. */}
      <small className='generation-progress-label'>
        {measured ? (
          detail
        ) : (
          <>
            <span>{label}</span>
            {timed && <span className='generation-progress-time'>{time}</span>}
          </>
        )}
      </small>
    </span>
  );
}
