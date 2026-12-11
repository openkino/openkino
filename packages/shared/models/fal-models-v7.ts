import {hostedModel} from './hosted-catalog';
import {falV7VideoGen, falV7VideoGenInput} from './fal-models-v7-video-gen';
import {falV7VideoTools, falV7VideoToolsInput, falV7VideoToolsEndpoint} from './fal-models-v7-video-tools';
import {falV7Image, falV7ImageInput, falV7ImageEndpoint, falV7ImageForEditEndpoint} from './fal-models-v7-image';
import {falV7Audio, falV7AudioInput} from './fal-models-v7-audio';
import type {HostedField} from './capability';

/** Catalog 7. Hosts own URLs and identities; adapters only build validated input. */
const registry={...falV7VideoGen,...falV7VideoTools,...falV7Image,...falV7Audio};
/** Widen presentation metadata once: consumers need stable IDs and a uniform
 * contract, not a combinatorial union of every literal menu field. */
type FalV7Entry={name:string;description:string;endpoint:string;kind:'image'|'video'|'audio';cost:number;cap:number;input:Record<string,unknown>;minReferences:number;maxReferences:number;capability:{ratios:readonly string[];resolutions:readonly string[];durations:readonly number[];modes:readonly string[];minReferences:number;maxReferences:number;fields:readonly HostedField[]}};
export const falV7:{[K in keyof typeof registry]:FalV7Entry}=registry;
export type FalV7Model=keyof typeof falV7;
export type FalV7Reference<T=unknown>={kind?:string;role?:string;duration?:number;width?:number;height?:number;fps?:number;frameCount?:number;sizeBytes?:number;mimeType?:string;url:T};
export const falV7Ids=Object.keys(falV7) as FalV7Model[];
export const isFalV7=(id:string):id is FalV7Model=>Object.hasOwn(falV7,id);
export function falV7ForModel(model:string):FalV7Model|undefined {
  const id=hostedModel(model);
  return id&&isFalV7(id)?id:falV7ForEndpoint(model);
}
export function falV7UsesSourceDuration(model:string):boolean {
  const id=falV7ForModel(model);
  return !!id&&falV7[id].capability.durations.every(d=>d===0);
}
/** Model-specific public control schema, distinct from fal's raw payload.
 * consent is a platform authorization gate and never a supplier parameter. */
export function falV7ParameterSchema(id:FalV7Model) {
  const c=falV7[id].capability;
  const properties:Record<string,unknown>={ratio:{type:'string',enum:c.ratios},resolution:{type:'string',enum:c.resolutions},duration:{type:'number',enum:c.durations},mode:{type:'string',enum:c.modes},count:{type:'integer',const:1}};
  for(const field of c.fields){
    const f=field as {key:string;type:string;options?:readonly string[];min?:number;max?:number;maxLength?:number};
    properties[f.key]={type:f.type==='select'||f.type==='textarea'||f.type==='text'?'string':f.type,...f.options?{enum:f.options}:{},...f.min!==undefined?{minimum:f.min}:{},...f.max!==undefined?{maximum:f.max}:{},...f.maxLength?{maxLength:f.maxLength}:{}};
  }
  if(id==='minimax-voice-clone')properties.consent={type:'boolean',const:true,description:'我确认这是我本人的声音，或已获得本人授权'};
  return {type:'object',properties,...id==='minimax-voice-clone'?{required:['consent']}:{},additionalProperties:false};
}
export function falV7ForEndpoint(endpoint:string):FalV7Model|undefined {
  return falV7Ids.find(id=>falV7[id].endpoint===endpoint)
    ??(endpoint==='fal-ai/heygen/v2/translate/precision'?'heygen-video-translate':endpoint==='fal-ai/heygen/v3/lipsync/precision'?'heygen-video-lipsync':falV7ImageForEditEndpoint(endpoint));
}
export function falV7Endpoint(id:FalV7Model,p:Record<string,unknown>={},refs:Omit<FalV7Reference,'url'>[]=[]):string {
  if(Object.hasOwn(falV7VideoTools,id))return falV7VideoToolsEndpoint(id as keyof typeof falV7VideoTools,p);
  if(Object.hasOwn(falV7Image,id))return falV7ImageEndpoint(id as keyof typeof falV7Image,p,refs);
  return falV7[id].endpoint;
}
export function falV7Input<T>(id:FalV7Model,prompt:string,p:Record<string,unknown>={},refs:FalV7Reference<T>[]=[]):Record<string,unknown> {
  falV7ValidateReferenceFiles(id,refs);
  if(Object.hasOwn(falV7VideoGen,id))return falV7VideoGenInput(id as keyof typeof falV7VideoGen,prompt,p,refs);
  if(Object.hasOwn(falV7VideoTools,id))return falV7VideoToolsInput(id as keyof typeof falV7VideoTools,prompt,p,refs);
  if(Object.hasOwn(falV7Image,id))return falV7ImageInput(id as keyof typeof falV7Image,prompt,p,refs);
  return falV7AudioInput(id as keyof typeof falV7Audio,prompt,p,refs);
}
/** Real hosts supply byte counts/MIME from owned files; schema-only callers
 * may omit transport metadata. These local caps are no larger than published
 * Seedance/OmniHuman limits and the platform's 32MiB upload boundary. */
export function falV7ValidateReferenceFiles(id:FalV7Model,refs:Omit<FalV7Reference,'url'>[]) {
  for(const r of refs){
    const kind=r.kind??'image',limit=kind==='image'?30_000_000:kind==='audio'?15_000_000:32*1024*1024;
    if(r.sizeBytes!==undefined&&(!Number.isSafeInteger(r.sizeBytes)||r.sizeBytes<=0||r.sizeBytes>limit))throw Error('invalid_provider_parameter:references.file_size');
    if(r.mimeType&&kind==='video'&&!['video/mp4','video/quicktime'].includes(r.mimeType))throw Error('invalid_provider_parameter:references.video_format');
    if(r.mimeType&&kind==='audio'&&(id==='omnihuman-v2'||id.startsWith('seedance-2-'))&&!['audio/mpeg','audio/wav','audio/x-wav'].includes(r.mimeType))throw Error('invalid_provider_parameter:references.audio_format');
  }
  if(id.startsWith('seedance-2-')&&refs.filter(r=>r.kind==='video').reduce((n,r)=>n+(r.sizeBytes??0),0)>=50_000_000)throw Error('invalid_provider_parameter:references.video_total_bytes');
}
