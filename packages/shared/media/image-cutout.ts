import { z } from "zod";
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/);
const point = z.object({ x: z.number().finite().min(0).max(1000), y: z.number().finite().min(0).max(1000) }).strict();
export const cutoutStrokeSchema = z
  .object({
    id,
    mode: z.enum(["keep", "remove"]),
    size: z.number().finite().min(1).max(250),
    hardness: z.number().finite().min(0).max(1).default(1),
    points: z.array(point).min(1).max(10000),
  })
  .strict();
export const cutoutStrokesSchema = z
  .array(cutoutStrokeSchema)
  .max(200)
  .superRefine((strokes, context) => {
    if (new Set(strokes.map(stroke => stroke.id)).size !== strokes.length)
      context.addIssue({ code: "custom", message: "蒙版笔画ID不能重复" });
    if (strokes.reduce((sum, stroke) => sum + stroke.points.length, 0) > 20000)
      context.addIssue({ code: "custom", message: "蒙版笔画总点数超过限制" });
  });
export const cutoutRefinementSchema = z
  .object({
    edgeShift: z.number().int().min(-8).max(8).optional(),
    feather: z.number().finite().min(0).max(8).optional(),
    decontaminate: z.number().finite().min(0).max(1).optional(),
    preserveTexture: z
      .boolean()
      .optional()
      .describe(
        "true conservatively blends only soft-alpha edge colours and preserves opaque RGB texture; false uses stronger legacy nearest-foreground propagation. New cutouts default true; omitted on saved cutouts inherits, including legacy false/absent. Inspect fine hair and glass; this does not recover missing strands or glass transmission.",
      ),
  })
  .strict();
export const cutoutInstancesSchema = z
  .array(z.number().int().min(1).max(255))
  .min(1)
  .max(100)
  .refine(ids => new Set(ids).size === ids.length, "前景实例不能重复");
export const cutoutStrokeActionsSchema = z
  .array(
    z.discriminatedUnion("action", [
      z.object({ action: z.literal("add"), stroke: cutoutStrokeSchema }).strict(),
      z
        .object({
          action: z.literal("update"),
          id,
          patch: z
            .object({
              mode: cutoutStrokeSchema.shape.mode.optional(),
              size: cutoutStrokeSchema.shape.size.optional(),
              hardness: z.number().finite().min(0).max(1).optional(),
              points: cutoutStrokeSchema.shape.points.optional(),
            })
            .strict(),
        })
        .strict(),
      z.object({ action: z.literal("remove"), id }).strict(),
      z.object({ action: z.literal("reorder"), ids: z.array(id).max(200) }).strict(),
    ]),
  )
  .min(1)
  .max(200);
export const cutoutEditSchema = z
  .object({
    operation: z.literal("cutout"),
    previewId: id.optional(),
    previewVersion: z.number().int().min(1).optional(),
    instances: cutoutInstancesSchema.optional(),
    strokes: cutoutStrokesSchema.optional(),
    strokeActions: cutoutStrokeActionsSchema.optional(),
    refinement: cutoutRefinementSchema.optional(),
  })
  .strict()
  .refine(value => !(value.strokes && value.strokeActions), "不能同时替换笔画列表和按ID修改")
  .refine(
    value =>
      !value.previewId ||
      [value.instances, value.strokes, value.strokeActions, value.refinement].every(v => v === undefined),
    "采用预览时不能同时更改参数",
  )
  .refine(value => value.previewVersion === undefined || Boolean(value.previewId), "预览版本需要预览ID");
export const cutoutRegionSchema = z
  .object({
    left: z.number().int().min(0).max(16383),
    top: z.number().int().min(0).max(16383),
    width: z.number().int().min(1).max(1200),
    height: z.number().int().min(1).max(1200),
  })
  .strict();
export const cutoutDetailSchema = z
  .object({
    nodeId: id,
    expectedVersion: z.string().length(64),
    previewId: id,
    previewVersion: z.number().int().min(1),
    region: cutoutRegionSchema,
    view: z.enum(["result", "original", "mask"]).default("result"),
    background: z.enum(["transparent", "white", "dark"]).default("transparent"),
  })
  .strict();
export const desktopCutoutDetailSchema = cutoutDetailSchema.extend({ projectId: id, assetId: id }).strict();
export interface CutoutDetail {
  previewId: string;
  previewVersion: number;
  region: z.infer<typeof cutoutRegionSchema>;
  view: "result" | "original" | "mask";
  width: number;
  height: number;
  pixelScale: 1;
  dataURL: string;
}
export const cutoutPreviewSchema = z
  .object({
    nodeId: id,
    expectedVersion: z.string().length(64),
    previewId: id.optional(),
    edit: cutoutEditSchema.optional(),
    background: z.enum(["transparent", "white", "dark"]).default("transparent"),
  })
  .strict()
  .refine(value => !value.edit?.previewId, "预览ID须放在previewId字段");
export const desktopCutoutPreviewSchema = z
  .object({ projectId: id, nodeId: id, assetId: id, previewId: id.optional(), edit: cutoutEditSchema.optional() })
  .strict()
  .refine(value => !value.edit?.previewId, "预览ID须放在previewId字段");
export interface CutoutPreview {
  previewId: string;
  projectId: string;
  nodeId: string;
  assetId: string;
  expectedVersion: string;
  previewVersion: number;
  width: number;
  height: number;
  instances: number[];
  selected: number[];
  strokes: CutoutStroke[];
  refinement: z.infer<typeof cutoutRefinementSchema>;
  dataURL: string;
  maskDataURL: string;
}
export interface CutoutCommitResult {
  state: "completed" | "failed" | "uncertain" | "pending" | "not_found";
  nodeIds?: string[];
  message?: string;
}
export function patchCutoutStrokes(input: CutoutStroke[], actions: z.infer<typeof cutoutStrokeActionsSchema>) {
  let strokes = cutoutStrokesSchema.parse(input);
  for (const action of cutoutStrokeActionsSchema.parse(actions)) {
    if (action.action === "reorder") {
      if (
        action.ids.length !== strokes.length ||
        new Set(action.ids).size !== strokes.length ||
        action.ids.some(id => !strokes.some(s => s.id === id))
      )
        throw Error("排序必须包含全部笔画ID且不重复");
      strokes = action.ids.map(id => strokes.find(s => s.id === id)!);
    } else if (action.action === "add") {
      if (strokes.some(s => s.id === action.stroke.id)) throw Error("蒙版笔画ID已存在");
      strokes.push(action.stroke);
    } else {
      const index = strokes.findIndex(s => s.id === action.id);
      if (index < 0) throw Error("蒙版笔画ID不存在");
      if (action.action === "remove") strokes.splice(index, 1);
      else strokes[index] = { ...strokes[index], ...action.patch };
    }
    strokes = cutoutStrokesSchema.parse(strokes);
  }
  return strokes;
}
export const cutoutLayerSchema = z
  .object({
    version: z.literal(1),
    method: z.literal("apple-vision-foreground-v1"),
    baseAssetId: id,
    maskAssetId: id,
    instances: z
      .array(z.number().int().min(1).max(255))
      .min(1)
      .max(255)
      .refine(ids => new Set(ids).size === ids.length, "前景实例不能重复"),
    selected: z
      .array(z.number().int().min(1).max(255))
      .min(1)
      .max(255)
      .refine(ids => new Set(ids).size === ids.length, "前景选择不能重复"),
    strokes: cutoutStrokesSchema,
    refinement: cutoutRefinementSchema,
  })
  .strict()
  .refine(layer => layer.selected.every(id => layer.instances.includes(id)), "前景选择不在实例集合内");
export type CutoutStroke = z.infer<typeof cutoutStrokeSchema>;
export type CutoutEdit = z.infer<typeof cutoutEditSchema>;
export type CutoutLayer = z.infer<typeof cutoutLayerSchema>;
