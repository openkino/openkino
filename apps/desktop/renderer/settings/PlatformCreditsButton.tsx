import { useDesktopCopy, useDesktopLanguage } from "../shared-ui/desktop-language";
import { useEffect, useState, type MouseEvent } from 'react';
import { UserRound } from 'lucide-react';
import { formatPlatformCredits, platformDisplayCredits, type PlatformResult } from '../../../../packages/shared/ipc/platform';

function accountInitial(account?: PlatformResult): string {
  const source = (account?.name || account?.email || '').trim();
  if (!source) return 'U';
  const first = Array.from(source)[0];
  return first ? first.toUpperCase() : 'U';
}

export function PlatformCreditsButton({onClick,account,onAccount,expanded}:{onClick:(event:MouseEvent<HTMLButtonElement>)=>void;account?:PlatformResult;onAccount:(account:PlatformResult)=>void;expanded?:boolean}) {
  const copy=useDesktopCopy();
  const locale=useDesktopLanguage()?.locale;
  const [brokenAvatar,setBrokenAvatar]=useState<string>();
  const balance=account?.authenticated?account.wallet?.available:undefined;
  const displayBalance=balance!==undefined?platformDisplayCredits(balance):undefined;
  const signedOut=account?.authenticated===false;
  const signedIn=account?.authenticated===true;
  const avatarUrl=signedIn&&account?.avatarUrl&&account.avatarUrl!==brokenAvatar?account.avatarUrl:undefined;
  useEffect(()=>{setBrokenAvatar(undefined);},[account?.avatarUrl]);
  useEffect(()=>{
    let active=true,sequence=0;
    const refresh=()=>{
      const request=++sequence;
      void window.studio.platformCommand({action:'account'}).then(account=>{
        if(!active||request!==sequence)return;
        onAccount(account);
      }).catch(()=>{/* Keep the last confirmed balance while offline. */});
    };
    refresh();
    window.addEventListener('focus',refresh);
    const remove=window.studio.onPlatformAccountChanged?.(refresh);
    return()=>{active=false;window.removeEventListener('focus',refresh);remove?.();};
  },[onAccount]);
  return <button data-popover-anchor onClick={onClick} aria-expanded={expanded} title={displayBalance!==undefined?copy.creditBalance(displayBalance):signedOut?copy.signInForCredits:copy.viewCredits} aria-label={displayBalance!==undefined?copy.creditBalance(displayBalance):signedOut?copy.signIn:copy.viewCredits} style={{display:'inline-flex',alignItems:'center',gap:6,fontVariantNumeric:'tabular-nums'}}>
    {signedIn
      ? <span className="platform-account-avatar" aria-hidden="true">
          {avatarUrl
            ? <img src={avatarUrl} alt="" referrerPolicy="no-referrer" onError={()=>setBrokenAvatar(avatarUrl)}/>
            : <span>{accountInitial(account)}</span>}
        </span>
      : <UserRound size={15} aria-hidden="true"/>}
    <span>{signedOut?copy.signIn:balance!==undefined?formatPlatformCredits(balance,locale):'—'}</span>
  </button>;
}
