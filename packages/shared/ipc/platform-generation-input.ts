import type { GenerationConfig } from './types';
import type { platformParametersSchema } from './platform';
import type { z } from 'zod';
type PlatformParameters=z.infer<typeof platformParametersSchema>;
import { hostedModel, requireHostedEntry } from '../models/hosted-catalog';

/** Composer controls the catalog lists for this model, plus its field values. The
 * platform maps, validates and prices them; its quote error is shown verbatim. */
export function hostedParameters(config:GenerationConfig){
  const {provider,model,platformQuote,parameters,inpaint,...controls}=config;
  const entry=requireHostedEntry(model);
  if(inpaint||controls.draft===true&&!entry.controls.includes('draft'))throw Error('此模型不支持草稿或图片编辑。');
  const sent:Record<string,string|number|boolean>={};
  for(const key of entry.controls){const value=controls[key];if(value!==undefined)sent[key]=value;}
  return {...parameters,...sent} as PlatformParameters;
}

type HostedReferenceMedia={kind?:string;width?:number;height?:number;duration?:number;fps?:number;frameCount?:number;sizeBytes?:number;mimeType?:string};
/** The reference description the platform prices: quote and submit both send exactly this shape. */
export function hostedReferenceDescriptor(media:HostedReferenceMedia,role:string|undefined){
  return {kind:media.kind,width:media.width,height:media.height,duration:media.duration,fps:media.fps,frameCount:media.frameCount,sizeBytes:media.sizeBytes,mimeType:media.mimeType,role};
}
export function hostedInput(kind:string,prompt:string,config:GenerationConfig,references:(HostedReferenceMedia&{role?:string;dataUri:string})[]){
  if(!hostedModel(config.model)||config.provider!=='fal'||requireHostedEntry(config.model).kind!==kind)throw Error('平台模型与节点类型或供应商不匹配。');
  return {prompt,images:references.map(r=>r.dataUri),parameters:hostedParameters(config),references:references.map(reference=>hostedReferenceDescriptor(reference,reference.role))};
}
