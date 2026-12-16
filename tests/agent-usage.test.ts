import { describe, expect, it } from 'vitest';
import {
  computeQuotaDisplay,
  computeQuotaPace,
  formatResetCountdown,
  parseAntigravityAccountLabel,
  parseAntigravityUsageJson,
  parseClaudeUsageReport,
  parseCodexCreditBalance,
  parseCodexRateLimits,
} from '../packages/shared/ipc/agent-usage';

describe('built-in agent quota parsers & pace math', () => {
  it('parses agy usage --json output with 5h and weekly windows', () => {
    const raw = JSON.stringify({
      status: 'SUCCESS',
      command: {
        name: 'usage',
        data: {
          groups: [
            {
              name: 'Gemini Models',
              buckets: [
                {
                  id: 'gemini-weekly',
                  name: 'Weekly Limit Remaining',
                  window: 'weekly',
                  remaining_fraction: 0.132,
                  reset_time: '2026-12-16T08:54:47Z',
                },
                {
                  id: 'gemini-5h',
                  name: 'Five Hour Limit Remaining',
                  window: '5h',
                  remaining_fraction: 0.941,
                  reset_time: '2026-12-11T05:00:00Z',
                },
              ],
            },
            {
              name: 'Claude and GPT models',
              buckets: [
                {
                  id: '3p-weekly',
                  name: 'Weekly Limit Remaining',
                  window: 'weekly',
                  remaining_fraction: 0.5,
                  reset_time: '2026-12-17T07:53:54Z',
                },
              ],
            },
          ],
        },
      },
    });
    const windows = parseAntigravityUsageJson(raw);
    expect(windows).toHaveLength(3);
    expect(windows[0].label).toBe('Gemini · 5-hour');
    expect(windows[0].remainingPct).toBe(94);
    expect(windows[1].label).toBe('Gemini · Weekly');
    expect(windows[1].remainingPct).toBe(13);
    expect(windows[2].label).toBe('Claude & GPT · Weekly');
    expect(windows[2].remainingPct).toBe(50);
  });

  it('reads the Google account from Antigravity login status', () => {
    expect(parseAntigravityAccountLabel('Signed in as creator@example.com (Google OAuth).\n')).toBe(
      'creator@example.com',
    );
    expect(parseAntigravityAccountLabel('Not signed in.\n')).toBeUndefined();
  });

  it('parses Codex account/rateLimits/read into remaining percentages', () => {
    const windows = parseCodexRateLimits({
      rateLimits: {
        primary: { usedPercent: 18, windowDurationMins: 300, resetsAt: 1796950000 },
        secondary: { usedPercent: 99, windowDurationMins: 10080, resetsAt: 1797400000 },
      },
    });
    expect(windows).toHaveLength(2);
    expect(windows[0]).toMatchObject({ label: 'Session', remainingPct: 82 });
    expect(windows[1]).toMatchObject({ label: 'Weekly', remainingPct: 1 });
    expect(windows[1].resetsAt).toBe(new Date(1797400000 * 1000).toISOString());
  });

  it('reads the Codex credit balance independently of its quota windows', () => {
    const fromCredits = (credits: unknown) => parseCodexCreditBalance({ rateLimits: { credits } });
    expect(fromCredits({ hasCredits: true, balance: '1200.0107590000', unlimited: false })).toBe(1200.010759);
    expect(fromCredits({ hasCredits: true, balance: 0 })).toBe(0);
    expect(fromCredits({ hasCredits: false, balance: null, unlimited: true })).toBe('unlimited');
    expect(fromCredits(null)).toBeUndefined();
  });

  it('parses Claude SDK usage_report limits into remaining percentages', () => {
    const windows = parseClaudeUsageReport({
      rate_limits: {
        limits: [
          { kind: 'session', group: 'session', percent: 0, resets_at: '2026-12-11T04:00:00Z' },
          { kind: 'weekly_all', group: 'weekly', percent: 85, resets_at: '2026-12-13T10:00:00Z' },
          {
            kind: 'weekly_scoped',
            group: 'weekly',
            percent: 40,
            resets_at: '2026-12-13T10:00:00Z',
            scope: { model: { display_name: 'Sonnet' } },
          },
        ],
      },
    });
    expect(windows).toHaveLength(3);
    expect(windows[0]).toMatchObject({ label: 'Session', remainingPct: 100 });
    expect(windows[1]).toMatchObject({ label: 'Weekly', remainingPct: 15 });
    expect(windows[2]).toMatchObject({ label: 'Weekly · Sonnet', remainingPct: 60 });
  });

  it('computes linear pace tick and localized countdown cleanly', () => {
    const now = Date.parse('2026-12-11T00:00:00Z');
    const reset = new Date(now + 2.5 * 3600_000).toISOString();
    const pace = computeQuotaPace({ remainingPct: 20, windowMs: 5 * 3600_000, resetsAt: reset }, now);
    expect(Math.round(pace.expectedRemainingPct!)).toBe(50);
    expect(pace.trend).toBe('fast');
    expect(formatResetCountdown(reset, 'zh-CN', now)).toBe('2 小时 30 分钟');
    expect(formatResetCountdown(reset, 'en', now)).toBe('2h 30m');
  });

  it('projects remaining vs used quota modes with mirrored pace tick and consistent trend', () => {
    const now = Date.parse('2026-12-11T00:00:00Z');
    // 60% of the 5-hour window remains (40% elapsed), but only 20% quota remains (80% used -> spending fast).
    const reset = new Date(now + 3 * 3600_000).toISOString();
    const win = { remainingPct: 20, windowMs: 5 * 3600_000, resetsAt: reset };

    const remaining = computeQuotaDisplay(win, 'remaining', now);
    expect(remaining.pct).toBe(20);
    expect(Math.round(remaining.expectedPct!)).toBe(60);
    expect(remaining.trend).toBe('fast');

    const used = computeQuotaDisplay(win, 'used', now);
    expect(used.pct).toBe(80);
    expect(Math.round(used.expectedPct!)).toBe(40);
    expect(used.trend).toBe('fast');

    expect(computeQuotaDisplay({ remainingPct: 100 }, 'used', now).pct).toBe(0);
    expect(computeQuotaDisplay({ remainingPct: 0 }, 'used', now).pct).toBe(100);
  });
});
