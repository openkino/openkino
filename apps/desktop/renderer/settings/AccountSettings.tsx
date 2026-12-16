import { useEffect, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Copy,
  CreditCard,
  Layers,
  LogOut,
  Receipt,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import openkinoMark from '../../../../assets/brand/openkino-mark.svg';
import { desktopMessage } from '../../../../packages/shared/i18n/desktop-i18n';
import { openkinoCloud } from '../../../../packages/shared/ipc/openkino-cloud';
import {
  formatPlatformCredits,
  formatPlatformUsd,
  type PlatformResult,
} from '../../../../packages/shared/ipc/platform';
import { useDesktopLanguage } from '../shared-ui/desktop-language';
import type { CreditsTab } from './PlatformCreditsModal';
import { platformUiMessage } from './PlatformPanel';

export function AccountSettings({
  onAccount,
  onOpenCredits,
  onOpenModels,
}: {
  onAccount?: (account: PlatformResult) => void;
  onOpenCredits?: (tab?: CreditsTab) => void;
  onOpenModels?: () => void;
}) {
  const locale = useDesktopLanguage()?.locale ?? 'en';
  const zh = locale === 'zh-CN';
  const [account, setAccount] = useState<PlatformResult>();
  const [deviceLogin, setDeviceLogin] = useState<PlatformResult['deviceLogin']>();
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'error'; text: string }>();
  const requestSeq = useRef(0);

  const loadAccount = async () => {
    const seq = ++requestSeq.current;
    setRefreshing(true);
    try {
      const next = await window.studio.platformCommand({ action: 'account' });
      if (seq !== requestSeq.current) return;
      setAccount(next);
      setDeviceLogin(next.authenticated ? undefined : next.deviceLogin);
      onAccount?.(next);
    } catch (error) {
      if (seq !== requestSeq.current) return;
      setNotice({ tone: 'error', text: platformUiMessage(error, locale) });
    } finally {
      if (seq === requestSeq.current) setRefreshing(false);
    }
  };

  useEffect(() => {
    void loadAccount();
    const offAccount = window.studio.onPlatformAccountChanged?.(() => {
      setDeviceLogin(undefined);
      void loadAccount();
    });
    return () => offAccount?.();
  }, []);

  useEffect(() => {
    if (!deviceLogin) return;
    let active = true;
    let polling = false;
    const timer = setInterval(() => {
      if (polling) return;
      polling = true;
      void window.studio
        .platformAuth({ action: 'google-poll' })
        .then(async result => {
          if (!active) return;
          if (result.authenticated) {
            setDeviceLogin(undefined);
            setNotice({ tone: 'success', text: zh ? '已登录 OpenKino 账号' : 'Signed in to OpenKino.' });
            await loadAccount();
          } else if (result.deviceLogin) {
            setDeviceLogin(result.deviceLogin);
          }
        })
        .catch(error => {
          if (active) {
            setDeviceLogin(undefined);
            setNotice({ tone: 'error', text: platformUiMessage(error, locale) });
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

  const runAction = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setNotice(undefined);
    try {
      await fn();
    } catch (error) {
      setNotice({ tone: 'error', text: platformUiMessage(error, locale) });
    } finally {
      setBusy(false);
    }
  };

  const totalModels =
    openkinoCloud.defaultChatModels.length +
    (openkinoCloud.defaultImageModels?.length ?? 0) +
    (openkinoCloud.defaultVideoModels?.length ?? 0) +
    (openkinoCloud.defaultAudioModels?.length ?? 0);

  const availableUnits = account?.wallet?.available ?? 0;
  const reservedUnits = account?.wallet?.reserved ?? 0;
  const debtUnits = account?.wallet?.debt ?? 0;
  const email = account?.email ?? '';
  const [brokenAvatar, setBrokenAvatar] = useState<string>();
  const preferredAvatar = account?.authenticated ? account.avatarDataUrl || account.avatarUrl : undefined;
  const avatarSrc = preferredAvatar && preferredAvatar !== brokenAvatar ? preferredAvatar : undefined;
  useEffect(() => {
    setBrokenAvatar(undefined);
  }, [account?.avatarDataUrl, account?.avatarUrl]);

  return (
    <div className='account-page' data-testid='settings-account-page'>
      <div className='account-hero-card'>
        {!account ? (
          <div className='account-loading' aria-busy={!notice}>
            <div className='account-brand-row'>
              <span className={`account-mark${avatarSrc ? ' account-mark-avatar' : ''}`} aria-hidden='true'>
                {avatarSrc ? (
                  <img src={avatarSrc} alt='' referrerPolicy='no-referrer' onError={() => setBrokenAvatar(avatarSrc)} />
                ) : (
                  <img src={openkinoMark} alt='' />
                )}
              </span>
              <div className='account-identity'>
                <h3>OpenKino</h3>
                <p>
                  {notice
                    ? desktopMessage(locale, 'platform.accountReadFailed')
                    : desktopMessage(locale, 'platform.accountReading')}
                </p>
              </div>
              {notice && (
                <button
                  type='button'
                  className='account-btn-ghost'
                  disabled={busy || refreshing}
                  onClick={() => void loadAccount()}
                >
                  <RefreshCw size={13} aria-hidden='true' />
                  <span>{desktopMessage(locale, 'platform.retry')}</span>
                </button>
              )}
            </div>
          </div>
        ) : account.authenticated ? (
          <>
            <div className='account-brand-row'>
              <span className={`account-mark${avatarSrc ? ' account-mark-avatar' : ''}`} aria-hidden='true'>
                {avatarSrc ? (
                  <img src={avatarSrc} alt='' referrerPolicy='no-referrer' onError={() => setBrokenAvatar(avatarSrc)} />
                ) : (
                  <img src={openkinoMark} alt='' />
                )}
              </span>
              <div className='account-identity'>
                <div className='account-identity-head'>
                  <strong className='account-email' title={email}>
                    {email}
                  </strong>
                  <span className='account-status-badge' data-ready='true'>
                    {zh ? '已登录' : 'Signed in'}
                  </span>
                </div>
                <p>
                  {zh
                    ? `OpenKino 账号 · 可使用 ${totalModels} 款主力模型`
                    : `OpenKino account · Access to ${totalModels} flagship models`}
                </p>
              </div>
              <div className='account-top-actions'>
                <button
                  type='button'
                  className='account-btn-icon'
                  title={zh ? '刷新余额' : 'Refresh balance'}
                  aria-label={zh ? '刷新余额' : 'Refresh balance'}
                  disabled={busy || refreshing}
                  onClick={() => void loadAccount()}
                >
                  <RefreshCw size={14} className={refreshing ? 'account-spin' : undefined} aria-hidden='true' />
                </button>
                <button
                  type='button'
                  className='account-btn-ghost account-btn-signout'
                  disabled={busy}
                  onClick={() =>
                    void runAction(async () => {
                      await window.studio.platformAuth({ action: 'logout' });
                      await loadAccount();
                    })
                  }
                >
                  <LogOut size={13} aria-hidden='true' />
                  <span>{zh ? '退出登录' : 'Sign out'}</span>
                </button>
              </div>
            </div>

            <div className='account-balance-panel'>
              <div className='account-balance-meta'>
                <span className='account-balance-label'>{zh ? '当前可用余额' : 'Available balance'}</span>
                <div className='account-balance-figures'>
                  <strong data-testid='account-balance-credits'>{formatPlatformCredits(availableUnits, locale)}</strong>
                  <span className='account-balance-unit'>Credits</span>
                  <span className='account-balance-usd'>{formatPlatformUsd(availableUnits)} USD</span>
                  {reservedUnits > 0 && (
                    <span className='account-balance-reserved'>
                      {zh
                        ? `冻结中 ${formatPlatformCredits(reservedUnits, locale)}`
                        : `${formatPlatformCredits(reservedUnits, locale)} reserved`}
                    </span>
                  )}
                </div>
                <p className='account-balance-hint'>
                  {zh
                    ? '随充随用 · 积分永不过期 · 失败自动全额退还'
                    : 'Pay-as-you-go · Credits never expire · Auto-refund on failure'}
                </p>
              </div>

              <div className='account-balance-actions'>
                {onOpenCredits && (
                  <button
                    type='button'
                    className='account-btn-primary account-btn-promo'
                    data-testid='account-topup-button'
                    disabled={busy}
                    onClick={() => onOpenCredits('topup')}
                  >
                    <CreditCard size={14} aria-hidden='true' />
                    <span>{zh ? '积分充值' : 'Top up credits'}</span>
                    <span className='account-btn-promo-tag'>{zh ? '限时8折' : '20% OFF'}</span>
                  </button>
                )}
              </div>
            </div>

            {debtUnits > 0 && (
              <p className='account-alert' role='alert'>
                {desktopMessage(locale, 'platform.creditDebt', { credits: formatPlatformCredits(debtUnits, locale) })}
              </p>
            )}

            <div className='account-quick-links'>
              {onOpenCredits && (
                <button
                  type='button'
                  className='account-quick-btn'
                  data-testid='account-rates-button'
                  onClick={() => onOpenCredits('rates')}
                >
                  <Layers size={14} aria-hidden='true' />
                  <span>{zh ? '模型费率' : 'Model rates'}</span>
                </button>
              )}
              {onOpenCredits && (
                <button
                  type='button'
                  className='account-quick-btn'
                  data-testid='account-history-button'
                  onClick={() => onOpenCredits('history')}
                >
                  <Receipt size={14} aria-hidden='true' />
                  <span>{zh ? '账单记录' : 'Billing history'}</span>
                </button>
              )}
              <button
                type='button'
                className='account-quick-btn'
                disabled={busy}
                onClick={() =>
                  void runAction(async () => {
                    await window.studio.platformOpenWebsite();
                  })
                }
              >
                <CreditCard size={14} aria-hidden='true' />
                <span>{zh ? '网页账户与账单' : 'Web account & billing'}</span>
                <ArrowUpRight size={13} aria-hidden='true' />
              </button>
            </div>
          </>
        ) : (
          <>
            <div className='account-brand-row'>
              <span className={`account-mark${avatarSrc ? ' account-mark-avatar' : ''}`} aria-hidden='true'>
                {avatarSrc ? (
                  <img src={avatarSrc} alt='' referrerPolicy='no-referrer' onError={() => setBrokenAvatar(avatarSrc)} />
                ) : (
                  <img src={openkinoMark} alt='' />
                )}
              </span>
              <div className='account-identity'>
                <div className='account-identity-head'>
                  <h3>{zh ? '登录 OpenKino 账号' : 'Sign in to OpenKino'}</h3>
                  <span className='account-status-badge'>{zh ? '未登录' : 'Signed out'}</span>
                </div>
                <p>
                  {zh
                    ? `登录后可使用 ${totalModels} 款主力对话与音视频模型，余额随充随用、永不过期。`
                    : `Sign in to access ${totalModels} flagship chat, image and video models with pay-as-you-go credits.`}
                </p>
              </div>
            </div>

            {deviceLogin ? (
              <div className='account-device-box'>
                <p>{desktopMessage(locale, 'platform.confirmInBrowser')}</p>
                <strong className='account-device-code'>{deviceLogin.userCode}</strong>
                <small>{desktopMessage(locale, 'platform.checkBrowserCode')}</small>
                <div className='account-device-actions'>
                  <button
                    type='button'
                    className='account-btn-ghost'
                    disabled={busy}
                    onClick={() =>
                      void runAction(async () => {
                        await window.studio.copyText(deviceLogin.verificationUrl);
                        setNotice({ tone: 'info', text: desktopMessage(locale, 'platform.copiedSignInLink') });
                      })
                    }
                  >
                    <Copy size={13} aria-hidden='true' />
                    <span>{desktopMessage(locale, 'platform.copySignInLink')}</span>
                  </button>
                  <button
                    type='button'
                    className='account-btn-ghost'
                    disabled={busy}
                    onClick={() =>
                      void runAction(async () => {
                        await window.studio.platformAuth({ action: 'google-cancel' });
                        setDeviceLogin(undefined);
                      })
                    }
                  >
                    <span>{desktopMessage(locale, 'platform.cancelSignIn')}</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className='account-login-actions'>
                <button
                  type='button'
                  className='account-btn-primary'
                  disabled={busy}
                  onClick={() =>
                    void runAction(async () => {
                      const result = await window.studio.platformAuth({ action: 'google-start' });
                      if (!result.deviceLogin) {
                        setNotice({ tone: 'error', text: desktopMessage(locale, 'platform.error.signInUnavailable') });
                        return;
                      }
                      setDeviceLogin(result.deviceLogin);
                    })
                  }
                >
                  <svg width='16' height='16' viewBox='0 0 24 24' aria-hidden='true'>
                    <path
                      fill='currentColor'
                      d='M21.6 12.23c0-.71-.06-1.39-.18-2.05H12v3.88h5.38a4.6 4.6 0 0 1-2 3.02v2.51h3.24c1.89-1.74 2.98-4.31 2.98-7.36ZM12 22c2.7 0 4.96-.9 6.62-2.41l-3.24-2.51c-.9.6-2.05.96-3.38.96-2.61 0-4.82-1.76-5.61-4.12H3.05v2.59A10 10 0 0 0 12 22ZM6.39 13.92a6 6 0 0 1 0-3.84V7.49H3.05a10 10 0 0 0 0 9.02l3.34-2.59ZM12 5.96c1.47 0 2.79.51 3.82 1.51l2.87-2.87A9.6 9.6 0 0 0 12 2a10 10 0 0 0-8.95 5.49l3.34 2.59C7.18 7.72 9.39 5.96 12 5.96Z'
                    />
                  </svg>
                  <span>{desktopMessage(locale, 'platform.signInWithGoogle')}</span>
                </button>
                <button
                  type='button'
                  className='account-btn-ghost'
                  disabled={busy}
                  onClick={() =>
                    void runAction(async () => {
                      const result = await window.studio.platformAuth({ action: 'google-start', openBrowser: false });
                      if (!result.deviceLogin) {
                        setNotice({ tone: 'error', text: desktopMessage(locale, 'platform.error.signInUnavailable') });
                        return;
                      }
                      setDeviceLogin(result.deviceLogin);
                      await window.studio.copyText(result.deviceLogin.verificationUrl);
                      setNotice({ tone: 'info', text: desktopMessage(locale, 'platform.copiedSignInLink') });
                    })
                  }
                >
                  <Copy size={13} aria-hidden='true' />
                  <span>{desktopMessage(locale, 'platform.copySignInLink')}</span>
                </button>
                {onOpenCredits && (
                  <button type='button' className='account-btn-ghost' onClick={() => onOpenCredits('rates')}>
                    <Layers size={13} aria-hidden='true' />
                    <span>{zh ? '查看模型费率' : 'View model rates'}</span>
                  </button>
                )}
              </div>
            )}
          </>
        )}
      </div>

      {notice && (
        <div className='account-notice' data-tone={notice.tone} role='status'>
          {notice.text}
        </div>
      )}

      <div className='account-benefits-grid'>
        <div className='account-benefit-card'>
          <div className='account-benefit-head'>
            <Sparkles size={15} aria-hidden='true' />
            <span>{zh ? 'OpenKino 云端模型' : 'OpenKino Cloud models'}</span>
            <span className='account-benefit-state' data-ready={account?.authenticated ? 'true' : undefined}>
              {account?.authenticated ? (zh ? '已就绪' : 'Ready') : zh ? '登录后启用' : 'Sign in'}
            </span>
          </div>
          <p>
            {zh
              ? `包含 ${openkinoCloud.defaultChatModels.length} 款主力 LLM 与图像/视频模型。`
              : `Includes ${openkinoCloud.defaultChatModels.length} flagship LLMs plus image and video models.`}
          </p>
          {onOpenModels && (
            <button type='button' className='account-benefit-link' onClick={onOpenModels}>
              <span>{zh ? '前往模型管理' : 'Open Models'}</span>
              <ArrowUpRight size={13} aria-hidden='true' />
            </button>
          )}
        </div>

        <div className='account-benefit-card'>
          <div className='account-benefit-head'>
            <ShieldCheck size={15} aria-hidden='true' />
            <span>{zh ? '按量计费 · 永不过期' : 'Pay-as-you-go · Never expires'}</span>
          </div>
          <p>
            {zh
              ? '无月费门槛，积分永不过期、生成失败自动全额退还。'
              : 'No monthly subscription. Credits never expire and failed runs refund automatically.'}
          </p>
          <button
            type='button'
            className='account-benefit-link'
            disabled={busy}
            onClick={() =>
              void runAction(async () => {
                await window.studio.platformOpenWebsite();
              })
            }
          >
            <span>{zh ? '管理网页账户与账单' : 'Manage web account & billing'}</span>
            <ArrowUpRight size={13} aria-hidden='true' />
          </button>
        </div>
      </div>
    </div>
  );
}
