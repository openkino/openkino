import { validateProviderInput } from './validate-provider-input';

/** fal OpenAPI + llms.txt snapshots: docs/evidence/fal-models-20261028.
 * This adapter is shared with desktop BYOK; URLs are supplied by the host. */
export const falV6 = {
  'heygen-avatar4': {description:'人像照片 + 配音音频 · 按音频秒数计费',name:'HeyGen Avatar 4 · 数字人',endpoint:'fal-ai/heygen/avatar4/image-to-video',kind:'video',cost:500000,cap:30000000,input:{resolution:'720p',aspect_ratio:'16:9',enable_safety_checker:true},minReferences:2,maxReferences:2},
  'elevenlabs-v4': {description:'文字配音 · 按输入字符计费 · MP3',name:'ElevenLabs v4 · 配音',endpoint:'elevenlabs/tts/eleven-v4',kind:'audio',cost:8000,cap:400000,input:{voice:'Rachel',output_format:'mp3_44100_128'},minReferences:0,maxReferences:0},
  'elevenlabs-sfx': {description:'音效 · 0.5–22 秒 · 自动时长按 22 秒预估',name:'ElevenLabs · 音效',endpoint:'fal-ai/elevenlabs/sound-effects/v2',kind:'audio',cost:44000,cap:44000,input:{output_format:'mp3_44100_128'},minReferences:0,maxReferences:0},
  'minimax-speech-28': {description:'中文配音 · 按输入字符计费 · MP3',name:'MiniMax Speech 2.8 · 配音',endpoint:'fal-ai/minimax/speech-2.8-hd',kind:'audio',cost:10000,cap:1000000,input:{output_format:'url',voice_setting:{voice_id:'Wise_Woman'},audio_setting:{format:'mp3'},enable_safety_checker:true},minReferences:0,maxReferences:0},
  'minimax-music-3': {description:'歌曲或纯音乐 · 1–300 秒 · 按所选时长上限报价 · WAV',name:'MiniMax Music 3 · 音乐',endpoint:'minimax/music-3',kind:'audio',cost:120000,cap:600000,input:{duration:60,enable_safety_checker:true},minReferences:0,maxReferences:0},
  'kling-v4-text': {description:'720p / 1080p · 3–30 秒 · 文生视频',name:'Kling V4 · 文生视频',endpoint:'kling/v4/text-to-video',kind:'video',cost:785000,cap:7050000,input:{duration:5,resolution:'720p',aspect_ratio:'16:9'},minReferences:0,maxReferences:0},
  'kling-v4-image': {description:'720p / 1080p · 3–30 秒 · 首帧及可选尾帧',name:'Kling V4 · 首帧视频',endpoint:'kling/v4/image-to-video',kind:'video',cost:785000,cap:7050000,input:{duration:5,resolution:'720p'},minReferences:1,maxReferences:2},
  'kling-v4-reference': {description:'720p / 1080p · 图片或视频参考 · 视频按输入加输出时长预估',name:'Kling V4 · 参考图视频',endpoint:'kling/v4/reference-to-video',kind:'video',cost:785000,cap:8601000,input:{duration:5,resolution:'720p',aspect_ratio:'16:9'},minReferences:1,maxReferences:15},
  'kling-v4-flash-text': {description:'720p · 3–20 秒 · 文生视频 · $0.094/秒',name:'Kling V4 Flash · 抢先体验 · 文生视频',endpoint:'kling/v4/flash/text-to-video',kind:'video',cost:470000,cap:1880000,input:{duration:5,resolution:'720p',aspect_ratio:'16:9'},minReferences:0,maxReferences:0},
  'kling-v4-flash-image': {description:'720p · 3–20 秒 · 首帧生视频 · 不支持尾帧 · $0.094/秒',name:'Kling V4 Flash · 抢先体验 · 首帧视频',endpoint:'kling/v4/flash/image-to-video',kind:'video',cost:470000,cap:1880000,input:{duration:5,resolution:'720p'},minReferences:1,maxReferences:1},
  'kling-v4-flash-reference': {description:'720p · 3–20 秒 · 图片或视频参考 · 最多 10 张图与 5 段视频 · $0.094/秒',name:'Kling V4 Flash · 抢先体验 · 参考生视频',endpoint:'kling/v4/flash/reference-to-video',kind:'video',cost:470000,cap:1880000,input:{duration:5,resolution:'720p',aspect_ratio:'16:9'},minReferences:1,maxReferences:15},
} as const;
export type FalV6Model = keyof typeof falV6;
export const isFalV6 = (id:string):id is FalV6Model => Object.hasOwn(falV6,id);
export const falV6ForEndpoint = (endpoint:string):FalV6Model|undefined => (Object.keys(falV6) as FalV6Model[]).find(id=>falV6[id].endpoint===endpoint);
export const elevenV4Voices=['Rachel','Aria','Roger','Sarah','Laura','Charlie','George','Callum','River','Liam','Charlotte','Alice','Matilda','Will','Jessica','Eric','Chris','Brian','Daniel','Lily','Bill'];
export const minimax28Voices=['Wise_Woman','Friendly_Person','Inspirational_girl','Deep_Voice_Man','Calm_Woman','Casual_Guy','Lively_Girl','Patient_Man','Young_Knight','Determined_Man','Lovely_Girl','Decent_Boy','Imposing_Manner','Elegant_Man','Abbess','Sweet_Girl_2','Exuberant_Girl'];
export type FalV6Reference<T=unknown> = {kind?:string;role?:string;duration?:number;url:T};
const fail=(key:string):never=>{throw Error('invalid_provider_parameter:parameters.'+key);};

export function falV6Input<T>(id:FalV6Model,prompt:string,p:Record<string,unknown>={},refs:FalV6Reference<T>[]=[]):Record<string,unknown> {
  const model=falV6[id],images=refs.filter(r=>(r.kind??'image')==='image'),videos=refs.filter(r=>r.kind==='video'),audios=refs.filter(r=>r.kind==='audio');
  if(typeof prompt!=='string'||(!prompt.trim()&&!(id==='heygen-avatar4'&&audios.length)&&id!=='kling-v4-flash-image'))fail('prompt');
  if(refs.some(r=>!['image','video','audio'].includes(r.kind??'image')||r.role==='derived'))fail('references');
  if(refs.length<model.minReferences||refs.length>model.maxReferences)fail('references');
  if(id==='heygen-avatar4'){
    // Script-driven output length is unknowable before generation, so only
    // audio-driven avatars can be quoted exactly (fal bills output seconds).
    if(images.length!==1||videos.length||audios.length!==1)fail('references');
    if((!Number.isFinite(audios[0].duration)||audios[0].duration!<=0||audios[0].duration!>300))fail('audio_duration');
  }else if(id==='kling-v4-reference'||id==='kling-v4-flash-reference'){
    if(audios.length||images.length>10||videos.length>5||refs.some(r=>r.role&&r.role!=='reference'))fail('references');
    const maxVideoDuration=id==='kling-v4-flash-reference'?20.05:30.05;
    if(videos.some(r=>!Number.isFinite(r.duration)||r.duration!<3||r.duration!>maxVideoDuration)||videos.reduce((n,r)=>n+r.duration!,0)>maxVideoDuration)fail('video_duration');
  }else if(videos.length||audios.length)fail('references');
  const keys=['ratio','resolution','duration','count','mode'];
  const extra=id==='heygen-avatar4'?['talking_style','caption']:
    id==='elevenlabs-v4'?['voice','stability','similarity_boost','language_code']:
    id==='elevenlabs-sfx'?['duration_seconds','loop','prompt_influence']:
    id==='minimax-speech-28'?['voice_setting','language_boost']:
    id==='minimax-music-3'?['lyrics','seed']:[];
  // Output delivery, safety, media and supplier identities cannot be overridden.
  if(Object.keys(p).some(k=>![...keys,...extra].includes(k)))fail('unsupported_field');
  if(p.count!==undefined&&p.count!==1)fail('count');
  const input:Record<string,unknown>={...model.input,prompt};
  for(const k of extra)if(p[k]!==undefined)input[k]=p[k];
  if(model.kind==='video'){
    if(p.resolution!==undefined)input.resolution=p.resolution;
    if(id!=='kling-v4-image'&&id!=='kling-v4-flash-image'&&p.ratio!==undefined)input.aspect_ratio=p.ratio;
    if(id.startsWith('kling-v4'))input.duration=p.duration??5;
  }
  if(id==='elevenlabs-v4'||id==='elevenlabs-sfx'){
    input.text=prompt;delete input.prompt;
    if(id==='elevenlabs-v4')input.voice=p.voice??p.mode??'Rachel';
    if(id==='elevenlabs-sfx'&&p.duration!==undefined&&p.duration!==0)input.duration_seconds=p.duration;
  }
  if(id==='minimax-speech-28'){
    input.voice_setting=p.voice_setting??{voice_id:p.mode??'Wise_Woman'};
    const setting=input.voice_setting as Record<string,unknown>;
    if(!minimax28Voices.includes(String(setting.voice_id??'Wise_Woman')))fail('voice_setting.voice_id');
  }
  if(id==='minimax-music-3'){
    if(p.mode!==undefined&&!['歌曲','纯音乐'].includes(String(p.mode)))fail('mode');
    input.duration=p.duration??60;
    input.lyrics=p.mode==='纯音乐'?'[instrumental]':p.lyrics;
    if(typeof input.lyrics!=='string'||!input.lyrics.trim())fail('lyrics');
    if(p.mode==='纯音乐')input.prompt=prompt+'\nInstrumental music only, no vocals.';
  }
  if(id==='heygen-avatar4'){
    input.image_url=images[0].url;
    input.audio_url=audios[0].url;delete input.prompt;
  }else if(id==='kling-v4-image'){
    const starts=images.filter(r=>r.role!=='last-frame'),ends=images.filter(r=>r.role==='last-frame');
    // Unlabelled pair means ordered first/last, matching the documented UI.
    if(ends.length){if(starts.length!==1||ends.length!==1)fail('references');input.start_image_url=starts[0].url;input.end_image_url=ends[0].url;}
    else{input.start_image_url=images[0].url;if(images.length===2)input.end_image_url=images[1].url;}
    if(p.mode==='首尾帧'&&images.length!==2||p.mode==='首帧'&&images.length!==1)fail('references');
  }else if(id==='kling-v4-flash-image'){
    if(refs.some(r=>r.role==='last-frame'))throw Error('Kling V4 Flash image-to-video 不支持尾帧（end_image_url）。');
    if(images.length!==1)fail('references');
    input.start_image_url=images[0].url;
  }else if(id==='kling-v4-reference'||id==='kling-v4-flash-reference'){
    if(images.length)input.image_urls=images.map(r=>r.url);
    if(videos.length)input.video_urls=videos.map(r=>r.url);
  }
  // Schema validation is for JSON URLs; native BYOK local file handles are
  // validated/uploaded by Electron before its single queue submission.
  const schemaInput=Object.fromEntries(Object.entries(input).map(([k,v])=>[k,k.endsWith('_urls')?(v as unknown[]).map(()=> 'reference'):k.endsWith('_url')?'reference':v]));
  validateProviderInput(model.endpoint,schemaInput);
  return input;
}
