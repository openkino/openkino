import { z } from "zod";

/** Legacy callers use stored pixels; new UI operations use oriented display pixels. */
export const imageCoordinateSpaceSchema = z.enum(["stored", "display"]);
export const imageRotationSchema = z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]);
export const imageFormatSchema = z.enum(["png", "jpeg", "webp"]);
export const imageResizeFitSchema = z.enum(["fill", "inside"]);
export const imageTransformSchema = z
  .object({
    rotation: imageRotationSchema.default(0),
    flipHorizontal: z.boolean().default(false),
    flipVertical: z.boolean().default(false),
  })
  .strict()
  .refine(value => value.rotation !== 0 || value.flipHorizontal || value.flipVertical, "请先旋转或翻转图片");

export function displayedImageSize(width: number, height: number, orientation = 1) {
  return orientation >= 5 && orientation <= 8 ? { width: height, height: width } : { width, height };
}

export const unavailableImageOperations = ["relight", "angle"] as const;
