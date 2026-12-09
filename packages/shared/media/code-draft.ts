import { z } from "zod";
import { editorialCodeDraft } from "./code-draft-art";
import { browserDraftSchema } from "./browser-draft";
import { CODE_DRAFT_MAX_SECONDS, CODE_DRAFT_MAX_PIXELS } from "./code-draft-limits";

const id = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/)
  .refine(
    (value) => !["constructor", "prototype", "__proto__"].includes(value),
  );
const number = z.number().finite();
const coordinate = number.min(-16384).max(16384);
const color = z
  .string()
  .regex(/^(?:#[0-9a-fA-F]{3,4}|#[0-9a-fA-F]{6}|#[0-9a-fA-F]{8}|none)$/);
const path = z
  .string()
  .min(1)
  .max(20000)
  .regex(/^[MmLlHhVvCcSsQqTtAaZz0-9eE+.,\s-]+$/);
export const codeDraftFrameSchema = z
  .object({
    time: number.min(0).max(CODE_DRAFT_MAX_SECONDS),
    x: coordinate.optional(),
    y: coordinate.optional(),
    width: number.min(0).max(16384).optional(),
    height: number.min(0).max(16384).optional(),
    opacity: number.min(0).max(1).optional(),
    rotation: number.min(-3600).max(3600).optional(),
    scale: number.min(0).max(20).optional(),
    reveal: number.min(0).max(1).optional(),
    easing: z.enum(["linear", "ease-in", "ease-out", "ease-in-out"]).optional(),
  })
  .strict();
export const codeDraftElementSchema = z
  .object({
    id,
    kind: z.enum(["rect", "ellipse", "path", "text", "image"]),
    x: coordinate,
    y: coordinate,
    width: number.min(0.01).max(16384),
    height: number.min(0.01).max(16384),
    fill: color.optional(),
    stroke: color.optional(),
    strokeWidth: number.min(0).max(1000).optional(),
    radius: number.min(0).max(16384).optional(),
    opacity: number.min(0).max(1).optional(),
    rotation: number.min(-3600).max(3600).optional(),
    scale: number.min(0).max(20).optional(),
    reveal: number.min(0).max(1).optional(),
    text: z
      .string()
      .max(5000)
      .refine((value) => !value.includes("\0"))
      .optional(),
    fontSize: number.min(1).max(1000).optional(),
    fontFamily: z.string().min(1).max(200).regex(/^[\p{L}\p{N} ._()-]+$/u).optional(),
    fontWeight: z.enum(["normal", "bold"]).optional(),
    align: z.enum(["start", "middle", "end"]).optional(),
    d: path.optional(),
    assetId: id.optional(),
    gradient: z
      .object({ from: color, to: color, vertical: z.boolean().optional() })
      .strict()
      .optional(),
    start: number.min(0).max(CODE_DRAFT_MAX_SECONDS).optional(),
    end: number.min(0).max(CODE_DRAFT_MAX_SECONDS).optional(),
    keyframes: z.array(codeDraftFrameSchema).max(80).optional(),
  })
  .strict();
export const codeDraftMaskSchema = z
  .object({
    regions: z
      .array(
        z
          .object({
            x: number.min(0).max(16384),
            y: number.min(0).max(16384),
            width: number.min(1).max(16384),
            height: number.min(1).max(16384),
          })
          .strict(),
      )
      .max(100),
    strokes: z
      .array(
        z
          .object({
            d: path,
            width: number.min(1).max(2000),
            erase: z.boolean().optional(),
            fill: z.boolean().optional(),
          })
          .strict(),
      )
      .max(200)
      .optional(),
  })
  .strict();

export const codeDraftSchema = z
  .object({
    version: z.literal(1),
    width: number.int().min(16).max(4096),
    height: number.int().min(16).max(4096),
    duration: number.min(0).max(CODE_DRAFT_MAX_SECONDS),
    fps: number.positive(),
    background: color,
    browser: browserDraftSchema.optional(),
    sourceAssetId: id.optional(),
    mask: codeDraftMaskSchema.optional(),
    recolor: z.object({ color: z.string().regex(/^#[0-9a-fA-F]{6}$/), strength: number.min(0).max(1) }).strict().optional(),
    film: z.object({
      framing: z.enum(["wide", "medium", "close"]),
      camera: z.enum(["locked", "push", "pan"]),
      actorX: number.min(300).max(800),
      blocking: z.enum(["hold", "to-window"]),
      lighting: z.enum(["day", "night"]),
    }).strict().optional(),
    elements: z.array(codeDraftElementSchema).max(160),
  })
  .strict()
  .superRefine((draft, ctx) => {
    const error = (message: string) =>
      ctx.addIssue({ code: "custom", message });
    if (draft.width * draft.height > CODE_DRAFT_MAX_PIXELS) error("草图尺寸超过限制");
    if (JSON.stringify(draft).length > (draft.browser ? 480_000 : 300_000)) error("草稿源超过限制");
    if (draft.browser) {
      if (draft.elements.length || draft.film || draft.recolor) error("浏览器绘图源不能混用旧版图层、分镜参数或调色器");
      if ((["width", "height", "duration", "fps"] as const).some(key => draft[key] !== draft.browser![key])) error("浏览器绘图源与草稿尺寸、时长、帧率不一致");
    }
    if (draft.mask && !draft.sourceAssetId) error("局部修改需要原图资产版本");
    if (draft.recolor && (!draft.sourceAssetId || !draft.mask)) error("颜色预演需要原图与修改选区");
    if (
      new Set(draft.elements.map((element) => element.id)).size !==
      draft.elements.length
    )
      error("图层 ID 重复");
    for (const element of draft.elements) {
      if (element.kind === "path" && !element.d) error("路径图层缺少 d");
      if (element.kind === "image" && !element.assetId)
        error("图片图层缺少 assetId");
      if (element.kind === "text" && element.text === undefined)
        error("文字图层缺少内容");
      if ((element.start ?? 0) > (element.end ?? draft.duration))
        error("图层时间范围无效");
      let previous = -1;
      for (const frame of element.keyframes ?? []) {
        if (frame.time <= previous || frame.time > draft.duration)
          error("关键帧时间需递增且在影片内");
        previous = frame.time;
      }
    }
    for (const region of draft.mask?.regions ?? [])
      if (
        region.x + region.width > draft.width ||
        region.y + region.height > draft.height
      )
        error("修改选区超出原图");
  });
export type CodeDraft = z.infer<typeof codeDraftSchema>;
export type CodeDraftElement = z.infer<typeof codeDraftElementSchema>;
export type CodeDraftFrame = z.infer<typeof codeDraftFrameSchema>;
const escape = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (char) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&apos;",
      })[char]!,
  );
const properties = [
  "x",
  "y",
  "width",
  "height",
  "opacity",
  "rotation",
  "scale",
  "reveal",
] as const;
export function codeDraftElementAt(
  element: CodeDraftElement,
  time: number,
): CodeDraftElement {
  const result = { ...element };
  for (const property of properties) {
    let before = {
      time: 0,
      value:
        element[property] ??
        (property === "opacity" || property === "scale" || property === "reveal"
          ? 1
          : 0),
    };
    for (const frame of element.keyframes ?? []) {
      const value = frame[property];
      if (value === undefined) continue;
      if (frame.time <= time) {
        before = { time: frame.time, value };
        continue;
      }
      let progress = Math.max(
        0,
        Math.min(1, (time - before.time) / (frame.time - before.time)),
      );
      if (frame.easing === "ease-in") progress *= progress;
      else if (frame.easing === "ease-out") progress = 1 - (1 - progress) ** 3;
      else if (frame.easing === "ease-in-out")
        progress = progress * progress * (3 - 2 * progress);
      before.value += (value - before.value) * progress;
      break;
    }
    result[property] = before.value;
  }
  return result;
}

function maskShapes(draft: CodeDraft) {
  return (
    (draft.mask?.regions ?? [])
      .map(
        (region) =>
          `<rect x="${region.x}" y="${region.y}" width="${region.width}" height="${region.height}" fill="white"/>`,
      )
      .join("") +
    (draft.mask?.strokes ?? [])
      .map(
        (stroke) =>
          `<path d="${escape(stroke.d)}" fill="${stroke.fill ? stroke.erase ? "black" : "white" : "none"}" stroke="${stroke.erase ? "black" : "white"}" stroke-width="${stroke.width}" stroke-linecap="round" stroke-linejoin="round"/>`,
      )
      .join("")
  );
}
export function codeDraftMaskSvg(draft: CodeDraft): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${draft.width}" height="${draft.height}"><rect width="100%" height="100%" fill="black"/>${maskShapes(draft)}</svg>`;
}
/** Generates SVG markup only; accepts no CSS, scripts, external URLs or HTML. */
export function codeDraftSvg(
  draft: CodeDraft,
  time = 0,
  assetUrl: (id: string) => string = () => "",
): string {
  const t = Math.max(0, Math.min(draft.duration, time));
  const image = (id: string, width: number, height: number) =>
    `<image href="${escape(assetUrl(id))}" width="${width}" height="${height}" preserveAspectRatio="xMidYMid meet"/>`;
  const gradients: string[] = [];
  let recolor = "";
  if (draft.recolor && draft.sourceAssetId && draft.mask) {
    const rgb = [1, 3, 5].map(offset => parseInt(draft.recolor!.color.slice(offset, offset + 2), 16) / 255);
    const luminance = rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
    // Fixed, validated filter preserves source luminance/texture; it executes no submitted code.
    const rows = rgb.map(channel => `0.2126 0.7152 0.0722 0 ${(channel - luminance).toFixed(6)}`).join(" ");
    gradients.push(`<filter id="recolor" color-interpolation-filters="sRGB"><feColorMatrix type="matrix" values="${rows} 0 0 0 1 0"/></filter>`);
    recolor = `<g mask="url(#edit-mask)" opacity="${draft.recolor.strength}"><g filter="url(#recolor)">${image(draft.sourceAssetId, draft.width, draft.height)}</g></g>`;
  }
  const layers = draft.elements
    .map((source, index) => {
      if (t < (source.start ?? 0) || t > (source.end ?? draft.duration))
        return "";
      const layer = codeDraftElementAt(source, t);
      let fill = layer.fill ?? "#ffffff";
      if (layer.gradient) {
        fill = `url(#gradient-${index})`;
        gradients.push(
          `<linearGradient id="gradient-${index}" x2="${layer.gradient.vertical ? 0 : 1}" y2="${layer.gradient.vertical ? 1 : 0}"><stop stop-color="${layer.gradient.from}"/><stop offset="1" stop-color="${layer.gradient.to}"/></linearGradient>`,
        );
      }
      const style = `fill="${fill}" stroke="${layer.stroke ?? "none"}" stroke-width="${layer.strokeWidth ?? 0}"`;
      let shape: string;
      if (layer.kind === "rect")
        shape = `<rect width="${layer.width}" height="${layer.height}" rx="${layer.radius ?? 0}" ${style}/>`;
      else if (layer.kind === "ellipse")
        shape = `<ellipse cx="${layer.width / 2}" cy="${layer.height / 2}" rx="${layer.width / 2}" ry="${layer.height / 2}" ${style}/>`;
      else if (layer.kind === "path")
        shape = `<path d="${escape(layer.d!)}" ${style}/>`;
      else if (layer.kind === "image")
        shape = image(layer.assetId!, layer.width, layer.height);
      else {
        const size = layer.fontSize ?? 32;
        const align = layer.align ?? "start";
        const x =
          align === "middle"
            ? layer.width / 2
            : align === "end"
              ? layer.width
              : 0;
        shape = `<text ${style} font-family="${layer.fontFamily ?? "sans-serif"}" font-size="${size}" font-weight="${layer.fontWeight ?? "normal"}" text-anchor="${align}">${(
          layer.text ?? ""
        )
          .split("\n")
          .map(
            (line, i) =>
              `<tspan x="${x}" y="${size + i * size * 1.3}">${escape(line)}</tspan>`,
          )
          .join("")}</text>`;
      }
      const reveal = layer.reveal ?? 1;
      // The bounding box locates a layer; it must not crop completed glyphs or half a stroke.
      const content = reveal >= 1 ? shape : `<defs><clipPath id="reveal-${index}"><rect width="${layer.width * reveal}" height="${layer.height}"/></clipPath></defs><g clip-path="url(#reveal-${index})">${shape}</g>`;
      return `<g data-element-id="${escape(layer.id)}" transform="translate(${layer.x} ${layer.y}) rotate(${layer.rotation ?? 0} ${layer.width / 2} ${layer.height / 2}) translate(${layer.width / 2} ${layer.height / 2}) scale(${layer.scale ?? 1}) translate(${-layer.width / 2} ${-layer.height / 2})" opacity="${layer.opacity ?? 1}">${content}</g>`;
    })
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${draft.width}" height="${draft.height}" viewBox="0 0 ${draft.width} ${draft.height}"><defs>${gradients.join("")}${draft.mask ? `<mask id="edit-mask"><rect width="100%" height="100%" fill="black"/>${maskShapes(draft)}</mask>` : ""}</defs>${draft.sourceAssetId && draft.mask ? "" : `<rect width="100%" height="100%" fill="${draft.background}"/>`}${draft.sourceAssetId ? image(draft.sourceAssetId, draft.width, draft.height) : ""}${recolor}<g${draft.mask ? ' mask="url(#edit-mask)"' : ""}>${layers}</g></svg>`;
}

export function starterCodeDraft(animated = false): CodeDraft {
  return editorialCodeDraft(animated);
}
