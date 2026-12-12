import type { GenerationConfig } from './types';
import { falV7, falV7ForEndpoint } from '../models/fal-models-v7';
import { falV6ForEndpoint } from '../models/fal-models-v6';
import { falV6Capability, type HostedField } from '../models/capability';
import { openkinoModelSpec } from '../models/openkino-models';
import { byokService } from './byok';

export function hostedGenerationConfig(kind:'image'|'video'|'audio'):GenerationConfig {
  const service=byokService('openkino');
  const model=kind==='image'?service.defaultImageModels![0]:kind==='video'?service.defaultVideoModels![0]:service.defaultAudioModels![0];
  const id=model.id;
  const spec=openkinoModelSpec(id)!;
  return {provider:'byok',model:id,ratio:spec.defaultRatio!,resolution:spec.defaultResolution,duration:spec.defaultDuration,count:spec.counts[0],mode:spec.modes[0]};
}

/** Settable fields for a node's model: OpenKino Cloud specs, or BYOK fal endpoint contracts. */
export function modelParameterFields(id:string):readonly HostedField[] {
  const ok=openkinoModelSpec(id);if(ok)return ok.fields;
  const v7=falV7ForEndpoint(id);if(v7)return falV7[v7].capability.fields;
  const v6=falV6ForEndpoint(id);return v6?falV6Capability(v6).fields:[];
}
