import { useDesktopCopy } from "../shared-ui/desktop-language";
import { useEffect, type MouseEvent } from 'react';
import { Gem, UserRound } from 'lucide-react';
import type { PlatformResult } from '../../../../packages/shared/ipc/platform';

export function PlatformCreditsButton({onClick,account,onAccount,expanded}:{onClick:(event:MouseEvent<HTMLButtonElement>)=>void;account?:PlatformResult;onAccount:(account:PlatformResult)=>void;expanded?:boolean}) {
  const copy=useDesktopCopy();
  const balance=account?.authenticated?account.wallet?.available:undefined;
  const signedOut=account?.authenticated===false;
  const Icon=signedOut?UserRound:Gem;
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
  return <button data-popover-anchor onClick={onClick} aria-expanded={expanded} title={balance!==undefined?copy.creditBalance(balance):signedOut?copy.signInForCredits:copy.viewCredits} aria-label={balance!==undefined?copy.creditBalance(balance):signedOut?copy.signIn:copy.viewCredits} style={{display:'inline-flex',alignItems:'center',gap:6,fontVariantNumeric:'tabular-nums'}}>
    <Icon size={15} aria-hidden="true"/>
    <span>{signedOut?copy.signIn:balance?.toLocaleString()??'—'}</span>
  </button>;
}
