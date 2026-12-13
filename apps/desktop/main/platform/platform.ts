import { hostedReferenceMetadata } from '../generation/hosted-reference-metadata';
import { hostedReferenceDescriptor } from '../../../../packages/shared/ipc/platform-generation-input';
import {isFalV7} from '../../../../packages/shared/models/fal-models-v7';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createWriteStream } from 'node:fs';
import { atomicWrite, type ProjectStore } from '../canvas/storage';
import { importCanvasFiles, importFilesSchema } from '../canvas/canvas-import-files';
import { platformAuthSchema, platformCommandSchema, type PlatformResult, type PlatformJob } from '../../../../packages/shared/ipc/platform';
import { PlatformDeviceLogin } from './platform-device-login';
import type {GenerationConfig} from '../../../../packages/shared/ipc/types';
import {hostedModel,hostedCatalog,setHostedCatalog} from '../../../../packages/shared/models/hosted-catalog';
import {FalError,type FalTransport,type FalHandle} from '../generation/fal';
import {platformNotSubmittedErrors} from '../../../../packages/shared/ipc/platform-errors';
import {generationNotSubmittedError} from '../../../../packages/shared/models/generation-submission';
import {developmentPlatformOrigin} from '../../../../packages/shared/ipc/platform-development';
import {falUpstreamDetails} from '../../../../packages/shared/models/fal-diagnostics';
import {orderedReferences} from '../../../../packages/shared/domain/references';
import {buildFalPrompt} from '../../../../packages/shared/models/fal-prompt';
import os from 'node:os';
import {probe,runMedia} from '../media/media';
import { TranscriptionConsentDeclined } from '../editor/editor-node-transcription';
import { byokService } from '../../../../packages/shared/ipc/byok';
import { openkinoModelSpec } from '../../../../packages/shared/models/openkino-models';
import { isLocalHost } from '../agent/app-browser-policy';

const defaultPlatformOrigin='https://desktop.openkino.app';
/** Keep a generous submit timeout so synchronous upstream generations finish cleanly. */
const jobSubmitTimeoutMs=300_000;
type Session={token:string;userId:string;email:string;name?:string;avatarUrl?:string;analyticsDistinctId?:string};
const AVATAR_MAX_BYTES=512*1024;
const AVATAR_FETCH_TIMEOUT_MS=8000;
const AVATAR_INLINE_WAIT_MS=1200;
const AVATAR_MAX_REDIRECTS=3;
function sniffAvatarMime(bytes:Uint8Array):string|null{
  if(bytes.length>=8&&bytes[0]===0x89&&bytes[1]===0x50&&bytes[2]===0x4e&&bytes[3]===0x47&&bytes[4]===0x0d&&bytes[5]===0x0a&&bytes[6]===0x1a&&bytes[7]===0x0a)return 'image/png';
  if(bytes.length>=3&&bytes[0]===0xff&&bytes[1]===0xd8&&bytes[2]===0xff)return 'image/jpeg';
  if(bytes.length>=6&&bytes[0]===0x47&&bytes[1]===0x49&&bytes[2]===0x46&&bytes[3]===0x38&&(bytes[4]===0x37||bytes[4]===0x39)&&bytes[5]===0x61)return 'image/gif';
  if(bytes.length>=12&&bytes[0]===0x52&&bytes[1]===0x49&&bytes[2]===0x46&&bytes[3]===0x46&&bytes[8]===0x57&&bytes[9]===0x45&&bytes[10]===0x42&&bytes[11]===0x50)return 'image/webp';
  if(bytes.length>=12&&bytes[4]===0x66&&bytes[5]===0x74&&bytes[6]===0x79&&bytes[7]===0x70){
    const brand=String.fromCharCode(bytes[8],bytes[9],bytes[10],bytes[11]);
    if(brand==='avif'||brand==='avis')return 'image/avif';
  }
  return null;
}
function isSafeHttpsAvatarUrl(raw:string):string|undefined{
  if(!raw||raw.length>2048)return undefined;
  try{
    const parsed=new URL(raw);
    if(parsed.protocol==='https:'&&!parsed.username&&!parsed.password&&!isLocalHost(parsed.hostname))return parsed.href;
  }catch{}
  return undefined;
}
async function fetchSafeAvatarDataUrl(startUrl:string,request:typeof fetch):Promise<string|undefined>{
  let current=isSafeHttpsAvatarUrl(startUrl);
  if(!current)return undefined;
  for(let hop=0;hop<=AVATAR_MAX_REDIRECTS;hop++){
    let res:Response;
    try{
      res=await request(current,{method:'GET',redirect:'manual',headers:{Accept:'image/avif,image/webp,image/png,image/jpeg,image/gif,*/*;q=0.5'},signal:AbortSignal.timeout(AVATAR_FETCH_TIMEOUT_MS)});
    }catch{return undefined;}
    if(res.status>=300&&res.status<400){
      const loc=res.headers.get('location');
      if(!loc||hop===AVATAR_MAX_REDIRECTS)return undefined;
      let next:string|undefined;
      try{next=isSafeHttpsAvatarUrl(new URL(loc,current).href);}catch{return undefined;}
      if(!next)return undefined;
      current=next;
      continue;
    }
    if(!res.ok)return undefined;
    const len=Number(res.headers.get('content-length'));
    if(Number.isFinite(len)&&len>AVATAR_MAX_BYTES)return undefined;
    const reader=res.body?.getReader();
    const chunks:Uint8Array[]=[];
    let total=0;
    if(reader){
      try{
        while(true){
          const {done,value}=await reader.read();
          if(done)break;
          if(!value)continue;
          total+=value.byteLength;
          if(total>AVATAR_MAX_BYTES){void reader.cancel().catch(()=>{});return undefined;}
          chunks.push(value);
        }
      }catch{return undefined;}
    }else{
      const buf=new Uint8Array(await res.arrayBuffer());
      if(!buf.byteLength||buf.byteLength>AVATAR_MAX_BYTES)return undefined;
      chunks.push(buf);
      total=buf.byteLength;
    }
    if(total===0)return undefined;
    const bytes=chunks.length===1?chunks[0]:Buffer.concat(chunks,total);
    const mime=sniffAvatarMime(bytes);
    if(!mime)return undefined;
    return `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
  }
  return undefined;
}
function extractUserProfile(user:unknown):{name?:string;avatarUrl?:string}{
  if(!user||typeof user!=='object')return {};
  const record=user as Record<string,unknown>;
  const rawName=typeof record.name==='string'?record.name.trim():'';
  const name=rawName?rawName.slice(0,120):undefined;
  const rawAvatar=typeof record.image==='string'?record.image:typeof record.avatarUrl==='string'?record.avatarUrl:typeof record.picture==='string'?record.picture:'';
  const avatarUrl=isSafeHttpsAvatarUrl(rawAvatar);
  return {...(name?{name}:{}),...(avatarUrl?{avatarUrl}:{})};
}
const e2eSessionExpired = 'E2E 会话已过期，请重新取 token';
/** Transport used by the manual cloud backup core. Kept small so the sync
 * implementation can be tested with an in-memory fake. */
export interface CloudSnapshotSummary {id:string;projectLocalId:string;projectName:string;revision:number;createdAt:number;bytesTotal:number;assetCount:number}
export interface CloudTransport {
  checkBlobs(hashes:string[], signal?:AbortSignal):Promise<{missing:string[]}>;
  putBlob(hash:string, body:Uint8Array, mime:string, signal?:AbortSignal):Promise<unknown>;
  createMultipart(hash:string, bytes:number, mime:string, signal?:AbortSignal):Promise<{uploadId:string;partSize:number}>;
  putPart(hash:string, uploadId:string, part:number, body:Uint8Array, signal?:AbortSignal):Promise<{partNumber:number;etag:string}>;
  completeMultipart(hash:string, uploadId:string, parts:{partNumber:number;etag:string}[], signal?:AbortSignal):Promise<unknown>;
  createSnapshot(body:{projectLocalId:string;projectName:string;revision:number;manifestHash:string;blobHashes:string[];bytesTotal:number;assetCount:number;deviceLabel?:string}, signal?:AbortSignal):Promise<{snapshot:CloudSnapshotSummary}>;
  listProjects(signal?:AbortSignal):Promise<{projects:{projectLocalId:string;projectName:string;latestSnapshotId:string;latestRevision:number;updatedAt:number;snapshotCount:number}[]}>;
  listSnapshots(projectLocalId:string, signal?:AbortSignal):Promise<{snapshots:CloudSnapshotSummary[]}>;
  getSnapshot(id:string, signal?:AbortSignal):Promise<{snapshot:CloudSnapshotSummary;manifestHash:string;manifestUrl:string;blobs:{hash:string;bytes:number;url:string}[]}>;
  deleteSnapshot(id:string, signal?:AbortSignal):Promise<unknown>;
  usage(signal?:AbortSignal):Promise<{usedBytes:number;quotaBytes:number;blobCount:number;snapshotCount:number}>;
  /** Streams a signed URL to `file` and returns the sha256 of what was written. */
  downloadTo(url:string, file:string, signal?:AbortSignal):Promise<string>;
}
/** Platform jobs are keyed by UUID. Canvas Agent tasks use a stable
 * `canvas-<40 hex>` id, so derive a deterministic UUID that stays identical
 * across restarts and recovery (query-only, never a new submission). */
export function platformOperationId(taskId:string):string|undefined{
  if(/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(taskId))return taskId;
  if(!/^canvas-[a-f0-9]{40}$/.test(taskId))return;
  const h=createHash('sha256').update('openkino-platform-operation:'+taskId).digest('hex');
  return `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-${(8|parseInt(h[16],16)&3).toString(16)}${h.slice(17,20)}-${h.slice(20,32)}`;
}
type Intent={projectId:string;userId:string;operationId:string;model:string;prompt:string;environment?:'prod';quote?:{credits:number;priceVersion:string};parameters?:unknown;references?:unknown;referenceIds?:string[];phase?:'prepared'|'submitted'};
// A dropped local connection (Electron net::ERR_*, socket resets, DNS hiccups) says nothing about the request.
const networkBlip=(error:unknown)=>error instanceof Error&&error.name!=='TimeoutError'&&error.name!=='AbortError'&&
  /net::ERR_|ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|socket hang up|fetch failed/i.test(error.message+' '+String((error as {cause?:unknown}).cause??''));
const transientPlatformRead=(error:unknown)=>{
  const {code,status}=error as {code?:string;status?:number};
  return code==='upstream_unavailable'||(typeof status==='number'&&status>=500)||(error instanceof TypeError&&/fetch/i.test(error.message))||networkBlip(error);
};
export class PlatformService {
  /** Base backoff for retrying read-only requests after a Cloudflare edge error; tests set it to 0. */
  edgeRetryMs=400;
  private session?:Session;
  private paymentEnvironment:'test'|'prod'='test';
  private imports=new Map<string,Promise<PlatformResult>>();
  private device?:PlatformDeviceLogin;
  private authRevision=0;
  private googleLogin?:{revision:number;controller:AbortController;receipt:PlatformResult;error?:Error};
  private authWork:Promise<unknown>=Promise.resolve();
  private credentialWork:Promise<unknown>=Promise.resolve();
  private checkoutUrls=new Set<string>();
  private jobStates=new Map<string,string>();
  private profileSyncedForUser?:string;
  private profileSyncInFlight?:{session:Session;promise:Promise<void>};
  private avatarCache=new Map<string,string>();
  private avatarFetchInFlight=new Map<string,Promise<string|undefined>>();
  private get avatarCacheFile(){return path.join(this.root,'avatar-cache.json');}
  private sessionProfile(){
    if(!this.session)return {};
    const avatarDataUrl=this.session.avatarUrl?this.avatarCache.get(this.session.avatarUrl):undefined;
    return {email:this.session.email,...(this.session.name?{name:this.session.name}:{}),...(this.session.avatarUrl?{avatarUrl:this.session.avatarUrl}:{}),...(avatarDataUrl?{avatarDataUrl}:{})};
  }
  private persistAvatarCache(url:string,dataUrl:string,revision:number,session:Session):Promise<void>{
    const work=this.credentialWork.then(async()=>{
      if(this.authRevision!==revision||this.session!==session||this.session.avatarUrl!==url)return;
      const file=this.avatarCacheFile;
      try{
        await fs.mkdir(this.root,{recursive:true,mode:0o700});
        await fs.writeFile(file+'.tmp',JSON.stringify({url,dataUrl}),{mode:0o600});
        if(this.authRevision!==revision||this.session!==session||this.session.avatarUrl!==url){
          await fs.rm(file+'.tmp',{force:true});
          return;
        }
        await fs.rename(file+'.tmp',file);
      }catch{
        await fs.rm(file+'.tmp',{force:true}).catch(()=>{});
        /* Avatar cache is an optimization; keep in-memory copy on write error. */
      }
    });
    this.credentialWork=work.catch(()=>{});
    return work;
  }
  private ensureAvatarDataUrl(avatarUrl:string,notifyOnReady=false):Promise<string|undefined>{
    const cached=this.avatarCache.get(avatarUrl);
    if(cached)return Promise.resolve(cached);
    const pending=this.avatarFetchInFlight.get(avatarUrl);
    if(pending)return pending;
    const revision=this.authRevision;
    const session=this.session;
    if(!session||session.avatarUrl!==avatarUrl)return Promise.resolve(undefined);
    const promise=(async()=>{
      const dataUrl=await fetchSafeAvatarDataUrl(avatarUrl,this.request);
      if(!dataUrl)return undefined;
      if(this.authRevision!==revision||this.session!==session||this.session.avatarUrl!==avatarUrl)return undefined;
      this.avatarCache.set(avatarUrl,dataUrl);
      await this.persistAvatarCache(avatarUrl,dataUrl,revision,session);
      if(notifyOnReady&&this.authRevision===revision&&this.session===session&&this.session.avatarUrl===avatarUrl){
        this.options?.onAccountChanged?.();
      }
      return dataUrl;
    })().finally(()=>{
      if(this.avatarFetchInFlight.get(avatarUrl)===promise)this.avatarFetchInFlight.delete(avatarUrl);
    });
    this.avatarFetchInFlight.set(avatarUrl,promise);
    return promise;
  }
  private pickAccountFields(balance:Record<string,unknown>,ledger?:Record<string,unknown>,orders?:Record<string,unknown>):Partial<PlatformResult>{
    const out:Partial<PlatformResult>={};
    if(balance.environment==='test'||balance.environment==='prod')out.environment=balance.environment;
    if(typeof balance.purchaseEnabled==='boolean')out.purchaseEnabled=balance.purchaseEnabled;
    if(balance.pack&&typeof balance.pack==='object')out.pack=balance.pack as PlatformResult['pack'];
    if(Array.isArray(balance.packs))out.packs=balance.packs as PlatformResult['packs'];
    if(balance.wallet&&typeof balance.wallet==='object')out.wallet=balance.wallet as PlatformResult['wallet'];
    if(balance.subscription===null||(balance.subscription&&typeof balance.subscription==='object'))out.subscription=balance.subscription as PlatformResult['subscription'];
    if(ledger&&Array.isArray(ledger.entries))out.entries=ledger.entries as PlatformResult['entries'];
    if(orders&&Array.isArray(orders.orders))out.orders=orders.orders as PlatformResult['orders'];
    return out;
  }
  trustedCheckoutUrl(value:string){try{const url=new URL(value);return url.protocol==='https:'&&url.hostname==='pancake.waffo.ai'&&!url.username&&!url.password&&this.checkoutUrls.has(url.href);}catch{return false;}}
  private rememberCheckout(value:unknown){if(typeof value!=='string')return;try{const url=new URL(value);if(url.protocol==='https:'&&url.hostname==='pancake.waffo.ai'&&!url.username&&!url.password)this.checkoutUrls.add(url.href);}catch{}}
  constructor(private root:string,private store:ProjectStore,private encryption:{encryptString(s:string):Buffer;decryptString(b:Buffer):string},private request:typeof fetch,private options?:{origin:string;openExternal:(url:string)=>Promise<unknown>;onAuthenticated?:()=>void;onAccountChanged?:()=>void;development?:boolean},private hasFalKey:()=>boolean=()=>false){
    if(options){
      if(options.development)developmentPlatformOrigin(options.origin);
      else {if(options.origin!=='https://desktop.openkino.app')throw Error('Invalid platform origin');this.device=new PlatformDeviceLogin(options.origin,request,options.openExternal);}
    }
  }
  async transcribeEditorCloud(input:{file:string;language?:string;signal:AbortSignal;confirm:(quote:{credits:number;priceVersion:string},duration:number)=>Promise<boolean>}):Promise<import('../media/local-asr').WhisperWords>{
    const session=this.session;if(!session)throw this.loginRequired();
    const check=()=>{input.signal.throwIfAborted();if(this.session!==session)throw Error('平台账号已切换，请重新登录后重试');};check();
    const source=await fs.realpath(input.file);
    const info=await probe(source,{signal:input.signal,timeoutMs:30000});if(!info.audio||!info.duration||info.duration>1200)throw Error('云端转写仅支持有声音且不超过 20 分钟的素材（fal Scribe V2 上限 1200 秒）');
    // Speech needs no more than 16 kHz mono (fits cleanly within the 15 MB audio upload cap).
    // The bundled ffmpeg has no libmp3lame, so use its native AAC encoder.
    // The upload deadline scales with size (floor 16 KB/s): a fixed 60 s failed a 4.4 MB part on a ~70 KB/s uplink.
    const directory=await fs.mkdtemp(path.join(os.tmpdir(),'cloud-asr-'));let bytes:Buffer;
    try{const m4a=path.join(directory,'speech.m4a');await runMedia('ffmpeg',['-v','error','-nostdin','-i',source,'-vn','-ar','16000','-ac','1','-c:a','aac','-b:a','32k','-movflags','+faststart',m4a],{signal:input.signal,timeoutMs:Math.max(180000,info.duration*1000)});bytes=await fs.readFile(m4a);}
    finally{await fs.rm(directory,{recursive:true,force:true});}
    if(bytes.length>15_000_000)throw Error(`云端转写音频 ${bytes.length} 字节，超过平台 15 MB 上限`);
    const hash=createHash('sha256').update(bytes).digest('hex'),operationId=platformOperationId('canvas-'+hash.slice(0,40))!,mime='audio/mp4',stat={size:bytes.length};
    const parameters={...(input.language?{language_code:input.language}:{}),diarize:false,tag_audio_events:false},reference={kind:'audio',duration:info.duration,sizeBytes:stat.size,mimeType:mime};
    const intentPath=this.intentFile(operationId);let existing:Intent|undefined;try{existing=JSON.parse(await fs.readFile(intentPath,'utf8'));}catch{}
    if(existing&&existing.userId!==session.userId)throw Error('该素材已有其他平台账号的云端转写任务，请切换回原账号查询');
    if(!existing||existing.phase==='prepared'){
      const quoteResult=await this.api('account/quotes',{model:'elevenlabs-scribe',prompt:'',parameters,references:[reference],referenceIds:[hash]},session.token);check();const quote=quoteResult.quote;if(!quote)throw Error('云端转写报价不可用');
      if(!await input.confirm(quote,info.duration))throw new TranscriptionConsentDeclined();
      check();
      await fs.mkdir(path.dirname(intentPath),{recursive:true,mode:0o700});await fs.writeFile(intentPath,JSON.stringify({userId:session.userId,operationId,model:'elevenlabs-scribe',prompt:'',quote,parameters,phase:'prepared'}),{flag:'wx',mode:0o600}).catch(error=>{if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;});
      check();const uploaded=await this.request(this.origin+'/api/account/references/'+hash,{method:'PUT',headers:{Authorization:'Bearer '+session.token,'Content-Type':mime,'X-OpenKino-Billing-Protocol':'2'},body:new Uint8Array(bytes),signal:AbortSignal.any([input.signal,AbortSignal.timeout(Math.max(60000,Math.ceil(bytes.length/16)))])});if(!uploaded.ok)throw Error('云端音频上传失败：'+await uploaded.text());
      check();const saved=JSON.parse(await fs.readFile(intentPath,'utf8'));await atomicWrite(intentPath,{...saved,phase:'submitted'});
    }
    // A submitted intent is reconciled by reading the original job, never by replaying a paid POST.
    if(!existing||existing.phase==='prepared'){
      check();const saved=JSON.parse(await fs.readFile(intentPath,'utf8'));await this.api('account/jobs',{operationId,model:'elevenlabs-scribe',prompt:'',parameters,references:[reference],referenceIds:[hash],quote:{credits:saved.quote.credits,priceVersion:saved.quote.priceVersion}},session.token);
    }
    const deadline=Date.now()+Math.max(1800000,info.duration*10000);for(;;){check();if(Date.now()>deadline)throw Error('云端转写超时，请稍后用相同素材重试');const result=await this.api('account/jobs/'+operationId,undefined,session.token);const job=result.job as PlatformJob & {result?:{transcript?:unknown}};if(['failed','cancelled','rejected'].includes(job?.status))throw Error(job.diagnostic||'平台云端转写任务失败');if(job?.status==='succeeded'||job?.deliveryStatus==='ready'){const transcript=job.result?.transcript;if(!transcript)throw Error('云端转写结果缺少 transcript');return (await import('../editor/video-editor-asr')).cloudTranscriptWords(transcript as any);}await new Promise(resolve=>setTimeout(resolve,2000));}
  }
  /** Poll interval for editor-side platform jobs (cloud ASR); tests set it to 0. */
  editorPollMs=2000;
  private get origin(){return this.options?.origin??defaultPlatformOrigin;}
  /** Resolve a platform-owned media path for renderer consumers. */
  mediaUrl(value:string):string{return new URL(value,this.origin).href;}
  /** Unauthenticated request to a public platform route under /api/ (the Skill catalog). */
  publicFetch(route:string):Promise<Response>{return this.request(this.origin+'/api/'+route,{signal:AbortSignal.timeout(30000)});}
  /** Authenticated raw request to /api/account/<route> for cloud backup and
   * sharing. Errors carry the server `code` (QUOTA_EXCEEDED, MISSING_BLOBS…). */
  async accountFetch(route:string, init:RequestInit={}, signal?:AbortSignal):Promise<Response>{
    const token=this.session?.token; if(!token)throw this.loginRequired();
    const headers={'X-OpenKino-Billing-Protocol':'2',Origin:this.origin,Authorization:'Bearer '+token,...init.headers as Record<string,string>};
    const response=await this.request(this.origin+'/api/account/'+route,{...init,headers,signal:signal??AbortSignal.timeout(300000)});
    if(response.status===401){await this.clearSession(token);throw Error('登录已过期，请重新登录');}
    if(!response.ok){
      const detail=await response.json().catch(()=>({})) as {error?:string;code?:string;usedBytes?:number;quotaBytes?:number;missing?:string[]};
      const errorCode=typeof detail.code==='string'
        ? detail.code
        : typeof detail.error==='string'&&/^[A-Za-z0-9_-]+$/.test(detail.error)
          ? detail.error
          : undefined;
      const message=errorCode==='QUOTA_EXCEEDED'
        ? '云端空间不足'
        : errorCode
          ? '云端请求失败（HTTP '+response.status+'），请稍后重试'
          : detail.error||'云端请求失败（HTTP '+response.status+'），请稍后重试';
      throw Object.assign(Error(message),{...detail,status:response.status,...(errorCode?{code:errorCode}:{})});
    }
    return response;
  }
  cloudTransport(): CloudTransport {
    const call=(route:string,init?:RequestInit,signal?:AbortSignal)=>this.accountFetch('cloud/'+route,init,signal);
    const get=async<T>(route:string,signal?:AbortSignal)=>(await call(route,{},signal)).json() as Promise<T>;
    const post=async<T>(route:string,body:unknown,signal?:AbortSignal)=>(await call(route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)},signal)).json() as Promise<T>;
    const put=async<T>(route:string,body:Uint8Array,mime:string,signal?:AbortSignal)=>(await call(route,{method:'PUT',headers:{'Content-Type':mime},body:body as unknown as BodyInit},signal)).json() as Promise<T>;
    const request=this.request;
    return {
      checkBlobs:(hashes,signal)=>post('blobs/check',{hashes},signal),
      putBlob:(hash,body,mime,signal)=>put('blobs/'+hash,body,mime,signal),
      createMultipart:(hash,bytes,mime,signal)=>post(`blobs/${hash}/multipart`,{bytes,mime},signal),
      putPart:(hash,uploadId,part,body,signal)=>put(`blobs/${hash}/multipart/${encodeURIComponent(uploadId)}/parts/${part}`,body,'application/octet-stream',signal),
      completeMultipart:(hash,uploadId,parts,signal)=>post(`blobs/${hash}/multipart/${encodeURIComponent(uploadId)}/complete`,{parts},signal),
      createSnapshot:(body,signal)=>post('snapshots',body,signal),
      listProjects:signal=>get('projects',signal),
      listSnapshots:(id,signal)=>get('projects/'+encodeURIComponent(id)+'/snapshots',signal),
      getSnapshot:(id,signal)=>get('snapshots/'+encodeURIComponent(id),signal),
      deleteSnapshot:async(id,signal)=>(await call('snapshots/'+encodeURIComponent(id),{method:'DELETE'},signal)).json(),
      usage:signal=>get('usage',signal),
      downloadTo:async(url,file,signal)=>{
        {const target=new URL(url);if(target.origin!==this.origin&&target.protocol!=='https:')throw Error('云端下载地址无效');}
        const response=await request(url,{redirect:'error',signal});
        if(!response.ok||!response.body)throw Error('云端文件下载失败（'+response.status+'）');
        const hash=createHash('sha256'),out=createWriteStream(file,{flags:'wx',mode:0o600});
        const source=Readable.fromWeb(response.body as import('node:stream/web').ReadableStream);
        source.on('data',chunk=>hash.update(chunk));
        await pipeline(source,out,{signal});
        return hash.digest('hex');
      },
    };
  }
  private loginRequired(){return Error('请先登录平台账号'+(this.hasFalKey()?'。已配置 fal 密钥：可创建音频节点，provider=fal，model 填写 fal 音频 endpoint（例如 mureka/api/generate/song 或 mureka/api/generate/instrumental），通过 canvas_generate_media kind=audio 生成；无需登录 OpenKino，按所选供应商账户计费，首次非视频授权后免逐次确认。':''));}
  async accountWebsiteUrl(){
    const session=this.session,revision=this.authRevision;
    if(!session)throw Error('请先登录平台账号');
    const result=await this.api('auth/desktop-account/link',{},session.token);
    if(this.session!==session||this.authRevision!==revision)throw Error('账号已切换，请重新打开账户');
    const url=new URL(result.url);
    if(url.origin!==this.origin||url.pathname!=='/account'||url.search||url.username||url.password||!/^#desktop_link=[a-f0-9]{64}$/.test(url.hash))throw Error('账户连接地址无效');
    return url.href;
  }
  get signedIn(){return Boolean(this.session);}
  get accountSummary(): { email: string; name?: string } | undefined { return this.session ? { email: this.session.email, ...(this.session.name ? { name: this.session.name } : {}) } : undefined; }
  get userId(): string | undefined { return this.session?.userId; }
  get analyticsDistinctId(): string | undefined { return this.session?.analyticsDistinctId; }
  sessionToken(): string | undefined { return this.session?.token; }
  async load(e2eSessionFile?: string) {
    if (e2eSessionFile !== undefined) {
      const { access_token: token } = JSON.parse(await fs.readFile(e2eSessionFile, 'utf8'));
      if (typeof token !== 'string' || !token) throw Error('E2E session file must contain access_token');
      const data = await this.api('auth/get-session', undefined, token, true);
      const analyticsDistinctId = typeof data?.analyticsDistinctId === 'string' ? data.analyticsDistinctId : typeof data?.user?.analyticsDistinctId === 'string' ? data.user.analyticsDistinctId : undefined;
      await this.saveSession({ token, userId: data.user.id, email: data.user.email, ...extractUserProfile(data.user), ...(analyticsDistinctId ? { analyticsDistinctId } : {}) });
      return;
    }
    try{
      const raw=JSON.parse(this.encryption.decryptString(await fs.readFile(path.join(this.root,'session.bin')))) as Partial<Session>;
      if(typeof raw?.token==='string'&&typeof raw?.userId==='string'&&typeof raw?.email==='string'){
        const cleanProfile=extractUserProfile({name:raw.name,avatarUrl:raw.avatarUrl});
        this.session={
          token:raw.token,
          userId:raw.userId,
          email:raw.email,
          ...cleanProfile,
          ...(typeof raw.analyticsDistinctId==='string'?{analyticsDistinctId:raw.analyticsDistinctId}:{}),
        };
      }else{
        this.session=undefined;
      }
    }catch{this.session=undefined;}
    try{
      const cachedAvatar=JSON.parse(await fs.readFile(this.avatarCacheFile,'utf8')) as {url?:unknown;dataUrl?:unknown};
      if(typeof cachedAvatar?.url==='string'&&typeof cachedAvatar?.dataUrl==='string'&&cachedAvatar.dataUrl.startsWith('data:image/')&&cachedAvatar.url===this.session?.avatarUrl){
        this.avatarCache.set(cachedAvatar.url,cachedAvatar.dataUrl);
      }
    }catch{}
    // The last catalog this platform served; every models command (menu, Agent) refreshes it.
    const cached=await fs.readFile(this.catalogFile,'utf8').catch((error:NodeJS.ErrnoException)=>{if(error.code==='ENOENT')return undefined;throw error;});
    if(cached!==undefined)setHostedCatalog(JSON.parse(cached));
  }
  private get catalogFile(){return path.join(this.root,'hosted-catalog.json');}
  private async api(route:string,body?:unknown,token=this.session?.token,e2eSession=false){
    // Reads (and the read-only quote POST) retry Cloudflare edge failures such as "error code: 1102"
    // (CPU limit); anything that can reserve or charge is sent exactly once.
    const readOnly=body===undefined||route==='account/quotes';
    let response!:Response,text='';
    for(let attempt=0;;attempt++){
      try{response=await this.request(this.origin+'/api/'+route,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json','X-OpenKino-Billing-Protocol':'2','X-OpenKino-Model-Catalog':'7',Origin:this.origin,...token?{Authorization:'Bearer '+token}:{}},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(body!==undefined&&route==='account/jobs'?jobSubmitTimeoutMs:90000)});}
      catch(error){
        // Read-only requests survive a dropped local connection; a charging request is never re-sent.
        if(!readOnly||attempt>=4||!networkBlip(error))throw error;
        await new Promise(resolve=>setTimeout(resolve,this.edgeRetryMs*2**attempt));continue;
      }
      text=await response.text();
      if(!readOnly||attempt>=4||response.status<500||!/^error code: \d+/.test(text.trim()))break;
      await new Promise(resolve=>setTimeout(resolve,this.edgeRetryMs*2**attempt));
    }
    const environment=response.headers.get('X-OpenKino-Payment-Environment');
    if(environment==='test'||environment==='prod')this.paymentEnvironment=environment;
    if (e2eSession && response.status === 401) throw Error(e2eSessionExpired);
    if(response.status===401){await this.clearSession(token);throw Error('登录已过期，请重新登录');}
    let data:any;
    try{data=JSON.parse(text);}catch{throw Object.assign(Error(`平台暂时不可用（HTTP ${response.status}）：${text.slice(0,120)}`),{code:'upstream_unavailable',status:response.status});}
    if (e2eSession && response.ok && data === null) throw Error(e2eSessionExpired);
    if(!response.ok)throw Object.assign(Error(data.message||data.error||'平台请求失败'),{code:data.error,status:response.status});
    if(data.job&&token===this.session?.token){
      const key=this.session!.userId+':'+data.job.id,state=JSON.stringify([data.job.status,data.job.reservedCredits,data.job.chargedCredits]);
      if(this.jobStates.get(key)!==state){
        this.jobStates.set(key,state);if(this.jobStates.size>200)this.jobStates.delete(this.jobStates.keys().next().value!);
        this.options?.onAccountChanged?.();
      }
    }
    return data;
  }
  /** The normal canvas pipeline owns media persistence and result placement. */
  generationClient(config:GenerationConfig,taskId:string):FalTransport {
    const model=hostedModel(config.model),session=this.session,operationId=platformOperationId(taskId);
    if(!model||config.provider!=='fal'||!operationId)throw Error('平台模型或任务标识无效');
    if(!session)throw Error('请先登录 OpenKino 账号');
    const check=()=>{if(this.session!==session)throw Error('平台账号已切换，请恢复原账号后查询任务');};
    const file=path.join(this.root,'native-intents',operationId+'.json');
    const handle:FalHandle={requestId:operationId,statusUrl:'',responseUrl:'',cancelUrl:''};
    const api=async(route:string,body?:unknown)=>{check();const result=await this.api(route,body,session.token);check();return result;};
    const identity=async()=>{
      check();const saved=JSON.parse(await fs.readFile(file,'utf8'));
      if(saved.userId!==session.userId||saved.model!==model)throw Error('任务不属于当前平台账号或模型');
      return saved;
    };
    const receipt=async(h:FalHandle)=>{
      if(h.requestId!==operationId)throw Error('平台任务标识不一致');
      const saved=await identity();
      const result=await api('account/jobs/'+operationId);
      if(saved.environment!==this.paymentEnvironment)throw Error('任务属于另一支付环境，不会重新提交');
      if(!result.job||result.job.id!==operationId||result.job.model!==model)throw Error('平台任务回执不一致');
      return result.job as PlatformJob;
    };
    return {
      preparedHandle:handle,
      prepareInput:async(input,signal,onProgress)=>{
        signal?.throwIfAborted();check();
        if(!config.platformQuote)throw Error('尚未取得平台积分报价，请重新选择模型');
        const wallet=await api('account/wallet');
        const images=input.images;
        if(!Array.isArray(images)||typeof input.prompt!=='string')throw Error('平台输入无效');
        const refs=[];
        for(const image of images){
          signal?.throwIfAborted();check();
          const match=typeof image==='string'&&/^data:((?:image|video|audio)\/[a-zA-Z0-9.+-]+);base64,([A-Za-z0-9+/=]+)$/.exec(image);
          if(!match)throw Error('平台参考素材编码无效');
          const bytes=Buffer.from(match[2],'base64');
          refs.push({id:createHash('sha256').update(bytes).digest('hex'),bytes,mimeType:match[1]});
        }
        const {quote:price}=await api('account/quotes',{model,prompt:input.prompt,parameters:input.parameters,references:input.references,referenceIds:refs.map(r=>r.id)});
        if(!price||price.credits!==config.platformQuote.credits||price.priceVersion!==config.platformQuote.priceVersion)throw Error('模型报价已更新，请重新选择模型确认积分');
        if(wallet.wallet?.available<price.credits)throw Error(`积分不足，需要 ${price.credits} 积分；请在账户页面充值`);
        const intent={userId:session.userId,model,environment:this.paymentEnvironment,prompt:input.prompt,referenceIds:refs.map(r=>r.id),quote:config.platformQuote,parameters:input.parameters,references:input.references};
        await fs.mkdir(path.dirname(file),{recursive:true,mode:0o700});
        // A saved identity is query-only after restart; never POST it again.
        await fs.writeFile(file,JSON.stringify(intent),{flag:'wx',mode:0o600});
        for(const ref of refs){
          signal?.throwIfAborted();check();await onProgress?.('上传平台参考图片');
          const response=await this.request(this.origin+'/api/account/references/'+ref.id,{method:'PUT',headers:{Authorization:'Bearer '+session.token,'Content-Type':ref.mimeType,'X-OpenKino-Billing-Protocol':'2'},body:new Uint8Array(ref.bytes),signal});
          check();if(!response.ok)throw Error('参考素材上传失败，尚未提交生成\n供应商原始错误：\n'+falUpstreamDetails(await response.text(),[session.token]));
        }
        return {operationId,model,prompt:intent.prompt,referenceIds:intent.referenceIds,quote:intent.quote,parameters:intent.parameters,references:intent.references};
      },
      submit:async(_model,input,signal)=>{
        signal?.throwIfAborted();check();await identity();
        try{await api('account/jobs',input);return handle;}
        catch(error){
          const code=(error as {code?:string}).code;
          if(code&&platformNotSubmittedErrors.has(code))throw new FalError((error as Error).message,'HTTP_422');
          throw new FalError((error as Error).message,'NETWORK',true,operationId);
        }
      },
      status:async(h,signal)=>{
        signal?.throwIfAborted();
        // A failed status read says nothing about the paid job: keep polling until the deadline instead of interrupting it.
        let job:PlatformJob;
        try{job=await receipt(h);}
        catch(error){if(!signal?.aborted&&transientPlatformRead(error))return {status:'IN_PROGRESS'};throw error;}
        if(['failed','cancelled','rejected'].includes(job.status))throw new FalError('平台任务失败，请查看积分释放记录\n'+(job.diagnostic??''),'PROVIDER');
        return {status:job.status==='succeeded'||job.deliveryStatus==='ready'?'COMPLETED':job.status==='queued'?'IN_QUEUE':'IN_PROGRESS'};
      },
      result:async(h,kind)=>{
        const job=await receipt(h);if((job.status!=='succeeded'&&job.deliveryStatus!=='ready')||job.result?.kind!==kind)throw Error('平台结果尚未就绪');
        const outputs=job.result.outputs??[{...job.result,path:'/api/account/jobs/'+operationId+'/media'}];
        return outputs.map(output=>{
          if((output.kind!==undefined&&output.kind!==kind)||!['png','jpg','jpeg','webp','mp4','mov','mp3','wav','m4a'].includes(output.extension)||!new RegExp('^/api/account/jobs/'+operationId+'/media(?:/\\d{1,2}|\\?index=\\d{1,2})?$').test(output.path))throw Error('平台结果格式无效');
          return {url:this.origin+output.path,kind,extension:'.'+output.extension,...job.result?.draftId?{draftId:job.result.draftId,seed:job.result.seed}:{}};
        });
      },
      cancel:async()=>{throw Error('平台任务暂不支持取消，可停止等待并恢复原请求');},
      download:async(output,destination,signal)=>{
        check();await identity();
        const parsed=new URL(output.url);
        if(parsed.origin!==this.origin||(parsed.search&&!/^\?index=\d{1,2}$/.test(parsed.search))||parsed.username||parsed.password||parsed.hash||!new RegExp('^/api/account/jobs/'+operationId+'/media(?:/\\d{1,2}|\\?index=\\d{1,2})?$').test(parsed.pathname))throw Error('平台媒体地址不一致');
        const expected=parsed.href;
        const response=await this.request(expected,{headers:{Authorization:'Bearer '+session.token,'X-OpenKino-Billing-Protocol':'2'},redirect:'error',signal});
        check();if(!response.ok||!response.body)throw Error('平台结果下载失败，可恢复原请求');
        await pipeline(Readable.fromWeb(response.body as any),createWriteStream(destination,{mode:0o600}),{signal});check();
      },
    };
  }
  authenticate(input:unknown){
    const args=platformAuthSchema.parse(input);
    if(['logout','google-cancel','google-start'].includes(args.action)){this.authRevision++;this.googleLogin?.controller.abort();this.googleLogin=undefined;this.device?.cancel();}
    const revision=this.authRevision;
    const result=this.authWork.then(()=>{
      if(revision!==this.authRevision&&!['logout','google-cancel'].includes(args.action))throw Error('登录已取消');
      return this.authenticateNow(args);
    });
    this.authWork=result.catch(()=>{});return result;
  }
  private async authenticateNow(input:unknown):Promise<PlatformResult>{
    const args=platformAuthSchema.parse(input);
    if(args.action==='logout'){
      try{if(this.session)await this.api('auth/sign-out',{});}
      finally{await this.clearSession();}
      return {authenticated:false};
    }
    if(args.action==='google-cancel')return {authenticated:false};
    if(args.action==='google-start'){
      if(!this.device)throw Error('此版本不支持 Google 登录');
      const receipt=await this.device.start(args.openBrowser);
      const login={revision:this.authRevision,controller:new AbortController(),receipt};
      this.googleLogin=login;void this.waitForGoogle(login);
      return receipt;
    }
    if(args.action==='google-poll'){
      if(!this.device)throw Error('此版本不支持 Google 登录');
      if(this.googleLogin?.error)throw this.googleLogin.error;
      return this.googleLogin?.receipt??{authenticated:!!this.session,...this.sessionProfile()};
    }
    if(this.device)throw Error('请使用 Google 登录 OpenKino');
    if(args.action!=='login'&&args.action!=='signup')throw Error('登录操作无效');
    const data=await this.api('auth/'+(args.action==='signup'?'sign-up/email':'sign-in/email'),{email:args.email,password:args.password,...args.action==='signup'?{name:'OpenKino User'}:{}},undefined);
    const analyticsDistinctId=typeof data?.analyticsDistinctId==='string'?data.analyticsDistinctId:typeof data?.user?.analyticsDistinctId==='string'?data.user.analyticsDistinctId:undefined;
    const session={token:data.token,userId:data.user.id,email:data.user.email,...extractUserProfile(data.user),...(analyticsDistinctId?{analyticsDistinctId}:{})};
    if(typeof session.token!=='string'||typeof session.userId!=='string')throw Error('登录响应无效');
    await this.saveSession(session);
    return {authenticated:true,...this.sessionProfile()};
  }
  /** Ephemeral local OAuth waiting only: no cloud task or persistent scheduler. */
  private async waitForGoogle(login:NonNullable<PlatformService['googleLogin']>){
    try{
      while(this.googleLogin===login&&login.revision===this.authRevision){
        await new Promise<void>((resolve,reject)=>{
          const signal=login.controller.signal;
          const stop=()=>{clearTimeout(timer);reject(Error('登录已取消'));};
          const timer=setTimeout(()=>{signal.removeEventListener('abort',stop);resolve();},login.receipt.deviceLogin?.intervalMs??5000);
          timer.unref?.();signal.addEventListener('abort',stop,{once:true});if(signal.aborted)stop();
        });
        if(this.googleLogin!==login||login.revision!==this.authRevision)return;
        const result=await this.device!.poll(async token=>{
          const data=await this.api('auth/get-session',undefined,token);
          if(this.googleLogin!==login||login.revision!==this.authRevision)throw Error('登录已取消');
          const analyticsDistinctId=typeof data?.analyticsDistinctId==='string'?data.analyticsDistinctId:typeof data?.user?.analyticsDistinctId==='string'?data.user.analyticsDistinctId:undefined;
          await this.saveSession({token,userId:data?.user?.id,email:data?.user?.email,...extractUserProfile(data?.user),...(analyticsDistinctId?{analyticsDistinctId}:{})},()=>{if(this.googleLogin!==login||login.revision!==this.authRevision)throw Error('登录已取消');});
        });
        if(this.googleLogin!==login||login.revision!==this.authRevision)return;
        login.receipt={...result,...result.authenticated?this.sessionProfile():{}};
        if(result.authenticated){try{this.options?.onAuthenticated?.();}catch{/* Authentication is saved even if its originating window closed. */}return;}
      }
    }catch(error){if(this.googleLogin===login&&!login.controller.signal.aborted)login.error=error instanceof Error?error:Error('登录未完成，请重试');}
  }
  private async saveSession(session:Session,validate:()=>void=()=>{}){
    if(typeof session.token!=='string'||typeof session.userId!=='string'||typeof session.email!=='string')throw Error('登录响应无效');
    const work=this.credentialWork.then(async()=>{
      validate();const previous=this.session;
      await fs.mkdir(this.root,{recursive:true,mode:0o700});const file=path.join(this.root,'session.bin');
      await fs.writeFile(file+'.tmp',this.encryption.encryptString(JSON.stringify(session)),{mode:0o600});
      try{validate();}catch(error){await fs.rm(file+'.tmp',{force:true});throw error;}
      await fs.rename(file+'.tmp',file);
      try{validate();}catch(error){
        if(previous){await fs.writeFile(file+'.tmp',this.encryption.encryptString(JSON.stringify(previous)),{mode:0o600});await fs.rename(file+'.tmp',file);}
        else await fs.rm(file,{force:true});
        throw error;
      }
      this.checkoutUrls.clear();this.profileSyncInFlight=undefined;this.session=session;
      if(previous?.userId!==session.userId||previous?.avatarUrl!==session.avatarUrl){
        const kept=session.avatarUrl?this.avatarCache.get(session.avatarUrl):undefined;
        this.avatarCache.clear();
        this.avatarFetchInFlight.clear();
        if(session.avatarUrl&&kept){
          this.avatarCache.set(session.avatarUrl,kept);
        }else{
          await fs.rm(this.avatarCacheFile,{force:true});
          await fs.rm(this.avatarCacheFile+'.tmp',{force:true});
        }
      }
      if(session.avatarUrl&&!this.avatarCache.has(session.avatarUrl)){
        void this.ensureAvatarDataUrl(session.avatarUrl,true);
      }
    });
    this.credentialWork=work.catch(()=>{});await work;
  }
  /** Persist profile-only updates (name/avatar) in place without replacing session object identity or clearing checkout URLs. */
  private async persistSessionProfile(session:Session,profile:{name?:string;avatarUrl?:string},validate:()=>void=()=>{}){
    const work=this.credentialWork.then(async()=>{
      validate();
      if(this.session!==session)return;
      const next:Session={...session,...profile};
      await fs.mkdir(this.root,{recursive:true,mode:0o700});
      const file=path.join(this.root,'session.bin');
      await fs.writeFile(file+'.tmp',this.encryption.encryptString(JSON.stringify(next)),{mode:0o600});
      try{validate();if(this.session!==session)throw Error('账号已切换');}catch(error){await fs.rm(file+'.tmp',{force:true});throw error;}
      await fs.rename(file+'.tmp',file);
      if(profile.name!==undefined)session.name=profile.name;
      if(profile.avatarUrl!==undefined)session.avatarUrl=profile.avatarUrl;
    });
    this.credentialWork=work.catch(()=>{});await work;
  }
  private async clearSession(token=this.session?.token){
    const work=this.credentialWork.then(async()=>{
      if(this.session?.token!==token)return;
      this.session=undefined;
      this.profileSyncedForUser=undefined;
      this.profileSyncInFlight=undefined;
      if(this.googleLogin?.receipt.authenticated){
        this.googleLogin.controller.abort();
        this.googleLogin=undefined;
      }
      this.checkoutUrls.clear();
      this.avatarCache.clear();
      this.avatarFetchInFlight.clear();
      await fs.rm(path.join(this.root,'session.bin'),{force:true});
      await fs.rm(this.avatarCacheFile,{force:true});
      await fs.rm(this.avatarCacheFile+'.tmp',{force:true});
    });
    this.credentialWork=work.catch(()=>{});await work;
  }
  private intentFile(id:string){return path.join(this.root,'intents',id+'.json');}
  private async intent(id:string,projectId:string){
    const value=JSON.parse(await fs.readFile(this.intentFile(id),'utf8')) as Intent;
    if(value.userId!==this.session?.userId||value.projectId!==projectId)throw Error('任务不属于当前账号或画布');return value;
  }
  /** A local intent is provenance only. After its files are lost (new data
   * directory, reboot cleanup) the account-owned server job remains the
   * authority for query/import; nothing is ever resubmitted or recharged. */
  private async localIntent(id:string):Promise<Intent|undefined>{
    let value:Intent;
    try{value=JSON.parse(await fs.readFile(this.intentFile(id),'utf8')) as Intent;}
    catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT')return;throw error;}
    return value.userId===this.session?.userId?value:undefined;
  }
  private assertIntentEnvironment(intent:Intent|undefined){
    if(intent&&(intent.environment??'test')!==this.paymentEnvironment)throw Error('此任务属于另一支付环境，原记录已保留，请勿重复生成。');
  }
  private async readReferences(projectId:string,ids:string[],check:()=>void){
    return Promise.all(ids.map(async id=>{
      const asset=this.store.get(projectId).assets[id];
      if(!asset)throw Error('参考素材必须属于当前画布');
      const [file,folder]=await Promise.all([fs.realpath(asset.path),fs.realpath(this.store.assetDirectory)]);
      const relative=path.relative(folder,file);if(relative.startsWith('..')||path.isAbsolute(relative))throw Error('参考素材不在项目素材目录');
      const stat=await fs.stat(file);if(!stat.isFile()||!stat.size)throw Error('参考素材文件无效');
      const bytes=await fs.readFile(file),extension=path.extname(file).toLowerCase();
      const metadata=await hostedReferenceMetadata(bytes,asset.kind as 'image'|'video'|'audio',extension,asset);
      check();return {...metadata,id:createHash('sha256').update(bytes).digest('hex'),bytes,kind:asset.kind};
    }));
  }
  async command(input:unknown,validate:()=>void=()=>{}):Promise<PlatformResult>{
    const args=platformCommandSchema.parse(input);validate();
    if(args.action==='account'&&!this.session)return {authenticated:false,authMode:this.device?'google':'password',...this.googleLogin&&!this.googleLogin.error&&this.googleLogin.receipt.deviceLogin?{deviceLogin:this.googleLogin.receipt.deviceLogin}:{}};
    // The cached catalog needs no session: menus show it before sign-in completes.
    if(args.action==='catalog')return {catalog:[...hostedCatalog()]};
    if(!this.session)throw this.loginRequired();
    const owner=this.session.userId;
    const check=()=>{validate();if(this.session?.userId!==owner)throw Error('账号已切换，请重新操作');};
    if(args.action==='account'){
      const currentSession=this.session!;
      try{
        const balance=await this.api('account/wallet');
        check();
        if(!currentSession.avatarUrl&&this.profileSyncedForUser!==owner&&this.session===currentSession){
          if(!this.profileSyncInFlight||this.profileSyncInFlight.session!==currentSession){
            const syncPromise=(async()=>{
              let profile:ReturnType<typeof extractUserProfile>={};
              try{
                const profileData=await this.api('auth/get-session',undefined,currentSession.token);
                if(this.session!==currentSession)return;
                profile=extractUserProfile(profileData?.user);
              }catch(firstError){
                if(this.session!==currentSession)return;
                try{
                  const meData=await this.api('account/me',undefined,currentSession.token);
                  if(this.session!==currentSession)return;
                  profile=extractUserProfile(meData?.user);
                }catch{
                  throw firstError;
                }
              }
              let meFailedTransient=false;
              if(!profile.avatarUrl&&this.session===currentSession){
                try{
                  const meData=await this.api('account/me',undefined,currentSession.token);
                  if(this.session!==currentSession)return;
                  const meProfile=extractUserProfile(meData?.user);
                  profile={...profile,...meProfile};
                }catch(meError){
                  if(transientPlatformRead(meError))meFailedTransient=true;
                  /* Keep auth/get-session profile if /api/account/me is unavailable. */
                }
              }
              if((profile.avatarUrl&&profile.avatarUrl!==currentSession.avatarUrl)||(profile.name&&profile.name!==currentSession.name)){
                await this.persistSessionProfile(currentSession,profile,()=>{if(this.session!==currentSession)throw Error('账号已切换，请重新操作');});
              }
              if(this.session===currentSession&&!meFailedTransient)this.profileSyncedForUser=owner;
            })().catch(()=>{/* Retry on next account refresh after transient profile endpoint errors. */}).finally(()=>{
              if(this.profileSyncInFlight?.session===currentSession&&this.profileSyncInFlight.promise===syncPromise){
                this.profileSyncInFlight=undefined;
              }
            });
            this.profileSyncInFlight={session:currentSession,promise:syncPromise};
          }
          await this.profileSyncInFlight.promise;
          check();
        }
        if(currentSession.avatarUrl&&!this.avatarCache.has(currentSession.avatarUrl)&&this.session===currentSession){
          const fetchPromise=this.ensureAvatarDataUrl(currentSession.avatarUrl,true);
          let waitTimer:ReturnType<typeof setTimeout>|undefined;
          await Promise.race([
            fetchPromise,
            new Promise<void>(resolve=>{waitTimer=setTimeout(resolve,AVATAR_INLINE_WAIT_MS);waitTimer.unref?.();}),
          ]);
          if(waitTimer)clearTimeout(waitTimer);
          check();
        }
        // Normal desktop refresh only needs a balance. Full records stay on
        // the web account; explicit Agent/history callers can still inspect them.
        if(!args.includeHistory)return {authenticated:true,...this.pickAccountFields(balance),...this.sessionProfile()};
        const [ledger,orders]=await Promise.all([this.api('account/ledger'),this.api('account/orders')]);
        check();for(const order of orders.orders??[])this.rememberCheckout(order.checkout_url);
        return {authenticated:true,...this.pickAccountFields(balance,ledger,orders),...this.sessionProfile()};
      }
      catch(error){if(!this.session)return {authenticated:false,authMode:this.device?'google':'password'};throw error;}
    }
    if(args.action==='models'){
      check();
      const svc = byokService('openkino');
      const specFields = (id: string) => {
        const spec = openkinoModelSpec(id);
        if (!spec) return {};
        const positiveDurations = spec.durations.filter(d => d > 0);
        return {
          modes: spec.modes,
          resolutions: spec.resolutions,
          defaultResolution: spec.defaultResolution,
          ratios: spec.ratios,
          ...(spec.modeRatios ? { modeRatios: spec.modeRatios } : {}),
          ...(positiveDurations.length ? { minDuration: positiveDurations[0], maxDuration: positiveDurations[positiveDurations.length - 1], defaultDuration: spec.defaultDuration } : {}),
          references: spec.references,
          maxReferences: spec.maxTotalReferences ?? (spec.maxImages + spec.maxVideos + spec.maxAudios),
          maxImages: spec.maxImages,
          maxVideos: spec.maxVideos,
          maxAudios: spec.maxAudios,
          ...(spec.maxVideoRefSeconds !== undefined ? { maxVideoRefSeconds: spec.maxVideoRefSeconds } : {}),
          ...(spec.maxAudioRefSeconds !== undefined ? { maxAudioRefSeconds: spec.maxAudioRefSeconds } : {}),
          ...(spec.minAudioClipSeconds !== undefined ? { minAudioClipSeconds: spec.minAudioClipSeconds } : {}),
          ...(spec.maxAudioClipSeconds !== undefined ? { maxAudioClipSeconds: spec.maxAudioClipSeconds } : {}),
          promptRefStyle: spec.promptRefStyle,
          fields: spec.fields,
        };
      };
      const all = [
        ...(svc.defaultImageModels ?? []).map(m => ({
          model: m.id, name: m.name, kind: 'image' as const, provider: 'byok' as const,
          credits: m.creditsPerImage, description: m.specEn, vendor: m.vendor, creditsPerImage: m.creditsPerImage,
          ...specFields(m.id),
        })),
        ...(svc.defaultVideoModels ?? []).map(m => ({
          model: m.id, name: m.name, kind: 'video' as const, provider: 'byok' as const,
          credits: m.creditsPerSecond * m.defaultDuration, description: m.specEn, vendor: m.vendor, defaultDuration: m.defaultDuration, maxDuration: m.maxDuration, creditsPerSecond: m.creditsPerSecond,
          ...specFields(m.id),
        })),
        ...(svc.defaultAudioModels ?? []).map(m => ({
          model: m.id, name: m.name, kind: 'audio' as const, provider: 'byok' as const,
          credits: m.creditsPerTrack, description: m.specEn, vendor: m.vendor, creditsPerTrack: m.creditsPerTrack, capabilities: ['music'] as const,
          ...specFields(m.id),
        })),
      ];
      return {
        models: all.filter(item =>
          (!args.kind || item.kind === args.kind) &&
          (!args.capability || ('capabilities' in item && (item.capabilities as readonly string[]).includes(args.capability))),
        ),
      };
    }
    if(args.action==='purchase'){
      const {order}=await this.api('account/orders',{operationId:args.operationId,...args.packId?{packId:args.packId}:{}});check();
      this.rememberCheckout(order.checkout_url);if(!this.trustedCheckoutUrl(order.checkout_url))throw Error('收银台地址无效');return {checkoutUrl:new URL(order.checkout_url).href};
    }
    this.store.get(args.projectId);
    if(args.action==='quote'){
      const project=this.store.get(args.projectId),node=args.nodeId?project.nodes.find(n=>n.id===args.nodeId):undefined;
      if(args.nodeId&&!node)throw Error('报价节点不存在');
      const ordered=node?orderedReferences(project,node.id):[];
      const refs=await this.readReferences(args.projectId,node?ordered.flatMap(r=>r.text===undefined&&r.assetId?[r.assetId]:[]):args.referenceAssetIds??[],check);
      const media=ordered.filter(r=>r.text===undefined);
      const prompt=node?buildFalPrompt(node.prompt??'',ordered,'openkino-cloud/'+args.model,node.promptDocument,project.assets):args.prompt;
      check();return this.api('account/quotes',{model:args.model,prompt,parameters:args.parameters,referenceIds:refs.map(r=>r.id),references:refs.map((r,i)=>hostedReferenceDescriptor(r,node?media[i]?.role:args.references?.[i]?.role))});
    }
    if(args.action==='jobs'){
      const names=await fs.readdir(path.join(this.root,'intents')).catch(()=>[]);
      const intents=await Promise.all(names.filter(n=>/^[a-f0-9-]{36}\.json$/.test(n)).map(async n=>{try{return await this.intent(n.slice(0,-5),args.projectId);}catch{return null;}}));
      const {jobs}=await this.api('account/jobs');check();
      const ownedIntents=intents.filter((i):i is Intent=>!!i&&(i.environment??'test')===this.paymentEnvironment);
      // List every recent job of this account, so results whose local intent
      // was lost (or that belong to another canvas) can still be imported.
      const visibleJobs:PlatformJob[]=[...jobs];
      // A lost POST response can leave no remote row. Keep its durable local
      // receipt visible after remount/restart instead of silently allowing replay.
      for(const intent of ownedIntents){
        if(intent.phase!=='prepared'&&!visibleJobs.some(job=>job.id===intent.operationId))visibleJobs.push({id:intent.operationId,model:intent.model,status:'unknown',reservedCredits:intent.quote?.credits??0,chargedCredits:null,result:null});
      }
      const project=this.store.get(args.projectId);
      return {jobs:visibleJobs.map((job:PlatformJob)=>{
        const prefix='platform-'+createHash('sha256').update(args.projectId+':'+job.id).digest('hex').slice(0,24)+'-';
        const nodeIds=project.nodes.filter(n=>n.id.startsWith(prefix)&&/^\d+$/.test(n.id.slice(prefix.length))).map(n=>n.id);
        return {...job,...nodeIds.length?{nodeIds}:{}};
      })};
    }
    if(args.action==='generate'){
      let submissionMayExist=false;
      try{
      // Observe the current ledger before persisting the local intent. Agents
      // can invoke generate directly without first opening the account panel.
      await this.api('account/wallet');check();
      const references=await this.readReferences(args.projectId,args.referenceAssetIds??[],check);
      const intent:Intent={projectId:args.projectId,userId:owner,operationId:args.operationId,model:args.model,prompt:args.prompt,...references.length?{referenceIds:references.map(r=>r.id)}:{},parameters:args.parameters,references:references.map((r,i)=>hostedReferenceDescriptor(r,args.references?.[i]?.role)),...this.paymentEnvironment==='prod'?{environment:'prod' as const}:{},...args.quote?{quote:args.quote}:{}};
      await fs.mkdir(path.dirname(this.intentFile(args.operationId)),{recursive:true,mode:0o700});
      try{await fs.writeFile(this.intentFile(args.operationId),JSON.stringify({...intent,phase:'prepared'}),{flag:'wx',mode:0o600});}
      catch(error){
        if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error;
        const previous=await this.intent(args.operationId,args.projectId),{phase,...terms}=previous;
        if(JSON.stringify(terms)!==JSON.stringify(intent))throw Error('操作 ID 已用于不同请求');
        if(phase!=='prepared'){submissionMayExist=true;return await this.command({action:'refresh',projectId:args.projectId,operationId:args.operationId},check);}
      }
      for(const reference of references){
        check();const response=await this.request(this.origin+'/api/account/references/'+reference.id,{method:'PUT',headers:{Authorization:'Bearer '+this.session!.token,'Content-Type':reference.mimeType,'X-OpenKino-Billing-Protocol':'2'},body:new Uint8Array(reference.bytes),signal:AbortSignal.timeout(60000)});
        if(!response.ok)throw Error('参考图片上传失败，未提交生成；请查看当前任务，不要重复点击。\n原始错误：\n'+falUpstreamDetails(await response.text(),[this.session!.token]));
      }
      check();await atomicWrite(this.intentFile(args.operationId),{...intent,phase:'submitted'});submissionMayExist=true;check();
      try{return await this.api('account/jobs',{operationId:args.operationId,model:args.model,prompt:args.prompt,parameters:intent.parameters,references:intent.references,...intent.referenceIds?{referenceIds:intent.referenceIds}:{},...args.quote?{quote:args.quote}:{}});}
      catch(error){
        // Only an explicit rejection before model submission permits the same
        // saved intent to be resumed by another user action. Network ambiguity
        // remains submitted and can only query its existing receipt.
        if(platformNotSubmittedErrors.has((error as {code?:string}).code??'')){
          await atomicWrite(this.intentFile(args.operationId),{...intent,phase:'prepared'});
          throw generationNotSubmittedError(error);
        }
        throw error;
      }
      }catch(error){if(!submissionMayExist)throw generationNotSubmittedError(error);throw error;}
    }
    const known=await this.localIntent(args.operationId);check();this.assertIntentEnvironment(known);
    if(args.action==='refresh'){
      const result=await this.api('account/jobs/'+args.operationId);check();
      this.assertIntentEnvironment(await this.localIntent(args.operationId));
      return result;
    }
    const key=args.projectId+':'+args.operationId;
    const current=this.imports.get(key);if(current)return current;
    const pending=this.importResult(args.projectId,args.operationId,check).finally(()=>this.imports.delete(key));this.imports.set(key,pending);return pending;
  }
  private async importResult(projectId:string,id:string,check:()=>void):Promise<PlatformResult>{
    const intent=await this.localIntent(id);check();
    const nodeId='platform-'+createHash('sha256').update(projectId+':'+id).digest('hex').slice(0,24);
    const existing=this.store.get(projectId).nodes.filter(n=>n.id.startsWith(nodeId+'-')&&/^\d+$/.test(n.id.slice(nodeId.length+1)));
    if(existing.length)return {nodeIds:existing.map(n=>n.id)};
    const {job}=await this.api('account/jobs/'+id) as {job:PlatformJob};check();
    if(!job||job.id!==id)throw Error('平台任务回执不一致，未导入');
    this.assertIntentEnvironment(intent);
    const model=intent?.model??job.model,prompt=intent?.prompt;
    if((job.status!=='succeeded'&&job.deliveryStatus!=='ready')||!job.result)throw Error('结果尚未就绪，请刷新任务，不要重新生成');
    const folder=path.join(this.root,'downloads');await fs.mkdir(folder,{recursive:true,mode:0o700});
    const outputs=job.result.outputs??[{...job.result,path:'/api/account/jobs/'+id+'/media'}];
    if(outputs.length>20)throw Error('平台输出数量超出导入限制，请联系支持');
    const paths:string[]=[];
    for(const [index,output] of outputs.entries()){
      if(!['png','jpg','jpeg','webp','mp4','mov','mp3','wav','m4a'].includes(output.extension)||!new RegExp('^/api/account/jobs/'+id+'/media(?:/\\d{1,2}|\\?index=\\d{1,2})?$').test(output.path))throw Error('平台结果地址或格式无效');
      check();const response=await this.request(this.origin+output.path,{headers:{Authorization:'Bearer '+this.session!.token,'X-OpenKino-Billing-Protocol':'2'},signal:AbortSignal.timeout(120000),redirect:'error'});
      if(!response.ok||!response.body)throw Error('下载失败，可以重试下载，不会重新生成或扣费');
      const file=path.join(folder,id+'-'+index+'.'+output.extension);
      await pipeline(Readable.fromWeb(response.body as any),createWriteStream(file+'.part',{mode:0o600}));check();await fs.rename(file+'.part',file);paths.push(file);
    }
    const receipt=await importCanvasFiles(this.store,projectId,importFilesSchema.parse({operationId:id,paths}),nodeId,()=>check(),
      index=>{const audioMetadata=outputs[index].audioMetadata??(outputs.length===1?job.result?.audioMetadata:undefined);return {source:'platform',...prompt!==undefined?{generationPrompt:{prompt}}:{},name:model+' · '+(prompt!==undefined?prompt.slice(0,48):id.slice(0,8)),...(audioMetadata?{audioMetadata}:{})};});
    await atomicWrite(path.join(folder,id+'.receipt.json'),{...receipt,outputs});return {nodeIds:receipt.nodeIds};
  }
}
