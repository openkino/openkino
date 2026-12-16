import { RefreshCw, TrendingDown, TrendingUp } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  computeQuotaDisplay,
  formatResetCountdown,
  type AgentQuotaDisplayMode,
  type AgentQuotaProvider,
  type AgentUsageSnapshot,
  type BuiltInAgentId,
} from '../../../../packages/shared/ipc/agent-usage';
import { useDesktopLanguage } from '../shared-ui/desktop-language';

const QUOTA_MODE_STORAGE_KEY = 'openkino.agentQuotaDisplayMode';
const USAGE_SNAPSHOT_STORAGE_KEY = 'openkino.agentUsageSnapshot';
let memoryUsageSnapshot: AgentUsageSnapshot | undefined;

function readCachedUsageSnapshot(): AgentUsageSnapshot | undefined {
  if (memoryUsageSnapshot) return memoryUsageSnapshot;
  try {
    const raw = window.localStorage.getItem(USAGE_SNAPSHOT_STORAGE_KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as AgentUsageSnapshot;
    if (parsed && Array.isArray(parsed.providers)) {
      memoryUsageSnapshot = parsed;
      return parsed;
    }
  } catch {
    // Ignore invalid cached payload.
  }
  return undefined;
}

function writeCachedUsageSnapshot(next: AgentUsageSnapshot) {
  memoryUsageSnapshot = next;
  try {
    window.localStorage.setItem(USAGE_SNAPSHOT_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota failures.
  }
}

export function useAgentQuotaDisplayMode(): [AgentQuotaDisplayMode, (next: AgentQuotaDisplayMode) => void] {
  const [mode, setModeState] = useState<AgentQuotaDisplayMode>(() => {
    try {
      return window.localStorage.getItem(QUOTA_MODE_STORAGE_KEY) === 'used' ? 'used' : 'remaining';
    } catch {
      return 'remaining';
    }
  });

  const setMode = useCallback((next: AgentQuotaDisplayMode) => {
    setModeState(next);
    try {
      window.localStorage.setItem(QUOTA_MODE_STORAGE_KEY, next);
    } catch {
      // Ignore storage failures in restricted contexts.
    }
  }, []);

  return [mode, setMode];
}

export function useAgentUsage(enabled: boolean) {
  const [snapshot, setSnapshotState] = useState<AgentUsageSnapshot | undefined>(() =>
    enabled ? readCachedUsageSnapshot() : undefined,
  );
  const [loading, setLoading] = useState(false);

  const setSnapshot = useCallback((next: AgentUsageSnapshot) => {
    writeCachedUsageSnapshot(next);
    setSnapshotState(next);
  }, []);

  const refresh = useCallback(
    async (forceRefresh = false) => {
      const fn = window.studio.agentUsage;
      if (!enabled || !fn) return;
      setLoading(true);
      try {
        const next = await fn({ forceRefresh });
        setSnapshot(next);
      } catch {
        // Keep prior snapshot on transient CLI probe failure.
      } finally {
        setLoading(false);
      }
    },
    [enabled, setSnapshot],
  );

  useEffect(() => {
    if (!enabled) return;
    void refresh(false);
  }, [enabled, refresh]);

  const byId = new Map<BuiltInAgentId, AgentQuotaProvider>();
  for (const p of snapshot?.providers ?? []) {
    byId.set(p.id, p);
  }

  return { snapshot, setSnapshot, byId, loading, refresh };
}

export function AgentQuotaRows({
  provider,
  mode = 'remaining',
}: {
  provider?: AgentQuotaProvider;
  mode?: AgentQuotaDisplayMode;
}) {
  const locale = useDesktopLanguage()?.locale ?? 'en';
  const zh = locale === 'zh-CN';

  if (!provider || !provider.authenticated || provider.windows.length === 0) {
    return null;
  }

  const modeLabel = mode === 'used' ? (zh ? '已用' : 'Used') : zh ? '剩余' : 'Left';

  return (
    <div
      className='agent-usage-inline'
      data-testid='agent-usage-panel'
      data-agent-usage-provider={provider.id}
      data-quota-mode={mode}
    >
      <div className='agent-usage-row agent-usage-header-row' aria-hidden='true'>
        <span className='agent-usage-col-label'>{zh ? '配额周期' : 'Window'}</span>
        <span className='agent-usage-col-label is-right'>{modeLabel}</span>
        <span className='agent-usage-col-label'>
          {mode === 'used'
            ? zh
              ? '已使用额度 · 重置倒计时'
              : 'Used quota · Reset countdown'
            : zh
              ? '剩余可用额度 · 重置倒计时'
              : 'Remaining quota · Reset countdown'}
        </span>
      </div>
      {provider.windows.map(win => {
        const metrics = computeQuotaDisplay(win, mode);
        const countdown = formatResetCountdown(win.resetsAt, locale);
        const lowWarning = mode === 'used' ? metrics.pct >= 85 : metrics.pct <= 15;
        const pctLabel =
          mode === 'used'
            ? zh
              ? `已用 ${metrics.pct}%`
              : `${metrics.pct}% used`
            : zh
              ? `剩余 ${metrics.pct}%`
              : `${metrics.pct}% remaining`;
        return (
          <div className='agent-usage-row' key={win.id} data-quota-window={win.id}>
            <span className='agent-usage-window-label' title={win.label}>
              {win.label}
            </span>
            <span className='agent-usage-pct-cell' title={pctLabel}>
              <strong className='agent-usage-pct'>{metrics.pct}%</strong>
              {metrics.trend === 'fast' && (
                <TrendingUp
                  size={11}
                  className='agent-usage-trend is-fast'
                  aria-label={zh ? '消耗快于均速' : 'Faster than linear pace'}
                />
              )}
              {metrics.trend === 'slow' && (
                <TrendingDown
                  size={11}
                  className='agent-usage-trend is-slow'
                  aria-label={zh ? '消耗慢于均速' : 'Slower than linear pace'}
                />
              )}
            </span>
            <div
              className={`agent-usage-track is-${provider.id}${lowWarning ? ' is-low' : ''}`}
              role='progressbar'
              aria-valuenow={metrics.pct}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={`${provider.label} ${win.label} ${pctLabel}`}
            >
              <div
                className='agent-usage-fill'
                data-empty={metrics.pct === 0 ? 'true' : undefined}
                style={{ width: `${metrics.pct}%` }}
              />
              {metrics.expectedPct !== undefined && (
                <span
                  className='agent-usage-pace-tick'
                  style={{ left: `${metrics.expectedPct}%` }}
                  title={
                    mode === 'used'
                      ? zh
                        ? `按时间均速预计已用 ${Math.round(metrics.expectedPct)}%`
                        : `Linear pace mark: ${Math.round(metrics.expectedPct)}% used`
                      : zh
                        ? `按时间均速预计剩余 ${Math.round(metrics.expectedPct)}%`
                        : `Linear pace mark: ${Math.round(metrics.expectedPct)}% remaining`
                  }
                />
              )}
              {countdown && (
                <span className='agent-usage-countdown'>
                  <RefreshCw size={9.5} aria-hidden='true' />
                  <span>{countdown}</span>
                </span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
