import { z } from 'zod';

/** Hosted (openkino/*) models come only from the platform's /api/account/models.
 * The desktop keeps no per-model table: the main process caches the last
 * catalog in <platform root>/hosted-catalog.json and both processes read this store. */
const field = z.object({
  key: z.string(), label: z.string(), type: z.enum(['select', 'boolean', 'number', 'text', 'textarea']),
  options: z.array(z.string()).optional(), min: z.number().optional(), max: z.number().optional(), maxLength: z.number().optional(),
});
const capability = z.object({
  ratios: z.array(z.string()), resolutions: z.array(z.string()), durations: z.array(z.number()), modes: z.array(z.string()),
  minReferences: z.number().int(), maxReferences: z.number().int(), fields: z.array(field),
  draftCompletion: z.object({ model: z.string(), sourceParameter: z.string(), resolution: z.string(), validDays: z.number(), requiresQuote: z.literal(true) }).optional(),
  referenceVideoSeconds: z.object({ min: z.number(), max: z.number() }).optional(),
});
export const hostedCatalogModelSchema = z.object({
  model: z.string().min(1), name: z.string(), kind: z.enum(['image', 'video', 'audio']), description: z.string().optional(),
  vendor: z.object({ key: z.string(), name: z.string() }), group: z.string(),
  counts: z.array(z.number().int().positive()).min(1),
  references: z.enum(['none', 'images', 'multimodal']),
  controls: z.array(z.enum(['ratio', 'resolution', 'duration', 'count', 'mode', 'draft'])),
  operations: z.array(z.enum(['music', 'isolation', 'transcribe'])),
  defaultFor: z.enum(['image', 'video', 'audio']).optional(),
  capabilities: capability,
});
export type HostedCatalogModel = z.infer<typeof hostedCatalogModelSchema>;
export type HostedCapability = HostedCatalogModel['capabilities'];
export type HostedField = HostedCapability['fields'][number];

let models: HostedCatalogModel[] = [];
const listeners = new Set<() => void>();

/** The only write path: a parsed /models payload (or the cached copy of one). */
export function setHostedCatalog(entries: unknown): HostedCatalogModel[] {
  models = z.array(hostedCatalogModelSchema).parse(entries);
  for (const listener of listeners) listener();
  return models;
}
export const hostedCatalog = (): readonly HostedCatalogModel[] => models;
export function subscribeHostedCatalog(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; }

export const HOSTED_MODEL_PREFIX = 'openkino-cloud/';

/** Hosted identities never fall back to a local provider key. */
export function isHostedModel(id: string | undefined): boolean {
  return Boolean(id?.startsWith(HOSTED_MODEL_PREFIX));
}
export function hostedModel(id: string): string | undefined {
  return id.startsWith(HOSTED_MODEL_PREFIX) ? id.slice(HOSTED_MODEL_PREFIX.length) : undefined;
}
/** The catalog entry for a openkino/<id> or bare platform id; undefined when this account is not offered it. */
export function hostedEntry(id: string): HostedCatalogModel | undefined {
  const model = hostedModel(id) ?? id;
  return models.find(entry => entry.model === model);
}
export function requireHostedEntry(id: string): HostedCatalogModel {
  const entry = hostedEntry(id);
  if (!entry) throw Error(`平台目录里没有 ${id}，请登录后刷新模型列表。`);
  return entry;
}
