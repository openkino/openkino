import { promises as fs } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import type { GenerationConfig, Project } from "../../../../packages/shared/ipc/types";
type Inpaint = NonNullable<GenerationConfig["inpaint"]>;

export async function inpaintFiles(
  project: Project,
  config: Inpaint,
  directory: string,
) {
  const root = await fs.realpath(directory);
  const files = await Promise.all(
    [config.sourceAssetId, config.maskAssetId].map(async (id) => {
      const asset = project.assets[id];
      if (!asset || asset.kind !== "image")
        throw new Error("局部修改原图或遮罩不存在");
      const file = await fs.realpath(asset.path);
      if (path.dirname(file) !== root)
        throw new Error("局部修改只接受应用管理的素材");
      return file;
    }),
  );
  return { source: files[0], mask: files[1] };
}
async function decodeMask(file: string, config: Inpaint) {
  const { data, info } = await sharp(file, { limitInputPixels: 100_000_000 })
    .removeAlpha()
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (info.width !== config.width || info.height !== config.height)
    throw new Error("遮罩必须与原图像素尺寸一致");
  if (!data.some((value) => value >= 128))
    throw new Error("修改选区为空，请先绘制遮罩");
  return data;
}
/** Give the model spatial context as well as a mask; masks are only guidance. */
export async function inpaintInstruction(mask: string, config: Inpaint): Promise<string> {
  const editable = await decodeMask(mask, config);
  let left = config.width, top = config.height, right = 0, bottom = 0;
  for (let i = 0; i < editable.length; i++) if (editable[i] >= 128) {
    const x = i % config.width, y = Math.floor(i / config.width);
    left = Math.min(left, x); top = Math.min(top, y);
    right = Math.max(right, x + 1); bottom = Math.max(bottom, y + 1);
  }
  return `Edit only the masked selection in the FIRST reference image. The image is ${config.width} by ${config.height} pixels, with the origin at its top-left. The editable selection is bounded by x=${left}..${right - 1}, y=${top}..${bottom - 1} (horizontal ${Math.round(left / config.width * 100)}%..${Math.round(right / config.width * 100)}%, vertical ${Math.round(top / config.height * 100)}%..${Math.round(bottom / config.height * 100)}%). Place the requested change inside this selection. Keep the camera, framing, object geometry, lighting and all unmasked content unchanged. Do not move or resize the image. Match the surrounding texture at the selection boundary.\n\n`;
}
/** Feather inward only: protected pixels are never used as editable territory. */
function inwardBlend(mask: Buffer, width: number, height: number): Float32Array {
  const radius = Math.min(32, Math.max(1, Math.round(Math.min(width, height) * 0.02)));
  const distance = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i++) distance[i] = mask[i] ? radius : 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    if (x) distance[i] = Math.min(distance[i], distance[i - 1] + 1);
    if (y) distance[i] = Math.min(distance[i], distance[i - width] + 1);
  }
  for (let y = height - 1; y >= 0; y--) for (let x = width - 1; x >= 0; x--) {
    const i = y * width + x;
    if (x + 1 < width) distance[i] = Math.min(distance[i], distance[i + 1] + 1);
    if (y + 1 < height) distance[i] = Math.min(distance[i], distance[i + width] + 1);
  }
  // A narrow selection must still reach its requested strength at its center.
  const maximum = distance.reduce((a, b) => Math.max(a, b), 1);
  const amounts = new Float32Array(mask.length);
  for (let i = 0; i < mask.length; i++) {
    const t = distance[i] / Math.min(radius, maximum);
    amounts[i] = mask[i] / 255 * t * t * (3 - 2 * t);
  }
  return amounts;
}
/** Canonical white=editable mask becomes OpenAI's transparent=editable PNG. */
export async function prepareInpaintMask(
  source: string,
  mask: string,
  config: Inpaint,
): Promise<Buffer> {
  const original = await sharp(source, { limitInputPixels: 40_000_000 })
    .rotate()
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (
    original.info.width !== config.width ||
    original.info.height !== config.height
  )
    throw new Error("局部修改尺寸与定向原图不一致");
  const editable = await decodeMask(mask, config);
  const rgba = Buffer.alloc(editable.length * 4);
  for (let i = 0; i < editable.length; i++)
    rgba[i * 4 + 3] = editable[i] >= 128 ? 0 : 255;
  return sharp(rgba, {
    raw: { width: config.width, height: config.height, channels: 4 },
  })
    .png()
    .toBuffer();
}
/** Model masks are guidance. Restore every zero-mask pixel from the immutable original. */
export async function restoreInpaint(
  source: string,
  mask: string,
  result: string,
  output: string,
  config: Inpaint,
): Promise<void> {
  const original = await sharp(source, { limitInputPixels: 40_000_000 })
    .rotate()
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (
    original.info.width !== config.width ||
    original.info.height !== config.height
  )
    throw new Error("局部修改原图尺寸发生变化");
  const editable = await decodeMask(mask, config);
  const generated = await sharp(result, { limitInputPixels: 40_000_000 })
    .rotate()
    .resize(config.width, config.height, { fit: "fill" })
    .ensureAlpha()
    .raw()
    .toBuffer();
  const pixels = Buffer.from(original.data);
  const blend = inwardBlend(editable, config.width, config.height);
  for (let i = 0; i < editable.length; i++) {
    const amount = blend[i];
    for (let channel = 0; channel < 4; channel++) {
      const offset = i * 4 + channel;
      pixels[offset] = Math.round(
        original.data[offset] * (1 - amount) + generated[offset] * amount,
      );
    }
  }
  await sharp(pixels, {
    raw: { width: config.width, height: config.height, channels: 4 },
  })
    .png()
    .toFile(output);
  const actual = await sharp(output).ensureAlpha().raw().toBuffer();
  for (let i = 0; i < editable.length; i++)
    if (!editable[i]) {
      for (let channel = 0; channel < 4; channel++)
        if (actual[i * 4 + channel] !== original.data[i * 4 + channel])
          throw new Error("局部修改保护像素验证失败，未发布结果");
    }
}
