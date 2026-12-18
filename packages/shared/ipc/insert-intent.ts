import { z } from 'zod';
const coord = z.number().finite().min(-10000000).max(10000000);
const rect = z.object({ x: coord, y: coord, width: coord.positive(), height: coord.positive() }).strict();
export const insertAreaSchema = z
  .object({ safe: rect, block: z.array(rect).max(128), prefer: z.array(rect).max(128) })
  .strict();
export const intentSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('point'), area: insertAreaSchema }).strict(),
  z.object({ kind: z.literal('center'), area: insertAreaSchema }).strict(),
  z.object({ kind: z.literal('nearby') }).strict(),
  z
    .object({ kind: z.literal('beside'), sourceId: z.string().min(1).max(160), area: insertAreaSchema.optional() })
    .strict(),
]);
