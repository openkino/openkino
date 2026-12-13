/**
 * Settings → Agents, inside an app that has a chat (lib/host.ts `agents`): the agents its chat can use, each connected
 * or not and shown in the chat's menu or not.
 *
 * Codex, Claude Code and the others are the person's own programs, on the account signed in on the computer:
 * connecting opens their own sign-in only when they are signed out (the app waits for it), disconnecting only stops
 * the app using them, and connecting again uses the account signed in then. Switch account signs one out with its own
 * command and opens its sign-in (the person agrees first); one without such a command says where it switches (its
 * maker's app, or the agent itself), and Done reconnects it. A row says whose account it is when the agent tells it,
 * and Codex's what is left of its plan. Codex and Claude Code
 * are always listed under the person's agents, with the person's own key; the others there once switched on (connecting
 * one does), else under "More agents", with where to get them when they are not installed. The person's own key is on a service of theirs, with a model that reads pictures (the agent looks at its own frames).
 *
 * One not found, or one disconnected, can be pointed at: connection help opens the system's folder dialog, and the
 * app finds and tries its connection program before using it (Find automatically goes back). An app with a bundled
 * agent resolves to that agent. Connection actions stay beside the visibility switch. One not found that
 * has an official installer is installed from here: Install shows the exact command, which runs in a terminal window
 * once the person agrees; the row says when only the maker's desktop app is here.
 *
 * Under a connected agent: the MCP servers the person added to it themselves, each off in the app until let in
 * (its maker's own are always on). Skills are managed in Community.
 */
import React from 'react';
import { CircleHelp, Download, ExternalLink, Loader2, RefreshCw } from 'lucide-react';
import { useLanguage, useT } from '@/i18n';
import { studioHost, type HostAgent, type HostAgentDiagnosis, type HostAgentId, type HostAgentUsage } from '@/lib/host';
import { PROVIDER_SITES } from '@/lib/providers';
import { accountOrg, missingActions, switchOffer } from '@/lib/agent-row';

/** What is left of the plan: what Codex can say (the app's agent-usage.mjs; Claude Code's own report is wrong for Team accounts). */
const PLAN_AGENTS: readonly HostAgentId[] = ['codex'];
/** The words under an agent waiting for its sign-in, for those whose sign-in needs more than the usual hint. */
const WAITING_HINTS: Partial<Record<HostAgentId, string>> = { minimax: 'settings.agents.waitingHintMinimax', codebuddy: 'settings.agents.waitingHintCodebuddy' };
import { ProviderMark } from './ProviderMark';
import { agentMark } from '@/lib/provider-marks';
import { SettingsButton, SettingsGroup, SettingsInset, SettingsItem, SettingsLinkButton, SettingsPage, SettingsStatus, SettingsSwitch, settingsError } from './ui';
import { AgentConnectionHelp } from './AgentConnectionHelp';
import { OpenFilmAgentDialog } from './OpenFilmAgentDialog';

function useHostAgents(): HostAgent[] | null {
  const [agents, setAgents] = React.useState<HostAgent[] | null>(null);
  React.useEffect(() => {
    const host = studioHost?.agents;
    if (!host) return undefined;
    let live = true;
    let revision = 0;
    const read = (ask: () => Promise<HostAgent[]>) => {
      const started = revision;
      void ask().then((list) => { if (live && revision === started) setAgents(list); }).catch(() => {});
    };
    const stop = host.onChange((list) => { revision++; if (live) setAgents(list); });
    read(() => host.list());
    /* a sign-in finished in Terminal: coming back is the moment to look again */
    const onFocus = () => read(() => host.list());
    window.addEventListener('focus', onFocus);
    return () => { live = false; stop(); window.removeEventListener('focus', onFocus); };
  }, []);
  return agents;
}

/** The person's own agents (the app's AGENTS), in the roster's order. */
const OWN: readonly HostAgentId[] = ['codex', 'claude', 'copilot', 'cursor', 'opencode', 'codebuddy', 'qwen', 'kimi', 'minimax', 'deepseek', 'antigravity'];
const MORE_ORDER: Partial<Record<HostAgentId, number>> = { antigravity: 0, deepseek: 1 };
/** whose maker's mark is its company's */
function AgentMark({ id }: { id: HostAgentId }) {
  return <ProviderMark id={agentMark(id)} size={17} />;
}

/**
 * What is left of Codex's plan, when it is ready: asked as it becomes ready and when the window comes back into focus
 * (the app keeps an answer a minute). `undefined`: being asked; null: it can't say.
 */
function useAgentUsage(agents: HostAgent[] | null): Partial<Record<HostAgentId, HostAgentUsage | null | undefined>> {
  const [usage, setUsage] = React.useState<Partial<Record<HostAgentId, HostAgentUsage | null | undefined>>>({});
  const ready = (agents ?? []).filter((a) => PLAN_AGENTS.includes(a.id) && a.status === 'ready').map((a) => a.id).join(',');
  React.useEffect(() => {
    const ask = studioHost?.agents?.usage;
    if (!ask || !ready) return undefined;
    let live = true;
    const look = () => {
      for (const id of ready.split(',') as HostAgentId[]) {
        void ask(id).then((u) => { if (live) setUsage((was) => ({ ...was, [id]: u })); }).catch(() => { if (live) setUsage((was) => ({ ...was, [id]: null })); });
      }
    };
    look();
    window.addEventListener('focus', look);
    return () => { live = false; window.removeEventListener('focus', look); };
  }, [ready]);
  return usage;
}

/** One window of a plan: what it is, a bar of its share used, and when it resets. */
function UsageBar({ window: w }: { window: HostAgentUsage['windows'][number] }) {
  const t = useT();
  const language = useLanguage();
  const label = w.kind === 'five_hour' ? t('settings.agents.usageFiveHour')
    : w.kind === 'seven_day' ? t('settings.agents.usageWeek')
    : t('settings.agents.usageWindow').replace('{hours}', String(Math.round((w.minutes ?? 0) / 60)));
  const used = Math.round(w.usedPercent);
  const resets = (() => {
    if (w.resetsAt == null) return null;
    const minutes = Math.max(0, Math.round((w.resetsAt - Date.now()) / 60_000));
    const rtf = new Intl.RelativeTimeFormat(language, { numeric: 'auto' });
    const when = minutes < 60 ? rtf.format(minutes, 'minute') : minutes < 48 * 60 ? rtf.format(Math.round(minutes / 60), 'hour') : rtf.format(Math.round(minutes / 1440), 'day');
    return t('settings.agents.usageResets').replace('{time}', when);
  })();
  return (
    <div className="flex items-center gap-3 text-[13px]">
      <span className="w-[92px] shrink-0 text-[var(--text-muted)]">{label}</span>
      <div className="h-1.5 min-w-[80px] flex-1 overflow-hidden rounded-full bg-[var(--bg-field)]" role="progressbar" aria-label={label} aria-valuenow={used} aria-valuemin={0} aria-valuemax={100}>
        <div className={`h-full rounded-full ${used >= 90 ? 'bg-[var(--err)]' : used >= 70 ? 'bg-[var(--warn)]' : 'bg-[var(--accent)]'}`} style={{ width: `${Math.max(used, 1.5)}%` }} />
      </div>
      <span className="w-[84px] shrink-0 whitespace-nowrap text-right tabular-nums text-[var(--text)]">{t('settings.agents.usageUsed').replace('{percent}', String(used))}</span>
      <span className="w-[120px] shrink-0 truncate text-[var(--text-faint)]">{resets ?? ''}</span>
    </div>
  );
}

export function AgentsSection() {
  const t = useT();
  const agents = useHostAgents();
  const usage = useAgentUsage(agents);
  const host = studioHost?.agents;
  const [busy, setBusy] = React.useState<HostAgentId | null>(null);
  const [error, setError] = React.useState<{ id: HostAgentId; text: string } | null>(null);
  const [help, setHelp] = React.useState<HostAgentId | null>(null);
  const [notice, setNotice] = React.useState<{ id: HostAgentId; text: string } | null>(null);
  const [refreshing, setRefreshing] = React.useState(false);
  const [checkingUpdates, setCheckingUpdates] = React.useState(false);
  const [refreshError, setRefreshError] = React.useState<string | null>(null);
  const [openfilmOpen, setOpenfilmOpen] = React.useState(false);
  const [diagnosis, setDiagnosis] = React.useState<{ id: HostAgentId; report: HostAgentDiagnosis | null; checking?: boolean; copied?: boolean } | null>(null);
  /* the agent whose installer the person is asked about */
  const [confirming, setConfirming] = React.useState<HostAgentId | null>(null);
  /* the agent whose account the person is switching: asked first, or told where it switches */
  const [switching, setSwitching] = React.useState<HostAgentId | null>(null);
  if (!host) return null;
  const offerSwitch = (agent: HostAgent) => switchOffer(agent, { switchAccount: Boolean(host.switchAccount) });
  const refreshAgents = () => {
    setRefreshing(true);
    setRefreshError(null);
    setError(null);
    setNotice(null);
    setDiagnosis(null);
    void (host.refresh ? host.refresh() : host.list())
      .catch((e: unknown) => setRefreshError(e instanceof Error ? e.message : String(e)))
      .finally(() => setRefreshing(false));
  };
  const checkUpdates = async () => {
    setCheckingUpdates(true); setRefreshError(null);
    try { await host.checkUpdates?.(); }
    catch (e) { setRefreshError(e instanceof Error ? e.message : String(e)); }
    finally { setCheckingUpdates(false); }
  };

  const act = (id: HostAgentId, run: () => Promise<{ ok?: boolean; error?: string } | unknown>) => {
    setBusy(id);
    setError(null);
    setNotice(null);
    const failed = (text: string) => { setError({ id, text }); if (OWN.includes(id)) setHelp(id); };
    void run()
      .then((r) => { const res = r as { ok?: boolean; error?: string } | undefined; if (res && res.ok === false) failed(res.error ?? t('settings.agents.failed')); })
      .catch((e: unknown) => failed(e instanceof Error ? e.message : String(e)))
      .finally(() => setBusy(null));
  };

  /* find and try the connection program in the chosen installation folder; cancelling says nothing */
  const locate = (agent: HostAgent) => act(agent.id, async () => {
    const r = await host.locate!(agent.id, { title: t('settings.agents.locateFolderTitle').replace('{name}', agent.name), button: t('settings.agents.locateButton'), kind: 'folder' });
    if (r.ok) setDiagnosis(null);
    if (r.ok) {
      setNotice({ id: agent.id, text: `${t('settings.agents.programReady')}${r.version ? ` · ${r.version}` : ''}` });
      return { ok: true };
    }
    if (!r.error && !r.code) return { ok: true };
    if (r.code === 'not-a-program') {
      setHelp(agent.id);
      setNotice({ id: agent.id, text: t('settings.agents.folderNoAgent').replaceAll('{name}', agent.name) });
      return { ok: true };
    }
    if (r.code === 'app' || r.code === 'not-cursor-agent') {
      setHelp(agent.id);
      setNotice({ id: agent.id, text: t('settings.agents.appNeedsComponent').replaceAll('{name}', agent.name) });
      return { ok: true };
    }
    if (r.code === 'did-not-start') return { ok: false, error: `${t('settings.agents.didNotStart')} ${r.error ?? ''}`.trim() };
    return r;
  });

  const diagnose = (agent: HostAgent) => {
    setHelp(agent.id);
    setDiagnosis({ id: agent.id, report: null, checking: true });
    void host.diagnose!(agent.id)
      .then((report) => setDiagnosis((d) => (d?.id === agent.id ? { id: agent.id, report, checking: false } : d)))
      .catch((e: unknown) => { setDiagnosis(null); setError({ id: agent.id, text: e instanceof Error ? e.message : String(e) }); });
  };

  const hintOf = (report: HostAgentDiagnosis) => {
    switch (report.hint) {
      case 'chosen-missing': return t('settings.agents.hintChosenMissing');
      case 'wsl': return t('settings.agents.hintWsl');
      case 'unusable': return t('settings.agents.hintUnusable');
      case 'none': return t('settings.agents.hintNone').replaceAll('{program}', report.program ?? '');
      default: return report.found ? t('settings.agents.hintFound').replace('{path}', report.found) : null;
    }
  };

  const copyReport = (report: HostAgentDiagnosis, id: HostAgentId) => {
    void navigator.clipboard.writeText(report.text)
      .then(() => setDiagnosis((d) => (d?.id === id ? { ...d, copied: true } : d)))
      .catch(() => {});
  };

  const statusLine = (agent: HostAgent) => {
    if (agent.connectionIssue && (agent.status === 'ready' || agent.status === 'off')) return t(`settings.agents.${agent.connectionIssue.kind === 'quota' ? 'quotaReached' : 'modelCredentials'}`);
    switch (agent.status) {
      case 'off': return t(agent.shown ? 'settings.agents.off' : 'settings.agents.available');
      case 'sign-in': return t(agent.id === 'openfilm' ? 'settings.agents.off' : 'settings.agents.signedOut');
      case 'waiting': return t('settings.agents.waiting');
      case 'missing':
        if (agent.setupRequired === 'code-tab') return t('settings.agents.claudeSetup');
        if (agent.installing) return t('settings.agents.installing');
        return agent.app ? t('settings.agents.appOnly').replace('{app}', agent.app).replaceAll('{name}', agent.name) : t('settings.agents.missing');
      case 'key': return t('settings.agents.needsKey');
      case 'unavailable': return t('settings.agents.unavailable');
      case 'offline': return t('settings.agents.offline');
      case 'checking': return t('settings.agents.checking');
      default: return null;
    }
  };

  /* whose sign-in it is: an account's organization, email and plan as the program says them, or how it signs in */
  const accountLine = (agent: HostAgent) => {
    /* Codex says its email and plan only to its app server: the usage's answer, when it has come */
    const told = usage[agent.id]?.account;
    const a = agent.account ? { ...agent.account, ...(told?.email ? { email: told.email } : {}), ...(told?.plan && !agent.account.plan ? { plan: told.plan } : {}) } : null;
    if (!a) return null;
    const how = a.method === 'chatgpt' ? t('settings.agents.accountChatgpt') : a.method === 'api-key' ? t('settings.agents.accountApiKey')
      : a.method === 'console' ? t('settings.agents.accountConsole') : null;
    const plan = a.plan ? a.plan.charAt(0).toUpperCase() + a.plan.slice(1) : null;
    const parts = [accountOrg(a), a.email, plan, a.email || a.org ? null : how].filter(Boolean);
    return parts.length ? parts.join(' · ') : null;
  };

  /* `chosen`: among the agents in use (not under "More agents", where one ready to use is offered to connect) */
  const action = (agent: HostAgent, chosen = true, inHelp = false) => {
    const working = busy === agent.id;
    if (agent.status === 'ready' && chosen) {
      return <>
        {offerSwitch(agent) ? <SettingsButton variant="quiet" disabled={working || switching === agent.id} onClick={() => { if (inHelp) setHelp(null); setSwitching(agent.id); }}>{t('settings.agents.switchAccount')}</SettingsButton> : null}
        <SettingsButton variant="quiet" disabled={working} title={t(agent.id === 'openfilm' ? 'settings.agents.openfilmDisconnect' : 'settings.agents.disconnectHint')} onClick={() => act(agent.id, () => host.disconnect(agent.id))}>{t('settings.agents.disconnect')}</SettingsButton>
      </>;
    }
    if (agent.status === 'missing') {
      if (agent.setupRequired === 'code-tab') return host.openSetup ? (
        <SettingsButton disabled={working} onClick={() => act(agent.id, () => host.openSetup!(agent.id))}>{t('settings.agents.openClaude')}</SettingsButton>
      ) : null;
      const offer = missingActions(agent, { locate: Boolean(host.locate), install: Boolean(host.install) });
      if (!offer.install) return null;
      return (
        <>
          {/* its official installer, run once the person agrees to the command; else its install page */}
          {offer.install === 'run' ? (
            <SettingsButton disabled={working || agent.installing || confirming === agent.id} onClick={() => { if (inHelp) setHelp(null); setConfirming(agent.id); }}>
              <Download size={16} />{t('settings.agents.installComponent')}
            </SettingsButton>
          ) : offer.install === 'page' && agent.install ? <SettingsLinkButton href={agent.install}><Download size={16} />{t('settings.agents.installComponent')}</SettingsLinkButton> : null}
        </>
      );
    }
    if (agent.status === 'unavailable' || agent.status === 'offline') return agent.id === 'openfilm' ? <SettingsButton disabled={working} onClick={() => act(agent.id, () => host.connect(agent.id))}>{t('settings.agents.connect')}</SettingsButton> : null;
    if (agent.status === 'checking') return <Loader2 size={16} className="animate-spin text-[var(--text-muted)]" aria-hidden />;
    if (agent.status === 'waiting') return (
      <SettingsButton variant="quiet" disabled={working} onClick={() => act(agent.id, () => host.cancelSignIn ? host.cancelSignIn(agent.id) : host.disconnect(agent.id))}>
        {t('settings.agents.cancel')}
      </SettingsButton>
    );
    /* Manual location is in connection help. Connecting reuses an existing sign-in. */
    return (
      <>
        <SettingsButton disabled={working} onClick={() => act(agent.id, () => host.connect(agent.id))}>
          {working ? <Loader2 size={16} className="animate-spin" aria-hidden /> : null}
          {t('settings.agents.connect')}
        </SettingsButton>
      </>
    );
  };

  const row = (agent: HostAgent, chosen = true) => {
    /* found, but it cannot read its own settings, so no session starts: what it says, to fix in its config file */
    const problem = agent.status === 'ready' && agent.problem ? agent.problem : null;
    /* older than the chat was tried with: it works, but may not list the newest models; how to update it */
    const outdated = chosen && agent.status === 'ready' && agent.outdated ? agent.outdated : null;
    const said = error?.id === agent.id ? error.text : agent.id === 'openfilm' ? undefined : agent.error ?? (problem ? `${t('settings.agents.unreadable')} ${problem}` : undefined);
    /* where it is not found: why, on asking (Claude Code waiting for its app's Code tab is not lost) */
    const showHelper = OWN.includes(agent.id);
    const description = agent.connectionIssue ? statusLine(agent) : agent.status === 'ready' ? chosen ? accountLine(agent) : t('settings.agents.available') : statusLine(agent);
    const helpLabel = agent.id === 'openfilm' ? t('settings.agents.openfilmInfo') : t('settings.agents.helpFor').replace('{name}', agent.name);
    const helpButton = showHelper || agent.id === 'openfilm' ? <button type="button" aria-label={helpLabel} title={helpLabel}
      onClick={() => agent.id === 'openfilm' ? setOpenfilmOpen(true) : setHelp(agent.id)} className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full hover:bg-[var(--bg-hover)] hover:text-[var(--text)]"><CircleHelp size={15} aria-hidden /></button> : null;
    const connectedStatus = agent.status === 'ready' && chosen && !problem && !agent.connectionIssue
      ? <SettingsStatus>{t('settings.agents.ready')}</SettingsStatus> : null;
    /* what is left of its plan: while being asked, and once told (an agent that can't say shows nothing) */
    const plan = usage[agent.id];
    const meter = chosen && agent.status === 'ready' && PLAN_AGENTS.includes(agent.id) && Boolean(host.usage) && (plan === undefined || Boolean(plan?.windows.length));
    const asking = confirming === agent.id && agent.status === 'missing' && agent.installer && host.install ? agent.installer : null;
    /* Switch account: here, once the person agrees to the sign-out; elsewhere, where (in its maker's app or itself) */
    const switchHow = chosen && switching === agent.id ? offerSwitch(agent) : null;
    const whereKey = `settings.agents.switchWhere.${agent.id}`;
    const where = t(whereKey) === whereKey ? agent.name : t(whereKey);
    return (
      <SettingsItem
        key={agent.id}
        mark={<AgentMark id={agent.id} />}
        title={agent.name}
        badge={(
          <>
            {/* a subscription you already pay for is the cheapest way to run a strong model */}
            {agent.id === 'codex' || agent.id === 'claude' ? (
              <span title={t('settings.agents.recommendedHint')}
                className="inline-flex h-[18px] items-center rounded-full border border-[var(--border)] px-1.5 text-[11px] text-[var(--text-muted)]">
                {t('settings.agents.recommended')}
              </span>
            ) : null}
            {connectedStatus || !description && helpButton ? <span className="inline-flex items-center gap-1">
              {connectedStatus}{!description ? helpButton : null}
            </span> : null}
            {agent.path && agent.update && ['available', 'unknown', 'queued', 'updating', 'error'].includes(agent.update.status) ? <button type="button" onClick={() => setHelp(agent.id)}
              className="rounded-full border border-[var(--border)] px-1.5 text-[11px] text-[var(--text-muted)] hover:text-[var(--text)]">
              {t(`settings.agents.updates.${agent.update.status}`)}
            </button> : null}
          </>
        )}
        description={description ? <div className="flex items-center gap-1">
          <span className="min-w-0">{description}</span>{helpButton}
        </div> : null}
        control={(
          <>
            {action(agent, chosen)}
            {action(agent, chosen) ? <span className="mx-1 h-5 w-px bg-[var(--border)]" aria-hidden /> : null}
            <SettingsSwitch checked={agent.shown} label={t('settings.agents.showInChat')} onChange={(v) => void host.setShown(agent.id, v)} />
          </>
        )}
      >
        {agent.status === 'waiting' || said || asking || switchHow || agent.chosen || meter || outdated || notice?.id === agent.id || (chosen && agent.status === 'ready' && host.mcp) ? (
          <div className="flex flex-col gap-1.5 pl-[34px]">
            {notice?.id === agent.id ? <p role="status" className="text-[13.5px] leading-relaxed text-[var(--text-muted)]">{notice.text}</p> : null}
            {said ? <p role="alert" className={settingsError}>{said}</p> : null}
            {outdated ? (
              <div className="flex flex-col gap-1.5">
                <p role="status" className="text-[13.5px] leading-relaxed text-[var(--text-muted)]">
                  {t(outdated.update ? 'settings.agents.outdated' : outdated.app ? 'settings.agents.outdatedApp' : 'settings.agents.outdatedOther')
                    .replace('{name}', agent.name).replace('{version}', outdated.version).replace('{tested}', outdated.tested)}
                </p>
                {outdated.update ? <code className="block break-all rounded-[6px] bg-[var(--bg-field)] px-2.5 py-2 font-mono text-[12.5px] text-[var(--text)]">{outdated.update}</code> : null}
              </div>
            ) : null}
            {meter ? (
              <div className="flex flex-col gap-1.5" aria-label={t('settings.agents.usage')}>
                {plan === undefined ? (
                  <p className="flex items-center gap-1.5 text-[13px] text-[var(--text-faint)]"><Loader2 size={13} className="animate-spin" aria-hidden />{t('settings.agents.usageLoading')}</p>
                ) : plan?.windows.map((w) => <UsageBar key={w.kind + (w.minutes ?? '')} window={w} />)}
              </div>
            ) : null}
            {chosen && agent.status === 'ready' && host.mcp ? <AgentMcp agent={agent} /> : null}
            {agent.chosen ? (
              <p className="break-all text-[13.5px] leading-relaxed text-[var(--text-muted)]">
                {t('settings.agents.chosenAt').replace('{path}', agent.chosen)}{' '}
                {host.useAutomatic ? (
                  <button type="button" onClick={() => act(agent.id, () => host.useAutomatic!(agent.id))} className="underline underline-offset-2 hover:text-[var(--text)]">{t('settings.agents.automatic')}</button>
                ) : null}
              </p>
            ) : null}
            {asking ? (
              <SettingsInset>
                <p className="text-[14px] leading-relaxed text-[var(--text)]">{t('settings.agents.installConfirm').replace('{name}', agent.name)}</p>
                <code className="block break-all rounded-[6px] bg-[var(--bg-field)] px-2.5 py-2 font-mono text-[12.5px] text-[var(--text)]">{asking}</code>
                <div className="flex justify-end gap-1.5">
                  <SettingsButton variant="quiet" onClick={() => setConfirming(null)}>{t('settings.agents.cancel')}</SettingsButton>
                  <SettingsButton variant="primary" onClick={() => { setConfirming(null); act(agent.id, () => host.install!(agent.id)); }}>{t('settings.agents.installRun')}</SettingsButton>
                </div>
              </SettingsInset>
            ) : null}
            {switchHow ? (
              <SettingsInset>
                <p className="text-[14px] leading-relaxed text-[var(--text)]">
                  {switchHow === 'here'
                    ? t(agent.id === 'openfilm' ? 'settings.agents.openfilmSwitch' : 'settings.agents.switchConfirm').replaceAll('{name}', agent.name)
                    : t('settings.agents.switchElsewhere').replaceAll('{name}', agent.name).replace('{where}', where)}
                </p>
                <div className="flex justify-end gap-1.5">
                  <SettingsButton variant="quiet" onClick={() => setSwitching(null)}>{t('settings.agents.cancel')}</SettingsButton>
                  <SettingsButton variant="primary" onClick={() => {
                    setSwitching(null);
                    act(agent.id, () => (switchHow === 'here' ? host.switchAccount!(agent.id) : host.connect(agent.id)));
                  }}>
                    {switchHow === 'here' ? t('settings.agents.switchRun') : t('settings.agents.switchDone')}
                  </SettingsButton>
                </div>
              </SettingsInset>
            ) : null}
            {agent.status === 'waiting' ? (
              <p className="text-[14.5px] leading-relaxed text-[var(--text-muted)]">
                {t(WAITING_HINTS[agent.id] ?? 'settings.agents.waitingHint')}{' '}
                <button type="button" disabled={busy === agent.id} onClick={() => act(agent.id, () => host.connect(agent.id))} className="underline underline-offset-2 hover:text-[var(--text)]">{t('settings.agents.startAgain')}</button>
              </p>
            ) : null}
          </div>
        ) : null}
      </SettingsItem>
    );
  };

  const list = agents ?? [];
  const dialogStatus = (agent: HostAgent) => {
    const connected = agent.status === 'ready' && !agent.connectionIssue;
    const text = connected ? t('settings.agents.ready') : statusLine(agent);
    const account = accountLine(agent);
    return text ? <span className="min-w-0 max-w-full truncate text-[var(--text-muted)]" title={account ?? undefined}>
      {connected ? <span className="mr-1.5 inline-block h-1.5 w-1.5 rounded-full bg-[var(--ok)] align-middle" aria-hidden /> : null}
      {text}{account ? <span className="text-[var(--text-faint)]"> · {account}</span> : null}
    </span> : null;
  };
  const helpAgent = list.find((agent) => agent.id === help);
  const helpDiagnosis = diagnosis?.id === help ? diagnosis : null;
  const helpError = helpAgent ? error?.id === help ? error.text : helpAgent.error ?? (helpAgent.problem ? `${t('settings.agents.unreadable')} ${helpAgent.problem}` : undefined) : undefined;
  const byId = (id: HostAgentId) => list.find((a) => a.id === id);
  /* always listed: Codex, Claude Code and OpenFilm; the others appear here once switched on */
  const always = (['codex', 'claude', 'openfilm'] as const).map(byId).filter((a): a is HostAgent => Boolean(a));
  const others = list.filter((a) => OWN.includes(a.id) && !always.includes(a));
  const more = others.filter((a) => !a.shown).sort((a, b) => (MORE_ORDER[a.id] ?? 2) - (MORE_ORDER[b.id] ?? 2));
  const openfilmAgent = byId('openfilm');
  return (
    <SettingsPage note={t('settings.agents.intro')}>
      <div className="mb-3 flex justify-end gap-2">
        {host.checkUpdates ? <SettingsButton variant="quiet" disabled={checkingUpdates} aria-busy={checkingUpdates} onClick={() => void checkUpdates()}>
          <RefreshCw size={15} className={checkingUpdates ? 'animate-spin' : ''} />{t('settings.agents.updates.checkAll')}
        </SettingsButton> : null}
        <SettingsButton variant="quiet" disabled={refreshing} aria-busy={refreshing} onClick={refreshAgents}><RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} />{t('settings.agents.refreshCheck')}</SettingsButton>
      </div>
      {refreshError ? <p role="alert" className={settingsError}>{refreshError}</p> : null}
      <SettingsGroup title={t('settings.agents.groupYours')} footnote={t('settings.agents.showHint')}>
        {[...always, ...others.filter((a) => a.shown)].map((a) => row(a))}
      </SettingsGroup>
      {more.length ? <SettingsGroup title={t('settings.agents.groupMore')}>{more.map((a) => row(a, false))}</SettingsGroup> : null}
      {openfilmOpen && openfilmAgent ? <OpenFilmAgentDialog agent={openfilmAgent} onClose={() => setOpenfilmOpen(false)}
        connectionStatus={dialogStatus(openfilmAgent)}
        connectionError={error?.id === 'openfilm' ? error.text : openfilmAgent.error}
        actions={openfilmAgent.status === 'ready' ? <>
          <SettingsLinkButton href={`https://${PROVIDER_SITES.openfilm}/account`}>{t('settings.providers.account')}<ExternalLink size={12} /></SettingsLinkButton>
          <SettingsButton variant="quiet" disabled={busy === 'openfilm'} title={t('settings.agents.openfilmDisconnect')}
            onClick={() => act('openfilm', () => host.disconnect('openfilm'))}>{t('settings.providers.disconnect')}</SettingsButton>
        </> : action(openfilmAgent)} /> : null}
      {helpAgent ? <AgentConnectionHelp key={helpAgent.id} agent={helpAgent}
        actions={action(helpAgent, always.includes(helpAgent) || helpAgent.shown, true)} connectionStatus={dialogStatus(helpAgent)}
        status={helpAgent.status === 'ready' && !helpAgent.connectionIssue ? t('settings.agents.ready') : statusLine(helpAgent)}
        report={helpDiagnosis?.report ?? null} checking={Boolean(helpDiagnosis?.checking)}
        hint={helpDiagnosis?.report ? hintOf(helpDiagnosis.report) : null} error={helpError} notice={notice?.id === helpAgent.id ? notice.text : undefined} copied={helpDiagnosis?.copied}
        onClose={() => setHelp(null)} onCheck={host.diagnose ? () => diagnose(helpAgent) : undefined}
        onLocate={host.locate && ['missing', 'off'].includes(helpAgent.status) ? () => locate(helpAgent) : undefined}
        onCopy={helpDiagnosis?.report ? () => copyReport(helpDiagnosis.report!, helpAgent.id) : undefined} /> : null}
    </SettingsPage>
  );
}

/**
 * The MCP servers the person added to an agent themselves: how many are used in the app, and on
 * asking, a switch for each (its maker's own are always on). An agent that cannot be told says it uses them all.
 * None: nothing shown.
 */
function AgentMcp({ agent }: { agent: HostAgent }) {
  const t = useT();
  const host = studioHost?.agents;
  type Item = { name: string; detail: string; allowed: boolean };
  const [listing, setListing] = React.useState<{ filtered: boolean; items: Item[] } | null>(null);
  const [open, setOpen] = React.useState(false);
  const load = React.useCallback(() => {
    const read = host?.mcp?.(agent.id).then((r) => ({ filtered: r.filtered, items: r.servers }));
    void read?.then(setListing).catch(() => {});
  }, [host, agent.id]);
  React.useEffect(load, [load]);
  const allowIt = host?.allowMcp;
  if (!allowIt || !listing?.items.length) return null;
  const name = agent.name;
  const key = (k: string) => t(`settings.agents.mcp${k}`);
  if (!listing.filtered) {
    return <p className="text-[13.5px] leading-relaxed text-[var(--text-muted)]">{key('Unfiltered').replace('{agent}', name).replace('{n}', String(listing.items.length))}</p>;
  }
  const on = listing.items.filter((i) => i.allowed).length;
  const allow = (item: string, allowed: boolean) => {
    setListing((l) => (l ? { ...l, items: l.items.map((i) => (i.name === item ? { ...i, allowed } : i)) } : l));
    void allowIt(agent.id, item, allowed).finally(load);
  };
  return (
    <div className="flex flex-col gap-2">
      <p className="text-[13.5px] leading-relaxed text-[var(--text-muted)]">
        {key('Summary').replace('{n}', String(listing.items.length)).replace('{on}', String(on))}{' '}
        <button type="button" onClick={() => setOpen((o) => !o)} className="underline underline-offset-2 hover:text-[var(--text)]">
          {open ? t('settings.agents.mcpDone') : t('settings.agents.mcpManage')}
        </button>
      </p>
      {open ? (
        <SettingsInset>
          <p className="text-[13px] leading-relaxed text-[var(--text-faint)]">{key('Note').replaceAll('{agent}', name)}</p>
          {listing.items.map((item) => (
            <div key={item.name} className="flex items-center gap-3">
              <div className="min-w-0 flex-1">
                <div className="truncate text-[14px] text-[var(--text)]">{item.name}</div>
                {item.detail ? <div className="line-clamp-2 text-[12.5px] leading-snug text-[var(--text-faint)]">{item.detail}</div> : null}
              </div>
              <SettingsSwitch checked={item.allowed} label={key('Allow').replace('{name}', item.name)} onChange={(v) => allow(item.name, v)} />
            </div>
          ))}
        </SettingsInset>
      ) : null}
    </div>
  );
}

