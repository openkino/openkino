import { RefreshCw, TrendingDown, TrendingUp } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import {
  computeQuotaPace,
  formatResetCountdown,
  type AgentQuotaProvider,
  type AgentUsageSnapshot,
} from "../../../../packages/shared/ipc/agent-usage";
import { AgentSourceIcon } from "../agent-chat/AgentModelMenu";
import { useDesktopLanguage } from "../shared-ui/desktop-language";

const PROVIDER_MARKS = {
  codex: "codex-local",
  claude: "claude-local",
  antigravity: "antigravity-local",
} as const;

export function AgentUsagePanel() {
  const locale = useDesktopLanguage()?.locale ?? "en";
  const zh = locale === "zh-CN";
  const [snapshot, setSnapshot] = useState<AgentUsageSnapshot>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();

  const load = useCallback(async (forceRefresh = false) => {
    const fn = window.studio.agentUsage;
    if (!fn) return;
    setLoading(true);
    setError(undefined);
    try {
      const next = await fn({ forceRefresh });
      setSnapshot(next);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  const activeProviders: AgentQuotaProvider[] = (snapshot?.providers ?? []).filter(
    provider => provider.authenticated && provider.windows.length > 0,
  );

  return (
    <section className="agent-usage-section" data-testid="agent-usage-panel" aria-label={zh ? "内置 Agent 配额" : "Built-in Agent Quota"}>
      <div className="agent-usage-header">
        <div className="agent-usage-heading">
          <h3>{zh ? "内置 Agent 配额" : "Built-in Agent Quota"}</h3>
          <p>
            {zh
              ? "已在本机登录授权的内置 Agent 实时剩余配额与重置倒计时。"
              : "Live remaining quota windows and reset countdowns for signed-in built-in Agents."}
          </p>
        </div>
        <button
          type="button"
          className="agent-usage-refresh"
          data-testid="agent-usage-refresh"
          disabled={loading}
          aria-label={zh ? "刷新用量" : "Refresh quota"}
          title={zh ? "刷新用量" : "Refresh quota"}
          onClick={() => void load(true)}
        >
          <RefreshCw size={13} className={loading ? "spin" : undefined} aria-hidden="true" />
          <span>{zh ? "刷新" : "Refresh"}</span>
        </button>
      </div>

      {error && (
        <p role="alert" className="settings-row-error">
          {error}
        </p>
      )}

      {!snapshot && loading ? (
        <div className="agent-usage-empty">
          {zh ? "正在读取本机已授权 Agent 配额…" : "Reading local signed-in Agent quotas…"}
        </div>
      ) : activeProviders.length === 0 ? (
        <div className="agent-usage-empty">
          {zh
            ? "登录 Codex、Claude Code 或 Antigravity 后，这里会显示各窗口剩余配额与重置倒计时。"
            : "Sign in to Codex, Claude Code, or Antigravity to view live remaining quota windows here."}
        </div>
      ) : (
        <div className="agent-usage-providers">
          {activeProviders.map(provider => (
            <div className="agent-usage-group" key={provider.id} data-agent-usage-provider={provider.id}>
              <div className="agent-usage-group-head">
                <span className="agent-usage-group-icon" aria-hidden="true">
                  <AgentSourceIcon source={PROVIDER_MARKS[provider.id]} />
                </span>
                <strong>{provider.label}</strong>
                {provider.accountLabel && <span className="agent-usage-plan">{provider.accountLabel}</span>}
              </div>

              <div className="agent-usage-cards">
                {provider.windows.map(win => {
                  const pace = computeQuotaPace(win);
                  const countdown = formatResetCountdown(win.resetsAt, locale);
                  return (
                    <div className="agent-usage-card" key={win.id} data-quota-window={win.id}>
                      <div className="agent-usage-meta">
                        <span className="agent-usage-window-label">{win.label}</span>
                        <div className="agent-usage-pct-row">
                          <strong className="agent-usage-pct">{win.remainingPct}%</strong>
                          <span className="agent-usage-pct-unit">{zh ? "剩余" : "left"}</span>
                          {pace.trend === "fast" && (
                            <TrendingUp
                              size={12}
                              className="agent-usage-trend is-fast"
                              aria-label={zh ? "消耗快于均速" : "Spending faster than linear pace"}
                            />
                          )}
                          {pace.trend === "slow" && (
                            <TrendingDown
                              size={12}
                              className="agent-usage-trend is-slow"
                              aria-label={zh ? "消耗慢于均速" : "Spending slower than linear pace"}
                            />
                          )}
                        </div>
                      </div>

                      <div className="agent-usage-track-wrap">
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
                              <RefreshCw size={10} aria-hidden="true" />
                              <span>{countdown}</span>
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
