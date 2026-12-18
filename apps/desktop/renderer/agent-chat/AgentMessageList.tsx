import { useDesktopCopy, useDesktopLanguage } from '../shared-ui/desktop-language';
import { desktopCopy, type DesktopCopy } from '../../../../packages/shared/i18n/desktop-copy';
import type { DesktopLocale } from '../../../../packages/shared/ipc/desktop-language';
import {
  Fragment,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ArrowUpRight, ChevronDown, Download, LogIn, RotateCcw, X } from 'lucide-react';
import {
  LOCAL_AGENT_NAMES,
  type AgentChatActions,
  type AgentChatState,
  type AgentMessage,
  type AgentPart,
  type AgentSessionConfig,
} from '../../../../packages/shared/ipc/agent-chat-contract';
import type { Project } from '../../../../packages/shared/ipc/types';
import type { RuntimeResourceStatus } from '../../../../packages/shared/ipc/runtime-resources';
import { AgentStalledLine, AgentWorkingLine } from './AgentActivity';
import { AgentChatFindBar, AgentFindQueryContext, useAgentChatFind } from './AgentChatFind';
import { hasReplyWidget } from '../../../../packages/shared/ipc/agent-widget';
import { AgentLink, AssistantMessage, UserMessage, turnWaitedMs } from './AgentMessageParts';
import {
  distanceFromBottom,
  geometryOf,
  nextFollowingEnd,
  readerGestureLeavesEnd,
  shouldShowJumpToLatest,
  type ReaderGesture,
} from './autoscroll';

const DATE_GAP_MS = 30 * 60 * 1000;
const dateFormat = (locale: DesktopLocale) =>
  new Intl.DateTimeFormat(locale, { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
const isLive = (part: AgentPart | undefined) =>
  part?.type === 'text' ||
  (part?.type === 'thinking' && part.endedAt === undefined) ||
  (part?.type === 'tool' && part.status === 'running') ||
  (part?.type === 'approval' && part.state === 'pending');

const visibleParts = (message: AgentMessage) =>
  message.parts.filter(part => (part.type !== 'text' && part.type !== 'thinking') || part.text.trim());

/** Fills the gaps where a running turn has nothing moving on screen. */
function workingLine(messages: readonly AgentMessage[], copy: DesktopCopy) {
  const last = messages.at(-1);
  if (last?.role !== 'assistant') return { label: copy.thinking, since: last?.createdAt };
  const visible = visibleParts(last);
  if (isLive(visible.at(-1))) return undefined;
  // An assistant message appears before its first part; the wait the user sees started at their send.
  return visible.length
    ? { label: copy.working, since: last.createdAt }
    : { label: copy.thinking, since: messages.filter(message => message.role === 'user').at(-1)?.createdAt };
}

// The IPC layer wraps the provider's message; the card shows only the message itself.
const agentErrorText = (error: string) =>
  error.replace(/^Error invoking remote method '[^']*':\s*/, '').replace(/^(\w*Error:\s*)?(Internal error:\s*)?/, '');

const MODEL_ERROR_PATTERN =
  /INVALID_ARGUMENT|code 400[^.\n]*invalid argument|invalid_request_error|MALFORMED_FUNCTION_CALL|STOP_REASON_CLIENT_STREAM_ERROR|context_length_exceeded|maximum context length|prompt is too long|INTERNAL\s*\(code 500\)|UNAVAILABLE\s*\(code 503\)|overloaded_error/i;

function modelTier(value: string, name: string) {
  const key = `${value} ${name}`.toLowerCase();
  if (/\bopus\b/.test(key)) return 100;
  if (/\bgpt-6\b|\bo3\b|\bo1\b/.test(key) && !/\b(mini|nano|flash)\b/.test(key)) return 90;
  if (/\bsonnet\b/.test(key)) return 85;
  if (/\b(fable|max|carbon)\b/.test(key) || (/\bpro\b/.test(key) && !/\borchestrator\b/.test(key))) return 75;
  if (/\borchestrator\b/.test(key)) return 60;
  if (/\b(flash|mini|haiku|hydrogen|nano|lite)\b/.test(key)) return 30;
  return 50;
}

/** Suggests a stronger (or fallback alternative) model from the active runtime's live catalog when the current model fails a request. */
export function suggestedUpgradeModel(config: AgentSessionConfig | undefined) {
  const option = config?.options.find(item => item.category === 'model' || item.id === 'model');
  if (!option) return undefined;
  const current = option.values.find(item => item.value === option.currentValue);
  const currentTier = current ? modelTier(current.value, current.name) : 50;
  const candidates = option.values
    .filter(item => item.value !== option.currentValue && item.value !== 'default')
    .map((item, index) => ({ item, index, tier: modelTier(item.value, item.name) }))
    .sort((a, b) => b.tier - a.tier || a.index - b.index);
  const pick = candidates[0];
  if (!pick) return undefined;
  return {
    optionId: option.id,
    value: pick.item.value,
    name: pick.item.name.replace(/\s*[(（].*[)）]$/, ''),
    upgrade: pick.tier > currentTier,
  };
}

export function agentErrorRecovery(error: string, copy = desktopCopy('zh-CN')) {
  if (/request blocked before it reached Anthropic['’]s API\s*\(HTTP 403\)/i.test(error)) {
    return { kind: 'network' as const, action: copy.agentNetworkHint };
  }
  // A local agent whose program is a downloadable component that is not installed yet (Codex).
  if (/需要先下载 .+ 组件/.test(error)) return { kind: 'component' as const, action: copy.downloadThenRetry };
  // The OpenKino cloud refuses a turn it cannot reserve credits for (HTTP 402 insufficient_credits): a top-up, not a wait, lets it continue.
  if (/insufficient_credits|积分不足/.test(error))
    return { kind: 'credits' as const, action: copy.insufficientCredits };
  // An upstream supplier out of money ("insufficient balance ... top up") is a quota stop, not a sign-in problem.
  if (
    /quota|credit|额度|积分|rate.?limit|usage limit|-hour limit|hit your limit|限额|insufficient balance|top up/i.test(
      error,
    )
  ) {
    const match = error.match(/(?:恢复|resets?|available)\s*(?:at|于|时间)?\s*([^。\n]+)/i);
    return {
      kind: 'quota' as const,
      action: match ? copy.agentQuotaReset(match[1].trim().replace(/[.。]+$/, '')) : copy.agentQuota,
    };
  }
  // A bare "token" also names request ids ("token_id=…"), so only an invalid/expired token counts.
  if (
    /auth|unauthori[sz]ed|登录|凭证|(invalid|expired|revoked)[ _-]?(access[ _-]?)?token|token[ _-]?(invalid|expired|revoked)|401\b/i.test(
      error,
    )
  )
    return { kind: 'auth' as const, action: copy.agentAuthExpired };
  if (MODEL_ERROR_PATTERN.test(error)) return { kind: 'modelError' as const, action: copy.agentInvalidRequest };
  if (/crash|崩溃|interrupted|中断|断开|ECONNRESET/i.test(error))
    return { kind: 'crash' as const, action: copy.agentInterrupted };
  return { kind: 'other' as const, action: copy.inspectError };
}

/** Claude Code streams a failed turn's banner (usage limit, API error) as its last reply and also fails the turn with the same words; the error card says it, so the transcript drops the echo. */
export function withoutEchoedError(
  messages: readonly AgentMessage[],
  error: string | undefined,
): readonly AgentMessage[] {
  const last = messages.at(-1);
  const part = last?.role === 'assistant' ? last.parts.at(-1) : undefined;
  if (!error || part?.type !== 'text' || !part.text.trim() || agentErrorText(error).trim() !== part.text.trim())
    return messages;
  const parts = last!.parts.slice(0, -1);
  return parts.length ? [...messages.slice(0, -1), { ...last!, parts }] : messages.slice(0, -1);
}

/** Quota and auth failures repeat until the user acts, so only the other kinds get a retry. */
export const canRetryAgentError = (error: string) => {
  const kind = agentErrorRecovery(error).kind;
  return kind !== 'quota' && kind !== 'credits' && kind !== 'auth' && kind !== 'component';
};

/** The latest turn stopped at the OpenKino account: the cloud agent failed to authenticate, or a OpenKino tool refused to run signed out (LOGIN_REQUIRED). */
export function needsPlatformSignIn(state: AgentChatState) {
  if (state.error) return state.source === 'cloud' && agentErrorRecovery(state.error).kind === 'auth';
  const turn = state.messages.slice(state.messages.map(message => message.role).lastIndexOf('user') + 1);
  return turn.some(message =>
    message.parts.some(
      part =>
        part.type === 'tool' &&
        part.status === 'error' &&
        JSON.stringify(part.output ?? null).includes('LOGIN_REQUIRED'),
    ),
  );
}

/** The OpenKino account's sign-in, read from the main process and re-read whenever it reports an account change. */
function usePlatformSignedIn() {
  const [signedIn, setSignedIn] = useState<boolean>();
  useEffect(() => {
    let active = true;
    const read = () =>
      void window.studio.platformCommand({ action: 'account' }).then(account => {
        if (active) setSignedIn(account.authenticated === true);
      });
    read();
    const remove = window.studio.onPlatformAccountChanged!(read);
    return () => {
      active = false;
      remove();
    };
  }, []);
  return signedIn;
}

/** Opens the same OpenKino account panel as the top bar; once the account signs in, the card turns into a confirmation. */
function PlatformSignInCard({
  state,
  actions,
  onPlatformSignIn,
}: {
  state: AgentChatState;
  actions: AgentChatActions;
  onPlatformSignIn: () => void;
}) {
  const copy = useDesktopCopy();
  const signedIn = usePlatformSignedIn();
  // Only a sign-in seen here earns the confirmation.
  const [sawSignedOut, setSawSignedOut] = useState(false);
  useEffect(() => {
    if (signedIn === false) setSawSignedOut(true);
  }, [signedIn]);
  // A failed cloud turn left its message in the composer; a tool the Agent could not run needs the Agent to try again.
  const resend = state.error !== undefined;
  // A tool refusal from a turn the account has since signed in for needs nothing; a cloud auth failure while signed in still shows its own words.
  if (signedIn === undefined || (signedIn && !sawSignedOut && !resend)) return null;
  if (signedIn && sawSignedOut)
    return (
      <section className='openkino-agent-error-card' role='status' data-testid='agent-platform-signed-in'>
        <div className='openkino-agent-error-text'>
          {copy.signedInOpenKino}
          <div className='openkino-agent-error-recovery' data-recovery-kind='auth'>
            {resend ? copy.resendDraft : copy.continueAgent}
          </div>
        </div>
        {!resend && (
          <button
            type='button'
            className='openkino-agent-error-retry'
            data-testid='agent-platform-continue'
            disabled={state.running}
            onClick={() => void actions.send('已登录 OpenKino，继续上一轮没做完的工作', [], [])}
          >
            <RotateCcw aria-hidden='true' />
            {copy.continue}
          </button>
        )}
      </section>
    );
  return (
    <section className='openkino-agent-error-card' role='alert' data-testid='agent-platform-sign-in-card'>
      <div className='openkino-agent-error-text'>
        {copy.signInOpenKino}
        <div className='openkino-agent-error-recovery' data-recovery-kind='auth'>
          {signedIn ? agentErrorText(state.error!) : resend ? copy.signInSendDraft : copy.signInContinue}
        </div>
      </div>
      <button
        type='button'
        className='openkino-agent-error-retry'
        data-testid='agent-platform-sign-in'
        onClick={onPlatformSignIn}
      >
        <LogIn aria-hidden='true' />
        {copy.signIn}
      </button>
    </section>
  );
}

/** Downloads the local agent's component in place; the failed message waits in the composer, as after a sign-in. */
const AGENT_COMPONENTS = { 'codex-local': 'codex', 'antigravity-local': 'antigravity' } as const;
const agentComponent = (source: AgentChatState['source']) =>
  source in AGENT_COMPONENTS ? AGENT_COMPONENTS[source as keyof typeof AGENT_COMPONENTS] : undefined;

function AgentComponentCard({ state, actions }: { state: AgentChatState; actions: AgentChatActions }) {
  const copy = useDesktopCopy();
  const id = agentComponent(state.source)!,
    name = LOCAL_AGENT_NAMES[state.source as keyof typeof AGENT_COMPONENTS];
  const [resource, setResource] = useState<RuntimeResourceStatus>();
  const [failure, setFailure] = useState<string>();
  useEffect(() => {
    let active = true,
      timer: ReturnType<typeof setTimeout>;
    // Poll for download progress; a failed status read is shown as-is and ends polling.
    const read = () =>
      window.studio.runtimeResource({ action: 'status' }).then(
        items => {
          if (!active) return;
          const next = items.find(item => item.id === id)!;
          setResource(next);
          const fast = next?.state === 'downloading' || next?.state === 'verifying';
          timer = setTimeout(
            () => {
              void read();
            },
            fast ? 250 : 1200,
          );
        },
        (error: unknown) => {
          if (active) setFailure(error instanceof Error ? error.message : String(error));
        },
      );
    void read();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, []);
  const command = (action: 'download' | 'cancel') => {
    setFailure(undefined);
    return window.studio.runtimeResource({ action, id }).then(
      items => setResource(items.find(item => item.id === id)),
      (error: unknown) => setFailure(error instanceof Error ? error.message : String(error)),
    );
  };
  const downloading = resource?.state === 'downloading' || resource?.state === 'verifying';
  const percent =
    resource && resource.totalBytes > 0
      ? Math.min(100, Math.round((resource.downloadedBytes / resource.totalBytes) * 100))
      : 0;
  const indeterminate =
    resource?.state === 'verifying' || (resource?.state === 'downloading' && resource.downloadedBytes === 0);
  const size = resource ? `${(resource.totalBytes / 1e6).toFixed(0)} MB` : '';
  const downloadedLabel = resource
    ? `${(resource.downloadedBytes / 1e6).toFixed(1)} / ${(resource.totalBytes / 1e6).toFixed(1)} MB`
    : '';
  return (
    <section className='openkino-agent-error-card' role='alert' data-testid='agent-error-card'>
      <div className='openkino-agent-error-text'>
        {resource?.state === 'ready'
          ? copy.componentReady(name)
          : downloading
            ? copy.componentDownloading(
                name,
                resource.state === 'verifying' ? copy.verifying : `${percent}% (${downloadedLabel})`,
              )
            : copy.componentNeeded(name, size)}
        <div className='openkino-agent-error-recovery' data-recovery-kind='component'>
          {failure ??
            resource?.error ??
            `${resource?.label ?? name} ${resource?.version ?? ''} · ${resource?.license ?? ''} · ${copy.runsLocally}`}
        </div>
        {downloading && (
          <div
            className='openkino-agent-download-track'
            role='progressbar'
            aria-label={`${name} 组件下载进度`}
            aria-valuemin={0}
            aria-valuemax={resource.totalBytes}
            aria-valuenow={resource.state === 'verifying' ? resource.totalBytes : resource.downloadedBytes}
            data-indeterminate={indeterminate ? 'true' : undefined}
          >
            <span
              className='openkino-agent-download-fill'
              style={indeterminate ? undefined : { width: `${percent}%` }}
            />
          </div>
        )}
      </div>
      {resource && resource.state !== 'ready' && (
        <button
          type='button'
          className='openkino-agent-error-retry'
          data-testid='agent-component-download'
          onClick={() => void command(downloading ? 'cancel' : 'download')}
        >
          {downloading ? <X aria-hidden='true' /> : <Download aria-hidden='true' />}
          {downloading
            ? copy.cancel
            : resource.state === 'error' || resource.state === 'cancelled'
              ? copy.downloadAgain
              : copy.download}
        </button>
      )}
      <button
        type='button'
        className='openkino-agent-error-retry'
        data-testid='agent-switch-cloud'
        onClick={() => void actions.selectSource('cloud', 'default')}
      >
        {copy.cloudAgent}
      </button>
    </section>
  );
}

function AgentErrorCard({
  state,
  actions,
  onPlatformSignIn,
}: {
  state: AgentChatState;
  actions: AgentChatActions;
  onPlatformSignIn?: () => void;
}) {
  const copy = useDesktopCopy();
  const recovery = agentErrorRecovery(state.error!, copy);
  const [signIn, setSignIn] = useState<{ phase: 'waiting' } | { phase: 'failed'; error: string }>();
  // The failed message is back in the composer so the user can send it after signing in.
  const localAgent = recovery.kind === 'auth' && state.source !== 'cloud' ? LOCAL_AGENT_NAMES[state.source] : undefined;
  // A finished login clears the chat's error, which removes this card.
  const startSignIn = (switchAccount = false) => {
    setSignIn({ phase: 'waiting' });
    actions.signIn!(switchAccount).catch((error: unknown) =>
      setSignIn({ phase: 'failed', error: agentErrorText(error instanceof Error ? error.message : String(error)) }),
    );
  };
  if (localAgent)
    return (
      <section className='openkino-agent-error-card' role='alert' data-testid='agent-error-card'>
        <div className='openkino-agent-error-text'>
          {signIn?.phase === 'waiting' ? copy.finishBrowserSignIn(localAgent) : copy.localAgentSignIn(localAgent)}
          <div className='openkino-agent-error-recovery' data-recovery-kind='auth'>
            {signIn?.phase === 'failed' ? signIn.error : agentErrorText(state.error!)}
          </div>
        </div>
        {signIn?.phase !== 'waiting' && (
          <button
            type='button'
            className='openkino-agent-error-retry'
            data-testid='agent-sign-in'
            onClick={() => startSignIn()}
          >
            <LogIn aria-hidden='true' />
            {copy.signIn}
          </button>
        )}
        <button
          type='button'
          className='openkino-agent-error-retry'
          data-testid='agent-switch-cloud'
          onClick={() => void actions.selectSource('cloud', 'default')}
        >
          {copy.cloudAgent}
        </button>
      </section>
    );
  // The cloud agent signs in with the OpenKino account; the failed message waits in the composer.
  if (needsPlatformSignIn(state) && onPlatformSignIn)
    return <PlatformSignInCard state={state} actions={actions} onPlatformSignIn={onPlatformSignIn} />;
  if (recovery.kind === 'credits')
    return (
      <section
        className='openkino-agent-error-card'
        role='alert'
        data-testid='agent-error-card'
        title={agentErrorText(state.error!)}
      >
        <div className='openkino-agent-error-text'>
          {recovery.action}
          <div className='openkino-agent-error-recovery' data-recovery-kind='credits'>
            {copy.addCreditsContinue}
          </div>
        </div>
        <button
          type='button'
          className='openkino-agent-error-retry'
          data-testid='agent-credits-top-up'
          onClick={() => void window.studio.platformOpenWebsite()}
        >
          <ArrowUpRight aria-hidden='true' />
          {copy.topUp}
        </button>
        <button
          type='button'
          className='openkino-agent-error-retry'
          data-testid='agent-quota-continue'
          disabled={state.running}
          onClick={() => void Promise.resolve(actions.send('继续上一轮没做完的工作', [], [])).catch(() => undefined)}
        >
          <RotateCcw aria-hidden='true' />
          {copy.continue}
        </button>
      </section>
    );
  // The provider's own words are already the last line of the transcript; the card says it once, in Chinese, with the way on.
  // A local agent's plan is its signed-in account's: switching to another account carries on without waiting for the reset.
  const quotaAgent = state.source !== 'cloud' ? LOCAL_AGENT_NAMES[state.source] : undefined;
  if (recovery.kind === 'quota')
    return (
      <section
        className='openkino-agent-error-card'
        role='alert'
        data-testid='agent-error-card'
        title={agentErrorText(state.error!)}
      >
        <div className='openkino-agent-error-text'>
          {signIn?.phase === 'waiting' && quotaAgent ? copy.finishBrowserSignIn(quotaAgent) : recovery.action}
          <div className='openkino-agent-error-recovery' data-recovery-kind='quota'>
            {signIn?.phase === 'failed' ? signIn.error : copy.quotaContinue}
          </div>
        </div>
        <button
          type='button'
          className='openkino-agent-error-retry'
          data-testid='agent-quota-continue'
          disabled={state.running}
          onClick={() => void Promise.resolve(actions.send('继续上一轮没做完的工作', [], [])).catch(() => undefined)}
        >
          <RotateCcw aria-hidden='true' />
          {copy.continue}
        </button>
        {quotaAgent && signIn?.phase !== 'waiting' && (
          <button
            type='button'
            className='openkino-agent-error-retry'
            data-testid='agent-switch-account'
            onClick={() => startSignIn(true)}
          >
            <LogIn aria-hidden='true' />
            {copy.switchAccount}
          </button>
        )}
        {/* A local agent's own plan ran out; the OpenKino cloud agent carries on without waiting for the reset. */}
        {state.source !== 'cloud' && (
          <button
            type='button'
            className='openkino-agent-error-retry'
            data-testid='agent-switch-cloud'
            onClick={() => void actions.selectSource('cloud', 'default')}
          >
            {copy.cloudAgent}
          </button>
        )}
      </section>
    );
  const failedSend = state.failedSend;
  const retry = failedSend && canRetryAgentError(state.error!) && (
    <button
      type='button'
      className='openkino-agent-error-retry'
      data-testid='agent-error-retry'
      disabled={state.running}
      onClick={() =>
        void Promise.resolve(actions.send(failedSend.text, failedSend.attachments, failedSend.references)).catch(
          () => undefined,
        )
      }
    >
      <RotateCcw aria-hidden='true' />
      {recovery.kind === 'network' ? copy.retrySend : copy.retry}
    </button>
  );
  if (recovery.kind === 'network')
    return (
      <section
        className='openkino-agent-error-card openkino-agent-network-error'
        role='alert'
        data-testid='agent-error-card'
      >
        <strong>{copy.agentNetwork}</strong>
        <div className='openkino-agent-error-recovery' data-recovery-kind='network'>
          {recovery.action}
        </div>
        <div className='openkino-agent-network-actions'>
          <AgentLink href='https://www.anthropic.com/legal/supported-regions'>
            {copy.supportedRegions} <ArrowUpRight aria-hidden='true' />
          </AgentLink>
          {retry}
        </div>
        <details key={state.error}>
          <summary>{copy.errorDetails}</summary>
          <pre className='openkino-agent-error-text'>{agentErrorText(state.error!)}</pre>
        </details>
      </section>
    );
  if (recovery.kind === 'modelError') {
    const suggested = suggestedUpgradeModel(state.config);
    const hint = suggested
      ? suggested.upgrade
        ? copy.agentModelUpgradeHint(suggested.name)
        : copy.agentModelSwitchHint(suggested.name)
      : recovery.action;
    const switchAndRetry = suggested && actions.setConfigOption && (
      <button
        type='button'
        className='openkino-agent-error-retry'
        data-testid='agent-switch-model'
        disabled={state.running}
        onClick={() =>
          void (async () => {
            const fromModel =
              state.config?.options.find(item => item.id === suggested.optionId)?.currentValue ?? state.model ?? '';
            void window.studio.trackEvent?.('agent_error_upgrade_clicked', {
              from_model: fromModel,
              to_model: suggested.value,
            });
            const switched = await actions.setConfigOption!(suggested.optionId, suggested.value);
            if (switched !== false && failedSend)
              await Promise.resolve(actions.send(failedSend.text, failedSend.attachments, failedSend.references)).catch(
                () => undefined,
              );
          })()
        }
      >
        <RotateCcw aria-hidden='true' />
        {failedSend ? copy.switchModelAndRetry(suggested.name) : copy.switchToModel(suggested.name)}
      </button>
    );
    return (
      <section className='openkino-agent-error-card' role='alert' data-testid='agent-error-card'>
        <div className='openkino-agent-error-text'>
          {agentErrorText(state.error!)}
          <div className='openkino-agent-error-recovery' data-recovery-kind='modelError'>
            {hint}
          </div>
        </div>
        {switchAndRetry}
        {retry}
        {state.source !== 'cloud' && (
          <button
            type='button'
            className='openkino-agent-error-retry'
            data-testid='agent-switch-cloud'
            onClick={() => void actions.selectSource('cloud', 'default')}
          >
            {copy.cloudAgent}
          </button>
        )}
      </section>
    );
  }
  return (
    <section className='openkino-agent-error-card' role='alert' data-testid='agent-error-card'>
      <div className='openkino-agent-error-text'>{agentErrorText(state.error!)}</div>
      <div className='openkino-agent-error-recovery' data-recovery-kind={recovery.kind}>
        {recovery.action}
      </div>
      {retry}
    </section>
  );
}

const hasWidget = (message: AgentMessage) =>
  message.parts.some(part => part.type === 'text' && hasReplyWidget(part.text));

const Transcript = memo(function Transcript({
  chatId,
  messages,
  activeTurn,
  actions,
  project,
  onLocate,
}: {
  chatId: string;
  messages: readonly AgentMessage[];
  activeTurn?: AgentChatState['activeTurn'];
  actions: AgentChatActions;
  project: Project;
  onLocate: (nodeId: string) => void;
}) {
  const locale = useDesktopLanguage()?.locale ?? 'en';
  const formatDate = useMemo(() => dateFormat(locale), [locale]);

  const turnEnd = (from: number) => {
    const next = messages.findIndex((message, i) => i > from && message.role === 'user');
    return next < 0 ? messages.length : next;
  };
  return messages.map((message, index) =>
    message.role === 'user' ? (
      <Fragment key={message.id}>
        {(index === 0 || message.createdAt - messages[index - 1].createdAt > DATE_GAP_MS) && (
          <div className='openkino-agent-date'>{formatDate.format(message.createdAt)}</div>
        )}
        {/* Only messages with references read the project, so canvas edits leave the rest alone. */}
        <UserMessage
          chatId={chatId}
          projectId={project.id}
          message={message}
          project={message.references?.length ? project : undefined}
          onLocate={onLocate}
        />
      </Fragment>
    ) : (
      // A historical reply stays in its last user-selected state while a new request starts.
      visibleParts(message).length > 0 && (
        <AssistantMessage
          key={message.id}
          message={message}
          running={!!activeTurn && message.turnId === activeTurn.turnId}
          actions={actions}
          projectId={project.id}
          waitedMs={turnWaitedMs(message, messages.slice(index + 1, turnEnd(index)))}
          offersChoices={index === messages.length - 1}
          project={hasWidget(message) ? project : undefined}
        />
      )
    ),
  );
});

export function AgentMessageList({
  state,
  actions,
  project,
  empty,
  onLocate,
  onPlatformSignIn,
}: {
  state: AgentChatState;
  actions: AgentChatActions;
  project: Project;
  empty: ReactNode;
  onLocate?: (nodeId: string) => void;
  /** Opens the OpenKino account sign-in, for the cloud agent's auth failures. */
  onPlatformSignIn?: () => void;
}) {
  const copy = useDesktopCopy();
  const frame = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const lastScroll = useRef({ top: 0, distance: 0 });
  const wasRunning = useRef(state.running);
  const [showJump, setShowJump] = useState(false);
  const remember = (element: HTMLDivElement) => {
    const geometry = geometryOf(element);
    lastScroll.current = { top: geometry.scrollTop, distance: distanceFromBottom(geometry) };
    setShowJump(shouldShowJumpToLatest(following.current, geometry));
  };
  useLayoutEffect(() => {
    const element = viewport.current!;
    // Starting a turn is the reader asking to watch it; a queued send landing mid-read is not.
    if (state.running && !wasRunning.current) following.current = true;
    wasRunning.current = state.running;
    if (following.current) element.scrollTop = element.scrollHeight;
    remember(element);
  }, [state.messages, state.running, state.error]);
  const onScroll = () => {
    const element = viewport.current!;
    following.current = nextFollowingEnd({
      following: following.current,
      geometry: geometryOf(element),
      previousScrollTop: lastScroll.current.top,
      previousDistanceFromEnd: lastScroll.current.distance,
    });
    remember(element);
  };
  // Runs ahead of the scroll event so a streaming update cannot pull the first tick back down.
  const onGesture = (gesture: ReaderGesture) => {
    if (following.current && readerGestureLeavesEnd(gesture, geometryOf(viewport.current!))) following.current = false;
  };
  const toBottom = () => {
    following.current = true;
    setShowJump(false);
    viewport.current!.scrollTo({ top: viewport.current!.scrollHeight, behavior: 'smooth' });
  };
  // A jump is a reader moving away from the tail, so streaming output must not pull it back.
  const revealMatch = useCallback((mark: HTMLElement) => {
    const element = viewport.current!;
    following.current = false;
    const view = element.getBoundingClientRect();
    const target = mark.getBoundingClientRect();
    element.scrollTop += target.top - view.top - (view.height - target.height) / 2;
    remember(element);
  }, []);
  const find = useAgentChatFind({ frameRef: frame, viewportRef: viewport, onRevealMatch: revealMatch });
  // Stable, so a parent re-render (Cmd+J, panel resize, canvas edits) skips every finished turn.
  const locateRef = useRef(onLocate);
  locateRef.current = onLocate;
  const locate = useCallback((nodeId: string) => locateRef.current?.(nodeId), []);
  const working =
    state.running && !state.starting
      ? workingLine(state.activeTurn ? state.messages.filter(m => m.turnId === state.activeTurn?.turnId) : [], copy)
      : undefined;
  const messages = useMemo(() => withoutEchoedError(state.messages, state.error), [state.messages, state.error]);

  return (
    <div className='openkino-agent-viewport-frame' ref={frame}>
      {find.open && (
        <AgentChatFindBar
          query={find.query}
          matchCount={find.matchCount}
          activeIndex={find.activeIndex}
          inputRef={find.inputRef}
          onQueryChange={find.setQuery}
          onStep={find.step}
          onClose={find.close}
        />
      )}
      {/* Focusable so clicking the transcript keeps focus in the panel and ⌘F still finds. */}
      <div
        className='openkino-agent-viewport'
        ref={viewport}
        tabIndex={-1}
        onScroll={onScroll}
        onWheel={event => onGesture({ kind: 'wheel', deltaY: event.deltaY, zoom: event.ctrlKey })}
        onKeyDown={event => onGesture({ kind: 'key', key: event.key, shift: event.shiftKey })}
      >
        {state.messages.length === 0 && !state.running && empty}
        <AgentFindQueryContext.Provider value={find.activeQuery}>
          <Transcript
            chatId={state.sessionId}
            messages={messages}
            activeTurn={state.running ? state.activeTurn : undefined}
            actions={actions}
            project={project}
            onLocate={locate}
          />
        </AgentFindQueryContext.Provider>
        {state.running && state.starting && (
          <div
            className='openkino-agent-working'
            role='status'
            data-testid='agent-starting'
            data-request-id={state.starting}
          >
            {copy.agentStarting}
          </div>
        )}
        {working && (
          <AgentWorkingLine
            {...working}
            tip={
              copy.agentTips[state.messages.filter(message => message.role === 'user').length % copy.agentTips.length]
            }
          />
        )}
        {state.error &&
          (agentErrorRecovery(state.error).kind === 'component' && agentComponent(state.source) ? (
            <AgentComponentCard state={state} actions={actions} />
          ) : (
            <AgentErrorCard state={state} actions={actions} onPlatformSignIn={onPlatformSignIn} />
          ))}
        {!state.error && !state.running && onPlatformSignIn && needsPlatformSignIn(state) && (
          <PlatformSignInCard state={state} actions={actions} onPlatformSignIn={onPlatformSignIn} />
        )}
        {state.notice && !state.error && (
          <div className='openkino-agent-error-card' role='status' data-testid='agent-notice'>
            <div className='openkino-agent-error-text'>{state.notice}</div>
          </div>
        )}
        {state.running && state.stalled && <AgentStalledLine since={state.stalled.since} />}
      </div>
      <button
        type='button'
        className='openkino-agent-to-bottom'
        data-visible={showJump}
        aria-label={copy.goBottom}
        tabIndex={showJump ? 0 : -1}
        onClick={toBottom}
      >
        {state.running ? (
          <span className='openkino-agent-wave' aria-hidden='true'>
            <i />
            <i />
            <i />
          </span>
        ) : (
          <ChevronDown aria-hidden='true' />
        )}
      </button>
    </div>
  );
}
