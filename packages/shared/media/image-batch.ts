import { z } from "zod";
import {
  imageCoordinateSpaceSchema,
  imageTransformSchema,
  imageFormatSchema,
  imageResizeFitSchema,
} from "./image-editing";
import { imageUpscaleEditSchema } from "./image-upscale";
const pixels = z.number().int().min(1).max(16384);
export const imageCropEditSchema = z
  .object({
    operation: z.literal("crop"),
    coordinateSpace: imageCoordinateSpaceSchema.optional(),
    x: z.number().int().min(0),
    y: z.number().int().min(0),
    width: pixels,
    height: pixels,
  })
  .strict();
export const imageResizeEditSchema = z
  .object({
    operation: z.literal("resize"),
    coordinateSpace: imageCoordinateSpaceSchema.optional(),
    width: pixels,
    height: pixels,
    fit: imageResizeFitSchema
      .optional()
      .describe(
        "inside preserves aspect ratio within width/height bounds; omitted/fill retains legacy exact dimensions.",
      ),
  })
  .strict();
export const imageTransformEditSchema = z
  .object({ operation: z.literal("transform"), ...imageTransformSchema.shape })
  .strict()
  .refine(v => v.rotation !== 0 || v.flipHorizontal || v.flipVertical, "请先旋转或翻转图片");
export const imageConvertEditSchema = z
  .object({
    operation: z.literal("convert"),
    format: imageFormatSchema,
    quality: z.number().int().min(1).max(100).optional(),
    background: z
      .string()
      .regex(/^#[0-9a-fA-F]{6}$/)
      .optional(),
  })
  .strict();
export const imageBatchEditSchema = z.discriminatedUnion("operation", [
  imageCropEditSchema,
  imageResizeEditSchema,
  imageTransformEditSchema,
  imageConvertEditSchema,
  imageUpscaleEditSchema,
]);
export type ImageBatchEdit = z.infer<typeof imageBatchEditSchema>;
