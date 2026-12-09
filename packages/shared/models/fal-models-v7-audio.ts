import {validateProviderInput} from './validate-provider-input';
import type {HostedField} from './capability';

const voices=['Achernar','Achird','Algenib','Algieba','Alnilam','Aoede','Autonoe','Callirrhoe','Charon','Despina','Enceladus','Erinome','Fenrir','Gacrux','Iapetus','Kore','Laomedeia','Leda','Orus','Pulcherrima','Puck','Rasalgethi','Sadachbia','Sadaltager','Schedar','Sulafat','Umbriel','Vindemiatrix','Zephyr','Zubenelgenubi'];
const elevenVoices=['Aria','Roger','Sarah','Laura','Charlie','George','Callum','River','Liam','Charlotte','Alice','Matilda','Will','Jessica','Eric','Chris','Brian','Daniel','Lily','Bill'];
const seed:HostedField={key:'seed',label:'随机种子',type:'number',min:0,max:2147483647};
const capability=(minReferences:number,maxReferences:number,durations:number[],fields:HostedField[])=>({ratios:['原声'],resolutions:['标准'],durations,modes:['标准'],minReferences,maxReferences,fields});
/** Published GET-only evidence: docs/evidence/fal-models-20261029/audio.
 * Currency is microUSD, 10000 microUSD = 1 credit. Product limits deliberately
 * constrain otherwise unbounded supplier inputs. Clone reuse with 2.8 is pending. */
export const falV7Audio={
  'elevenlabs-dialogue-v3':{name:'ElevenLabs v3 · 多人对话',description:'结构化多人对白 JSON · 每千字符约16积分',endpoint:'fal-ai/elevenlabs/text-to-dialogue/eleven-v3',kind:'audio',cost:10000,cap:1000000,input:{},minReferences:0,maxReferences:0,capability:capability(0,0,[0],[{key:'dialogue',label:'对白 JSON 数组 [{"text":"你好","voice":"Aria"}]（留空使用提示词）',type:'textarea',maxLength:30000},{key:'stability',label:'稳定度（0 / 0.5 / 1）',type:'number',min:0,max:1},{key:'use_speaker_boost',label:'说话人增强',type:'boolean'},{key:'language_code',label:'语言代码（ISO 639-1）',type:'text',maxLength:2},seed])},
  'elevenlabs-audio-isolation':{name:'ElevenLabs · 人声分离',description:'音频或视频提取干净人声 · 每分钟约24积分 · 最长10分钟',endpoint:'fal-ai/elevenlabs/audio-isolation',kind:'audio',cost:100000,cap:1000000,input:{},minReferences:1,maxReferences:1,capability:capability(1,1,[0],[])},
  'elevenlabs-scribe':{name:'ElevenLabs Scribe V2 · 逐词转写',description:'云端语音转写 · 返回逐词 transcript JSON · 按音频时长报价 · 最长20分钟',endpoint:'fal-ai/elevenlabs/speech-to-text/scribe-v2',kind:'audio',cost:8000,cap:160000,input:{diarize:false,tag_audio_events:false},minReferences:1,maxReferences:1,capability:capability(1,1,[0],[{key:'language_code',label:'语言代码（ISO 639-1/3）',type:'text',maxLength:8},{key:'diarize',label:'说话人分离',type:'boolean'},{key:'tag_audio_events',label:'标记音频事件',type:'boolean'}])},
  'gemini-38-flash-tts':{name:'Gemini 3.8 Flash · 配音',description:'30种音色 · 支持双人对话 JSON · 每千字符约3积分',endpoint:'google/gemini-3.8-flash-tts',kind:'audio',cost:4500,cap:360000,input:{voice:'Kore',enable_safety_checker:true},minReferences:0,maxReferences:0,capability:capability(0,0,[0],[{key:'voice',label:'音色',type:'select',options:voices},{key:'style_instructions',label:'语气与风格',type:'textarea',maxLength:2000},{key:'dialogue',label:'双人对话 JSON 对象 {"speakers":[{"speaker_id":"A","voice":"Kore"},{"speaker_id":"B","voice":"Puck"}],"turns":[{"speaker_id":"A","text":"你好"}]}',type:'textarea',maxLength:16000}])},
  'sonilo-v11':{name:'Sonilo 1.1 · 视频配乐',description:'视频生成同步配乐并合成视频 · 按时长与样本数报价',endpoint:'sonilo/v1.1/video-to-video-music',kind:'video',cost:90000,cap:16200000,input:{num_samples:1,prompt_influence:0.5,keep_speech_vocal:false},minReferences:1,maxReferences:1,capability:{...capability(1,1,Array.from({length:600},(_,i)=>i+1),[{key:'keep_speech_vocal',label:'保留原视频人声',type:'boolean'},{key:'prompt_influence',label:'提示词影响',type:'number',min:0,max:1},{key:'start_offset',label:'片段起点（秒）',type:'number',min:0,max:599}]),ratios:['原图'],resolutions:['原图']}},
  'stable-audio-3':{name:'Stable Audio 3 Medium · 音乐',description:'文字生成音乐 · 1–380秒 · 每条8积分',endpoint:'fal-ai/stable-audio-3/medium/text-to-audio',kind:'audio',cost:37600,cap:37600,input:{duration:30,num_inference_steps:8,guidance_scale:1,enable_safety_checker:true,sync_mode:false,output_format:'mp3',bitrate:'192k'},minReferences:0,maxReferences:0,capability:capability(0,0,Array.from({length:380},(_,i)=>i+1),[{key:'negative_prompt',label:'负面提示词',type:'textarea',maxLength:2000},{key:'num_inference_steps',label:'采样步数',type:'number',min:1,max:100},{key:'guidance_scale',label:'提示词引导',type:'number',min:0,max:25},{key:'enable_prompt_expansion',label:'提示词扩写',type:'boolean'},{key:'output_format',label:'音频格式',type:'select',options:['mp3','wav','flac']},seed])},
  'minimax-voice-clone':{name:'MiniMax · 声音克隆与试听',description:'需本人授权 · 10–300秒音频 · 克隆300积分加试听每千字符20积分 · 2.8音色复用待验证',endpoint:'fal-ai/minimax/voice-clone',kind:'audio',cost:1530000,cap:1800000,input:{model:'speech-02-hd',enable_safety_checker:true,noise_reduction:false,need_volume_normalization:false},minReferences:1,maxReferences:1,capability:capability(1,1,[0],[{key:'consent',label:'我确认这是我本人的声音，或已获得本人授权',type:'boolean'},{key:'noise_reduction',label:'降噪',type:'boolean'},{key:'need_volume_normalization',label:'响度归一化',type:'boolean'},{key:'accuracy',label:'文本验证准确度',type:'number',min:0,max:1}])},
} as const;
export type FalV7AudioId=keyof typeof falV7Audio;
type Reference<T=unknown>={kind?:string;role?:string;duration?:number;width?:number;height?:number;fps?:number;frameCount?:number;url:T};
type Geometry={kind?:string;duration?:number;width?:number;height?:number};
const fail=(key:string):never=>{throw Error('invalid_provider_parameter:parameters.'+key);};
function numeric(v:unknown,key:string,min:number,max:number){if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)fail(key);return v as number;}
function text(v:unknown,key:string,max=10000){if(typeof v!=='string'||!v.trim()||v.length>max)fail(key);return v as string;}
function json(v:unknown):unknown {if(typeof v==='string'){try{return JSON.parse(v);}catch{fail('dialogue');}}return v;}
function refDuration(ref:Geometry|undefined,min:number,max:number){return numeric(ref?.duration,'reference_duration',min,max);}
function dialogueBlocks(value:unknown){
  const blocks=json(value);if(!Array.isArray(blocks)||blocks.length<1||blocks.length>100)fail('dialogue');
  let chars=0;for(const block of blocks as Record<string,unknown>[]){if(!block||typeof block!=='object'||Array.isArray(block)||Object.keys(block).some(k=>!['text','voice'].includes(k)))fail('dialogue');chars+=text(block.text,'dialogue.text').length;if(!elevenVoices.includes(String(block.voice)))fail('dialogue.voice');}
  if(chars>10000)fail('dialogue.text');return blocks as Record<string,unknown>[];
}
export function falV7AudioInput<T>(id:FalV7AudioId,prompt:string,p:Record<string,unknown>={},refs:Reference<T>[]=[]):Record<string,unknown>{
  const m=falV7Audio[id];
  if(id==='minimax-voice-clone'&&p.consent!==true)throw Object.assign(Error('consent_required'),{code:'consent_required'});
  if(typeof prompt!=='string'||prompt.length>10000)fail('prompt');
  if(refs.length<m.minReferences||refs.length>m.maxReferences||refs.some(r=>r.role==='derived'))fail('references');
  const fields=m.capability.fields.map(f=>f.key);
  if(Object.keys(p).some(k=>!['ratio','resolution','duration','count','mode',...fields].includes(k)))fail('unsupported_field');
  if(typeof p.dialogue==='string'&&p.dialogue.length>(id==='gemini-38-flash-tts'?16000:30000))fail('dialogue');
  const count=numeric(p.count??1,'count',1,id==='sonilo-v11'?3:1);if(!Number.isInteger(count))fail('count');
  if(p.mode!==undefined&&p.mode!=='标准')fail('mode');
  const input:Record<string,unknown>={...m.input};
  for(const f of m.capability.fields){const v=p[f.key];if(v===undefined||f.key==='dialogue'||f.key==='consent')continue;if(f.type==='number')numeric(v,f.key,f.min??-Infinity,f.max??Infinity);if(f.type==='boolean'&&typeof v!=='boolean')fail(f.key);if(['text','textarea','select'].includes(f.type)&&(typeof v!=='string'||v.length>(f.maxLength??Infinity)||f.options&&!f.options.includes(v)))fail(f.key);input[f.key]=v;}
  if(id==='elevenlabs-dialogue-v3'){
    input.inputs=dialogueBlocks(p.dialogue!==undefined&&p.dialogue!==''?p.dialogue:[{text:text(prompt,'prompt'),voice:'Aria'}]);
    if(input.stability!==undefined&&![0,0.5,1].includes(input.stability as number))fail('stability');
    if(input.language_code!==undefined&&!/^[a-z]{2}$/.test(String(input.language_code)))fail('language_code');
  }else if(id==='gemini-38-flash-tts'){
    if(p.dialogue!==undefined&&p.dialogue!==''){
      const d=json(p.dialogue) as Record<string,unknown>;if(!d||typeof d!=='object'||Array.isArray(d)||Object.keys(d).some(k=>!['speakers','turns'].includes(k))||!Array.isArray(d.speakers)||d.speakers.length!==2||!Array.isArray(d.turns)||d.turns.length<1||d.turns.length>100)fail('dialogue');
      const aliases=(d.speakers as Record<string,unknown>[]).map((s:Record<string,unknown>)=>s&&text(s.speaker_id,'speakers.speaker_id',100));if(new Set(aliases).size!==2)fail('speakers');
      for(const turn of d.turns as Record<string,unknown>[])if(!turn||!aliases.includes(turn.speaker_id as string)||!text(turn.text,'turns.text',8000))fail('turns');
      delete input.voice;input.speakers=d.speakers;input.turns=d.turns;
    }else input.prompt=text(prompt,'prompt',8000);
    if(new TextEncoder().encode(JSON.stringify(input)).length>8000)fail('combined_input_bytes');
  }else if(id==='elevenlabs-audio-isolation'){
    if(!['audio','video'].includes(refs[0].kind??''))fail('references');refDuration(refs[0],0.001,600);input[refs[0].kind+'_url']=refs[0].url;
  }else if(id==='elevenlabs-scribe'){
    if(refs[0].kind!=='audio')fail('references');refDuration(refs[0],0.001,1200);input.audio_url=refs[0].url;
    if(input.language_code!==undefined&&!/^[A-Za-z]{2,3}$/.test(String(input.language_code)))fail('language_code');
  }else if(id==='sonilo-v11'){
    if(refs[0].kind!=='video')fail('references');const source=refDuration(refs[0],1,600),start=numeric(input.start_offset??0,'start_offset',0,599);
    input.duration=numeric(p.duration??source-start,'duration',1,600);if(start+(input.duration as number)>source+1e-6)fail('duration');input.video_url=refs[0].url;input.num_samples=count;if(prompt.trim())input.prompt=prompt;
  }else if(id==='stable-audio-3'){
    input.prompt=text(prompt,'prompt');input.duration=numeric(p.duration??30,'duration',1,380);
  }else{
    if(refs[0].kind!=='audio')fail('references');refDuration(refs[0],10,300);input.audio_url=refs[0].url;
    // Always request a preview so a successful clone also has a persistable asset.
    input.text=text(prompt,'prompt',1000);
  }
  const normalized=Object.fromEntries(Object.entries(input).map(([k,v])=>[k,k.endsWith('_url')?'reference':v]));
  validateProviderInput(m.endpoint,normalized);return input;
}
