export type BuiltInAgentId = 'codex' | 'claude' | 'antigravity';

export interface AgentQuotaWindow {
  id: string;
  label: string;
  /** Remaining quota percentage (0-100). */
  remainingPct: number;
  /** Total rolling window length in milliseconds (used for pace tick calculation). */
  windowMs?: number;
  /** ISO 8601 reset timestamp, if provided by the agent CLI. */
  resetsAt?: string;
}

export interface AgentQuotaProvider {
  id: BuiltInAgentId;
  label: string;
  installed: boolean;
  authenticated: boolean;
  accountLabel?: string;
  windows: AgentQuotaWindow[];
  creditBalance?: number | 'unlimited';
  error?: string;
  fetchedAt: string;
}

export interface AgentUsageSnapshot {
  providers: AgentQuotaProvider[];
  fetchedAt: string;
}

export interface AgentUsageRequest {
  forceRefresh?: boolean;
}

export type AgentQuotaDisplayMode = 'remaining' | 'used';

export interface AgentSignInRequest {
  id: BuiltInAgentId;
  switchAccount?: boolean;
}

const FIVE_HOURS_MS = 5 * 60 * 60 * 1000;
const ONE_WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function clampPct(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function normalizeIso(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    const ms = value > 1e12 ? value : value * 1000;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
  }
  if (typeof value === 'string' && value.trim()) {
    const d = new Date(value.trim());
    return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
  }
  return undefined;
}

/**
 * Computes the expected remaining percentage along a linear pace line (0..100),
 * plus whether the user is spending faster ("fast") or slower ("slow") than linear pace.
 */
export function computeQuotaPace(
  win: Pick<AgentQuotaWindow, 'remainingPct' | 'windowMs' | 'resetsAt'>,
  nowMs = Date.now(),
): { expectedRemainingPct?: number; trend?: 'fast' | 'slow' | 'steady' } {
  if (!win.windowMs || !win.resetsAt) return {};
  const resetMs = Date.parse(win.resetsAt);
  if (!Number.isFinite(resetMs)) return {};
  const msLeft = resetMs - nowMs;
  if (msLeft <= 0 || msLeft > win.windowMs * 1.05) return {};
  const expectedRemainingPct = Math.max(0, Math.min(100, (msLeft / win.windowMs) * 100));
  const diff = win.remainingPct - expectedRemainingPct;
  const trend = diff < -6 ? 'fast' : diff > 6 ? 'slow' : 'steady';
  return { expectedRemainingPct, trend };
}

/** Projects a quota window into either "remaining" or "used" display metrics (bar %, pace tick %, and pace trend). */
export function computeQuotaDisplay(
  win: Pick<AgentQuotaWindow, 'remainingPct' | 'windowMs' | 'resetsAt'>,
  mode: AgentQuotaDisplayMode,
  nowMs = Date.now(),
): { pct: number; expectedPct?: number; trend?: 'fast' | 'slow' | 'steady' } {
  const remainingPct = clampPct(win.remainingPct);
  const pace = computeQuotaPace({ ...win, remainingPct }, nowMs);
  if (mode === 'used') {
    return {
      pct: 100 - remainingPct,
      expectedPct:
        pace.expectedRemainingPct !== undefined
          ? Math.max(0, Math.min(100, 100 - pace.expectedRemainingPct))
          : undefined,
      trend: pace.trend,
    };
  }
  return {
    pct: remainingPct,
    expectedPct: pace.expectedRemainingPct,
    trend: pace.trend,
  };
}

export function formatResetCountdown(
  resetsAt: string | undefined,
  locale: string,
  nowMs = Date.now(),
): string | undefined {
  if (!resetsAt) return undefined;
  const resetMs = Date.parse(resetsAt);
  if (!Number.isFinite(resetMs)) return undefined;
  const diffMs = resetMs - nowMs;
  if (diffMs <= 60_000) return locale === 'zh-CN' ? '即将重置' : 'Resets soon';
  const totalMins = Math.floor(diffMs / 60_000);
  const days = Math.floor(totalMins / (24 * 60));
  const hours = Math.floor((totalMins % (24 * 60)) / 60);
  const mins = totalMins % 60;
  const zh = locale === 'zh-CN';
  if (days > 0) {
    return zh ? (hours > 0 ? `${days} 天 ${hours} 小时` : `${days} 天`) : hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  }
  if (hours > 0) {
    return zh
      ? mins > 0
        ? `${hours} 小时 ${mins} 分钟`
        : `${hours} 小时`
      : mins > 0
        ? `${hours}h ${mins}m`
        : `${hours}h`;
  }
  return zh ? `${mins} 分钟` : `${mins}m`;
}

/** Parses `agy usage --json` stdout into normalized quota windows. */
export function parseAntigravityUsageJson(raw: string): AgentQuotaWindow[] {
  const start = raw.indexOf('{');
  if (start < 0) return [];
  const parsed = JSON.parse(raw.slice(start)) as {
    command?: {
      data?: {
        groups?: Array<{
          name?: string;
          buckets?: Array<{
            id?: string;
            name?: string;
            window?: string;
            remaining_fraction?: number;
            reset_time?: string;
          }>;
        }>;
      };
    };
  };
  const groups = parsed.command?.data?.groups;
  if (!Array.isArray(groups)) return [];

  const windows: AgentQuotaWindow[] = [];
  for (const group of groups) {
    const rawGroup = String(group.name ?? '').trim();
    const shortGroup = rawGroup
      .replace(/\s*Models$/i, '')
      .replace(/^Claude and GPT$/i, 'Claude & GPT')
      .trim();
    for (const bucket of group.buckets ?? []) {
      if (typeof bucket.remaining_fraction !== 'number') continue;
      const winType = String(bucket.window ?? '').toLowerCase();
      const is5h = winType === '5h' || /five hour/i.test(String(bucket.name ?? ''));
      const isWeekly = winType === 'weekly' || /weekly/i.test(String(bucket.name ?? ''));
      const suffix = is5h ? '5-hour' : isWeekly ? 'Weekly' : (bucket.name ?? 'Limit');
      const label = shortGroup ? `${shortGroup} · ${suffix}` : suffix;
      windows.push({
        id: bucket.id || `${shortGroup}-${winType || windows.length}`,
        label,
        remainingPct: clampPct(bucket.remaining_fraction * 100),
        windowMs: is5h ? FIVE_HOURS_MS : isWeekly ? ONE_WEEK_MS : undefined,
        resetsAt: normalizeIso(bucket.reset_time),
      });
    }
  }
  // Present 5-hour before weekly within each group for quick glanceability.
  const order = (w: AgentQuotaWindow) => (w.windowMs === FIVE_HOURS_MS ? 0 : 1);
  return windows.sort((a, b) => {
    const ga = a.label.split('·')[0]?.trim() ?? '';
    const gb = b.label.split('·')[0]?.trim() ?? '';
    if (ga === gb) return order(a) - order(b);
    return 0;
  });
}

/** Parses Codex `account/rateLimits/read` JSON-RPC result into normalized quota windows. */
export function parseCodexRateLimits(result: unknown): AgentQuotaWindow[] {
  if (!result || typeof result !== 'object') return [];
  const root = result as Record<string, unknown>;
  const limits = (root.rateLimits && typeof root.rateLimits === 'object' ? root.rateLimits : root) as Record<
    string,
    unknown
  >;
  const windows: AgentQuotaWindow[] = [];

  const addBucket = (key: string, bucket: unknown, fallbackLabel: string, fallbackWindowMs: number) => {
    if (!bucket || typeof bucket !== 'object') return;
    const b = bucket as Record<string, unknown>;
    const used =
      typeof b.usedPercent === 'number'
        ? b.usedPercent
        : typeof b.used_percent === 'number'
          ? b.used_percent
          : undefined;
    if (used === undefined) return;
    const mins =
      typeof b.windowDurationMins === 'number'
        ? b.windowDurationMins
        : typeof b.window_minutes === 'number'
          ? b.window_minutes
          : undefined;
    const windowMs = mins && mins > 0 ? mins * 60_000 : fallbackWindowMs;
    const label = mins && mins >= 6 * 24 * 60 ? 'Weekly' : mins && mins <= 12 * 60 ? 'Session' : fallbackLabel;
    windows.push({
      id: `codex-${key}`,
      label,
      remainingPct: clampPct(100 - used),
      windowMs,
      resetsAt: normalizeIso(b.resetsAt ?? b.resets_at),
    });
  };

  addBucket('primary', limits.primary, 'Session', FIVE_HOURS_MS);
  addBucket('secondary', limits.secondary, 'Weekly', ONE_WEEK_MS);
  return windows;
}

export function parseAntigravityAccountLabel(stdout: string): string | undefined {
  return stdout.match(/^Signed in as ([^\s@]+@[^\s@]+) \(Google OAuth\)\.?\s*$/m)?.[1];
}

export function parseCodexCreditBalance(result: unknown): AgentQuotaProvider['creditBalance'] {
  const response = result as
    { rateLimits?: { credits?: { unlimited?: boolean; hasCredits?: boolean; balance?: unknown } } } | undefined;
  const credits = response?.rateLimits?.credits;
  if (credits?.unlimited === true) return 'unlimited';
  if (credits?.hasCredits !== true) return undefined;
  const raw = credits.balance;
  const balance = typeof raw === 'string' && raw.trim() ? Number(raw) : raw;
  return typeof balance === 'number' && Number.isFinite(balance) && balance >= 0 ? balance : undefined;
}

/** Parses Claude Code structured `usage_report.rate_limits.limits[]` into normalized quota windows. */
export function parseClaudeUsageReport(report: unknown): AgentQuotaWindow[] {
  if (!report || typeof report !== 'object') return [];
  const r = report as {
    rate_limits?: {
      limits?: Array<{
        kind?: string;
        group?: string;
        percent?: number;
        resets_at?: string | null;
        scope?: {
          model?: { display_name?: string } | null;
          surface?: { display_name?: string } | null;
        };
      }> | null;
    } | null;
  };
  const rows = r.rate_limits?.limits;
  if (!Array.isArray(rows)) return [];
  const windows: AgentQuotaWindow[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (typeof row.percent !== 'number') continue;
    const kind = String(row.kind ?? '').toLowerCase();
    const group = String(row.group ?? '').toLowerCase();
    const isSession = kind === 'session' || group === 'session';
    const scopeName = row.scope?.model?.display_name || row.scope?.surface?.display_name;
    const baseLabel = isSession ? 'Session' : 'Weekly';
    const label = scopeName ? `${baseLabel} · ${scopeName}` : baseLabel;
    windows.push({
      id: `claude-${kind || i}-${scopeName ?? 'all'}`,
      label,
      remainingPct: clampPct(100 - row.percent),
      windowMs: isSession ? FIVE_HOURS_MS : ONE_WEEK_MS,
      resetsAt: normalizeIso(row.resets_at),
    });
  }
  return windows;
}
