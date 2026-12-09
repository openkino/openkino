import type { HostedField } from './capability';
import { validateProviderInput } from './validate-provider-input';

// First-party GET snapshots and pricing limitations: docs/evidence/fal-models-20261029/video-tools.
const number=(key:string,label:string,min:number,max:number):HostedField=>({key,label,type:'number',min,max});
const boolean=(key:string,label:string):HostedField=>({key,label,type:'boolean'});
const select=(key:string,label:string,options:string[]):HostedField=>({key,label,type:'select',options});
const capability=(fields:HostedField[]=[],minReferences=1,maxReferences=1)=>({ratios:['原视频'],resolutions:['原视频'],durations:[0],modes:['标准'],minReferences,maxReferences,fields});
const topazModels=['Proteus','Proteus Natural','Iris','Iris Low Quality','Dione DV','Dione TV','Dione Robust','Dione Dehalo','Dione Robust Dehalo','Artemis High Quality','Artemis Medium Quality','Artemis Low Quality','Artemis Strong Halo','Artemis Medium Halo','Artemis Aliasing & Moire','Gaia HQ','Gaia CG','Gaia 2','Rhea','Theia Fine Tune Detail','Theia Fine Tune Fidelity'];
const upscaleFields=[number('upscale_factor','放大倍数',1,4),number('target_fps','输出帧率',16,60),...['compression','noise','halo','recover_detail'].map(k=>number(k,k,0,1)),number('grain','胶片颗粒',0,0.1),boolean('H264_output','H264 输出')];
const languages=['English','Spanish','French','Hindi','Italian','German','Polish','Portuguese','Chinese','Japanese','Dutch','Turkish','Korean','Danish','Arabic','Romanian','Mandarin','Filipino','Swedish','Indonesian','Ukrainian','Greek','Czech','Bulgarian','Malay','Slovak','Croatian','Tamil','Finnish','Russian'];
export const falV7VideoTools = {
  'topaz-video-upscale':{name:'Topaz · 视频超分（保真，推荐）',description:'精确增强 · 定价公式待供应商确认',endpoint:'topaz/upscale/video/precision',kind:'video',cost:600000,cap:100000000,input:{enable_safety_checker:true,model:'Proteus',upscale_factor:2},minReferences:1,maxReferences:1,capability:{...capability(upscaleFields),modes:topazModels}},
  'topaz-video-interpolate':{name:'Topaz · 视频补帧',description:'16–120 fps · 定价公式待供应商确认',endpoint:'topaz/interpolate/video',kind:'video',cost:1700000,cap:100000000,input:{enable_safety_checker:true,model:'Apollo',target_fps:60,slowdown_factor:1},minReferences:1,maxReferences:1,capability:{...capability([number('target_fps','输出帧率',16,120),number('slowdown_factor','慢动作倍数',1,8),boolean('H264_output','H264 输出')]),modes:['Apollo','Chronos','Aion']}},
  'seedvr-video-upscale':{name:'SeedVR · 视频超分（生成型）',description:'按输出百万像素帧计费 · 最高 4K',endpoint:'fal-ai/seedvr/upscale/video',kind:'video',cost:622080,cap:59719680,input:{enable_safety_checker:true,upscale_mode:'target',target_resolution:'1080p',output_format:'X264 (.mp4)',sync_mode:false},minReferences:1,maxReferences:1,capability:{...capability([number('seed','随机种子',0,2147483647),number('noise_scale','噪声',0,1),select('output_format','输出格式',['X264 (.mp4)','VP9 (.webm)','PRORES4444 (.mov)']),select('output_quality','质量',['low','medium','high','maximum']),select('output_write_mode','写入模式',['fast','balanced','small'])]),resolutions:['1080p','720p','1440p','2160p']}},
  'bria-video-background-removal':{name:'Bria · 视频去背景',description:'透明 WebM · 保留音轨 · 按输入秒计费',endpoint:'bria/video/background-removal/v3',kind:'video',cost:500000,cap:3000000,input:{background_color:'Transparent',output_container_and_codec:'webm_vp9',preserve_audio:true},minReferences:1,maxReferences:1,capability:capability([select('background_color','背景颜色',['Transparent','Black','White','Gray','Red','Green','Blue','Yellow','Cyan','Magenta','Orange']),select('output_container_and_codec','容器与编码',['webm_vp9','mov_proresks','mp4_h265','mp4_h264','mov_h265']),boolean('preserve_audio','保留音轨'),boolean('auto_zoom','自动裁切')])},
  'sam31-video':{name:'SAM 3.1 · 文字分割视频',description:'仅文字指定目标 · 按每 16 帧计费',endpoint:'fal-ai/sam-3-1/video',kind:'video',cost:190000,cap:4500000,input:{apply_mask:true,video_output_type:'VP9 (.webm)'},minReferences:1,maxReferences:1,capability:capability([boolean('apply_mask','应用蒙版'),select('video_output_type','输出格式',['X264 (.mp4)','VP9 (.webm)']),number('detection_threshold','检测阈值',0.1,1),number('max_num_objects','最多目标数',1,128)])},
  'heygen-video-translate':{name:'HeyGen · 视频译制',description:'极速 / 精准 · 最长 8 分钟 · 固定原片时长',endpoint:'fal-ai/heygen/v2/translate/speed',kind:'video',cost:500000,cap:48000000,input:{output_language:'English',enable_dynamic_duration:false},minReferences:1,maxReferences:1,capability:{...capability([select('output_language','目标语言',languages),boolean('translate_audio_only','仅翻译音轨'),number('speaker_num','说话人数',1,20),boolean('enable_caption','生成字幕文件')]),modes:['speed','precision']}},
  'heygen-video-lipsync':{name:'HeyGen · 视频口型同步',description:'视频 + 替换音轨 · 极速 / 精准 · 固定时长',endpoint:'fal-ai/heygen/v3/lipsync/speed',kind:'video',cost:500000,cap:48000000,input:{enable_dynamic_duration:false},minReferences:2,maxReferences:2,capability:{...capability([boolean('enable_caption','生成字幕'),boolean('disable_music_track','移除原背景音乐'),boolean('enable_speech_enhancement','增强替换语音')],2,2),modes:['speed','precision']}},
  'minimax-h3-reframe':{name:'MiniMax H3 Max · 视频扩画',description:'0.25–5 秒 · 480p / 768p · 长片计费待确认',endpoint:'minimax/h3-max/reframe-video',kind:'video',cost:400000,cap:400000,input:{enable_safety_checker:true,aspect_ratio:'16:9',resolution:'768p'},minReferences:1,maxReferences:1,capability:{...capability([number('seed','随机种子',0,4294967295)]),ratios:['16:9','9:16','1:1','4:3','3:4','21:9','9:21'],resolutions:['768p','480p']}},
  'veed-clean-audio':{name:'VEED · 音频降噪',description:'音频或视频输入 · 最长 30 分钟 · 输出 FLAC/WAV',endpoint:'veed/clean-audio',kind:'audio',cost:12500,cap:375000,input:{strength:0.874,target_lufs:-19,output_format:'flac'},minReferences:1,maxReferences:1,capability:{...capability([number('strength','降噪强度',0,1),number('target_lufs','目标响度',-40,-8),select('output_format','输出格式',['flac','wav'])]),ratios:['原声'],resolutions:['标准']}},
} satisfies Record<string,{name:string;description:string;endpoint:string;kind:'video'|'audio';cost:number;cap:number;input:Record<string,unknown>;minReferences:number;maxReferences:number;capability:ReturnType<typeof capability>}>;
export type FalV7VideoToolsModel=keyof typeof falV7VideoTools;
export type FalV7VideoToolsReference<T=unknown>={kind?:string;role?:string;duration?:number;width?:number;height?:number;fps?:number;frameCount?:number;url:T};
type PriceReference=Omit<FalV7VideoToolsReference,'url'|'role'>;
const fail=(key:string):never=>{throw Error('invalid_provider_parameter:parameters.'+key);};
const finite=(x:unknown,min:number,max:number)=>typeof x==='number'&&Number.isFinite(x)&&x>=min&&x<=max;
function pending(...dimensions:string[]):never {throw Object.assign(Error('parameter_pricing_pending:'+dimensions.join(',')),{code:'parameter_pricing_pending',dimensions});}
export function falV7VideoToolsEndpoint(id:FalV7VideoToolsModel,p:Record<string,unknown>={}):string {
  if(id==='heygen-video-translate'||id==='heygen-video-lipsync'){
    if(p.mode!==undefined&&!['speed','precision'].includes(String(p.mode)))fail('mode');
    return falV7VideoTools[id].endpoint.replace(/speed$/,String(p.mode??'speed'));
  }
  return falV7VideoTools[id].endpoint;
}
function validateRefs(id:FalV7VideoToolsModel,refs:PriceReference[]) {
  const model=falV7VideoTools[id];
  if(refs.length<model.minReferences||refs.length>model.maxReferences)fail('references');
  const video=refs.filter(r=>r.kind==='video'),audio=refs.filter(r=>r.kind==='audio');
  if(id==='veed-clean-audio'){
    if(video.length+audio.length!==1)fail('references');
  }else if(id==='heygen-video-lipsync'){
    if(video.length!==1||audio.length!==1)fail('references');
  }else if(video.length!==1||refs.length!==1)fail('references');
  for(const r of refs){
    const max=id==='veed-clean-audio'?1800:id.startsWith('heygen-')?480:id==='minimax-h3-reframe'?5:60;
    if(!finite(r.duration,id==='minimax-h3-reframe'?0.25:0.001,max))fail(r.kind+'_duration');
    if(r.kind==='video'&&(!Number.isSafeInteger(r.width)||!Number.isSafeInteger(r.height)||!finite(r.width,1,3840)||!finite(r.height,1,3840)||r.width!*r.height!>3840*2160))fail('video_resolution');
    if(r.fps!==undefined&&!finite(r.fps,1,120))fail('video_fps');
    if(r.frameCount!==undefined&&(!Number.isSafeInteger(r.frameCount)||!finite(r.frameCount,1,216000)))fail('video_frame_count');
  }
  return {video:video[0],audio:audio[0]};
}
export function falV7VideoToolsInput<T>(id:FalV7VideoToolsModel,prompt:string,p:Record<string,unknown>={},refs:FalV7VideoToolsReference<T>[]=[]):Record<string,unknown> {
  if(typeof prompt!=='string'||id==='sam31-video'&&!prompt.trim())fail('prompt');
  if(refs.some(r=>r.role&&r.role!=='reference'))fail('references');
  const {video,audio}=validateRefs(id,refs),model=falV7VideoTools[id];
  const extras=model.capability.fields.map(f=>f.key);
  if(Object.keys(p).some(k=>!['ratio','resolution','duration','count','mode',...extras].includes(k)))fail('unsupported_field');
  if(p.count!==undefined&&p.count!==1)fail('count');
  const input:Record<string,unknown>={...model.input};
  for(const k of extras)if(p[k]!==undefined)input[k]=p[k];
  if(id==='veed-clean-audio')input.audio_url=refs[0].url;
  else input.video_url=refs.find(r=>r.kind==='video')!.url;
  if(id==='heygen-video-lipsync')input.audio_url=refs.find(r=>r.kind==='audio')!.url;
  if(id==='minimax-h3-reframe'){
    input.prompt=prompt;
    input.aspect_ratio=p.ratio??'16:9';input.resolution=p.resolution??'768p';
    if(!['480p','768p'].includes(String(input.resolution)))fail('resolution');
  }
  if(id==='seedvr-video-upscale'){
    input.target_resolution=p.resolution??'1080p';
    const short=Number(String(input.target_resolution).replace('p',''));
    if(![720,1080,1440,2160].includes(short))fail('resolution');
    const scale=short/Math.min(video.width!,video.height!);
    // Bound geometry even for portrait or unusually wide source videos.
    if(Math.ceil(video.width!*scale)>3840||Math.ceil(video.height!*scale)>3840||Math.ceil(video.width!*scale)*Math.ceil(video.height!*scale)>3840*2160)fail('output_resolution');
  }
  if(id.startsWith('topaz-')){
    input.model=p.mode??input.model;
    if(id==='topaz-video-upscale'){
      const factor=Number(input.upscale_factor);
      if(['Proteus Natural','Gaia 2'].includes(String(input.model))&&factor!==2)fail('upscale_factor');
      if(video.width!*factor>3840||video.height!*factor>3840||video.width!*video.height!*factor*factor>3840*2160)fail('output_resolution');
    }
  }
  if(id==='seedvr-video-upscale'&&!['X264 (.mp4)','VP9 (.webm)','PRORES4444 (.mov)'].includes(String(input.output_format)))fail('output_format');
  if(id==='bria-video-background-removal'&&!['webm_vp9','mov_proresks','mp4_h265','mp4_h264','mov_h265'].includes(String(input.output_container_and_codec)))fail('output_container_and_codec');
  if(id==='sam31-video')input.prompt=prompt;
  if(id==='bria-video-background-removal'&&input.background_color==='Transparent'&&!['webm_vp9','mov_proresks'].includes(String(input.output_container_and_codec)))fail('alpha_container');
  if(id==='heygen-video-lipsync'&&Math.abs(video.duration!-audio.duration!)>0.05)fail('audio_video_duration_mismatch');
  const endpoint=falV7VideoToolsEndpoint(id,p);
  validateProviderInput(endpoint,Object.fromEntries(Object.entries(input).map(([k,v])=>[k,k.endsWith('_url')?'reference':v])));
  return input;
}
/** Frame metadata must come from host inspection, never untrusted quote parameters.
 * Fourth argument selects HeyGen mode; absent mode matches the speed endpoint default. */
