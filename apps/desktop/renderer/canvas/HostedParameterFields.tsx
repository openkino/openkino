import { useEffect, useId, useState } from 'react';
import type { HostedField } from '../../../../packages/shared/models/capability';
import { desktopNodeComposerCopy } from '../../../../packages/shared/i18n/desktop-node-composer-copy';
import { useDesktopLanguage } from '../shared-ui/desktop-language';

/** Edits go through the parent shared command/quote flow, never direct provider calls. */
export function HostedParameterFields({model,fields:all,value,onChange,disabled=false}:{model:string;fields:readonly HostedField[];value:Record<string,unknown>;onChange:(value:Record<string,unknown>)=>void|Promise<void>;disabled?:boolean}){
  const copy=desktopNodeComposerCopy(useDesktopLanguage()?.locale ?? 'zh-CN');
  const id=useId(),fields=all.filter(field=>field.key!=='draft');
  const [draft,setDraft]=useState(value),[applying,setApplying]=useState(false);
  const original=JSON.stringify(value);
  useEffect(()=>setDraft(value),[model,original]);
  const dirty=JSON.stringify(draft)!==original;
  const set=(key:string,next:unknown)=>{setDraft(previous=>{const copy={...previous};if(next===undefined)delete copy[key];else copy[key]=next;return copy;});};
  disabled=disabled||applying;
  if(!fields.length)return null;
  return <details className="hosted-parameters"><summary>{copy.moreSettings}</summary>
    {model==='mureka-song'&&<p>{copy.murekaHint}</p>}
    {fields.map(field=>{
      const current=draft[field.key],inputId=id+field.key;
      return <label key={field.key} htmlFor={inputId}>{copy.hostedLabel(field.label)}
        {field.key==='consent'?<input id={inputId} disabled={disabled} type="checkbox" checked={current===true} onChange={e=>set(field.key,e.target.checked)}/>
        :field.type==='boolean'?<select id={inputId} disabled={disabled} value={current===undefined?'':String(current)} onChange={e=>set(field.key,e.target.value===''?undefined:e.target.value==='true')}><option value="">{copy.modelDefault}</option><option value="true">{copy.on}</option><option value="false">{copy.off}</option></select>
        :field.type==='select'?<select id={inputId} disabled={disabled} value={field.key==='styles'&&Array.isArray(current)?String(current[0]??''):String(current??'')} onChange={e=>set(field.key,e.target.value===''?undefined:field.key==='styles'?[e.target.value]:e.target.value)}><option value="">{copy.modelDefault}</option>{field.options?.map(option=><option key={option} value={option}>{option}</option>)}</select>
        :field.type==='textarea'?<textarea id={inputId} disabled={disabled} maxLength={field.maxLength} value={String(current??'')} onChange={e=>set(field.key,e.target.value||undefined)}/>
        :<input id={inputId} disabled={disabled} type={field.type==='number'?'number':'text'} min={field.min} max={field.max} step={field.type==='number'?1:undefined} value={String(current??'')} placeholder={copy.modelDefault} onChange={e=>set(field.key,e.target.value===''?undefined:field.type==='number'?Number(e.target.value):e.target.value)}/>}
      </label>;
    })}
    {dirty&&<p role="status">{copy.unapplied}</p>}
    <button type="button" disabled={disabled||!dirty} onClick={async()=>{setApplying(true);try{await onChange(draft);}finally{setApplying(false);}}}>{applying ? copy.applying : copy.applySettings}</button>
  </details>;
}
