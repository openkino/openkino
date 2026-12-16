import { useDesktopLanguage } from '../shared-ui/desktop-language';
import { useEffect, useRef, useState } from 'react';
import { HintTooltip, Modal } from '../canvas/ui';
import { ArrowUpRight, LogOut, RefreshCw, ChevronDown, Gem } from 'lucide-react';
import { desktopMessage } from '../../../../packages/shared/i18n/desktop-i18n';
import type { DesktopLocale } from '../../../../packages/shared/ipc/desktop-language';
import type { DesktopMessageId } from '../../../../packages/shared/i18n/locales/desktop.en';
import type { PlatformResult, PlatformSubscription } from '../../../../packages/shared/ipc/platform';
import {
  PLATFORM_PRICING_URL,
  formatPlatformCredits,
  formatPlatformUsd,
} from '../../../../packages/shared/ipc/platform';
import { GENERATION_NOT_SUBMITTED } from '../../../../packages/shared/models/generation-submission';

type PlatformMessageId = Extract<DesktopMessageId, `platform.${string}`>;
type PlatformNotice = { id: PlatformMessageId } | { error: unknown; fromTaskPoll?: boolean };

const appErrors = new Map<string, PlatformMessageId>([
  ['此版本不支持 Google 登录', 'platform.error.updateForGoogle'],
  ['无法开始 Google 登录，请重试', 'platform.error.startGoogle'],
  ['请重新开始 Google 登录', 'platform.error.restartGoogle'],
  ['无法打开系统浏览器，请重试', 'platform.error.openBrowser'],
  ['登录地址无效', 'platform.error.invalidSignInLink'],
  ['登录响应无效', 'platform.error.invalidSignInResponse'],
  ['登录已取消', 'platform.error.signInCanceled'],
  ['登录已过期，请重试', 'platform.error.deviceCodeExpired'],
  ['登录已过期，请重新登录', 'platform.error.sessionExpired'],
  ['登录已失效，请重新登录', 'platform.error.sessionInvalid'],
  ['已拒绝桌面登录，请重新授权', 'platform.error.signInDenied'],
  ['请先登录平台账号', 'platform.error.signInRequired'],
  ['账号已切换，请重新打开账户', 'platform.error.reopenAccount'],
  ['账号已切换，请重新操作', 'platform.error.accountChanged'],
  ['画布已切换，请重新操作', 'platform.error.canvasChanged'],
  ['账户连接地址无效', 'platform.error.invalidAccountLink'],
  ['平台请求失败', 'platform.error.requestFailed'],
  ['已取消非视频 AI 授权', 'platform.error.authorizationCanceled'],
  ['模型报价已更新，请重新选择模型确认积分', 'platform.error.quoteChanged'],
  ['参考素材必须属于当前画布', 'platform.error.referenceCanvas'],
  ['参考素材不在项目素材目录', 'platform.error.referenceDirectory'],
  ['参考素材文件无效', 'platform.error.referenceFile'],
  ['操作 ID 已用于不同请求', 'platform.error.operationIdUsed'],
  ['任务不属于当前账号或画布', 'platform.error.taskOwnership'],
  ['此任务属于另一支付环境，原记录已保留，请勿重复生成。', 'platform.error.paymentEnvironment'],
  ['平台任务回执不一致，未导入', 'platform.error.receiptMismatch'],
  ['结果尚未就绪，请刷新任务，不要重新生成', 'platform.error.resultNotReady'],
  ['平台输出数量超出导入限制，请联系支持', 'platform.error.outputLimit'],
  ['平台结果地址或格式无效', 'platform.error.invalidOutput'],
  ['下载失败，可以重试下载，不会重新生成或扣费', 'platform.error.downloadRetry'],
]);

export function platformUiMessage(error: unknown, locale: DesktopLocale = 'en', fromTaskPoll = false) {
  const raw = (error instanceof Error ? error.message : String(error))
    .replace(/^Error invoking remote method '[^']+':\s*/, '')
    .replace(/^Error:\s*/, '')
    .replace(GENERATION_NOT_SUBMITTED, '');
  const noSubmissionSuffix = '（本次未提交模型请求）';
  const notSubmitted = raw.endsWith(noSubmissionSuffix);
  const appError = notSubmitted ? raw.slice(0, -noSubmissionSuffix.length) : raw;
  const id = appErrors.get(appError);
  const uploadErrorPrefix = '参考图片上传失败，未提交生成；请查看当前任务，不要重复点击。\n原始错误：\n';
  const platformUnavailable = /^平台暂时不可用（HTTP (\d+)）：([\s\S]*)$/.exec(appError);
  const creditShortfall = /^积分不足，需要 (\d+) 积分；请在账户页面充值$/.exec(appError);
  const localized = id
    ? desktopMessage(locale, id)
    : appError.startsWith(uploadErrorPrefix)
      ? desktopMessage(locale, 'platform.error.referenceUpload', {
          diagnostic: appError.slice(uploadErrorPrefix.length),
        })
      : platformUnavailable
        ? desktopMessage(locale, 'platform.error.platformUnavailable', {
            status: platformUnavailable[1],
            diagnostic: platformUnavailable[2],
          })
        : creditShortfall
          ? desktopMessage(locale, 'platform.error.requiredCredits', {
              credits: Number(creditShortfall[1]).toLocaleString(locale),
            })
          : undefined;
  if (localized !== undefined)
    return notSubmitted ? desktopMessage(locale, 'platform.error.notSubmitted', { message: localized }) : localized;
  if (fromTaskPoll) return String(error);
  if (/原始错误|供应商|积分不足|暂无官方定价|报价/.test(raw)) return raw;
  return raw.length <= 160 && !/[{}\[\]\n]/.test(raw)
    ? raw
    : desktopMessage(locale, 'platform.error.operationIncomplete');
}

function PanelHint({ label, text }: { label: string; text: string }) {
  return (
    <HintTooltip label={label} className='platform-hint' buttonClassName='platform-icon'>
      {text}
    </HintTooltip>
  );
}

function SubscriptionSummary({
  locale,
  subscription,
  wallet,
  busy,
  onOpen,
}: {
  locale: DesktopLocale;
  subscription: PlatformSubscription | null;
  wallet: NonNullable<PlatformResult['wallet']>;
  busy: boolean;
  onOpen: (url?: string) => void;
}) {
  const active = subscription && subscription.status !== 'canceled' ? subscription : undefined;
  const periodEnd = active && new Date(active.currentPeriodEnd * 1000).toLocaleDateString(locale);
  return (
    <div className='platform-subscription'>
      <div className='platform-subscription-plan'>
        <strong>{active ? active.planName : desktopMessage(locale, 'platform.noSubscription')}</strong>
        {!active && (
          <button className='platform-link' disabled={busy} onClick={() => onOpen(PLATFORM_PRICING_URL)}>
            {desktopMessage(locale, 'platform.viewPlans')}
            <ArrowUpRight size={13} />
          </button>
        )}
        {active?.status === 'active' && <span>{desktopMessage(locale, 'platform.renewsOn', { date: periodEnd })}</span>}
        {active?.status === 'canceling' && (
          <span>{desktopMessage(locale, 'platform.canceledExpiresOn', { date: periodEnd })}</span>
        )}
      </div>
      {active?.status === 'past_due' && (
        <p role='alert'>
          {desktopMessage(locale, 'platform.renewalFailed')}
          <button className='platform-link' disabled={busy} onClick={() => onOpen()}>
            {desktopMessage(locale, 'platform.goToAccount')}
            <ArrowUpRight size={13} />
          </button>
        </p>
      )}
      {active && (
        <div className='platform-subscription-row'>
          <span>{desktopMessage(locale, 'platform.subscriptionCredits')}</span>
          <strong>{formatPlatformCredits(wallet.subscriptionAvailable!, locale)}</strong>
        </div>
      )}
      <div className='platform-subscription-row'>
        <span>{desktopMessage(locale, 'platform.packCredits')}</span>
        <strong>{formatPlatformCredits(wallet.packAvailable!, locale)}</strong>
      </div>
    </div>
  );
}

export function PlatformPanel({
  projectId,
  onClose,
  onOpenCredits,
  embedded = false,
  initialAccount,
  onAccount,
}: {
  projectId: string;
  onClose: () => void;
  onOpenCredits?: () => void;
  embedded?: boolean;
  initialAccount?: PlatformResult;
  onAccount?: (account: PlatformResult) => void;
}) {
  const locale = useDesktopLanguage()?.locale ?? 'en';
  const [account, setAccount] = useState<PlatformResult | undefined>(initialAccount);
  const [deviceLogin, setDeviceLogin] = useState<PlatformResult['deviceLogin']>(initialAccount?.deviceLogin);
  const [busy, setBusy] = useState(false),
    [notice, setNotice] = useState<PlatformNotice>();
  const message =
    notice &&
    ('id' in notice ? desktopMessage(locale, notice.id) : platformUiMessage(notice.error, locale, notice.fromTaskPoll));
  const [brokenAvatar, setBrokenAvatar] = useState<string>();
  const refreshSequence = useRef(0),
    runningAction = useRef(false);
  const preferredAvatar = account?.authenticated ? account.avatarDataUrl || account.avatarUrl : undefined;
  const avatarSrc = preferredAvatar && preferredAvatar !== brokenAvatar ? preferredAvatar : undefined;
  useEffect(() => {
    setBrokenAvatar(undefined);
  }, [account?.avatarDataUrl, account?.avatarUrl]);

  async function refresh() {
    const sequence = ++refreshSequence.current;
    const value = await window.studio.platformCommand({ action: 'account' });
    if (sequence !== refreshSequence.current) return;
    setAccount(value);
    setDeviceLogin(value.authenticated ? undefined : value.deviceLogin);
    onAccount?.(value);
  }

  async function run(action: () => Promise<void>) {
    if (runningAction.current) return;
    runningAction.current = true;
    setBusy(true);
    setNotice(undefined);
    try {
      await action();
    } catch (error) {
      setNotice({ error });
    } finally {
      runningAction.current = false;
      setBusy(false);
    }
  }

  useEffect(() => {
    void refresh().catch(error => setNotice({ error }));
  }, [projectId]);
  useEffect(() => {
    if (!deviceLogin) return;
    let active = true,
      polling = false;
    const timer = setInterval(() => {
      if (polling) return;
      polling = true;
      void window.studio
        .platformAuth({ action: 'google-poll' })
        .then(async result => {
          if (!active) return;
          if (result.authenticated) {
            setDeviceLogin(undefined);
            await refresh();
          } else if (result.deviceLogin) setDeviceLogin(result.deviceLogin);
        })
        .catch(error => {
          if (active) {
            setDeviceLogin(undefined);
            setNotice({ error });
          }
        })
        .finally(() => {
          polling = false;
        });
    }, deviceLogin.intervalMs);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [deviceLogin?.userCode, deviceLogin?.intervalMs]);
  useEffect(
    () =>
      window.studio.onPlatformAccountChanged?.(() => {
        setDeviceLogin(undefined);
        void refresh().catch(error => setNotice({ error }));
      }),
    [projectId],
  );
  const isProduction = account?.environment === 'prod';
  const availableCredits = account?.wallet?.available ?? 0;
  const panel = (
    <div className='platform-panel platform-account-only'>
      {!account ? (
        <div className='form' aria-busy={!message}>
          <p>
            {message
              ? desktopMessage(locale, 'platform.accountReadFailed')
              : embedded
                ? '—'
                : desktopMessage(locale, 'platform.accountReading')}
          </p>
          {message && (
            <button disabled={busy} onClick={() => void run(refresh)}>
              {desktopMessage(locale, 'platform.retry')}
            </button>
          )}
        </div>
      ) : !account.authenticated ? (
        <div className='form platform-google-login'>
          <button
            type='button'
            disabled={busy}
            onClick={() =>
              void run(async () => {
                let login = deviceLogin;
                if (!login) {
                  const result = await window.studio.platformAuth({ action: 'google-start', openBrowser: false });
                  if (!result.deviceLogin) {
                    setNotice({ id: 'platform.error.signInUnavailable' });
                    return;
                  }
                  login = result.deviceLogin;
                  setDeviceLogin(login);
                }
                await window.studio.copyText(login.verificationUrl);
                setNotice({ id: 'platform.copiedSignInLink' });
              })
            }
          >
            {desktopMessage(locale, 'platform.copySignInLink')}
          </button>
          {deviceLogin ? (
            <>
              <p>{desktopMessage(locale, 'platform.confirmInBrowser')}</p>
              <strong className='platform-device-code'>{deviceLogin.userCode}</strong>
              <small>{desktopMessage(locale, 'platform.checkBrowserCode')}</small>
              <button
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await window.studio.platformAuth({ action: 'google-cancel' });
                    setDeviceLogin(undefined);
                  })
                }
              >
                {desktopMessage(locale, 'platform.cancelSignIn')}
              </button>
            </>
          ) : (
            <>
              <button
                className='platform-google-button'
                title={desktopMessage(locale, 'platform.googleSignInHint')}
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    const result = await window.studio.platformAuth({ action: 'google-start' });
                    if (!result.deviceLogin) {
                      setNotice({ id: 'platform.error.signInUnavailable' });
                      return;
                    }
                    setDeviceLogin(result.deviceLogin);
                  })
                }
              >
                <svg width='18' height='18' viewBox='0 0 24 24' aria-hidden='true'>
                  <path
                    fill='currentColor'
                    d='M21.6 12.23c0-.71-.06-1.39-.18-2.05H12v3.88h5.38a4.6 4.6 0 0 1-2 3.02v2.51h3.24c1.89-1.74 2.98-4.31 2.98-7.36ZM12 22c2.7 0 4.96-.9 6.62-2.41l-3.24-2.51c-.9.6-2.05.96-3.38.96-2.61 0-4.82-1.76-5.61-4.12H3.05v2.59A10 10 0 0 0 12 22ZM6.39 13.92a6 6 0 0 1 0-3.84V7.49H3.05a10 10 0 0 0 0 9.02l3.34-2.59ZM12 5.96c1.47 0 2.79.51 3.82 1.51l2.87-2.87A9.6 9.6 0 0 0 12 2a10 10 0 0 0-8.95 5.49l3.34 2.59C7.18 7.72 9.39 5.96 12 5.96Z'
                  />
                </svg>
                {desktopMessage(locale, 'platform.signInWithGoogle')}
              </button>
            </>
          )}
          {onOpenCredits && !deviceLogin && (
            <button
              type='button'
              data-testid='platform-open-credits'
              onClick={() => {
                onClose();
                onOpenCredits();
              }}
            >
              {locale === 'zh-CN' ? '积分中心与费率' : 'Credits & model rates'}
            </button>
          )}
        </div>
      ) : (
        <>
          <div className='platform-account-identity'>
            <span className='platform-account-avatar' aria-hidden='true'>
              {avatarSrc ? (
                <img src={avatarSrc} alt='' referrerPolicy='no-referrer' onError={() => setBrokenAvatar(avatarSrc)} />
              ) : (
                <span>{((account.name || account.email || 'U').trim()[0] || 'U').toUpperCase()}</span>
              )}
            </span>
            <p className='platform-account-email' title={account.email}>
              {account.email}
            </p>
          </div>
          <div className='platform-account-bar'>
            <div className='platform-balance'>
              <strong>{formatPlatformCredits(availableCredits, locale)}</strong>
              <span>{desktopMessage(locale, 'platform.credits')}</span>
              <small style={{ opacity: 0.65, marginLeft: 4 }}>{formatPlatformUsd(availableCredits)}</small>
              <PanelHint
                label={desktopMessage(locale, 'platform.creditInfo')}
                text={desktopMessage(
                  locale,
                  isProduction ? 'platform.creditHintProduction' : 'platform.creditHintSandbox',
                  { credits: formatPlatformCredits(account.wallet?.reserved ?? 0, locale) },
                )}
              />
            </div>
            {!embedded && (
              <div className='platform-account-actions'>
                <button
                  className='platform-link'
                  disabled={busy}
                  title={desktopMessage(locale, 'platform.manageAccountHint')}
                  onClick={() =>
                    void run(async () => {
                      await window.studio.platformOpenWebsite();
                    })
                  }
                >
                  {desktopMessage(locale, 'platform.manageAccount')}
                  <ArrowUpRight size={13} />
                </button>
                <details className='platform-account-menu'>
                  <summary title={account.email} aria-label={desktopMessage(locale, 'platform.accountOptions')}>
                    <ChevronDown size={14} />
                  </summary>
                  <div className='platform-account-popover'>
                    <span title={account.email}>{account.email}</span>
                    <button disabled={busy} onClick={() => void run(refresh)}>
                      <RefreshCw size={13} />
                      {desktopMessage(locale, 'platform.refreshBalance')}
                    </button>
                    <button
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await window.studio.platformAuth({ action: 'logout' });
                          await refresh();
                        })
                      }
                    >
                      <LogOut size={13} />
                      {desktopMessage(locale, 'platform.signOut')}
                    </button>
                  </div>
                </details>
              </div>
            )}
          </div>
          {account.subscription && account.subscription.status !== 'canceled' && (
            <SubscriptionSummary
              locale={locale}
              subscription={account.subscription}
              wallet={account.wallet!}
              busy={busy}
              onOpen={url =>
                void run(async () => {
                  await window.studio.platformOpenWebsite(url);
                })
              }
            />
          )}
          {embedded && (
            <div className='platform-account-items'>
              {onOpenCredits && (
                <button
                  disabled={busy}
                  data-testid='platform-open-credits'
                  onClick={() => {
                    onClose();
                    onOpenCredits();
                  }}
                >
                  <Gem size={15} />
                  {locale === 'zh-CN' ? '积分中心与充值' : 'Credits & top up'}
                </button>
              )}
              <button
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await window.studio.platformOpenWebsite();
                  })
                }
              >
                <ArrowUpRight size={15} />
                {desktopMessage(locale, 'platform.manageAccount')}
              </button>
              <button disabled={busy} onClick={() => void run(refresh)}>
                <RefreshCw size={15} />
                {desktopMessage(locale, 'platform.refreshBalance')}
              </button>
              <button
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await window.studio.platformAuth({ action: 'logout' });
                    await refresh();
                  })
                }
              >
                <LogOut size={15} />
                {desktopMessage(locale, 'platform.signOut')}
              </button>
            </div>
          )}
          {!!account.wallet?.debt && (
            <p role='alert'>
              {desktopMessage(locale, 'platform.creditDebt', {
                credits: formatPlatformCredits(account.wallet.debt, locale),
              })}
            </p>
          )}
        </>
      )}
      {(message || (busy && !embedded)) && (
        <p className='platform-status' role='status'>
          {busy && !embedded ? desktopMessage(locale, 'platform.working') : message}
        </p>
      )}
    </div>
  );
  const title = 'platform.accountAndCredits';
  return embedded ? (
    panel
  ) : (
    <Modal title={desktopMessage(locale, title)} onClose={onClose}>
      {panel}
    </Modal>
  );
}
