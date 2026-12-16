import { z } from 'zod';

/** UI and every Agent transport use this same bounded font request. */
export const fontCommandSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('list'),
      query: z.string().max(200).optional(),
      offset: z.number().int().nonnegative().optional(),
      limit: z.number().int().min(1).max(100).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('search'),
      query: z.string().min(1).max(200),
      limit: z.number().int().min(1).max(100).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal('ensure'),
      family: z.string().min(1).max(200),
      weight: z.number().int().min(100).max(900).optional(),
      style: z.enum(['normal', 'italic']).optional(),
    })
    .strict(),
]);
export type FontCommand = z.infer<typeof fontCommandSchema>;
