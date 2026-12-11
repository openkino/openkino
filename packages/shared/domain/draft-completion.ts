import type {GenerationConfig,MediaAsset} from '../ipc/types';
/** Free preparation only. Submission still goes through the normal quote/paid command. */
export function draftCompletionConfig(asset:MediaAsset,config:GenerationConfig):GenerationConfig{
  const draft=asset.falDraft;
  if(!draft||!['openkino-cloud/seedance-25','openkino-cloud/seedance-25-image'].includes(draft.model))throw Error('请选择平台 Seedance 2.5 草稿');
  if(!Number.isFinite(Date.parse(draft.receivedAt))||Date.now()>=Date.parse(draft.receivedAt)+7*86400000)throw Error('草稿已过期；本地预览仍可使用');
  return {provider:'fal',model:'openkino-cloud/seedance-25',mode:'标准',ratio:config.ratio==='原图'?'16:9':config.ratio,resolution:'1080p',duration:config.duration,count:1,draft:false,parameters:{draft_job_id:draft.requestId}};
}
