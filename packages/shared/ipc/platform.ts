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
  z.object({action:z.literal('purchase'),operationId:z.string().uuid(),packId:z.enum(['topup-10','topup-50','topup-100','topup-500','topup-2000','topup-5000']).optional()}).strict(),
]);
export type PlatformCommand=z.infer<typeof platformCommandSchema>;
export type PlatformOutput={kind:'image'|'video'|'audio';extension:string;path:string;audioMetadata?:PlatformAudioMetadata};
export type PlatformQuote={model:string;credits:number;priceVersion:string;estimatedCostMicroUsd:number;costCapMicroUsd:number;requestHash:string;basis:string};
export type PlatformJob={providerRequestId?:string|null;priceVersion?:string;billing?:{estimate:unknown;actual:unknown};estimatedCostMicroUsd?:number;actualCostMicroUsd?:number|null;settlementStatus?:string;diagnostic?:string|null;id:string;model:string;status:string;deliveryStatus?:'ready'|'pending';billingStatus?:'pending'|'settled';billingBasis?:'confirmed_quote'|'provider_bill';reservedCredits:number;chargedCredits:number|null;result:(PlatformOutput&{outputs?:PlatformOutput[];draftId?:string;seed?:number})|null;nodeIds?:string[]};
export type PlatformSubscription={plan:'basic'|'pro'|'max';planName:string;status:'active'|'past_due'|'canceling'|'canceled';currentPeriodEnd:number;cancelAtPeriodEnd:boolean};
export const PLATFORM_PRICING_URL='https://openkino.app/pricing';
export const PLATFORM_DOCS_URL_ZH='https://openkino.app/zh/docs/';
export const PLATFORM_DOCS_URL_EN='https://openkino.app/docs/';
export type PlatformTopupPackId = 'topup-10' | 'topup-50' | 'topup-100' | 'topup-500' | 'topup-2000' | 'topup-5000';
export interface PlatformCreditPack {
  id: PlatformTopupPackId | string;
  name: string;
  displayCredits: number;
  amountMinor: number;
  currency: string;
  credits: number;
  bonusPct?: number;
  bonus?: string;
}
/** Mirrors openkino-platform creditPacks so the desktop Credits Center renders immediately before/without sign-in. */
export const PLATFORM_TOPUP_PACKS: readonly PlatformCreditPack[] = [
  { id: 'topup-10', name: '100 Credits', displayCredits: 100, amountMinor: 1000, currency: 'USD', credits: 1000 },
  { id: 'topup-50', name: '500 Credits', displayCredits: 500, amountMinor: 5000, currency: 'USD', credits: 5000 },
  { id: 'topup-100', name: '1,000 Credits', displayCredits: 1000, amountMinor: 10000, currency: 'USD', credits: 10000 },
  { id: 'topup-500', name: '5,000 Credits', displayCredits: 5000, amountMinor: 50000, currency: 'USD', credits: 50000 },
  { id: 'topup-2000', name: '20,000 Credits', displayCredits: 20000, amountMinor: 200000, currency: 'USD', credits: 200000 },
  { id: 'topup-5000', name: '50,000 Credits', displayCredits: 50000, amountMinor: 500000, currency: 'USD', credits: 500000 },
] as const;
/** OpenKino platform D1 stores integer internal units (100 units = US$1.00 = 10 Display Credits). */
export const PLATFORM_INTERNAL_UNITS_PER_CREDIT = 10;
export function platformDisplayCredits(internalUnits: number): number {
  return Number(internalUnits || 0) / PLATFORM_INTERNAL_UNITS_PER_CREDIT;
}
export function formatPlatformCredits(internalUnits: number, locale?: string): string {
  const val = platformDisplayCredits(internalUnits);
  return Number.isInteger(val)
    ? val.toLocaleString(locale)
    : val.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
}
export function formatPlatformUsd(internalUnits: number): string {
  return `$${(Number(internalUnits || 0) / 100).toFixed(2)}`;
}
export type PlatformResult={quote?:PlatformQuote;authenticated?:boolean;authMode?:'google'|'password';environment?:'test'|'prod';purchaseEnabled?:boolean;pack?:{amountMinor:number;currency:string;credits:number};packs?:PlatformCreditPack[];deviceLogin?:{userCode:string;verificationUrl:string;expiresAt:number;intervalMs:number};email?:string;name?:string;avatarUrl?:string;avatarDataUrl?:string;wallet?:{available:number;reserved:number;debt?:number;subscriptionAvailable?:number;packAvailable?:number};subscription?:PlatformSubscription|null;entries?:{reference:string;kind:string;available_delta:number;reserved_delta:number;created_at:number;debt_delta?:number}[];orders?:{id:string;pack_id?:string|null;amount_minor?:number;currency?:string;status:string;credits:number;checkout_url?:string|null;created_at:number}[];models?:{model:string;name:string;kind:string;credits:number;priceVersion?:string;description?:string;minReferences?:number;maxReferences?:number}[];catalog?:import('../models/hosted-catalog').HostedCatalogModel[];jobs?:PlatformJob[];job?:PlatformJob;checkoutUrl?:string;nodeIds?:string[]};
export const platformAuthSchema=z.discriminatedUnion('action',[
  z.object({action:z.literal('google-start'),openBrowser:z.boolean().optional()}).strict(),
  z.object({action:z.enum(['google-poll','google-cancel'])}).strict(),
  z.object({action:z.enum(['login','signup']),email:z.string().email().max(254),password:z.string().min(12).max(128)}).strict(),
  z.object({action:z.literal('logout')}).strict(),
]);
export type PlatformAuth=z.infer<typeof platformAuthSchema>;
