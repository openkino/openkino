import { ArrowLeftRight, Download, Globe, LogIn, RefreshCw } from 'lucide-react';
import { Fragment, useEffect, useState } from 'react';
import { useDesktopCopy, useDesktopLanguage } from '../shared-ui/desktop-language';
import { SettingsHint } from '../canvas/SettingsHint';
import { DownloadControl, SettingsRow } from '../canvas/SettingsRow';
import { AgentSourceIcon } from '../agent-chat/AgentModelMenu';
import type {
  AgentQuotaDisplayMode,
  AgentQuotaProvider,
  BuiltInAgentId,
} from '../../../../packages/shared/ipc/agent-usage';
import type { RuntimeResourceCommand, RuntimeResourceStatus } from '../../../../packages/shared/ipc/runtime-resources';
import { AgentQuotaRows, useAgentQuotaDisplayMode, useAgentUsage } from './AgentUsagePanel';

const agentRuntimes = new Set(['claude', 'codex', 'antigravity']);
const hiddenLegacyModels = new Set(['upscale', 'denoise']);
const runtimeIcons = { ytdlp: Globe };
/** The built-in Agents carry the marks the Agent picker shows for them. */
const agentMarks = { claude: 'claude-local', codex: 'codex-local', antigravity: 'antigravity-local' } as const;
const RUNTIME_RESOURCES_STORAGE_KEY = 'openkino.runtimeResourcesSnapshot';
let memoryResources: RuntimeResourceStatus[] | undefined;

function formatCreditBalance(balance: AgentQuotaProvider['creditBalance'], locale: 'en' | 'zh-CN'): string | undefined {
  if (balance === undefined) return undefined;
  const zh = locale === 'zh-CN';
  if (balance === 'unlimited') return zh ? '积分不限量' : 'Unlimited credits';
  const amount = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(balance);
  return zh ? `剩余 ${amount} 积分` : `${amount} credits remaining`;
}

function readCachedResources(): RuntimeResourceStatus[] {
  if (memoryResources) return memoryResources;
  try {
    const raw = window.localStorage.getItem(RUNTIME_RESOURCES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      memoryResources = parsed as RuntimeResourceStatus[];
      return memoryResources;
    }
  } catch {
    // Ignore invalid cached payload.
  }
  return [];
}

function writeCachedResources(next: RuntimeResourceStatus[]) {
  memoryResources = next;
  try {
    window.localStorage.setItem(RUNTIME_RESOURCES_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota failures.
  }
}

/** `agents` lists the built-in Agent runtimes (Settings › Agent); without it, the other optional components (Local resources). */
export function RuntimeResourceSettings({ agents = false }: { agents?: boolean }) {
  const copy = useDesktopCopy().localResourceSettings;
  const locale = useDesktopLanguage()?.locale ?? 'en';
  const zh = locale === 'zh-CN';
  const [resources, setResources] = useState<RuntimeResourceStatus[]>(readCachedResources);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [signingInId, setSigningInId] = useState<BuiltInAgentId>();
  const [signInErrors, setSignInErrors] = useState<Partial<Record<BuiltInAgentId, string>>>({});
  const [quotaMode, setQuotaMode] = useAgentQuotaDisplayMode();
  const usage = useAgentUsage(agents);

  useEffect(() => {
    let active = true,
      timer: ReturnType<typeof setTimeout>;

    async function read() {
      let delay = 1200;
      try {
        const result = await window.studio.runtimeResource({ action: 'status' });
        if (active) {
          writeCachedResources(result);
          setResources(result);
          setError(undefined);
          if (result.some(item => item.state === 'downloading' || item.state === 'verifying')) {
            delay = 250;
          }
        }
      } catch (error) {
        if (active) setError(error instanceof Error ? error.message : String(error));
      }
      if (active)
        timer = setTimeout(() => {
          void read();
        }, delay);
    }

    void read();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, []);

  async function command(input: RuntimeResourceCommand) {
    setBusy(true);
    setError(undefined);
    try {
      const next = await window.studio.runtimeResource(input);
      writeCachedResources(next);
      setResources(next);
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }

  async function switchAccount(id: BuiltInAgentId, isAuthenticated: boolean) {
    const fn = window.studio.agentSignIn;
    if (!fn || signingInId) return;
    setSigningInId(id);
    setSignInErrors(current => ({ ...current, [id]: undefined }));
    try {
      const next = await fn({ id, switchAccount: isAuthenticated });
      usage.setSnapshot(next);
    } catch (cause) {
      const message = (cause instanceof Error ? cause.message : String(cause)).replace(
        /^Error invoking remote method '[^']+':\s*(Error:\s*)?/,
        '',
      );
      setSignInErrors(current => ({ ...current, [id]: message }));
    } finally {
      setSigningInId(undefined);
    }
  }

  const title = agents ? copy.agentRuntimeTitle : copy.runtimeTitle;
  const visibleResources = resources.filter(
    resource => !hiddenLegacyModels.has(resource.id) && agentRuntimes.has(resource.id) === agents,
  );
  const signedInStandaloneProviders =
    agents && visibleResources.length === 0
      ? Array.from(usage.byId.values()).filter(
          p => p.authenticated && (p.windows.length > 0 || p.creditBalance !== undefined),
        )
      : [];
  const hasAnyQuota = agents && Array.from(usage.byId.values()).some(p => p.authenticated && p.windows.length > 0);
  const canSignIn = Boolean(window.studio.agentSignIn);

  // On platforms without bundled built-in Agent downloads (e.g. Windows), hide the empty section unless a global CLI is signed in.
  if (agents && resources.length > 0 && visibleResources.length === 0 && signedInStandaloneProviders.length === 0) {
    return null;
  }

  const renderAccountButton = (id: BuiltInAgentId, label: string, authenticated: boolean) => {
    if (!canSignIn) return null;
    const waiting = signingInId === id;
    const text = waiting
      ? zh
        ? '等待登录…'
        : 'Waiting…'
      : authenticated
        ? zh
          ? '切换账号'
          : 'Switch account'
        : zh
          ? '登录账号'
          : 'Sign in';
    return (
      <button
        type='button'
        className='agent-account-btn'
        data-testid={`agent-switch-account-${id}`}
        disabled={Boolean(signingInId)}
        aria-label={`${label} · ${text}`}
        title={text}
        onClick={() => void switchAccount(id, authenticated)}
      >
        {waiting ? (
          <RefreshCw size={11.5} className='spin' aria-hidden='true' />
        ) : authenticated ? (
          <ArrowLeftRight size={11.5} aria-hidden='true' />
        ) : (
          <LogIn size={11.5} aria-hidden='true' />
        )}
        <span>{text}</span>
      </button>
    );
  };

  const renderWaitingNotice = (id: BuiltInAgentId, label: string) => {
    if (signingInId !== id) return null;
    const text = zh
      ? `请在打开的浏览器页面里完成 ${label} 登录，完成后配额会自动刷新。`
      : `Finish signing in to ${label} in your browser. Quota will refresh automatically.`;
    return (
      <p role='status' className='agent-account-status'>
        {text}
      </p>
    );
  };

  const modeOptions: Array<{ value: AgentQuotaDisplayMode; label: string }> = [
    { value: 'remaining', label: zh ? '剩余额度' : 'Remaining' },
    { value: 'used', label: zh ? '已用额度' : 'Used' },
  ];

  return (
    <section className={`settings-provider settings-compact${agents ? ' agent-runtimes' : ''}`} aria-label={title}>
      <div className='settings-section-heading settings-section-heading--split'>
        <div className='settings-section-heading-left'>
          <h3>{title}</h3>
          <SettingsHint label={copy.runtimeHintLabel}>{agents ? copy.agentRuntimeHint : copy.runtimeHint}</SettingsHint>
        </div>
        {agents && (hasAnyQuota || usage.loading) && (
          <div className='agent-usage-toolbar'>
            {hasAnyQuota && (
              <div
                className='agent-usage-mode-switch'
                role='radiogroup'
                aria-label={zh ? '配额显示方式' : 'Quota display mode'}
                data-testid='agent-usage-mode-switch'
              >
                {modeOptions.map(option => (
                  <button
                    key={option.value}
                    type='button'
                    role='radio'
                    aria-checked={quotaMode === option.value}
                    className={`agent-usage-mode-option${quotaMode === option.value ? ' is-active' : ''}`}
                    data-quota-mode-option={option.value}
                    onClick={() => setQuotaMode(option.value)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            )}
            <button
              type='button'
              className='agent-usage-refresh'
              data-testid='agent-usage-refresh'
              disabled={usage.loading}
              aria-label={zh ? '刷新配额' : 'Refresh quota'}
              title={zh ? '刷新配额' : 'Refresh quota'}
              onClick={() => void usage.refresh(true)}
            >
              <RefreshCw size={12} className={usage.loading ? 'spin' : undefined} aria-hidden='true' />
              <span>{zh ? '刷新配额' : 'Refresh quota'}</span>
            </button>
          </div>
        )}
      </div>
      {visibleResources.map(resource => {
        const label = copy.runtimeLabel(resource.id, resource.label);
        const isAgent = agents && agentRuntimes.has(resource.id);
        const agentId = isAgent ? (resource.id as BuiltInAgentId) : undefined;
        const providerQuota = agentId ? usage.byId.get(agentId) : undefined;
        const hasQuota = Boolean(providerQuota?.authenticated && providerQuota.windows.length > 0);
        const canSwitchAccount = Boolean(agentId && (resource.state === 'ready' || providerQuota?.installed));
        const accountHint = [providerQuota?.accountLabel, formatCreditBalance(providerQuota?.creditBalance, locale)]
          .filter(Boolean)
          .join(' · ');
        const hint = isAgent
          ? accountHint
          : copy.runtimeSizes(
              `${(resource.totalBytes / 1e6).toFixed(1)} MB`,
              `${(resource.installedBytes / 1e6).toFixed(1)} MB`,
              resource.license,
            );
        const signInError = agentId ? signInErrors[agentId] : undefined;
        const row = (
          <>
            <SettingsRow
              icon={runtimeIcons[resource.id as keyof typeof runtimeIcons] ?? Download}
              mark={
                resource.id in agentMarks ? (
                  <AgentSourceIcon source={agentMarks[resource.id as keyof typeof agentMarks]} />
                ) : undefined
              }
              name={label}
              meta={resource.state === 'cancelled' ? copy.cancelled : undefined}
              hint={hint}
            >
              {canSwitchAccount &&
                agentId &&
                renderAccountButton(agentId, label, Boolean(providerQuota?.authenticated))}
              <DownloadControl
                label={label}
                state={resource.state}
                downloadedBytes={resource.downloadedBytes}
                totalBytes={resource.totalBytes}
                showTransferSize={!isAgent}
                busy={busy}
                onDownload={() => {
                  void command({ action: 'download', id: resource.id });
                }}
                onCancel={() => {
                  void command({ action: 'cancel', id: resource.id });
                }}
              />
            </SettingsRow>
            {agentId && renderWaitingNotice(agentId, label)}
            {hasQuota && <AgentQuotaRows provider={providerQuota} mode={quotaMode} />}
            {resource.error && (
              <p role='alert' className='settings-row-error'>
                {resource.error}
              </p>
            )}
            {signInError && (
              <p role='alert' className='settings-row-error'>
                {signInError}
              </p>
            )}
          </>
        );
        return agents ? (
          <div key={resource.id} className={`agent-runtime-item${hasQuota ? ' has-quota' : ''}`}>
            {row}
          </div>
        ) : (
          <Fragment key={resource.id}>{row}</Fragment>
        );
      })}
      {signedInStandaloneProviders.map(provider => {
        const label = copy.runtimeLabel(provider.id, provider.label);
        const signInError = signInErrors[provider.id];
        const baseHint = zh ? '本机 CLI 已授权' : 'Signed in via local CLI';
        const hint = [baseHint, provider.accountLabel, formatCreditBalance(provider.creditBalance, locale)]
          .filter(Boolean)
          .join(' · ');
        return (
          <div key={provider.id} className='agent-runtime-item has-quota'>
            <SettingsRow mark={<AgentSourceIcon source={agentMarks[provider.id]} />} name={label} hint={hint}>
              {renderAccountButton(provider.id, label, provider.authenticated)}
            </SettingsRow>
            {renderWaitingNotice(provider.id, label)}
            <AgentQuotaRows provider={provider} mode={quotaMode} />
            {signInError && (
              <p role='alert' className='settings-row-error'>
                {signInError}
              </p>
            )}
          </div>
        );
      })}
      {error && (
        <p role='alert' className='settings-row-error'>
          {error}
        </p>
      )}
    </section>
  );
}
