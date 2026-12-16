import { execFile, spawn } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  parseAntigravityAccountLabel,
  parseAntigravityUsageJson,
  parseClaudeUsageReport,
  parseCodexCreditBalance,
  parseCodexRateLimits,
  type AgentQuotaProvider,
  type AgentUsageRequest,
  type AgentUsageSnapshot,
} from '../../../../packages/shared/ipc/agent-usage';
import { localCliEnvironment } from '../app/discover-executable';
import type { RuntimeResources } from '../app/runtime-resources';
import { antigravityEnvironment, antigravityHome, findAntigravityExecutable } from './antigravity-executable';
import { claudeLaunchEnvironment, resolveClaudeExecutable } from './claude-launch';
import { resolveCodexExecutable } from './codex-executable';

const execFileAsync = promisify(execFile);
const CACHE_TTL_MS = 60_000;

async function hasSavedAntigravityLogin(homeDir: string): Promise<boolean> {
  // agy stores file-based OAuth tokens under .gemini/antigravity-cli/antigravity-oauth-token.
  for (const dir of [path.join(homeDir, '.gemini'), path.join(homeDir, '.gemini', 'antigravity-cli')]) {
    try {
      const entries = await readdir(dir);
      if (entries.some(name => /oauth|cred|token|auth/i.test(name))) return true;
    } catch {
      // Directory may not exist yet.
    }
  }
  return false;
}

async function fetchAntigravityProvider(): Promise<AgentQuotaProvider> {
  const fetchedAt = new Date().toISOString();
  const base: AgentQuotaProvider = {
    id: 'antigravity',
    label: 'Antigravity',
    installed: false,
    authenticated: false,
    windows: [],
    fetchedAt,
  };
  const executable = await findAntigravityExecutable();
  if (!executable) return base;
  base.installed = true;

  const tryHome = async (overrideHome?: string) => {
    const env = await antigravityEnvironment(executable);
    if (overrideHome) {
      env.HOME = overrideHome;
      if (process.platform === 'win32') env.USERPROFILE = overrideHome;
    } else delete env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE;
    const cliOptions = {
      env,
      timeout: 20_000,
      maxBuffer: 2 * 1024 * 1024,
      windowsHide: true,
    };
    const { stdout } = await execFileAsync(executable, ['usage', '--json'], cliOptions);
    const windows = parseAntigravityUsageJson(stdout);
    if (windows.length === 0) return base;

    const status = await execFileAsync(executable, ['login', '--status'], { ...cliOptions, timeout: 5_000 }).catch(
      () => undefined,
    );
    const accountLabel = status && parseAntigravityAccountLabel(status.stdout);
    return { ...base, authenticated: true, accountLabel, windows, fetchedAt: new Date().toISOString() };
  };

  // Prefer OpenKino's own Antigravity profile only when it actually has saved login state;
  // otherwise read the user's default CLI login right away (avoids a slow unauthenticated probe).
  const openkinoHome = antigravityHome();
  const homes: Array<string | undefined> = (await hasSavedAntigravityLogin(openkinoHome))
    ? [openkinoHome, undefined]
    : [undefined];

  let lastError: string | undefined;
  for (const home of homes) {
    try {
      const provider = await tryHome(home);
      if (provider.authenticated) return provider;
    } catch (cause) {
      lastError = cause instanceof Error ? cause.message : String(cause);
    }
  }
  return lastError ? { ...base, error: lastError } : base;
}

async function fetchCodexProvider(resources: RuntimeResources): Promise<AgentQuotaProvider> {
  const fetchedAt = new Date().toISOString();
  const base: AgentQuotaProvider = {
    id: 'codex',
    label: 'Codex',
    installed: false,
    authenticated: false,
    windows: [],
    fetchedAt,
  };
  let executable: string;
  try {
    executable = await resolveCodexExecutable(resources);
  } catch {
    return base;
  }
  base.installed = true;

  const env = await localCliEnvironment(executable);
  return new Promise<AgentQuotaProvider>(resolve => {
    let settled = false;
    let accountResult: Record<string, unknown> | undefined;
    let rateLimitsResult: unknown;
    let rateLimitsError: string | undefined;
    let buf = '';

    const child = spawn(executable, ['app-server'], {
      env,
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
    });

    const finish = (provider: AgentQuotaProvider) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        child.kill();
      } catch {}
      resolve(provider);
    };

    const maybeComplete = () => {
      if (accountResult === undefined && rateLimitsResult === undefined && !rateLimitsError) return;
      if (accountResult !== undefined && (rateLimitsResult !== undefined || rateLimitsError)) {
        const account = accountResult.account as Record<string, unknown> | null | undefined;
        const windows = parseCodexRateLimits(rateLimitsResult);
        const creditBalance = parseCodexCreditBalance(rateLimitsResult);
        const authenticated = Boolean(account) || windows.length > 0 || creditBalance !== undefined;
        const email = typeof account?.email === 'string' && account.email.trim() ? account.email.trim() : undefined;
        const plan =
          typeof account?.planType === 'string' && account.planType.trim() ? account.planType.trim() : undefined;
        const accountLabel = [email, plan].filter(Boolean).join(' · ') || undefined;
        finish({
          ...base,
          authenticated,
          accountLabel,
          windows,
          creditBalance,
          fetchedAt: new Date().toISOString(),
        });
      }
    };

    const finishWithQuota = () => {
      const windows = parseCodexRateLimits(rateLimitsResult);
      const creditBalance = parseCodexCreditBalance(rateLimitsResult);
      finish({
        ...base,
        authenticated: windows.length > 0 || creditBalance !== undefined,
        windows,
        creditBalance,
        fetchedAt: new Date().toISOString(),
      });
    };
    const timer = setTimeout(finishWithQuota, 8_000);

    child.on('error', () => finish(base));
    child.on('exit', finishWithQuota);

    child.stdout.on('data', (chunk: Buffer) => {
      buf += chunk.toString('utf8');
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('{')) continue;
        try {
          const msg = JSON.parse(trimmed) as { id?: number; result?: unknown; error?: { message?: string } };
          if (msg.id === 1 && msg.result) {
            child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'initialized', params: {} }) + '\n');
            child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'account/read', params: {} }) + '\n');
            child.stdin.write(
              JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'account/rateLimits/read', params: {} }) + '\n',
            );
          } else if (msg.id === 2) {
            accountResult = (msg.result && typeof msg.result === 'object' ? msg.result : {}) as Record<string, unknown>;
            maybeComplete();
          } else if (msg.id === 3) {
            if (msg.error) rateLimitsError = msg.error.message || 'unauthorized';
            else rateLimitsResult = msg.result;
            maybeComplete();
          }
        } catch {
          // Ignore non-JSON log lines.
        }
      }
    });

    child.stdin.write(
      JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { clientInfo: { name: 'openkino', version: '0.1.0' } },
      }) + '\n',
    );
  });
}

async function fetchClaudeProvider(resources: RuntimeResources): Promise<AgentQuotaProvider> {
  const fetchedAt = new Date().toISOString();
  const base: AgentQuotaProvider = {
    id: 'claude',
    label: 'Claude Code',
    installed: false,
    authenticated: false,
    windows: [],
    fetchedAt,
  };
  let executable: string;
  try {
    executable = await resolveClaudeExecutable(resources);
  } catch {
    return base;
  }
  base.installed = true;

  const env = { ...(await localCliEnvironment(executable)), ...(await claudeLaunchEnvironment(executable)) };
  let loggedIn = false;
  let accountLabel: string | undefined;
  try {
    const { stdout } = await execFileAsync(executable, ['auth', 'status'], {
      env,
      timeout: 5_000,
      maxBuffer: 512 * 1024,
      windowsHide: true,
    });
    const status = JSON.parse(stdout.trim()) as { loggedIn?: boolean; email?: string; subscriptionType?: string };
    loggedIn = Boolean(status.loggedIn);
    accountLabel =
      [status.email, status.subscriptionType]
        .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
        .map(value => value.trim())
        .join(' · ') || undefined;
  } catch {
    return base;
  }
  if (!loggedIn) return base;

  // Keep this local CLI command independent of the user's project tools and hooks.
  try {
    const { stdout } = await execFileAsync(
      executable,
      [
        '-p',
        '/usage',
        '--output-format',
        'stream-json',
        '--verbose',
        '--no-session-persistence',
        '--strict-mcp-config',
        '--mcp-config',
        '{"mcpServers":{}}',
        '--settings',
        '{"disableAllHooks":true}',
        '--tools',
        '',
      ],
      {
        cwd: tmpdir(),
        env,
        timeout: 12_000,
        maxBuffer: 2 * 1024 * 1024,
        windowsHide: true,
      },
    );
    for (const line of stdout.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) continue;
      try {
        const event = JSON.parse(trimmed) as { usage_report?: unknown };
        if (event.usage_report) {
          const windows = parseClaudeUsageReport(event.usage_report);
          return { ...base, authenticated: true, accountLabel, windows, fetchedAt: new Date().toISOString() };
        }
      } catch {
        // Ignore non-JSON lines.
      }
    }
  } catch {
    // Still report authenticated even if the usage endpoint timed out transiently.
  }

  return { ...base, authenticated: true, accountLabel, windows: [], fetchedAt: new Date().toISOString() };
}

export class AgentUsageService {
  private cache?: { snapshot: AgentUsageSnapshot; expiresAt: number };

  private inflight?: Promise<AgentUsageSnapshot>;

  constructor(private readonly resources: RuntimeResources) {}

  async getSnapshot(input?: AgentUsageRequest): Promise<AgentUsageSnapshot> {
    const force = Boolean(input?.forceRefresh);
    if (!force && this.cache && Date.now() < this.cache.expiresAt) {
      return this.cache.snapshot;
    }
    if (!force && this.inflight) return this.inflight;

    const run = (async (): Promise<AgentUsageSnapshot> => {
      const results = await Promise.allSettled([
        fetchCodexProvider(this.resources),
        fetchClaudeProvider(this.resources),
        fetchAntigravityProvider(),
      ]);
      const now = new Date().toISOString();
      const providers: AgentQuotaProvider[] = results.map((res, idx) => {
        if (res.status === 'fulfilled') return res.value;
        const meta = [
          { id: 'codex' as const, label: 'Codex' },
          { id: 'claude' as const, label: 'Claude Code' },
          { id: 'antigravity' as const, label: 'Antigravity' },
        ][idx];
        return {
          ...meta,
          installed: false,
          authenticated: false,
          windows: [],
          error: res.reason instanceof Error ? res.reason.message : String(res.reason),
          fetchedAt: now,
        };
      });
      const snapshot: AgentUsageSnapshot = { providers, fetchedAt: now };
      this.cache = { snapshot, expiresAt: Date.now() + CACHE_TTL_MS };
      return snapshot;
    })();

    this.inflight = run;
    try {
      return await run;
    } finally {
      if (this.inflight === run) this.inflight = undefined;
    }
  }
}
