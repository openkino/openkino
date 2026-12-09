import type { HostedField } from './capability';
import { validateProviderInput } from './validate-provider-input';

/** Shared desktop/hosted contract. GET-only provider evidence is in
 * docs/evidence/fal-models-20261029/video-gen; no provider jobs were submitted. */
type Capability = {ratios:string[];resolutions:string[];durations:number[];modes:string[];minReferences:number;maxReferences:number;fields:HostedField[]};
type Reference<T=unknown> = {kind?:string;role?:string;duration?:number;width?:number;height?:number;url:T};
const range=(a:number,b:number)=>Array.from({length:b-a+1},(_,i)=>a+i);
const ratios=['16:9','9:16','1:1','4:3','3:4','21:9'];
const audio:HostedField={key:'generate_audio',label:'生成音频',type:'boolean'};
const codec:HostedField={key:'codec',label:'视频编码',type:'select',options:['auto','H264','H265']};
const expansion:HostedField={key:'prompt_expansion_mode',label:'提示词扩写',type:'select',options:['disabled','balanced','quality']};
const seed:HostedField={key:'seed',label:'随机种子',type:'number'};
function model(name:string,description:string,endpoint:string,cost:number,cap:number,input:Record<string,unknown>,capability:Capability){
  return {name,description,endpoint,kind:'video' as const,cost,cap,input,minReferences:capability.minReferences,maxReferences:capability.maxReferences,capability};
}
function gemini(mode:'text'|'image'|'reference'|'edit',version:'1.1'|'1.2'='1.1'){
  const editing=mode==='edit',image=mode==='image',reference=mode==='reference';
  const v12=version==='1.2';
  return model(`Gemini Omni Flash ${version} · `+({text:'文生视频',image:'首尾帧视频',reference:'多模态参考',edit:'视频编辑'}[mode]),editing?'视频编辑 · 输出时长规则未确认，托管报价待确认':v12?'360p–4K · 3–15 秒 · fal GET schema':'360p–4K · 3–10 秒 · 原生音频',
    `google/gemini-omni-flash/v${version}/`+(editing?'edit':mode+'-to-video'),editing?100000:v12?655200:800000,v12?3685500:3000000,
    editing?{resolution:'720p'}:{resolution:'720p',aspect_ratio:'16:9',duration:8},
    {ratios:editing?['原视频']:['16:9','9:16'],resolutions:['720p','360p','1080p','4k'],durations:editing?[0]:range(3,v12?15:10),modes:image?['首帧','首尾帧']:['标准'],minReferences:mode==='text'?0:1,maxReferences:editing?1:image?2:reference?6:0,fields:[]});
}
function seedance(tier:'fast'|'mini'|'flash',mode:'text'|'image'|'reference'){
  const flash=tier==='flash',bitrate=tier!=='mini';
  return model((flash?'Seedance 2.5 Flash':'Seedance 2.0 '+(tier==='fast'?'Fast':'Mini'))+' · '+({text:'文生视频',image:'首尾帧视频',reference:'多模态参考'}[mode]),flash?'480p / 720p · 4–30 秒 · 原生音频 · 按官方每秒价预估':'480p / 720p · 4–15 秒 · 原生音频 · token 几何保守预估',
    (flash?'bytedance/seedance-2.5/flash/':'bytedance/seedance-2.0/'+tier+'/')+mode+'-to-video',flash?1547000:tier==='fast'?1209600:773500,flash?(mode==='reference'?18625880:9282000):(tier==='fast'?3628800:2320500)*(mode==='reference'?2:1),
    // Flash image-to-video only accepts aspect_ratio "auto" (the frame's own geometry), so it is not sent.
    {resolution:'720p',duration:'5',...(flash&&mode==='image'?{}:{aspect_ratio:'16:9'}),generate_audio:true,codec:'auto',...(bitrate?{bitrate_mode:'standard'}:{})},
    {ratios:flash&&mode==='image'?['原图']:[...ratios,'auto'],resolutions:['720p','480p'],durations:range(4,flash?30:15),modes:mode==='image'?['首帧','首尾帧']:['标准'],minReferences:mode==='text'?0:1,maxReferences:mode==='text'?0:mode==='image'?2:flash?20:12,fields:[audio,codec,...(bitrate?[{key:'bitrate_mode',label:'视频码率',type:'select' as const,options:['standard','high']}]:[])]});
}
function h3(mode:'text'|'image'|'extend'){
  const extend=mode==='extend',image=mode==='image';
  return model('MiniMax H3 Max · '+({text:'文生视频',image:'首尾帧视频',extend:'视频延长'}[mode]),extend?'视频延长 · 参考 token 规则未公开，托管报价待确认':'480P / 768P / 1080P · 最长 15 秒 · 按非促销价及额外 0.7 秒预估',
    'minimax/h3-max/'+(extend?'extend-video':mode+'-to-video'),extend?400000:456000,extend?4800000:2512000,
    {resolution:'768P',duration:5,enable_safety_checker:true,...(extend?{aspect_ratio:'auto',enable_prompt_expansion:true,output:'extended'}:{prompt_expansion_mode:'balanced',sync_mode:false,...(!image?{aspect_ratio:'16:9'}:{})})},
    {ratios:image?['原图']:extend?['auto',...ratios]:ratios,resolutions:['768P','480P','1080P',...(extend?['2K']:[])],durations:[...(extend?[0.71]:[0.92]),...range(1,15)],modes:image?['首帧','首尾帧','尾帧']:['标准'],minReferences:mode==='text'?0:1,maxReferences:extend?4:image?3:1,fields:extend?[seed,{key:'enable_prompt_expansion',label:'提示词扩写',type:'boolean'},{key:'output',label:'输出内容',type:'select',options:['extended','continuation']}]:[seed,expansion]});
}
function wan(mode:'text'|'image'|'reference'){
  const image=mode==='image',reference=mode==='reference';
  return model('Wan 3.0 · '+({text:'文生视频',image:'首尾帧视频',reference:'多模态参考'}[mode]),'480p / 720p / 1080p · 2–30 秒 · 原生音频'+(reference?' · 参考视频时长另计':''),
    'alibaba/wan-3.0/'+mode+'-to-video',500000,6000000,
    {resolution:'720p',duration:5,audio:true,...(image?{}:{aspect_ratio:reference?'adaptive':'16:9'})},
    {ratios:image?['原图']:reference?['adaptive','16:9','9:16','1:1','4:3','3:4']:['16:9','9:16','1:1','4:3','3:4'],resolutions:['720p','480p','1080p'],durations:range(2,30),modes:image?['首帧','首尾帧']:['标准'],minReferences:mode==='text'?0:1,maxReferences:image?2:reference?20:0,fields:[{key:'audio',label:'生成音频',type:'boolean'}]});
}
export const falV7VideoGen = {
  'wan-30-text':wan('text'),
  'wan-30-image':wan('image'),
  'wan-30-reference':wan('reference'),
  'gemini-omni-11-text':gemini('text'),
  'gemini-omni-11-image':gemini('image'),
  'gemini-omni-11-reference':gemini('reference'),
  'gemini-omni-11-edit':gemini('edit'),
  'gemini-omni-12-text':gemini('text','1.2'),
  'gemini-omni-12-image':gemini('image','1.2'),
  'gemini-omni-12-reference':gemini('reference','1.2'),
  'seedance-2-fast-text':seedance('fast','text'),
  'seedance-2-fast-image':seedance('fast','image'),
  'seedance-2-fast-reference':seedance('fast','reference'),
  'seedance-2-mini-text':seedance('mini','text'),
  'seedance-2-mini-image':seedance('mini','image'),
  'seedance-2-mini-reference':seedance('mini','reference'),
  'seedance-25-flash-text':seedance('flash','text'),
  'seedance-25-flash-image':seedance('flash','image'),
  'seedance-25-flash-reference':seedance('flash','reference'),
  'minimax-h3-max-text':h3('text'),
  'minimax-h3-max-image':h3('image'),
  'minimax-h3-max-extend':h3('extend'),
  'omnihuman-v2':model('OmniHuman v2 · 数字人','一张人像 + 一段音频 · 4–300 秒 · 按音频时长预估','bytedance/omnihuman/v2',525000,31500000,{},
    {ratios:['原图'],resolutions:['模型默认'],durations:[0],modes:['音频驱动'],minReferences:2,maxReferences:2,fields:[]}),
};
type ModelId=keyof typeof falV7VideoGen;
const fail=(key:string):never=>{throw Error('invalid_provider_parameter:parameters.'+key);};
const timed=(r:{duration?:number},min:number,max:number,key:string)=>{if(typeof r.duration!=='number'||!Number.isFinite(r.duration)||r.duration<min||r.duration>max)fail(key);return r.duration!;};
const sum=(rs:{duration?:number}[],min:number,max:number,key:string)=>{const seconds=rs.reduce((n,r)=>n+timed(r,min,max,key),0);if(seconds>max)fail(key);return seconds;};
const dimensions=(r:{width?:number;height?:number},min:number,max:number,key:string,checkAspect=true)=>{
  if(!Number.isSafeInteger(r.width)||!Number.isSafeInteger(r.height)||r.width!<min||r.height!<min||r.width!>max||r.height!>max||checkAspect&&(r.width!/r.height!<0.4||r.width!/r.height!>2.5))fail(key);
};

export function falV7VideoGenInput<T>(id:ModelId,prompt:string,p:Record<string,unknown>={},refs:Reference<T>[]=[]):Record<string,unknown>{
  const m=falV7VideoGen[id];
  if(typeof prompt!=='string'||id!=='omnihuman-v2'&&!prompt.trim())fail('prompt');
  if(refs.length<m.minReferences||refs.length>m.maxReferences||refs.some(r=>!['image','video','audio'].includes(r.kind??'image')||r.role!==undefined&&!['reference','first-frame','last-frame'].includes(r.role)))fail('references');
  const images=refs.filter(r=>(r.kind??'image')==='image'),videos=refs.filter(r=>r.kind==='video'),audios=refs.filter(r=>r.kind==='audio');
  const allowed=['ratio','resolution','duration','count','mode',...m.capability.fields.map(f=>f.key)];
  if(Object.keys(p).some(k=>!allowed.includes(k)))fail('unsupported_field');
  if(p.count!==undefined&&p.count!==1)fail('count');
  if(p.mode!==undefined&&!m.capability.modes.includes(String(p.mode))&&p.mode!=='标准')fail('mode');
  const input:Record<string,unknown>={...m.input,...(prompt?{prompt}:{})};
  for(const f of m.capability.fields)if(p[f.key]!==undefined){if(f.options&&!f.options.includes(String(p[f.key])))fail(f.key);input[f.key]=p[f.key];}
  if('resolution' in m.input&&p.resolution!==undefined)input.resolution=p.resolution;
  if('aspect_ratio' in m.input&&p.ratio!==undefined)input.aspect_ratio=p.ratio;
  if('duration' in m.input&&p.duration!==undefined){
    if(id.startsWith('seedance')){
      const maxSeconds=id.startsWith('seedance-25-flash')?30:15;
      if(p.duration!=='auto'&&!(typeof p.duration==='number'&&Number.isSafeInteger(p.duration))&&!(typeof p.duration==='string'&&/^\d+$/.test(p.duration)&&Number(p.duration)>=4&&Number(p.duration)<=maxSeconds))fail('duration');
      input.duration=String(p.duration);
    }else input.duration=p.duration;
  }
  if(id==='omnihuman-v2'){
    if(images.length!==1||audios.length!==1||videos.length)fail('references');
    timed(audios[0],4,300,'audio_duration');dimensions(images[0],300,6000,'image_dimensions');
    input.image_url=images[0].url;input.audio_url=audios[0].url;
  }else if(id==='gemini-omni-11-edit'||id==='minimax-h3-max-extend'){
    if(videos.length!==1||images.length)fail('references');
    if(id==='gemini-omni-11-edit'){
      if(audios.length)fail('references');
      timed(videos[0],Number.MIN_VALUE,300,'video_duration'); // Local transport limit; no official edit limit was published.
    }else{
      timed(videos[0],1.625,60,'video_duration');dimensions(videos[0],1,16384,'video_dimensions');
      if(audios.length>3)fail('references');sum(audios,2,15,'audio_duration');
      if(audios.length)input.reference_audio_urls=audios.map(r=>r.url);
    }
    input.video_url=videos[0].url;
  }else if(id==='wan-30-image'){
    if(videos.length||audios.length||images.length<1||images.length>2)fail('references');
    if(p.mode==='首尾帧'&&images.length!==2||p.mode==='首帧'&&images.length!==1)fail('references');
    // Unlabelled frames are ordered (first, last), as in the other first/last-frame builders.
    const ends=images.filter(r=>r.role==='last-frame'),starts=images.filter(r=>r.role!=='last-frame');
    if(ends.length>1||ends.length&&starts.length!==1)fail('references');
    input.start_image_url=starts[0].url;
    if(ends.length)input.end_image_url=ends[0].url;else if(images.length===2)input.end_image_url=images[1].url;
  }else if(id==='wan-30-reference'){
    if(refs.some(r=>r.role&&r.role!=='reference'))fail('references');
    if(images.length>10||videos.length>5||audios.length>5)fail('references');
    const seconds=videos.length?sum(videos,1,15,'video_duration'):0;sum(audios,1,15,'audio_duration');
    if(seconds+Number(input.duration)>30)fail('duration');
    if(images.length)input.reference_image_urls=images.map(r=>r.url);
    if(videos.length)input.reference_video_urls=videos.map(r=>r.url);
    if(audios.length)input.reference_audio_urls=audios.map(r=>r.url);
  }else if(id.endsWith('-reference')){
    if(refs.some(r=>r.role&&r.role!=='reference'))fail('references');
    if(id.startsWith('gemini')){
      if(images.length>(id.includes('-12-')?6:10)||videos.length>3||audios.length)fail('references');
      if(id.includes('-12-')){
        if(videos.length>1&&videos.some(r=>(r.duration??0)>10))fail('video_duration');
        videos.forEach(r=>timed(r,3,15,'video_duration'));
      } else videos.forEach(r=>timed(r,Number.MIN_VALUE,10,'video_duration'));
      if(videos.length)input.reference_video_urls=videos.map(r=>r.url);
    }else if(id.startsWith('seedance-25-flash')){
      // Each reference video/audio 1.8–30.2 s, combined at most 30.2 s (fal schema).
      if(images.length>10||videos.length>5||audios.length>5||!images.length&&!videos.length)fail('references');
      for(const media of [videos,audios])sum(media,1.8,30.2,'reference_duration');
      if(videos.length)input.video_urls=videos.map(r=>r.url);
      if(audios.length)input.audio_urls=audios.map(r=>r.url);
    }else{
      if(images.length>9||videos.length>3||audios.length>3||!images.length&&!videos.length)fail('references');
      if(videos.length){
        const total=sum(videos,Number.MIN_VALUE,15,'video_duration');if(total<2)fail('video_duration');
        // Provider states the pixel-area range as 640x640 through 834x1112.
        videos.forEach(r=>{dimensions(r,1,Number.MAX_SAFE_INTEGER,'video_dimensions',false);const area=r.width!*r.height!;if(area<640*640||area>834*1112)fail('video_dimensions');});
        input.video_urls=videos.map(r=>r.url);
      }
      sum(audios,Number.MIN_VALUE,15,'audio_duration');if(audios.length)input.audio_urls=audios.map(r=>r.url);
    }
    if(images.length)input.image_urls=images.map(r=>r.url);
  }else{
    const imageMode=id.endsWith('-image'),h3Model=id.startsWith('minimax');
    if(videos.length||audios.length>(h3Model?1:0)||!imageMode&&images.length||imageMode&&(images.length<1||images.length>2))fail('references');
    if(refs.some(r=>(r.kind??'image')!=='image'&&r.role&&r.role!=='reference'))fail('references');
    if(audios.length){timed(audios[0],2,300,'audio_duration');if(Number(input.duration)<2)fail('duration');input.target_audio_url=audios[0].url;}
    if(imageMode){
      if(id.includes('gemini-omni-12')&&images.length===2&&Number(p.duration??input.duration)>10)fail('duration');
      const tailOnly=h3Model&&p.mode==='尾帧'&&images.length===1;
      const starts=tailOnly?[]:images.filter(r=>r.role!=='last-frame'),ends=tailOnly?images:images.filter(r=>r.role==='last-frame');
      if(ends.length){
        if(ends.length!==1||starts.length>1||!h3Model&&starts.length!==1)fail('references');
        if(starts.length)input.image_url=starts[0].url;input.end_image_url=ends[0].url;
      }else{input.image_url=images[0].url;if(images.length===2)input.end_image_url=images[1].url;}
      if(p.mode==='首尾帧'&&images.length!==2||p.mode==='首帧'&&(images.length!==1||ends.length)||p.mode==='尾帧'&&(images.length!==1||ends.length!==1))fail('references');
    }
  }
  // Local BYOK media handles are uploaded by Electron; validate their schema
  // positions without serializing private native handles into error messages.
  const schemaInput=Object.fromEntries(Object.entries(input).map(([k,v])=>[k,k.endsWith('_urls')?(v as unknown[]).map(()=> 'reference'):k.endsWith('_url')?'reference':v]));
  validateProviderInput(m.endpoint,schemaInput);
  return input;
}

class PricingPending extends Error{
  readonly code='parameter_pricing_pending';
  constructor(readonly dimensions:string[]){super('该参数组合暂无可核验的官方计价规则');}
}
const pending=(...keys:string[]):never=>{throw new PricingPending(keys);};
