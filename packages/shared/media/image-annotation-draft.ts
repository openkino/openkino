import { z } from "zod";
import { doodleMarksSchema, doodleFrameSchema } from "./image-doodle";
import type { DoodleMark } from "./image-doodle";
export const annotationMarksSignature = (marks: readonly DoodleMark[]) =>
  JSON.stringify(
    marks.map(mark => ({
      id: mark.id,
      tool: mark.tool,
      color: mark.color,
      width: mark.width,
      points: mark.points.map(point => ({ x: point.x, y: point.y })),
      text: mark.text,
      dashed: mark.dashed,
      frame: mark.frame
        ? { aspect: mark.frame.aspect, targetAspect: mark.frame.targetAspect, matrix: [...mark.frame.matrix] }
        : undefined,
    })),
  );
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/);
// An incomplete text field is still valuable work. Keep it verbatim, while
// validating the rest against exactly the saved annotation geometry contract.
export const annotationDraftMarksSchema = z
  .array(
    z
      .object({
        id: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/),
        tool: z.enum(["brush", "rectangle", "ellipse", "text", "arrow"]),
        color: z.string().regex(/^#[0-9a-f]{6}$/i),
        width: z.number().finite().min(1).max(100),
        points: z
          .array(
            z
              .object({
                x: z.number().finite().min(-100_000).max(100_000),
                y: z.number().finite().min(-100_000).max(100_000),
              })
              .strict(),
          )
          .min(1)
          .max(10000),
        text: z.string().max(200).optional(),
        dashed: z.boolean().optional(),
        frame: doodleFrameSchema.optional(),
      })
      .strict(),
  )
  .max(500)
  .superRefine((marks, ctx) => {
    const validation = marks.map(mark =>
      mark.tool === "text" && typeof mark.text === "string" && !mark.text.trim() ? { ...mark, text: "draft" } : mark,
    );
    if (!doodleMarksSchema.safeParse(validation).success)
      ctx.addIssue({ code: "custom", message: "标注草稿几何、文字或ID无效" });
  });
export const annotationDraftToolSchema = z
  .object({
    nodeId: id,
    action: z.enum(["read", "save", "discard"]),
    sourceAssetId: id.optional(),
    marks: annotationDraftMarksSchema.optional(),
    expectedDraftVersion: z.number().int().min(0).optional(),
    operationId: id.optional(),
    offset: z.number().int().min(0).max(500).optional(),
    limit: z.number().int().min(1).max(50).optional(),
    includePoints: z.boolean().optional(),
    pointOffset: z.number().int().min(0).max(10000).optional(),
    pointLimit: z.number().int().min(1).max(200).optional(),
  })
  .strict()
  .superRefine((args, ctx) => {
    const bad = (message: string) => ctx.addIssue({ code: "custom", message });
    if (args.action === "read") {
      if ([args.sourceAssetId, args.marks, args.expectedDraftVersion, args.operationId].some(v => v !== undefined))
        bad("读取草稿不接受写入参数");
    } else {
      if ([args.offset, args.limit, args.includePoints, args.pointOffset, args.pointLimit].some(v => v !== undefined))
        bad("写入草稿不接受分页参数");
      if (args.expectedDraftVersion === undefined || args.operationId === undefined)
        bad("写入草稿需要当前草稿版本和operationId");
      if (args.action === "save" && (!args.sourceAssetId || args.marks === undefined))
        bad("保存草稿需要源图片与完整标注");
      if (args.action === "discard" && (args.sourceAssetId !== undefined || args.marks !== undefined))
        bad("放弃草稿不接受源图片或标注参数");
    }
  });
export const annotationDraftRequestSchema = annotationDraftToolSchema.safeExtend({ projectId: id });
export type AnnotationDraftRequest = z.infer<typeof annotationDraftRequestSchema>;
export interface AnnotationDraftResult {
  state: "empty" | "saved" | "source_changed";
  projectId: string;
  nodeId: string;
  version: number;
  sourceAssetId?: string;
  marks?: z.infer<typeof annotationDraftMarksSchema>;
  updatedAt?: string;
  operationId?: string;
  replayed?: boolean;
  durabilityWarning?: string;
  totalCount?: number;
  offset?: number;
  nextOffset?: number | null;
}
export const annotationDraftRecordSchema = z
  .object({
    schemaVersion: z.literal(1),
    projectId: id,
    nodeId: id,
    version: z.number().int().min(1),
    sourceAssetId: id.optional(),
    marks: annotationDraftMarksSchema.optional(),
    updatedAt: z.string().datetime(),
    operationId: id,
    signature: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict()
  .refine(record => (record.sourceAssetId === undefined) === (record.marks === undefined), "草稿记录不完整");
