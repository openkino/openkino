import { z } from 'zod';
import type {PlatformAudioMetadata} from './platform-audio';
export const platformParametersSchema=z.record(z.string(),z.json()).superRefine((parameters,context)=>{
  const inspect=(value:unknown,path:(string|number)[]=[])=>{
    if(!value||typeof value!=='object')return;
    for(const [key,child] of Object.entries(value)){
      if(/api[_-]?key|authorization|access[_-]?token|refresh[_-]?token|private[_-]?key|secret/i.test(key))context.addIssue({code:'custom',path:[...path,key],message:'Provider credentials are host-owned and cannot be generation parameters'});
      else inspect(child,[...path,key]);
    }
  };
  inspect(parameters);
});
export const platformReferenceSchema=z.object({kind:z.enum(['image','video','audio']).optional(),role:z.enum(['reference','first-frame','last-frame','derived']).optional(),width:z.number().positive().optional(),height:z.number().positive().optional(),duration:z.number().nonnegative().optional(),fps:z.number().positive().max(120).optional(),frameCount:z.number().int().positive().optional(),sizeBytes:z.number().int().positive().max(32*1024*1024).optional(),mimeType:z.string().max(100).optional()}).strict();
export const platformCommandSchema=z.discriminatedUnion('action',[
  z.object({action:z.literal('account'),includeHistory:z.boolean().optional()}).strict(),
  z.object({action:z.literal('models'),kind:z.enum(['image','video','audio']).optional(),capability:z.enum(['music','isolation','transcribe']).optional().describe('Filter the signed-in platform catalog by operation: music generation, cloud speech isolation, or cloud transcription. May combine with kind. Omit selectors for the complete catalog.')}).strict(),
  z.object({action:z.literal('quote'),projectId:z.string().min(1),nodeId:z.string().optional(),model:z.string().min(1),prompt:z.string(),parameters:platformParametersSchema.optional(),referenceAssetIds:z.array(z.string().min(1)).optional(),references:z.array(platformReferenceSchema).optional()}).strict(),
  z.object({action:z.literal('catalog')}).strict(),
  z.object({action:z.literal('jobs'),projectId:z.string().min(1)}).strict(),
  z.object({action:z.literal('generate'),projectId:z.string().min(1),operationId:z.string().uuid(),model:z.string().min(1),prompt:z.string(),parameters:platformParametersSchema.optional(),references:z.array(platformReferenceSchema).optional(),referenceAssetIds:z.array(z.string().min(1).max(160)).optional(),allowPaid:z.literal(true),quote:z.object({credits:z.number().int().positive(),priceVersion:z.string().min(1).max(64)}).strict().optional()}).strict(),
  z.object({action:z.literal('refresh'),projectId:z.string().min(1),operationId:z.string().uuid()}).strict(),
  z.object({action:z.literal('import'),projectId:z.string().min(1),operationId:z.string().uuid()}).strict(),
  z.object({action:z.literal('purchase'),operationId:z.string().uuid()}).strict(),
]);
export type PlatformCommand=z.infer<typeof platformCommandSchema>;
export type PlatformOutput={kind:'image'|'video'|'audio';extension:string;path:string;audioMetadata?:PlatformAudioMetadata};
export type PlatformQuote={model:string;credits:number;priceVersion:string;estimatedCostMicroUsd:number;costCapMicroUsd:number;requestHash:string;basis:string};
export type PlatformJob={providerRequestId?:string|null;priceVersion?:string;billing?:{estimate:unknown;actual:unknown};estimatedCostMicroUsd?:number;actualCostMicroUsd?:number|null;settlementStatus?:string;diagnostic?:string|null;id:string;model:string;status:string;deliveryStatus?:'ready'|'pending';billingStatus?:'pending'|'settled';billingBasis?:'confirmed_quote'|'provider_bill';reservedCredits:number;chargedCredits:number|null;result:(PlatformOutput&{outputs?:PlatformOutput[];draftId?:string;seed?:number})|null;nodeIds?:string[]};
export type PlatformSubscription={plan:'basic'|'pro'|'max';planName:string;status:'active'|'past_due'|'canceling'|'canceled';currentPeriodEnd:number;cancelAtPeriodEnd:boolean};
export const PLATFORM_PRICING_URL='https://popshot.ai/pricing';
export type PlatformResult={quote?:PlatformQuote;authenticated?:boolean;authMode?:'google'|'password';environment?:'test'|'prod';purchaseEnabled?:boolean;pack?:{amountMinor:number;currency:string;credits:number};deviceLogin?:{userCode:string;verificationUrl:string;expiresAt:number;intervalMs:number};email?:string;wallet?:{available:number;reserved:number;debt?:number;subscriptionAvailable?:number;packAvailable?:number};subscription?:PlatformSubscription|null;entries?:{reference:string;kind:string;available_delta:number;reserved_delta:number;created_at:number;debt_delta?:number}[];orders?:{id:string;status:string;credits:number;checkout_url?:string;created_at:number}[];models?:{model:string;name:string;kind:string;credits:number;priceVersion?:string;description?:string;minReferences?:number;maxReferences?:number}[];catalog?:import('../models/hosted-catalog').HostedCatalogModel[];jobs?:PlatformJob[];job?:PlatformJob;checkoutUrl?:string;nodeIds?:string[]};
export const platformAuthSchema=z.discriminatedUnion('action',[
  z.object({action:z.literal('google-start'),openBrowser:z.boolean().optional()}).strict(),
  z.object({action:z.enum(['google-poll','google-cancel'])}).strict(),
  z.object({action:z.enum(['login','signup']),email:z.string().email().max(254),password:z.string().min(12).max(128)}).strict(),
  z.object({action:z.literal('logout')}).strict(),
]);
export type PlatformAuth=z.infer<typeof platformAuthSchema>;
