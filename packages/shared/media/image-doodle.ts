import { z } from "zod";

export interface DoodleMark {
  id?: string;
  tool: "brush" | "rectangle" | "ellipse" | "text" | "arrow";
  color: string;
  width: number;
  points: { x: number; y: number }[];
  text?: string;
  dashed?: boolean;
  /** Local SVG units -> current SVG units; points stay in their original space. */
  frame?: DoodleFrame;
}
export type DoodleMatrix = [number, number, number, number, number, number];
export interface DoodleFrame {
  aspect: number;
  targetAspect: number;
  matrix: DoodleMatrix;
}
const coefficient = z.number().finite().min(-1_000_000).max(1_000_000);
export const doodleFrameSchema = z
  .object({
    aspect: z.number().finite().min(0.00001).max(100000),
    targetAspect: z.number().finite().min(0.00001).max(100000),
    // Equivalent six-coefficient validation, exported as homogeneous JSON Schema
    // items rather than legacy tuple items[] which some Agent clients reject.
    matrix: z.array(coefficient).length(6) as unknown as z.ZodType<DoodleMatrix>,
  })
  .strict()
  .refine(frame => {
    const [a, b, c, d] = frame.matrix;
    return Math.abs(a * d - b * c) >= 1e-12;
  }, "标注变换矩阵不可逆");

const pointSchema = z
  .object({ x: z.number().finite().min(-100_000).max(100_000), y: z.number().finite().min(-100_000).max(100_000) })
  .strict();
const markId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,95}$/);
const pen = {
  id: markId.optional(),
  dashed: z.boolean().optional(),
  frame: doodleFrameSchema.optional(),
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
  width: z.number().finite().min(1).max(100),
};
const doodleMarkSchema = z.discriminatedUnion("tool", [
  z.object({ ...pen, tool: z.literal("brush"), points: z.array(pointSchema).min(1).max(10000) }).strict(),
  z.object({ ...pen, tool: z.literal("rectangle"), points: z.array(pointSchema).length(2) }).strict(),
  z.object({ ...pen, tool: z.literal("ellipse"), points: z.array(pointSchema).length(2) }).strict(),
  z.object({ ...pen, tool: z.literal("arrow"), points: z.array(pointSchema).length(2) }).strict(),
  z
    .object({
      ...pen,
      tool: z.literal("text"),
      points: z.array(pointSchema).length(1),
      text: z.string().trim().min(1).max(200),
    })
    .strict(),
]);
export const doodleMarksSchema = z
  .array(doodleMarkSchema)
  .max(500)
  .refine(marks => marks.reduce((count, mark) => count + mark.points.length, 0) <= 50000, "涂鸦总点数不能超过 50000")
  .refine(marks => {
    const ids = marks.flatMap(m => (m.id ? [m.id] : []));
    return new Set(ids).size === ids.length;
  }, "标注 ID 不能重复")
  .refine(
    marks =>
      marks.every(mark => mark.frame || mark.points.every(p => p.x >= 0 && p.x <= 1000 && p.y >= 0 && p.y <= 1000)),
    "无变换空间的标注坐标必须在0–1000内",
  );

export const doodleOutputSchema = z
  .object({
    format: z.enum(["png", "jpeg", "webp"]),
    quality: z.number().int().min(1).max(100).optional(),
    background: z
      .string()
      .regex(/^#[0-9a-f]{6}$/i)
      .optional(),
  })
  .strict();
export const doodleLayerSchema = z
  .discriminatedUnion("version", [
    z.object({ version: z.literal(1), baseAssetId: z.string().min(1).max(160), marks: doodleMarksSchema }).strict(),
    z
      .object({
        version: z.literal(2),
        baseAssetId: z.string().min(1).max(160),
        width: z.number().int().min(1).max(100000),
        height: z.number().int().min(1).max(100000),
        output: doodleOutputSchema,
        marks: doodleMarksSchema,
      })
      .strict(),
  ])
  .superRefine((layer, ctx) => {
    const ids = layer.marks.map(mark => mark.id);
    if (ids.some(id => !id) || new Set(ids).size !== ids.length)
      ctx.addIssue({ code: "custom", message: "标注 ID 缺失或重复" });
    if (layer.version === 1 && layer.marks.some(mark => mark.frame))
      ctx.addIssue({ code: "custom", message: "旧版标注图层不能包含变换空间" });
    if (
      layer.version === 2 &&
      (layer.width * layer.height > 100_000_000 ||
        layer.marks.some(mark => mark.frame && Math.abs(mark.frame.targetAspect - layer.height / layer.width) > 1e-8))
    )
      ctx.addIssue({ code: "custom", message: "标注图层空间与画幅不符" });
  });
export type DoodleLayer = z.infer<typeof doodleLayerSchema>;
export const doodleAlignmentSchema = z.enum(["left", "center", "right", "top", "middle", "bottom"]);
export const doodleSelectionSchema = z
  .array(markId)
  .min(2)
  .max(100)
  .refine(ids => new Set(ids).size === ids.length, "所选标注 ID 不能重复");
export const doodleFrameSelectionSchema = z
  .array(markId)
  .min(1)
  .max(100)
  .refine(ids => new Set(ids).size === ids.length, "所选标注 ID 不能重复");
export type DoodleAlignment = z.infer<typeof doodleAlignmentSchema>;
export type DoodleInkBounds = Record<string, { x: number; y: number; width: number; height: number }>;
export const doodleAlignInputSchema = z.union([
  z
    .object({
      projectId: z.string().min(1).max(160),
      assetId: z.string().min(1).max(160),
      marks: doodleMarksSchema,
      ids: doodleSelectionSchema,
      alignment: doodleAlignmentSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("move_into_frame"),
      projectId: z.string().min(1).max(160),
      assetId: z.string().min(1).max(160),
      marks: doodleMarksSchema,
      ids: doodleFrameSelectionSchema,
    })
    .strict(),
]);
// Renderer state uses the broad editable mark interface (including unfinished
// text); the main process remains responsible for strict runtime validation.
export type DoodleAlignInput = { projectId: string; assetId: string; marks: DoodleMark[]; ids: string[] } & (
  { alignment: DoodleAlignment; action?: never } | { action: "move_into_frame"; alignment?: never }
);
export const doodleActionsSchema = z
  .array(
    z.discriminatedUnion("action", [
      z.object({ action: z.literal("add"), mark: doodleMarkSchema }).strict(),
      z.object({ action: z.literal("remove"), id: markId }).strict(),
      z
        .object({
          action: z.literal("reorder"),
          ids: z
            .array(markId)
            .max(500)
            .describe(
              "ALL current mark IDs exactly once, back-to-front painting order; last covers earlier marks. Read every page first. No geometry/style changes.",
            ),
        })
        .strict(),
      z
        .object({ action: z.literal("align"), ids: doodleSelectionSchema, alignment: doodleAlignmentSchema })
        .strict()
        .describe(
          "Align 2–100 chosen marks by native rendered ink bounds within their collective extent. Keeps styles/order and rounds translation to source pixels. No caller-provided bounds.",
        ),
      z
        .object({ action: z.literal("move_into_frame"), ids: doodleFrameSelectionSchema })
        .strict()
        .describe(
          "Move 1–100 stable mark IDs into the current image using native rendered ink, including off-canvas/rotated text. Minimal shared translation for a selection that fits; center oversized selections without scaling. Keeps local points, styles, order and IDs. No caller bounds; bounded rendering may reject oversized measurements.",
        ),
      z
        .object({
          action: z.literal("update"),
          id: markId,
          patch: z
            .object({
              color: pen.color.optional(),
              width: pen.width.optional(),
              dashed: z.boolean().optional(),
              text: z.string().min(1).max(200).optional(),
              points: z.array(pointSchema).min(1).max(10000).optional(),
            })
            .strict(),
        })
        .strict(),
      z
        .object({
          action: z.literal("transform"),
          id: markId,
          dx: z.number().finite().min(-1000).max(1000).default(0),
          dy: z.number().finite().min(-1000).max(1000).default(0),
          scaleX: z.number().finite().gt(0).max(100).default(1),
          scaleY: z.number().finite().gt(0).max(100).default(1),
        })
        .strict(),
    ]),
  )
  .min(1)
  .max(500);

export const identityDoodleMatrix = (): DoodleMatrix => [1, 0, 0, 1, 0, 0];
export function multiplyDoodleMatrix(left: DoodleMatrix, right: DoodleMatrix): DoodleMatrix {
  const [a, b, c, d, e, f] = left,
    [g, h, i, j, k, l] = right;
  return [a * g + c * h, b * g + d * h, a * i + c * j, b * i + d * j, a * k + c * l + e, b * k + d * l + f].map(
    value => (value === 0 ? 0 : value),
  ) as DoodleMatrix;
}
export function doodleDisplayPoint(
  mark: DoodleMark,
  point: { x: number; y: number },
  aspect = mark.frame?.targetAspect ?? 1,
) {
  if (!mark.frame) return point;
  const [a, b, c, d, e, f] = mark.frame.matrix,
    y = point.y * mark.frame.aspect;
  return { x: a * point.x + c * y + e, y: (b * point.x + d * y + f) / aspect };
}
export function doodleLocalPoint(
  mark: DoodleMark,
  point: { x: number; y: number },
  aspect = mark.frame?.targetAspect ?? 1,
) {
  if (!mark.frame) return point;
  const [a, b, c, d, e, f] = mark.frame.matrix,
    det = a * d - b * c,
    x = point.x - e,
    y = point.y * aspect - f;
  return { x: (d * x - c * y) / det, y: (a * y - b * x) / det / mark.frame.aspect };
}
export function mapDoodleFrame(
  mark: DoodleMark,
  matrix: DoodleMatrix,
  oldAspect: number,
  newAspect: number,
): DoodleMark {
  return {
    ...mark,
    frame: doodleFrameSchema.parse({
      aspect: mark.frame?.aspect ?? oldAspect,
      targetAspect: newAspect,
      matrix: multiplyDoodleMatrix(matrix, mark.frame?.matrix ?? identityDoodleMatrix()),
    }),
  };
}
export function doodleBounds(mark: DoodleMark) {
  const points = mark.points.map(p => doodleDisplayPoint(mark, p));
  const xs = points.map(p => p.x),
    ys = points.map(p => p.y);
  return {
    x: Math.min(...xs),
    y: Math.min(...ys),
    width: Math.max(...xs) - Math.min(...xs),
    height: Math.max(...ys) - Math.min(...ys),
  };
}
export function transformDoodle(mark: DoodleMark, dx = 0, dy = 0, scaleX = 1, scaleY = 1): DoodleMark {
  const b = doodleBounds(mark);
  if (mark.frame) {
    const aspect = mark.frame.targetAspect;
    return mapDoodleFrame(
      mark,
      [scaleX, 0, 0, scaleY, b.x * (1 - scaleX) + dx, (b.y * (1 - scaleY) + dy) * aspect],
      aspect,
      aspect,
    );
  }
  return {
    ...mark,
    points: mark.points.map(p => ({ x: b.x + (p.x - b.x) * scaleX + dx, y: b.y + (p.y - b.y) * scaleY + dy })),
  };
}
export function patchDoodleMarks(
  saved: readonly DoodleMark[],
  actions: z.infer<typeof doodleActionsSchema>,
  options?: { validateOnly?: boolean },
): DoodleMark[] {
  let marks = structuredClone(saved) as DoodleMark[];
  let deferredAlignment = false;
  for (const action of actions) {
    if (action.action === "move_into_frame") {
      validateDoodleFrameSelection(marks, action.ids);
      if (!options?.validateOnly) throw new Error("移入画幅需要原生图片边缘测量");
      deferredAlignment = true;
      continue;
    }
    if (action.action === "align") {
      validateDoodleSelection(marks, action.ids);
      if (!options?.validateOnly) throw new Error("对齐需要原生图片边缘测量");
      deferredAlignment = true;
      continue;
    }
    if (action.action === "reorder") {
      const byId = new Map(marks.map(mark => [mark.id, mark]));
      if (
        action.ids.length !== marks.length ||
        new Set(action.ids).size !== action.ids.length ||
        action.ids.some(id => !byId.has(id))
      )
        throw new Error("图层排序必须包含全部标注 ID 各一次，请重新读取");
      marks = action.ids.map(id => byId.get(id)!);
      continue;
    }
    if (action.action === "add") {
      if (!action.mark.id || marks.some(m => m.id === action.mark.id)) throw new Error("新增标注需要唯一 ID");
      marks.push(action.mark);
      continue;
    }
    const index = marks.findIndex(m => m.id === action.id);
    if (index < 0) throw new Error("标注 ID 不存在，请重新读取");
    if (action.action === "remove") marks.splice(index, 1);
    else if (action.action === "update") marks[index] = { ...marks[index], ...action.patch };
    else if (!deferredAlignment)
      marks[index] = transformDoodle(marks[index], action.dx, action.dy, action.scaleX, action.scaleY);
  }
  return doodleMarksSchema.parse(marks);
}

export function validateDoodleSelection(marks: readonly DoodleMark[], ids: readonly string[]) {
  doodleSelectionSchema.parse(ids);
  if (ids.some(id => !marks.some(mark => mark.id === id))) throw new Error("标注 ID 不存在，请重新读取");
}
export function validateDoodleFrameSelection(marks: readonly DoodleMark[], ids: readonly string[]) {
  doodleFrameSelectionSchema.parse(ids);
  if (ids.some(id => !marks.some(mark => mark.id === id))) throw new Error("标注 ID 不存在，请重新读取");
}

/** Actual ink bounds are normalized per current image axis. Both native UI
 * drafts and saved Agent edits use this placement; geometry is never rewritten.
 */
export function moveDoodlesIntoFrame(
  marks: readonly DoodleMark[],
  ids: readonly string[],
  bounds: DoodleInkBounds,
  pixels: { width: number; height: number },
) {
  validateDoodleFrameSelection(marks, ids);
  const selected = ids.map(id => bounds[id]);
  if (
    selected.some(b => !b || ![b.x, b.y, b.width, b.height].every(Number.isFinite) || b.width <= 0 || b.height <= 0) ||
    ![pixels.width, pixels.height].every(n => Number.isInteger(n) && n > 0)
  )
    throw new Error("无法测量标注边缘");
  const left = Math.min(...selected.map(b => b.x)),
    right = Math.max(...selected.map(b => b.x + b.width));
  const top = Math.min(...selected.map(b => b.y)),
    bottom = Math.max(...selected.map(b => b.y + b.height));
  const shift = (start: number, end: number, dimension: number) =>
    end - start > 1000
      ? (Math.round(((500 - (start + end) / 2) * dimension) / 1000) * 1000) / dimension
      : start < 0
        ? (Math.ceil((-start * dimension) / 1000) * 1000) / dimension
        : end > 1000
          ? (Math.floor(((1000 - end) * dimension) / 1000) * 1000) / dimension
          : 0;
  const dx = shift(left, right, pixels.width),
    dy = shift(top, bottom, pixels.height),
    aspect = pixels.height / pixels.width;
  if (!dx && !dy) return structuredClone(marks) as DoodleMark[];
  return doodleMarksSchema.parse(
    marks.map(mark =>
      mark.id && ids.includes(mark.id) ? mapDoodleFrame(mark, [1, 0, 0, 1, dx, dy * aspect], aspect, aspect) : mark,
    ),
  );
}

/** Ink bounds are measured by the native renderer, in normalized image coordinates. */
export function alignDoodleMarks(
  marks: readonly DoodleMark[],
  ids: readonly string[],
  alignment: DoodleAlignment,
  bounds: DoodleInkBounds,
  pixels: { width: number; height: number },
) {
  validateDoodleSelection(marks, ids);
  doodleAlignmentSchema.parse(alignment);
  const selected = ids.map(id => bounds[id]);
  if (selected.some(b => !b || ![b.x, b.y, b.width, b.height].every(Number.isFinite) || b.width <= 0 || b.height <= 0))
    throw new Error("无法测量标注边缘");
  const horizontal = ["left", "center", "right"].includes(alignment);
  const start = Math.min(...selected.map(b => (horizontal ? b.x : b.y)));
  const end = Math.max(...selected.map(b => (horizontal ? b.x + b.width : b.y + b.height)));
  const target =
    alignment === "left" || alignment === "top"
      ? start
      : alignment === "right" || alignment === "bottom"
        ? end
        : (start + end) / 2;
  const next = marks.map(mark => {
    if (!mark.id || !ids.includes(mark.id)) return mark;
    const b = bounds[mark.id];
    const origin =
      alignment === "left"
        ? b.x
        : alignment === "right"
          ? b.x + b.width
          : alignment === "top"
            ? b.y
            : alignment === "bottom"
              ? b.y + b.height
              : horizontal
                ? b.x + b.width / 2
                : b.y + b.height / 2;
    const dimension = horizontal ? pixels.width : pixels.height;
    const delta = (Math.round(((target - origin) * dimension) / 1000) * 1000) / dimension;
    return transformDoodle(mark, horizontal ? delta : 0, horizontal ? 0 : delta);
  });
  return doodleMarksSchema.parse(next);
}

export function reorderDoodleSelection(
  marks: readonly DoodleMark[],
  ids: readonly string[],
  destination: "front" | "back" | "forward" | "backward",
) {
  const chosen = new Set(ids),
    all = marks.map(m => m.id!);
  if (!ids.length || chosen.size !== ids.length || ids.some(id => !all.includes(id)))
    throw new Error("所选标注 ID 无效");
  let order = [...all];
  if (destination === "front") order = [...all.filter(id => !chosen.has(id)), ...all.filter(id => chosen.has(id))];
  else if (destination === "back") order = [...all.filter(id => chosen.has(id)), ...all.filter(id => !chosen.has(id))];
  else if (destination === "forward") {
    for (let i = order.length - 2; i >= 0; i--)
      if (chosen.has(order[i]) && !chosen.has(order[i + 1])) [order[i], order[i + 1]] = [order[i + 1], order[i]];
  } else {
    for (let i = 1; i < order.length; i++)
      if (chosen.has(order[i]) && !chosen.has(order[i - 1])) [order[i], order[i - 1]] = [order[i - 1], order[i]];
  }
  return patchDoodleMarks(marks, [{ action: "reorder", ids: order }]);
}

/** Only numeric geometry and escaped text cross into the native SVG renderer. */
export function doodleElements(marks: DoodleMark[], aspect = 1): string {
  if (!Number.isFinite(aspect) || aspect <= 0 || aspect > 100000) throw new Error("图片比例无效");
  if (!Array.isArray(marks) || marks.length > 500) throw new Error("涂鸦数量应为 0–500");
  let total = 0;
  const escape = (s: string) =>
    s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);
  return marks
    .map(mark => {
      const frame = mark.frame ? doodleFrameSchema.parse(mark.frame) : undefined;
      const localAspect = frame?.aspect ?? aspect;
      const render = () => {
        if (
          !mark ||
          !/^#[0-9a-f]{6}$/i.test(mark.color) ||
          !Number.isFinite(mark.width) ||
          mark.width < 1 ||
          mark.width > 100 ||
          !Array.isArray(mark.points) ||
          !mark.points.length ||
          mark.points.length > 10000 ||
          (total += mark.points.length) > 50000 ||
          mark.points.some(
            p =>
              !p ||
              !Number.isFinite(p.x) ||
              !Number.isFinite(p.y) ||
              (frame
                ? Math.abs(p.x) > 100_000 || Math.abs(p.y) > 100_000
                : p.x < 0 || p.x > 1000 || p.y < 0 || p.y > 1000),
          )
        )
          throw new Error("涂鸦参数无效");
        if (
          ((mark.tool === "rectangle" || mark.tool === "ellipse" || mark.tool === "arrow") &&
            mark.points.length !== 2) ||
          (mark.tool === "text" && mark.points.length !== 1)
        )
          throw new Error("涂鸦控制点数量无效");
        const a = { ...mark.points[0], y: mark.points[0].y * localAspect },
          last = mark.points.at(-1)!;
        const b = { ...last, y: last.y * localAspect };
        const style = `fill="none" stroke="${mark.color}" stroke-width="${mark.width}" stroke-linecap="round" stroke-linejoin="round"${mark.dashed ? ` stroke-dasharray="${mark.width * 3} ${mark.width * 2}"` : ""}`;
        switch (mark.tool) {
          case "arrow": {
            const angle = Math.atan2(b.y - a.y, b.x - a.x),
              length = Math.min(Math.hypot(b.x - a.x, b.y - a.y) * 0.4, Math.max(12, mark.width * 4));
            const left = { x: b.x - length * Math.cos(angle - 0.5), y: b.y - length * Math.sin(angle - 0.5) },
              right = { x: b.x - length * Math.cos(angle + 0.5), y: b.y - length * Math.sin(angle + 0.5) };
            return `<path d="M${a.x},${a.y} L${b.x},${b.y}" ${style}/><path d="M${left.x},${left.y} L${b.x},${b.y} L${right.x},${right.y}" fill="none" stroke="${mark.color}" stroke-width="${mark.width}" stroke-linecap="round" stroke-linejoin="round"/>`;
          }
          case "brush":
            return mark.points.length === 1
              ? `<circle cx="${a.x}" cy="${a.y}" r="${mark.width / 2}" fill="${mark.color}"/>`
              : `<polyline points="${mark.points.map(p => `${p.x},${p.y * localAspect}`).join(" ")}" ${style}/>`;
          case "rectangle":
            return `<rect x="${Math.min(a.x, b.x)}" y="${Math.min(a.y, b.y)}" width="${Math.abs(a.x - b.x)}" height="${Math.abs(a.y - b.y)}" ${style}/>`;
          case "ellipse":
            return `<ellipse cx="${(a.x + b.x) / 2}" cy="${(a.y + b.y) / 2}" rx="${Math.abs(a.x - b.x) / 2}" ry="${Math.abs(a.y - b.y) / 2}" ${style}/>`;
          case "text": {
            if (typeof mark.text !== "string" || !mark.text.trim() || mark.text.length > 200)
              throw new Error("标注文字应为 1–200 字");
            return `<text x="${a.x}" y="${a.y}" dominant-baseline="hanging" fill="${mark.color}" font-family="sans-serif" font-size="${mark.width * 5}">${escape(mark.text)}</text>`;
          }
          default:
            throw new Error("不支持的涂鸦工具");
        }
      };
      const elements = render();
      return frame ? `<g transform="matrix(${frame.matrix.join(" ")})">${elements}</g>` : elements;
    })
    .join("");
}
