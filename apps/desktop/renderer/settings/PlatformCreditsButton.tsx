import { useDesktopCopy, useDesktopLanguage } from '../shared-ui/desktop-language';
import { useEffect, useState, type MouseEvent } from 'react';
import {
  formatPlatformCredits,
  platformDisplayCredits,
  type PlatformResult,
} from '../../../../packages/shared/ipc/platform';

function accountInitial(account?: PlatformResult): string {
  const source = (account?.name || account?.email || '').trim();
  if (!source) return 'U';
  const first = Array.from(source)[0];
  return first ? first.toUpperCase() : 'U';
}

/** Crisp circular guest silhouette mark displayed when no account is signed in. */
export function GuestAvatarGlyph({ size = 12 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox='0 0 24 24' fill='none' aria-hidden='true'>
      <circle cx='12' cy='8.5' r='4' fill='currentColor' opacity='0.88' />
      <path
        d='M4.5 20.2c.9-3.9 3.9-6.2 7.5-6.2s6.6 2.3 7.5 6.2'
        stroke='currentColor'
        strokeWidth='2.2'
        strokeLinecap='round'
        opacity='0.88'
      />
    </svg>
  );
}

export function PlatformCreditsButton({
  onClick,
  account,
  onAccount,
  expanded,
}: {
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  account?: PlatformResult;
  onAccount: (account: PlatformResult) => void;
  expanded?: boolean;
}) {
  const copy = useDesktopCopy();
  const locale = useDesktopLanguage()?.locale;
  const [brokenAvatar, setBrokenAvatar] = useState<string>();
  const balance = account?.authenticated ? account.wallet?.available : undefined;
  const displayBalance = balance !== undefined ? platformDisplayCredits(balance) : undefined;
  const signedOut = account?.authenticated === false;
  const signedIn = account?.authenticated === true;
  const reserved = signedIn ? account.wallet?.reserved : undefined;
  const hasHold = reserved !== undefined && reserved > 0;
  const held = hasHold ? formatPlatformCredits(reserved, locale) : undefined;
  const heldLabel = locale === 'zh-CN' ? `冻结 ${held}` : `${held} held`;
  const label =
    displayBalance !== undefined
      ? copy.creditBalance(displayBalance)
      : signedOut
        ? copy.signInForCredits
        : copy.viewCredits;
  const description = hasHold
    ? `${label} · ${heldLabel}${locale === 'zh-CN' ? '，确认失败后自动解冻。' : '. Held credits are released if the task fails.'}`
    : label;
  const preferredAvatar = signedIn ? account?.avatarDataUrl || account?.avatarUrl : undefined;
  const avatarSrc = preferredAvatar && preferredAvatar !== brokenAvatar ? preferredAvatar : undefined;
  useEffect(() => {
    setBrokenAvatar(undefined);
  }, [account?.avatarDataUrl, account?.avatarUrl]);
  useEffect(() => {
    let active = true,
      sequence = 0;
    const refresh = () => {
      const request = ++sequence;
      void window.studio
        .platformCommand({ action: 'account' })
        .then(account => {
          if (!active || request !== sequence) return;
          onAccount(account);
        })
        .catch(() => {
          /* Keep the last confirmed balance while offline. */
        });
    };
    refresh();
    window.addEventListener('focus', refresh);
    const remove = window.studio.onPlatformAccountChanged?.(refresh);
    const timer = hasHold ? window.setInterval(refresh, 60_000) : undefined;
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', refresh);
      remove?.();
    };
  }, [onAccount, hasHold]);
  return (
    <button
      data-popover-anchor
      onClick={onClick}
      aria-expanded={expanded}
      title={description}
      aria-label={description}
      style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontVariantNumeric: 'tabular-nums' }}
    >
      {signedIn ? (
        <span className='platform-account-avatar' data-avatar-state='signed-in' aria-hidden='true'>
          {avatarSrc ? (
            <img src={avatarSrc} alt='' referrerPolicy='no-referrer' onError={() => setBrokenAvatar(avatarSrc)} />
          ) : (
            <span>{accountInitial(account)}</span>
          )}
        </span>
      ) : (
        <span
          className='platform-account-avatar platform-account-avatar-guest'
          data-avatar-state='guest'
          aria-hidden='true'
        >
          <GuestAvatarGlyph size={12} />
        </span>
      )}
      <span>{signedOut ? copy.signIn : balance !== undefined ? formatPlatformCredits(balance, locale) : '—'}</span>
      {hasHold && <small style={{ whiteSpace: 'nowrap' }}>· {heldLabel}</small>}
    </button>
  );
}
