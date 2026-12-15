import { z } from "zod";
export const IMAGE_UPSCALE_MODEL = "realesrgan-x4plus-20220424" as const;
export const imageProtectionRegionSchema = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/),
    x: z.number().int().min(0).max(4095),
    y: z.number().int().min(0).max(4095),
    width: z.number().int().min(1).max(4096),
    height: z.number().int().min(1).max(4096),
  })
  .strict();
export type ImageProtectionRegion = z.infer<typeof imageProtectionRegionSchema>;
const protection = {
  protectedRegions: z
    .array(imageProtectionRegionSchema)
    .max(20)
    .refine(regions => new Set(regions.map(r => r.id)).size === regions.length, "保护区域ID不能重复")
    .optional(),
  protectionFeather: z.number().int().min(0).max(64).optional(),
};
export const imageUpscaleProcessingModeSchema = z.enum(["auto", "compatibility", "balanced"]);
export type ImageUpscaleProcessingMode = z.infer<typeof imageUpscaleProcessingModeSchema>;
export const imageUpscaleEditSchema = z
  .object({
    operation: z.literal("upscale_image"),
    scale: z.union([z.literal(2), z.literal(4)]).default(2),
    strength: z.number().finite().min(0).max(1).default(0.5),
    processingMode: imageUpscaleProcessingModeSchema.optional(),
    ...protection,
  })
  .strict();
export const imageEnhancementSchema = z
  .object({
    version: z.literal(1),
    method: z.enum(["real-esrgan", "lanczos"]),
    model: z.literal(IMAGE_UPSCALE_MODEL),
    scale: z.union([z.literal(2), z.literal(4)]),
    strength: z.number().finite().min(0).max(1),
    inputWidth: z.number().int().min(1).max(4096),
    inputHeight: z.number().int().min(1).max(4096),
    sourceSHA256: z.string().regex(/^[a-f0-9]{64}$/),
    processingTileSize: z.union([z.literal(64), z.literal(128)]).optional(),
    ...protection,
  })
  .strict()
  .refine(value => (value.strength === 0) === (value.method === "lanczos"), "增强方式与强度不一致")
  .refine(
    value =>
      !(value.protectedRegions ?? []).some(r => r.x + r.width > value.inputWidth || r.y + r.height > value.inputHeight),
    "保护区域超出原图边界",
  );
export type ImageEnhancement = z.infer<typeof imageEnhancementSchema>;
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/);
export const desktopEnhancePrepareSchema = z.object({ projectId: id, nodeId: id, assetId: id }).strict();
export const desktopEnhanceCommitSchema = desktopEnhancePrepareSchema
  .extend({
    operationId: id,
    expectedVersion: z.string().regex(/^[a-f0-9]{64}$/),
    scale: imageUpscaleEditSchema.shape.scale,
    strength: imageUpscaleEditSchema.shape.strength,
    processingMode: imageUpscaleProcessingModeSchema.optional(),
    ...protection,
  })
  .strict();
/** Old recipes used fixed64. Never reinterpret their omission as today's auto. */
export function imageEnhancementReplayEdit(input: unknown) {
  const r = imageEnhancementSchema.parse(input);
  return {
    operation: "upscale_image" as const,
    scale: r.scale,
    strength: r.strength,
    processingMode: r.processingTileSize === 128 ? ("balanced" as const) : ("compatibility" as const),
    ...(r.protectedRegions?.length
      ? { protectedRegions: r.protectedRegions, protectionFeather: r.protectionFeather ?? 8 }
      : {}),
  };
}
export const desktopEnhanceStatusSchema = z.object({ projectId: id, operationId: id }).strict();
export interface ImageEnhanceInfo {
  projectId: string;
  nodeId: string;
  assetId: string;
  expectedVersion: string;
  width: number;
  height: number;
  available: boolean;
}
export const UPSCALE_INPUT_PIXELS = 4_000_000;
export const UPSCALE_OUTPUT_PIXELS = 16_000_000;
export const UPSCALE_FILE_BYTES = {
  "realesrgan-ncnn-vulkan": 26787080,
  "models/realesrgan-x4plus.bin": 33424520,
  "models/realesrgan-x4plus.param": 116029,
} as const;
export const UPSCALE_FILES = {
  "realesrgan-ncnn-vulkan": "c1c35d92079085de96b9d547fd7e4464bc8a2e9ccf28d7b8c712d72ade91b7cc",
  "models/realesrgan-x4plus.bin": "713ee713b0353afaa27976f0563a64a5043bd70b9bd8936c2e26e25ebcdbcddf",
  "models/realesrgan-x4plus.param": "35330ececcea33b6c397a72548e788d5d53becee4734c50b7fada36e89f10a86",
} as const;
