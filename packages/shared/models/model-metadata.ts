import { z } from "zod";

const text = z.string().trim().min(1).max(300);
/** Where a downloaded or supplied model came from; shown on the node, read by the Agent. */
export const modelAttributionSchema = z
  .object({
    source: text.optional(),
    url: z.string().url().max(2000).optional(),
    author: text.optional(),
    license: text.optional(),
  })
  .strict();
export const modelMetadataSchema = z
  .object({
    triangles: z.number().int().min(0).max(1e9),
    animations: z.array(z.string().max(200)).max(200),
    bounds: z.tuple([z.number().finite().min(0), z.number().finite().min(0), z.number().finite().min(0)]),
    attribution: modelAttributionSchema.optional(),
    texturesResized: z.boolean().optional(),
    resizedTextureCount: z.number().int().min(0).optional(),
  })
  .strict();
