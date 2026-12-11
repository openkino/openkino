import type { GenerationConfig } from './types';
import { hostedCatalog, hostedEntry, type HostedCatalogModel } from '../models/hosted-catalog';
import { falV7, falV7ForEndpoint } from '../models/fal-models-v7';
import { falV6ForEndpoint } from '../models/fal-models-v6';
import { falV6Capability, type HostedField } from '../models/capability';
import { openkinoModelSpec } from '../models/openkino-models';
export { hostedModel, hostedEntry } from '../models/hosted-catalog';
export { hostedInput, hostedParameters, hostedReferenceDescriptor } from './platform-generation-input';

function menuModel(m: HostedCatalogModel) {
  return {id:'openkino-cloud/'+m.model,label:m.name,kind:m.kind,provider:'fal' as const,aliases:[] as string[],batchMode:'per-output' as const,
    ratios:m.capabilities.ratios,resolutions:m.capabilities.resolutions,durations:m.capabilities.durations,counts:m.counts,modes:m.capabilities.modes,
    references:m.references,minReferences:m.capabilities.minReferences};
}
export type PlatformGenerationModel = ReturnType<typeof menuModel>;
/** The hosted menu is the signed-in platform catalog (cached between launches); transcription
 * is a backend the transcribe tools call, not a node generation. */
export const platformGenerationModels = (): PlatformGenerationModel[] => hostedCatalog().filter(m=>!m.operations.includes('transcribe')).map(menuModel);

// OpenKino Cloud unified defaults when no legacy hosted catalog entry is loaded.
const openkinoCloudDefaults: Record<'image' | 'video' | 'audio', GenerationConfig> = {
  image: { provider: 'byok', model: 'openkino/nano-banana-3', ratio: '1:1', resolution: '2K', duration: 0, count: 1, mode: '标准' },
  video: { provider: 'byok', model: 'openkino/magi-2', ratio: '16:9', resolution: '1080p', duration: 5, count: 1, mode: '全能参考' },
  audio: { provider: 'byok', model: 'openkino/suno', ratio: '原声', resolution: 'mp3', duration: 0, count: 1, mode: '描述成曲' },
};
export function hostedGenerationConfig(kind:'image'|'video'|'audio'):GenerationConfig {
  const entry=hostedCatalog().find(m=>m.defaultFor===kind);
  if (!entry) return { ...openkinoCloudDefaults[kind] };
  const ratio=kind==='video'&&entry.capabilities.ratios.includes('16:9')?'16:9':entry.capabilities.ratios[0];
  return {provider:'fal',model:'openkino-cloud/'+entry.model,ratio,resolution:entry.capabilities.resolutions[0],duration:kind==='audio'?0:5,count:1,mode:entry.capabilities.modes[0],...(kind==='video'?{draft:false}:{})};
}

/** Settable fields for a node's model: hosted ones from the catalog, OpenKino Cloud specs, or BYOK fal endpoint contracts. */
export function modelParameterFields(id:string):readonly HostedField[] {
  if(id.startsWith('openkino-cloud/'))return hostedEntry(id)?.capabilities.fields??[];
  const ok=openkinoModelSpec(id);if(ok)return ok.fields;
  const v7=falV7ForEndpoint(id);if(v7)return falV7[v7].capability.fields;
  const v6=falV6ForEndpoint(id);return v6?falV6Capability(v6).fields:[];
}
