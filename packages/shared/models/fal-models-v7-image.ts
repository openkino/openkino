import { validateProviderInput, museRatios } from './validate-provider-input';
import type { HostedField } from './capability';

const imageRatios=['1:1','4:3','3:4','16:9','9:16'];
const nanoRatios=['1:1','21:9','16:9','3:2','4:3','5:4','4:5','3:4','2:3','9:16','4:1','1:4','8:1','1:8'];
const topazModes=['Standard V2','High Fidelity V3','High Fidelity V2','Low Resolution V2','CGI','Text Refine','Faces'];
const format:HostedField={key:'output_format',label:'图片格式',type:'select',options:['jpeg','png']};
const seed:HostedField={key:'seed',label:'随机种子',type:'number',min:0,max:2147483647};
const enhance:HostedField={key:'enhance_prompt_mode',label:'提示词优化',type:'select',options:['standard','fast']};
const quality:HostedField={key:'quality',label:'质量',type:'select',options:['low','medium','high','xhigh','max']};
const background:HostedField={key:'background',label:'背景',type:'select',options:['auto','opaque','transparent']};
/** GPT Image 2.6 sizes per ratio at 1K/2K/4K, identical to OpenAI's published GPT Image 2.5 mapping. */
const gptSizes:Record<string,[number,number][]>={
  '1:1':[[1024,1024],[2048,2048],[2880,2880]],'3:2':[[1536,1024],[2048,1360],[3520,2336]],'2:3':[[1024,1536],[1360,2048],[2336,3520]],
  '4:3':[[1024,768],[2048,1536],[3312,2480]],'3:4':[[768,1024],[1536,2048],[2480,3312]],'5:4':[[1280,1024],[2560,2048],[3216,2576]],
  '4:5':[[1024,1280],[2048,2560],[2576,3216]],'16:9':[[1536,864],[2048,1152],[3840,2160]],'9:16':[[864,1536],[1152,2048],[2160,3840]],
  '2:1':[[2048,1024],[2688,1344],[3840,1920]],'1:2':[[1024,2048],[1344,2688],[1920,3840]],'21:9':[[2016,864],[2688,1152],[3840,1648]],
  '9:21':[[864,2016],[1152,2688],[1648,3840]],'3:1':[[1536,512],[3072,1024],[3840,1280]],'1:3':[[512,1536],[1024,3072],[1280,3840]],
};
const gptRatios=Object.keys(gptSizes);
const seedream55Ratios=['1:1','4:3','3:4','16:9','9:16','3:2','2:3','21:9','2:1','1:2'];
/** Kling Image 4.0: Supported providers accept the same eight ratios plus auto. */
export const klingImageRatios=['auto','1:1','16:9','9:16','4:3','3:4','3:2','2:3','21:9'];
const h3Ratios=['1:1','4:3','3:4','16:9','9:16','3:2','2:3','21:9','9:21','3:1','1:3'];
const gpt26=(tier:'flare'|'sunburst')=>({name:'GPT Image 2.6 '+(tier==='flare'?'Flare':'Sunburst'),description:(tier==='flare'?'出图更快':'细节与编辑一致性更好')+' · 文生图 / 最多16张参考图编辑 · 1K–4K · 按尺寸与质量的官方价表预估',endpoint:`openai/gpt-image-2.6/${tier}/text-to-image`,kind:'image',cost:52680,cap:2900000,input:{num_images:1,quality:'high',background:'auto',output_format:'png',enable_safety_checker:true},minReferences:0,maxReferences:16,capability:capability(0,16,gptRatios,['1K','2K','4K'],['标准'],[quality,background])}) as const;
function capability(minReferences:number,maxReferences:number,ratios:string[],resolutions:string[],modes:string[],fields:HostedField[]){
  return {ratios,resolutions,durations:[0],modes,minReferences,maxReferences,fields};
}

/** GET-only published evidence: docs/evidence/fal-models-20261029/image.
 * Money is microUSD; 10000 microUSD = 1 platform credit. Nano token pricing is
 * explicitly an estimate, never a guarantee of the supplier's eventual usage. */
export const falV7Image = {
  'seedream-v5-pro':{name:'Seedream 5.0 Pro',description:'文生图 / 最多10张参考图编辑 · 暂定按输出面积与参考图数量计费',endpoint:'bytedance/seedream/v5/pro/text-to-image',kind:'image',cost:67500,cap:1053000,input:{num_images:1,output_format:'jpeg',enable_safety_checker:true,enhance_prompt_mode:'standard'},minReferences:0,maxReferences:10,capability:capability(0,10,imageRatios,['1K','1.5K','2K'],['标准'],[format,enhance])},
  'seedream-v5-layerize':{name:'Seedream 5.0 Pro · 图层分离',description:'单图拆分为底图与最多16个PNG图层 · 预估按17层预留',endpoint:'bytedance/seedream/v5/pro/layerize',kind:'image',cost:573750,cap:1147500,input:{image_size:'auto_1K',output_format:'png',enable_safety_checker:true,enhance_prompt_mode:'standard'},minReferences:1,maxReferences:1,capability:capability(1,1,['原图'],['1K','1.5K','2K'],['标准'],[format,enhance])},
  'bria-remove-background':{name:'BRIA · 移除背景',description:'单图自动抠出主体 · 无需提示词 · 4积分',endpoint:'fal-ai/bria/background/remove',kind:'image',cost:18000,cap:18000,input:{sync_mode:false},minReferences:1,maxReferences:1,capability:capability(1,1,['原图'],['原图'],['标准'],[])},
  'topaz-image-precision':{name:'Topaz Precision · 图片放大',description:'1–4倍保真放大 · 按输出像素档位报价 · 输出上限96MP',endpoint:'topaz/upscale/image/precision',kind:'image',cost:80000,cap:320000,input:{model:'Standard V2',upscale_factor:2,output_format:'jpeg',enable_safety_checker:true},minReferences:1,maxReferences:1,capability:capability(1,1,['原图'],['原图'],topazModes,[{key:'upscale_factor',label:'放大倍数',type:'number',min:1,max:4},format,{key:'subject_detection',label:'主体检测',type:'select',options:['All','Foreground','Background']},{key:'face_enhancement',label:'面部增强',type:'boolean'},{key:'face_enhancement_creativity',label:'面部增强创意',type:'number',min:0,max:1},{key:'face_enhancement_strength',label:'面部增强强度',type:'number',min:0,max:1},{key:'sharpen',label:'锐化',type:'number',min:0,max:1},{key:'denoise',label:'去噪',type:'number',min:0,max:1},{key:'fix_compression',label:'压缩修复（CGI不支持）',type:'number',min:0,max:1},{key:'strength',label:'Text Refine增强强度',type:'number',min:0.01,max:1}])},
  'bria-fibo-expand':{name:'BRIA FIBO 1.5 · 扩图',description:'按目标比例扩展单图 · 可选提示词 · 输出小于25MP',endpoint:'bria/fibo-edit-1.5/expand',kind:'image',cost:40000,cap:40000,input:{retain_original_quality:true,preserve_alpha:true,sync_mode:false},minReferences:1,maxReferences:1,capability:capability(1,1,['1:1','2:3','3:2','3:4','4:3','4:5','5:4','9:16','16:9'],['原图'],['标准'],[seed,{key:'retain_original_quality',label:'保留原图质量',type:'boolean'},{key:'preserve_alpha',label:'保留透明通道',type:'boolean'}])},
  'gpt-image-26-flare':gpt26('flare'),
  'gpt-image-26-sunburst':gpt26('sunburst'),
  'seedream-55':{name:'Seedream 5.5',description:'文生图 / 最多10张参考图编辑 · 支持透明背景 · 1K–2K',endpoint:'bytedance/seedream/v5.5/text-to-image',kind:'image',cost:30000,cap:100000,input:{num_images:1,output_format:'png',background:'auto',enable_safety_checker:true},minReferences:0,maxReferences:10,capability:capability(0,10,seedream55Ratios,['1K','1.5K','2K'],['标准'],[background])},
  'minimax-image-h3':{name:'MiniMax H3-Image',description:'文生图 / 最多16张参考图编辑 · 1K–4K · 按 MiniMax 官方单张示例价预估',endpoint:'minimax/h3-image/text-to-image',kind:'image',cost:22000,cap:800000,input:{num_images:1,output_format:'jpeg'},minReferences:0,maxReferences:16,capability:capability(0,16,h3Ratios,['1K','2K','4K'],['标准'],[])},
  'kling-image-4':{name:'Kling Image 4.0',description:'文生图 / 最多10张参考图编辑 · 2K / 4K PNG',endpoint:'kling/v4/text-to-image',kind:'image',cost:63000,cap:406000,input:{num_images:1,resolution:'2K',aspect_ratio:'auto'},minReferences:0,maxReferences:10,capability:capability(0,10,klingImageRatios,['2K','4K'],['标准'],[])},
  'muse-image':{name:'Muse Image',description:'Meta Muse · 先推理再画，擅长理解复杂描述与多图合成 · 文生图 / 最多9张参考图编辑 · 1 张约 2.5MP',endpoint:'meta/muse-image/text-to-image',kind:'image',cost:10000,cap:10000,input:{num_images:1},minReferences:0,maxReferences:9,capability:capability(0,9,museRatios,['模型默认'],['标准'],[])},
  'nano-banana-21':{name:'Nano Banana 2.1',description:'文生图 / 参考图编辑 · 1K–4K · 按实际token计费，报价为最高公开示例预估',endpoint:'google/nano-banana-2.1',kind:'image',cost:134000,cap:2400000,input:{num_images:1,output_format:'png',resolution:'1K',safety_tolerance:'1',limit_generations:true,enable_web_search:false,thinking_level:'minimal'},minReferences:0,maxReferences:4,capability:capability(0,4,nanoRatios,['1K','2K','4K'],['标准'],[seed,{...format,options:['jpeg','png','webp']}])},
} as const;
export type FalV7ImageId=keyof typeof falV7Image;
export type FalV7ImageReference<T=unknown>={kind?:string;role?:string;duration?:number;width?:number;height?:number;url:T};
type Geometry={kind?:string;duration?:number;width?:number;height?:number};
const fail=(key:string):never=>{throw Error('invalid_provider_parameter:parameters.'+key);};
const number=(v:unknown,key:string,min:number,max:number)=>{
  if(typeof v!=='number'||!Number.isFinite(v)||v<min||v>max)fail(key);
  return v as number;
};
const dimensions=(ref:Geometry|undefined)=>{
  if(!ref||!Number.isSafeInteger(ref.width)||!Number.isSafeInteger(ref.height)||ref.width!<1||ref.height!<1)fail('reference_dimensions');
  return {width:ref!.width!,height:ref!.height!};
};
/** Models whose reference requests go to a separate fal edit endpoint. */
const editEndpoints:Partial<Record<FalV7ImageId,string>>={
  'seedream-v5-pro':'bytedance/seedream/v5/pro/edit','nano-banana-21':'google/nano-banana-2.1/edit',
  'gpt-image-26-flare':'openai/gpt-image-2.6/flare/edit','gpt-image-26-sunburst':'openai/gpt-image-2.6/sunburst/edit',
  'seedream-55':'bytedance/seedream/v5.5/edit','minimax-image-h3':'minimax/h3-image/edit','muse-image':'meta/muse-image/edit','kling-image-4':'kling/v4/image-to-image',
};
export function falV7ImageEndpoint(id:FalV7ImageId,_p:Record<string,unknown>={},refs:Geometry[]=[]):string {
  return refs.length&&editEndpoints[id]?editEndpoints[id]!:falV7Image[id].endpoint;
}
export function falV7ImageForEditEndpoint(endpoint:string):FalV7ImageId|undefined {
  return (Object.keys(editEndpoints) as FalV7ImageId[]).find(id=>editEndpoints[id]===endpoint);
}
const maxCount=(id:FalV7ImageId)=>id==='seedream-v5-pro'?6:id==='nano-banana-21'||id.startsWith('gpt-image-26-')||id==='minimax-image-h3'||id==='kling-image-4'?4:1;
/** Area-based size on a 16px grid, rounded down so a tier never crosses its price boundary. */
function tierSize(ratio:string,area:number){
  const [x,y]=ratio.split(':').map(Number);
  return {width:Math.floor(Math.sqrt(area*x/y)/16)*16,height:Math.floor(Math.sqrt(area*y/x)/16)*16};
}
/** Short side from the tier area, long side from the short side: never exceeds the ratio limit (3:1 at 1K is 1728x576). */
function ratioSize(ratio:string,area:number){
  const [x,y]=ratio.split(':').map(Number),grid=(n:number)=>Math.floor(n/16)*16;
  if(x>=y){const height=grid(Math.sqrt(area*y/x));return {width:grid(height*x/y),height};}
  const width=grid(Math.sqrt(area*x/y));return {width,height:grid(width*y/x)};
}
function seedreamSize(ratio:unknown,resolution:unknown,ratios=imageRatios){
  const r=String(ratio??'1:1'),tier=String(resolution??'1K');
  if(!ratios.includes(r))fail('ratio');
  if(!['1K','1.5K','2K'].includes(tier))fail('resolution');
  return tierSize(r,({'1K':1024**2,'1.5K':1536**2,'2K':2048**2} as Record<string,number>)[tier]);
}
export function falV7ImageInput<T>(id:FalV7ImageId,prompt:string,p:Record<string,unknown>={},refs:FalV7ImageReference<T>[]=[]):Record<string,unknown> {
  const m=falV7Image[id];
  if(typeof prompt!=='string'||prompt.length>50000)fail('prompt');
  if(id!=='seedream-v5-layerize'&&id!=='bria-remove-background'&&id!=='topaz-image-precision'&&id!=='bria-fibo-expand'&&!prompt.trim())fail('prompt');
  if(refs.length<m.minReferences||refs.length>m.maxReferences||refs.some(r=>(r.kind??'image')!=='image'||r.role==='derived'))fail('references');
  const extra=m.capability.fields.map(f=>f.key);
  if(Object.keys(p).some(k=>!['ratio','resolution','duration','count','mode',...extra].includes(k)))fail('unsupported_field');
  const count=p.count??1;
  number(count,'count',1,maxCount(id));
  if(!Number.isInteger(count))fail('count');
  if(p.mode!==undefined&&p.mode!=='标准'&&!(id==='topaz-image-precision'&&topazModes.includes(String(p.mode))))fail('mode');
  // Duration and irrelevant global ratio/resolution controls are never sent.
  const input:Record<string,unknown>={...m.input};
  for(const key of extra)if(p[key]!==undefined)input[key]=p[key];
  if(id==='seedream-v5-pro'){
    input.prompt=prompt;input.num_images=count;input.image_size=seedreamSize(p.ratio,p.resolution);
    if(refs.length)input.image_urls=refs.map(r=>r.url);
  }else if(id==='gpt-image-26-flare'||id==='gpt-image-26-sunburst'){
    const ratio=String(p.ratio??'1:1'),tier=['1K','2K','4K'].indexOf(String(p.resolution??'1K'));
    if(!gptSizes[ratio])fail('ratio');
    if(tier<0)fail('resolution');
    const [width,height]=gptSizes[ratio][tier];
    input.prompt=prompt;input.num_images=count;input.image_size={width,height};
    if(input.background==='transparent'&&input.output_format==='jpeg')fail('background');
    if(refs.length)input.image_urls=refs.map(r=>r.url);
  }else if(id==='seedream-55'){
    input.prompt=prompt;input.num_images=count;input.image_size=seedreamSize(p.ratio,p.resolution,seedream55Ratios);
    if(refs.length)input.image_urls=refs.map(r=>r.url);
  }else if(id==='minimax-image-h3'){
    const ratio=String(p.ratio??'1:1'),resolution=String(p.resolution??'1K');
    if(!h3Ratios.includes(ratio))fail('ratio');
    const area=({'1K':1024**2,'2K':2048**2,'4K':4096**2} as Record<string,number>)[resolution]??fail('resolution');
    input.prompt=prompt;input.num_images=count;input.image_size=ratioSize(ratio,area);
    if(refs.length)input.image_urls=refs.map(r=>r.url);
  }else if(id==='kling-image-4'){
    const ratio=String(p.ratio??'auto'),resolution=String(p.resolution??'2K');
    if(!klingImageRatios.includes(ratio))fail('ratio');
    // 8K returns 100MB+ PNGs per image; the platform offers 2K and 4K only.
    if(!['2K','4K'].includes(resolution))fail('resolution');
    input.prompt=prompt;input.num_images=count;input.resolution=resolution;input.aspect_ratio=ratio;
    if(refs.length)input.image_urls=refs.map(r=>r.url);
  }else if(id==='muse-image'){
    const ratio=String(p.ratio??'1:1');
    if(!museRatios.includes(ratio))fail('ratio');
    if(p.resolution!==undefined&&p.resolution!=='模型默认')fail('resolution');
    input.prompt=prompt;input.num_images=count;input.aspect_ratio=ratio;
    if(refs.length)input.image_urls=refs.map(r=>r.url);
  }else if(id==='seedream-v5-layerize'){
    const tier=String(p.resolution??'1K');
    if(!['1K','1.5K','2K'].includes(tier))fail('resolution');
    input.image_size='auto_'+tier;input.prompt=prompt;input.image_url=refs[0].url;
    if(refs[0].width!==undefined||refs[0].height!==undefined){
      const {width,height}=dimensions(refs[0]),area=width*height;
      if(area<512**2||area>6000**2||width/height<1/16||width/height>16)fail('reference_dimensions');
    }
  }else if(id==='nano-banana-21'){
    const ratio=String(p.ratio??'1:1'),resolution=String(p.resolution??'1K');
    if(!nanoRatios.includes(ratio))fail('ratio');
    if(!['1K','2K','4K'].includes(resolution))fail('resolution');
    input.prompt=prompt;input.num_images=count;input.aspect_ratio=ratio;input.resolution=resolution;
    if(refs.length){
      // Tokenized input usage has no published strict bound; limit the product
      // to four image references and reject video/PDF/system/search overrides.
      input.image_urls=refs.map(r=>r.url);
      for(const ref of refs)if(ref.width!==undefined||ref.height!==undefined){const d=dimensions(ref);if(d.width*d.height>4096**2)fail('reference_dimensions');}
    }
  }else{
    input.image_url=refs[0].url;
    if(id==='bria-fibo-expand'){
      const ratio=String(p.ratio??'1:1');
      if(!m.capability.ratios.includes(ratio))fail('ratio');
      input.aspect_ratio=ratio;if(prompt.trim())input.prompt=prompt;
      if(refs[0].width!==undefined||refs[0].height!==undefined){
        const {width,height}=dimensions(refs[0]),[x,y]=ratio.split(':').map(Number),scale=Math.max(width/x,height/y);
        if(Math.ceil(scale*x)*Math.ceil(scale*y)>=25000000)fail('canvas_size');
      }
    }else if(id==='topaz-image-precision'){
      input.model=p.mode&&p.mode!=='标准'?p.mode:'Standard V2';
      const factor=number(input.upscale_factor,'upscale_factor',1,4);
      const {width,height}=dimensions(refs[0]);
      if(Math.ceil(width*factor)*Math.ceil(height*factor)>96000000)fail('output_dimensions');
      if(input.model==='CGI'&&input.fix_compression!==undefined)fail('fix_compression');
      if(input.model!=='Text Refine'&&input.strength!==undefined)fail('strength');
    }
    // Background removal deliberately omits prompt: always the $0.018 cutout.
  }
  const normalized=Object.fromEntries(Object.entries(input).map(([key,v])=>[key,key.endsWith('_urls')?(v as unknown[]).map(()=> 'reference'):key.endsWith('_url')?'reference':v]));
  validateProviderInput(falV7ImageEndpoint(id,p,refs),normalized);
  return input;
}
