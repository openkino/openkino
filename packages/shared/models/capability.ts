import { elevenV4Voices, minimax28Voices, type FalV6Model } from './fal-models-v6';

/** The hosted contract is shared by discovery, desktop controls and admission.
 * BYOK suggestions do not define the platform's supported/billable inputs. */
export type HostedField = {key:string;label:string;type:'select'|'boolean'|'number'|'text'|'textarea';options?:readonly string[];min?:number;max?:number;maxLength?:number};
export type HostedCapability = {ratios:string[];resolutions:string[];durations:number[];modes:string[];minReferences:number;maxReferences:number;fields:HostedField[];draftCompletion?:{model:'seedance-25';sourceParameter:'draft_job_id';resolution:'1080p';validDays:7;requiresQuote:true};
  /** Upstream range for each reference video, checked before submission (seconds). */
  referenceVideoSeconds?:{min:number;max:number}};
export const ratios=['16:9','9:16','1:1','4:3','3:4','21:9'];
export const imageRatios=['1:1','4:3','3:4','16:9','9:16'];
export const range=(min:number,max:number)=>Array.from({length:max-min+1},(_,i)=>i+min);
export const seed:HostedField={key:'seed',label:'随机种子',type:'number',min:0,max:2147483647};
export const audio:HostedField={key:'generate_audio',label:'生成音频',type:'boolean'};
export const format:HostedField={key:'output_format',label:'图片格式',type:'select',options:['png','jpeg','webp']};
export const negative:HostedField={key:'negative_prompt',label:'负面提示词',type:'textarea',maxLength:2000};
export const videoEncoding:HostedField[]=[{key:'codec',label:'视频编码',type:'select',options:['auto','H264','H265']},{key:'bitrate_mode',label:'视频码率',type:'select',options:['standard','high']}];
export const base:HostedCapability={ratios:imageRatios,resolutions:['1K'],durations:[5],modes:['标准'],minReferences:0,maxReferences:0,fields:[]};
export function falV6Capability(model:FalV6Model):HostedCapability {
  const a={...base,ratios:['原声'],resolutions:['标准'],durations:[0],modes:['标准']};
  if(model==='elevenlabs-v4')return {...a,modes:elevenV4Voices};
  if(model==='minimax-speech-28')return {...a,modes:minimax28Voices};
  if(model==='elevenlabs-sfx')return {...a,durations:[0,...range(1,22)],fields:[{key:'duration_seconds',label:'音效时长（秒，留空自动）',type:'number',min:0.5,max:22},{key:'loop',label:'循环音效',type:'boolean'}]};
  if(model==='minimax-music-3')return {...a,durations:range(1,300),modes:['歌曲','纯音乐'],fields:[{key:'lyrics',label:'歌词（歌曲模式必填）',type:'textarea',maxLength:10000}]};
  if(model==='heygen-avatar4')return {...base,ratios:['16:9','9:16','4:5','5:4','1:1','auto'],resolutions:['720p','360p','480p','540p','1080p'],durations:[0],modes:['音频驱动'],minReferences:2,maxReferences:2,fields:[{key:'talking_style',label:'动作风格',type:'select',options:['stable','expressive']},{key:'caption',label:'生成字幕',type:'boolean'}]};
  if(model==='kling-v4-flash-text'||model==='kling-v4-flash-reference')return {...base,ratios:['16:9','9:16','1:1','21:9'],resolutions:['720p'],durations:range(3,20),modes:['标准'],minReferences:model==='kling-v4-flash-text'?0:1,maxReferences:model==='kling-v4-flash-text'?0:15,fields:[]};
  if(model==='kling-v4-flash-image')return {...base,ratios:['原图'],resolutions:['720p'],durations:range(3,20),modes:['首帧'],minReferences:1,maxReferences:1,fields:[]};
  return {...base,ratios:model==='kling-v4-image'?['原图']:['16:9','9:16','1:1','21:9'],resolutions:['720p','1080p'],durations:range(3,30),modes:model==='kling-v4-image'?['首帧','首尾帧']:['标准'],minReferences:model==='kling-v4-text'?0:1,maxReferences:model==='kling-v4-text'?0:model==='kling-v4-image'?2:15,fields:[]};
}
