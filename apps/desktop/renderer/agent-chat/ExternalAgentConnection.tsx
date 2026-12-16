import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, Copy, Terminal } from 'lucide-react';
import { Modal } from '../canvas/ui';
import { desktopExternalAgentCopy } from '../../../../packages/shared/i18n/desktop-external-agent-copy';
import type { DesktopLocale } from '../../../../packages/shared/ipc/desktop-language';
import type { ExternalAgentBinding, ExternalAgentStatus } from '../../../../packages/shared/ipc/external-agent';
import {
  connectedExternalAgents,
  externalAgentBrand,
  externalAgentIdleMinutes,
} from '../../../../packages/shared/ipc/external-agent';
import { EXTERNAL_PROMPT_AGENTS, ExternalAgentLogo } from './external-agent-catalog';
import { AgentBrandGlyph, useExternalAgentConnectionStatus, useNow } from './ExternalAgentIndicator';
import { useDesktopLanguage } from '../shared-ui/desktop-language';
import { Select } from '../shared-ui/Select';
import '../canvas/external-agent.css';

const clientLabels = { claude: 'Claude Code', codex: 'Codex', agy: 'Antigravity CLI', grok: 'Grok' };
const useConnectionLocale = () => useDesktopLanguage()?.locale ?? 'en';
type ConnectionCopy = ReturnType<typeof desktopExternalAgentCopy>;
type ConnectionNotice = keyof ConnectionCopy['notices'] | { detail: string } | { idleCount: number };

export function LocalAgentMaintenance({
  disabled = false,
  onBusyChange,
}: {
  disabled?: boolean;
  onBusyChange?: (busy: boolean) => void;
}) {
  const copy = desktopExternalAgentCopy(useConnectionLocale());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<'cleanupCheckFailed' | 'cleanupUnconfirmed'>();
  const [pruned, setPruned] = useState<Awaited<ReturnType<typeof window.studio.pruneLocalAgents>>>();
  return (
    <div className='external-agent-maintenance'>
      <button
        type='button'
        className='secondary local-agent-connect'
        disabled={busy || disabled}
        onClick={async () => {
          setBusy(true);
          onBusyChange?.(true);
          setError(undefined);
          setPruned(undefined);
          try {
            setPruned(await window.studio.pruneLocalAgents(false));
          } catch {
            setError('cleanupCheckFailed');
          } finally {
            setBusy(false);
            onBusyChange?.(false);
          }
        }}
      >
        {copy.cleanStale}
      </button>
      {pruned && (
        <div role='status'>
          {pruned.stale.length + pruned.hooks.length === 0 ? (
            <p>{pruned.applied ? copy.cleaned : copy.noStale}</p>
          ) : (
            <>
              <ul>
                {pruned.stale.map(item => (
                  <li key={`${item.client}:${item.name}`}>
                    <strong>{clientLabels[item.client as keyof typeof clientLabels] ?? item.client}</strong>
                    {copy.clientSeparator}
                    {item.name}
                  </li>
                ))}
                {pruned.hooks.length > 0 && <li>{copy.hooks(pruned.hooks.length)}</li>}
              </ul>
              {pruned.applied ? (
                <p>{copy.staleCleaned}</p>
              ) : (
                <button
                  type='button'
                  className='secondary'
                  disabled={busy || disabled}
                  onClick={async () => {
                    setBusy(true);
                    onBusyChange?.(true);
                    setError(undefined);
                    try {
                      setPruned(await window.studio.pruneLocalAgents(true));
                    } catch {
                      setError('cleanupUnconfirmed');
                    } finally {
                      setBusy(false);
                      onBusyChange?.(false);
                    }
                  }}
                >
                  {copy.confirmCleanup}
                </button>
              )}
            </>
          )}
          {pruned.unchecked.length > 0 && <p>{copy.uncheckedClients(pruned.unchecked)}</p>}
        </div>
      )}
      {error && <p role='alert'>{copy[error]}</p>}
    </div>
  );
}

/** Titlebar shortcut for an already connected Agent: only the target identity, so it binds this desktop, window and project. */
export async function copyAgentConnection(notify: (message: string) => void, locale: DesktopLocale = 'en') {
  const copy = desktopExternalAgentCopy(locale);
  try {
    const status = await window.studio.externalAgentStatus();
    if (!status.desktopId || status.currentWindowId === undefined || !status.projectId)
      return notify(copy.targetUnavailable);
    await window.studio.copyText(
      `openkino: desktopId=${status.desktopId}；windowId=${status.currentWindowId}；projectId=${status.projectId}；`,
    );
    notify(copy.targetCopied(status.desktopName, status.projectName));
  } catch {
    notify(copy.targetCopyFailed);
  }
}

function ConnectionBrandIcon({
  binding,
  now,
  copy,
}: {
  binding: ExternalAgentBinding;
  now: number;
  copy: ConnectionCopy;
}) {
  const brand = externalAgentBrand(binding.clientName);
  const label = copy.connectionLabel(binding, now);
  return (
    <span
      className='connected-agent-icon'
      data-brand={brand}
      data-idle={externalAgentIdleMinutes(binding, now) !== undefined || undefined}
      title={label}
      aria-label={label}
    >
      <AgentBrandGlyph brand={brand} />
      <i className='connected-agent-dot' aria-hidden='true' />
    </span>
  );
}

/** The top bar's connection status; clicking opens Settings at its Agent page (one place for every setting, LibTV-style). */
export function ExternalAgentEntry({ onOpen }: { onOpen: () => void }) {
  const locale = useConnectionLocale();
  const copy = desktopExternalAgentCopy(locale);
  const entryLabel = locale === 'zh-CN' ? '这台电脑上的 Agent' : 'Agents on this computer';
  const status = useExternalAgentConnectionStatus();
  const bindings = connectedExternalAgents(status);
  const pending =
    status?.pendingApprovals?.filter(
      request => status.currentWindowId === undefined || request.windowId === status.currentWindowId,
    ) ?? [];
  const now = useNow();
  const idle = bindings.filter(binding => externalAgentIdleMinutes(binding, now) !== undefined).length;
  const hint =
    (bindings.length
      ? `${entryLabel} · ${copy.entryStatus(bindings.length, idle)}\n${bindings.map(binding => copy.connectionLabel(binding, now)).join('\n')}`
      : entryLabel) + (pending.length ? ` · ${copy.pendingCount(pending.length)}` : '');
  return (
    <button type='button' className='icon-button external-agent-entry' aria-label={hint} title={hint} onClick={onOpen}>
      <span className='connected-agent-icons' aria-hidden='true'>
        {(['openai', 'claude', 'antigravity'] as const).map(brand => (
          <span className='connected-agent-icon' key={brand} data-brand={brand}>
            <AgentBrandGlyph brand={brand} />
          </span>
        ))}
        {[...bindings]
          .sort((a, b) => a.connectedAt.localeCompare(b.connectedAt))
          .map(binding => (
            <ConnectionBrandIcon key={binding.bindingId} binding={binding} now={now} copy={copy} />
          ))}
        {bindings.length > 0 && <i className='connected-agent-dot external-agent-stack-dot' />}
      </span>
      {pending.length > 0 && (
        <span className='external-agent-pending-count' aria-label={copy.pendingCount(pending.length)}>
          {pending.length}
        </span>
      )}
    </button>
  );
}

/** Settings' Agent page: local Agents, creative services, other Agents' instructions and this desktop's connections. */
export function ExternalAgentPanel() {
  const locale = useConnectionLocale();
  const zh = locale === 'zh-CN';
  const copy = desktopExternalAgentCopy(locale);
  const [status, setStatus] = useState<ExternalAgentStatus>();
  const [statusFailed, setStatusFailed] = useState(false);
  const [notice, setNotice] = useState<ConnectionNotice>();
  const [busy, setBusy] = useState(false);
  const [allDesktops, setAllDesktops] = useState(false);
  const [copiedAgentId, setCopiedAgentId] = useState<string>();
  const live = useRef(true);
  const statusRevision = useRef(0);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const refresh = useCallback(async () => {
    const revision = ++statusRevision.current;
    try {
      const value = await window.studio.externalAgentStatus();
      if (live.current && revision === statusRevision.current) {
        setStatus(value);
        setStatusFailed(false);
      }
    } catch {
      if (live.current && revision === statusRevision.current) setStatusFailed(true);
    }
  }, []);
  useEffect(() => {
    live.current = true;
    void refresh();
    const unsubscribe = window.studio.onDesktops?.(() => void refresh());
    const unsubscribeConnections = window.studio.onExternalAgentConnections?.(value => {
      statusRevision.current++;
      if (live.current) setStatus(previous => ({ detail: '', ...previous, ...value }));
      void refresh();
    });
    const onFocus = () => {
      void refresh();
    };
    window.addEventListener('focus', onFocus);
    return () => {
      live.current = false;
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      unsubscribe?.();
      unsubscribeConnections?.();
      window.removeEventListener('focus', onFocus);
    };
  }, [refresh, locale]);
  const copyPromptForAgent = (agentId?: string, agentLabel?: string) => {
    if (!status?.instructions) return;
    void perform(async () => {
      await window.studio.copyText(status.instructions!);
      if (!live.current) return;
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      setCopiedAgentId(agentId ?? '__all__');
      copiedTimer.current = setTimeout(() => {
        if (live.current) setCopiedAgentId(undefined);
      }, 2400);
      if (agentLabel) {
        setNotice({
          detail: zh
            ? `已复制接入 Prompt，直接粘贴发给「${agentLabel}」即可连接当前画布。`
            : `Prompt copied — paste it into ${agentLabel} to connect this canvas.`,
        });
      } else {
        setNotice('instructionsCopied');
      }
    });
  };
  const perform = async (action: () => Promise<void>) => {
    setBusy(true);
    setNotice(undefined);
    try {
      await action();
    } catch {
      if (live.current) setNotice('operationFailed');
    } finally {
      if (live.current) setBusy(false);
    }
  };
  const bindings =
    status?.bindings.filter(
      binding => allDesktops || status.currentWindowId === undefined || binding.windowId === status.currentWindowId,
    ) ?? [];
  // A request may arrive between slow idle ticks. Read the clock on this render,
  // rather than subtracting an old tick (which could show more than 45 seconds).
  useNow(status?.pendingApprovals?.length ? 1000 : 30_000);
  const now = Date.now();
  const idleBindings = bindings.filter(binding => externalAgentIdleMinutes(binding, now) !== undefined);
  const time = (timestamp: string) => new Date(timestamp).toLocaleTimeString(locale);
  const noticeText =
    typeof notice === 'string'
      ? copy.notices[notice]
      : notice && ('detail' in notice ? notice.detail : copy.idleCleared(notice.idleCount));
  return (
    <div className='external-agent-content'>
      <div className='external-agent-overview'>
        <span className='external-agent-context'>
          {status?.desktopName ?? copy.currentDesktop}
          {status?.projectName && <> · {status.projectName}</>}
        </span>
        <span className='external-agent-status' data-state={status?.state} role='status' title={status?.detail}>
          <i aria-hidden='true' />
          {status ? copy.service[status.state] : copy.loading}
        </span>
      </div>
      {/* One prompt for every external Agent: anything that runs a CLI or speaks MCP follows it to connect. */}
      <section
        className='external-agent-prompt'
        data-testid='external-agent-prompt-section'
        aria-label={copy.otherAgentsLabel}
      >
        <div className='external-agent-setup-heading'>
          <h3>{copy.otherAgents}</h3>
          <button
            type='button'
            className='primary external-agent-copy-btn'
            disabled={busy || status?.state !== 'ready' || !status.instructions}
            onClick={() => copyPromptForAgent()}
          >
            {copiedAgentId === '__all__' ? (
              <Check size={13} aria-hidden='true' />
            ) : (
              <Copy size={13} aria-hidden='true' />
            )}
            <span>{copiedAgentId === '__all__' ? (zh ? '已复制接入说明' : 'Copied') : copy.copyInstructions}</span>
          </button>
        </div>
        <details open className='external-agent-catalog' data-testid='external-agent-catalog'>
          <summary>{zh ? '更多 Agent' : 'More agents'}</summary>
          <div className='external-agent-logo-grid'>
            {EXTERNAL_PROMPT_AGENTS.map(agent => {
              const label = zh ? agent.nameZh : agent.nameEn;
              const copied = copiedAgentId === agent.id;
              return (
                <button
                  key={agent.id}
                  type='button'
                  className='external-agent-logo-chip'
                  data-external-agent={agent.id}
                  data-copied={copied ? 'true' : undefined}
                  disabled={busy || status?.state !== 'ready' || !status.instructions}
                  title={zh ? `点击复制接入 Prompt 并粘贴给 ${label}` : `Copy setup prompt for ${label}`}
                  onClick={() => copyPromptForAgent(agent.id, label)}
                >
                  <ExternalAgentLogo icon={agent.icon} size={16} />
                  <span className='external-agent-logo-name'>{label}</span>
                  {copied && <Check size={12} className='external-agent-logo-check' aria-hidden='true' />}
                </button>
              );
            })}
            <button
              type='button'
              className='external-agent-logo-chip external-agent-logo-chip--more'
              disabled={busy || status?.state !== 'ready' || !status.instructions}
              title={
                zh
                  ? '复制通用接入 Prompt，支持任意 CLI / MCP Agent'
                  : 'Copy universal setup prompt for any CLI or MCP Agent'
              }
              onClick={() => copyPromptForAgent('__custom__', zh ? '你的外部 Agent' : 'your Agent')}
            >
              <Terminal size={14} aria-hidden='true' />
              <span className='external-agent-logo-name'>{zh ? '任意 CLI / MCP Agent' : 'Any CLI / MCP Agent'}</span>
            </button>
          </div>
        </details>
      </section>
      {statusFailed && <p role='alert'>{copy.statusFailed}</p>}
      {noticeText && (
        <p role='status' className='external-agent-notice'>
          {noticeText}
        </p>
      )}
      {!!status?.pendingApprovals?.length && (
        <section aria-label={copy.pendingApprovals} className='external-agent-bindings'>
          <h3>
            {copy.pendingApprovals} <small>{status.pendingApprovals.length}</small>
          </h3>
          {status.pendingApprovals.map(request => (
            <div className='external-agent-binding' key={request.requestId}>
              <div className='external-agent-identity'>
                <strong>{request.clientName || copy.externalClient}</strong>
                <span>
                  {request.desktopName} · {request.projectName}
                </span>
                <span>{copy.requestTimes(time(request.requestedAt), time(request.expiresAt))}</span>
                <span>
                  {Date.parse(request.expiresAt) > now
                    ? copy.remaining(
                        Math.ceil(
                          (Date.parse(request.expiresAt) - Math.max(now, Date.parse(request.requestedAt))) / 1000,
                        ),
                      )
                    : copy.expired}{' '}
                  · {copy.nativeApproval}
                </span>
                <span>{copy.approveEditInfo}</span>
              </div>
              <div className='external-agent-row-actions'>
                <button
                  disabled={busy || request.windowId !== status.currentWindowId || Date.parse(request.expiresAt) <= now}
                  onClick={() =>
                    void perform(async () => {
                      await window.studio.respondExternalEditApproval(request.requestId, false);
                      await refresh();
                    })
                  }
                >
                  {copy.deny}
                </button>
                <button
                  className='primary'
                  disabled={busy || request.windowId !== status.currentWindowId || Date.parse(request.expiresAt) <= now}
                  onClick={() =>
                    void perform(async () => {
                      await window.studio.respondExternalEditApproval(request.requestId, true);
                      await refresh();
                    })
                  }
                >
                  {copy.allowEditing}
                </button>
              </div>
            </div>
          ))}
        </section>
      )}
      <section aria-label={copy.connectionsLabel} className='external-agent-bindings'>
        <div className='external-agent-list-heading'>
          <h3>
            {allDesktops ? copy.allConnections : copy.desktopConnections} <small>{bindings.length}</small>
          </h3>
          <button aria-pressed={allDesktops} onClick={() => setAllDesktops(!allDesktops)}>
            {allDesktops ? copy.onlyThisDesktop : copy.allDesktops}
          </button>
        </div>
        {!bindings.length && <p className='external-agent-empty'>{copy.noConnections}</p>}
        {bindings.map(binding => {
          const idle = externalAgentIdleMinutes(binding, now);
          return (
            <div className='external-agent-binding' key={binding.bindingId}>
              <div className='external-agent-identity'>
                <div
                  className='external-agent-name'
                  title={copy.bindingDetails(
                    binding.clientId,
                    binding.bindingId,
                    new Date(binding.connectedAt).toLocaleString(locale),
                  )}
                >
                  <ConnectionBrandIcon binding={binding} now={now} copy={copy} />
                  <strong>{binding.clientName ?? `Agent ${binding.clientId?.slice(0, 8) ?? copy.legacy}`}</strong>
                </div>
                <span>
                  {[
                    allDesktops && (binding.desktopName ?? copy.window(binding.windowId)),
                    binding.projectName,
                    idle !== undefined && copy.idle(idle),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </div>
              <div className='external-agent-row-actions'>
                <label
                  className='external-agent-permission'
                  title={binding.access === 'edit' ? copy.editPermission : copy.readPermission}
                >
                  <Select
                    size='sm'
                    align='end'
                    aria-label={copy.permissionLabel(binding.clientName ?? 'Agent', binding.bindingId.slice(0, 8))}
                    value={binding.access}
                    disabled={busy}
                    options={[
                      { value: 'read', label: copy.readOnly },
                      { value: 'edit', label: copy.allowEditing },
                    ]}
                    onChange={next => {
                      const access = next as 'read' | 'edit';
                      void perform(async () => {
                        try {
                          await window.studio.setExternalAgentAccess(binding.bindingId, access);
                          if (live.current) setNotice('accessUpdated');
                        } finally {
                          await refresh();
                        }
                      });
                    }}
                  />
                </label>
                <button
                  disabled={busy}
                  onClick={() =>
                    void perform(async () => {
                      await window.studio.revokeExternalAgent(binding.bindingId);
                      await refresh();
                      if (live.current) setNotice('bindingRevoked');
                    })
                  }
                >
                  {copy.revoke}
                </button>
              </div>
            </div>
          );
        })}
      </section>
      <details className='external-agent-help'>
        <summary>{copy.advanced}</summary>
        <LocalAgentMaintenance disabled={busy || status?.state !== 'ready'} onBusyChange={setBusy} />
        {idleBindings.length > 0 && (
          <button
            disabled={busy}
            title={copy.clearIdleHint}
            onClick={() =>
              void perform(async () => {
                for (const binding of idleBindings)
                  await window.studio.revokeExternalAgent(binding.bindingId).catch(() => {});
                await refresh();
                if (live.current) setNotice({ idleCount: idleBindings.length });
              })
            }
          >
            {copy.clearIdle} · {idleBindings.length}
          </button>
        )}
        <section className='external-agent-directories' aria-label={copy.deliveryLabel}>
          <h3>{copy.delivery}</h3>
          <p>{copy.deliveryInfo}</p>
          {!status?.exportDirectories?.length && <p>{copy.noDelivery}</p>}
          {status?.exportDirectories?.map(directory => (
            <div key={directory.id} className='external-agent-directory'>
              <strong>{directory.ownerLabel}</strong>
              <code>{directory.path}</code>
              <span>{copy.deliveryExpires(time(directory.expiresAt))}</span>
              <button
                disabled={busy}
                onClick={() =>
                  void perform(async () => {
                    await window.studio.revokeExportDirectory({
                      projectId: directory.projectId,
                      directoryId: directory.id,
                    });
                    await refresh();
                    if (live.current) setNotice('directoryRevoked');
                  })
                }
              >
                {copy.revokeDirectory}
              </button>
            </div>
          ))}
        </section>
        <h3>{copy.help}</h3>
        <ol>
          {copy.helpSteps.map(step => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <button
          disabled={busy}
          onClick={() =>
            void perform(async () => {
              const result = await window.studio.diagnoseExternalAgent();
              if (live.current) setNotice({ detail: result.detail });
              await refresh();
            })
          }
        >
          {copy.diagnose}
        </button>
      </details>
    </div>
  );
}
