import { promises as fs } from 'node:fs';
import path from 'node:path';
import { probe } from '../media/media';
import type { FalLocalFileReference } from '../../../../packages/shared/models/fal-models';

/** Local probe and frozen file identity only; transport uploads after approval. */
export async function prepareFalV6Reference(file:string,kind:'video'|'audio',size:number,avatar:boolean){
  const ext=path.extname(file).toLowerCase();
  const mime=kind==='video'?({'.mp4':'video/mp4','.mov':'video/quicktime'} as Record<string,string>)[ext]:({'.mp3':'audio/mpeg','.wav':'audio/wav'} as Record<string,string>)[ext];
  if(!mime||avatar&&kind!=='audio'||!avatar&&kind!=='video')throw Error('参考媒体格式或类型无效');
  if(size>(avatar?32*1024*1024:314572800))throw Error('参考媒体超过文件大小限制');
  const meta=await probe(file);
  if(!meta.duration||meta.duration<(avatar?0.001:3)||meta.duration>(avatar?300:30.05))throw Error('参考媒体时长超出模型范围');
  if(avatar?(!meta.audio||!!meta.width):(!meta.width||!meta.height||!meta.fps||Math.min(meta.width,meta.height)<700||Math.max(meta.width,meta.height)>4553||meta.width/meta.height<0.4||meta.width/meta.height>2.5||meta.fps<23.9||meta.fps>60.05))throw Error('参考媒体规格不符合模型要求');
  const stat=await fs.stat(file,{bigint:true});if(!stat.isFile()||Number(stat.size)!==size)throw Error('参考文件已变化');
  const dataUri:FalLocalFileReference={type:'fal-local-file',path:file,mimeType:mime as FalLocalFileReference['mimeType'],size,dev:stat.dev,ino:stat.ino,mtimeMs:Number(stat.mtimeMs),split:()=>{throw Error('非图片参考');}};
  return {dataUri,duration:meta.duration};
}
