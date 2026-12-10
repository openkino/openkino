import { RefreshCw, TrendingDown, TrendingUp } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  computeQuotaPace,
  formatResetCountdown,
  type AgentQuotaProvider,
  type AgentUsageSnapshot,
  type BuiltInAgentId,
} from "../../../../packages/shared/ipc/agent-usage";
import { useDesktopLanguage } from "../shared-ui/desktop-language";

export function useAgentUsage(enabled: boolean) {
  const [snapshot, setSnapshot] = useState<AgentUsageSnapshot>();
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async (forceRefresh = false) => {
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
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    void refresh(false);
  }, [enabled, refresh]);

  const byId = new Map<BuiltInAgentId, AgentQuotaProvider>();
  for (const p of snapshot?.providers ?? []) {
    byId.set(p.id, p);
  }

  return { snapshot, byId, loading, refresh };
}

export function AgentQuotaRows({ provider }: { provider?: AgentQuotaProvider }) {
  const locale = useDesktopLanguage()?.locale ?? "en";
  const zh = locale === "zh-CN";

  if (!provider || !provider.authenticated || provider.windows.length === 0) {
    return null;
  }

  return (
    <div className="agent-usage-inline" data-testid="agent-usage-panel" data-agent-usage-provider={provider.id}>
      {provider.windows.map(win => {
        const pace = computeQuotaPace(win);
        const countdown = formatResetCountdown(win.resetsAt, locale);
        return (
          <div className="agent-usage-row" key={win.id} data-quota-window={win.id}>
            <span className="agent-usage-window-label" title={win.label}>{win.label}</span>
            <span className="agent-usage-pct-cell">
              <strong className="agent-usage-pct">{win.remainingPct}%</strong>
              {pace.trend === "fast" && (
                <TrendingUp
                  size={11}
                  className="agent-usage-trend is-fast"
                  aria-label={zh ? "消耗快于均速" : "Faster than linear pace"}
                />
              )}
              {pace.trend === "slow" && (
                <TrendingDown
                  size={11}
                  className="agent-usage-trend is-slow"
                  aria-label={zh ? "消耗慢于均速" : "Slower than linear pace"}
                />
              )}
            </span>
            <div
              className={`agent-usage-track is-${provider.id}`}
              role="progressbar"
              aria-valuenow={win.remainingPct}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={`${provider.label} ${win.label}`}
            >
              <div className="agent-usage-fill" style={{ width: `${win.remainingPct}%` }} />
              {pace.expectedRemainingPct !== undefined && (
                <span
                  className="agent-usage-pace-tick"
                  style={{ left: `${pace.expectedRemainingPct}%` }}
                  title={
                    zh
                      ? `按时间均速预计剩余 ${Math.round(pace.expectedRemainingPct)}%`
                      : `Linear pace mark: ${Math.round(pace.expectedRemainingPct)}%`
                  }
                />
              )}
              {countdown && (
                <span className="agent-usage-countdown">
                  <RefreshCw size={9.5} aria-hidden="true" />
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
