import {useEffect,useState} from 'react';
import type {GenerationConfig} from '../../../../packages/shared/ipc/types';
import {isFalAudioEndpoint,isFalMusic,validFalMusicParameters} from '../../../../packages/shared/models/fal-music';
import {falInputSchemas} from '../../../../packages/shared/models/fal-input-schemas';
import {useDesktopMessage} from '../shared-ui/desktop-language';
import {Select} from '../shared-ui/Select';
import type {DesktopMessage} from '../../../../packages/shared/i18n/desktop-i18n';

export function FalAudioFields({config,onChange,disabled}:{config:GenerationConfig;onChange:(config:GenerationConfig)=>Promise<void>;disabled:boolean}) {
  const t = useDesktopMessage();
  const [endpoint,setEndpoint]=useState(config.model),[parameters,setParameters]=useState(JSON.stringify(config.parameters??{},null,2)),[error,setError]=useState<DesktopMessage | string>();
  const serialized=JSON.stringify(config.parameters??{});
  useEffect(()=>{setEndpoint(config.model);setParameters(JSON.stringify(config.parameters??{},null,2));setError(undefined);},[config.model,serialized]);
  const dirty=endpoint!==config.model||parameters!==JSON.stringify(config.parameters??{},null,2);
  let values:Record<string,unknown>={};
  try{const parsed=JSON.parse(parameters);if(parsed&&typeof parsed==='object'&&!Array.isArray(parsed))values=parsed;}catch{/* Keep invalid JSON editable. */}
  const field=(key:string,value:string)=>{const next={...values};if(value)next[key]=value;else delete next[key];setParameters(JSON.stringify(next,null,2));};
  return <details className="hosted-parameters"><summary>{t("falAudio.title")}</summary>
    <label>fal endpoint<input aria-label={t("falAudio.endpoint")} disabled={disabled} value={endpoint} onChange={e=>setEndpoint(e.target.value)}/></label>
    <p>{t(falInputSchemas[endpoint] ? "falAudio.localSchema" : "falAudio.providerSchema")}</p>
    {isFalMusic(endpoint)&&<>
      {endpoint.endsWith('/song')&&<><label>{t("falAudio.lyrics")}<textarea aria-label={t("falAudio.lyrics")} disabled={disabled} value={String(values.lyrics??'')} onChange={e=>field('lyrics',e.target.value)}/></label>
      <label>{t("falAudio.voice")}<Select size="sm" aria-label={t("falAudio.voice")} disabled={disabled} value={String(values.gender??'')} onChange={v=>field('gender',v)} options={[{value:'',label:t("falAudio.modelDefault")},{value:'female',label:t("falAudio.female")},{value:'male',label:t("falAudio.male")}]} /></label></>}
      <label>{t("falAudio.version")}<Select size="sm" aria-label={t("falAudio.version")} disabled={disabled} value={String(values.model??'mureka-9.5')} onChange={v=>field('model',v)} options={['mureka-9.5','mureka-9','mureka-8',...(endpoint.endsWith('/song')?['mureka-o2']:[]),'mureka-7.6'].map(model=>({value:model,label:model}))} /></label>
    </>}
    <label>{t("falAudio.fullParameters")}<textarea aria-label={t("falAudio.parameters")} disabled={disabled} value={parameters} onChange={e=>setParameters(e.target.value)}/></label>
    <p>{t("falAudio.parametersHint")}</p>
    {dirty&&<p role="status">{t("falAudio.unapplied")}</p>}
    {error&&<p role="alert">{typeof error === "string" ? error : t(error.id, error.values)}</p>}
    <button type="button" disabled={disabled||!dirty} onClick={async()=>{try{const parsed:unknown=JSON.parse(parameters);if(!isFalAudioEndpoint(endpoint)||!validFalMusicParameters(endpoint,parsed)){setError({id: "falAudio.invalidParameters"});return;}await onChange({...config,provider:'fal',model:endpoint,parameters:parsed as Record<string,unknown>});setError(undefined);}catch(e){setError(String(e));}}}>{t("falAudio.apply")}</button>
  </details>;
}
