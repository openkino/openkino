import { promises as fs } from "node:fs";
import path from "node:path";
import { NodeIO, getBounds, type Document } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import type { MediaAsset } from "../../../../packages/shared/ipc/types";

/** Imported models are embedded whole in the drawing sandbox; keep them modest. */
export const MODEL_MAX_BYTES = 200 * 1024 ** 2;
export const MODEL_TEXTURE_MAX_EDGE = 2048;
/** Decoded at import, so the sandbox loader never needs a Draco or meshopt decoder. */
const compressed = ["KHR_draco_mesh_compression", "EXT_meshopt_compression"];
let decoders: Promise<Record<string, unknown>> | undefined;
const modelDecoders = () =>
  (decoders ??= (async () => {
    // draco3dgltf loads its wasm beside its own file; it stays external to the bundle.
    const [draco, { MeshoptDecoder }] = await Promise.all([import("draco3dgltf"), import("meshoptimizer")]);
    await MeshoptDecoder.ready;
    return { "draco3d.decoder": await draco.createDecoderModule(), "meshopt.decoder": MeshoptDecoder };
  })());

/** Preserve aspect ratio and never enlarge a texture. Dimensions are physical pixels. */
export function modelTextureSize(width: number, height: number): { width: number; height: number; resized: boolean } {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1)
    throw new Error("模型贴图尺寸无效");
  const scale = Math.min(1, MODEL_TEXTURE_MAX_EDGE / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    resized: scale < 1,
  };
}

/** Decode embedded images in the host, then replace oversized images before writing the GLB. */
export async function normalizeModelTextures(
  document: Document,
): Promise<{ texturesResized: boolean; resizedTextureCount: number } | undefined> {
  const textures = document.getRoot().listTextures();
  if (!textures.length) return undefined;
  const { nativeImage } = await import("electron");
  let resizedTextureCount = 0;
  for (const texture of textures) {
    const bytes = texture.getImage();
    if (!bytes?.length) throw new Error("模型贴图为空，无法导入");
    const decoded = nativeImage.createFromBuffer(Buffer.from(bytes));
    // WebP/KTX2 textures the host cannot decode stay as authored; the sandbox browser decodes them.
    if (decoded.isEmpty()) continue;
    const size = decoded.getSize();
    const target = modelTextureSize(size.width, size.height);
    if (!target.resized) continue;
    const resized = decoded.resize({ width: target.width, height: target.height, quality: "best" });
    if (resized.isEmpty()) throw new Error("模型贴图缩放失败");
    const jpeg = texture.getMimeType() === "image/jpeg";
    const encoded = jpeg ? resized.toJPEG(90) : resized.toPNG();
    if (!encoded.length) throw new Error("模型贴图编码失败");
    texture.setImage(new Uint8Array(encoded)).setMimeType(jpeg ? "image/jpeg" : "image/png");
    // A former image/webp or URI suffix must not override the newly encoded MIME type.
    texture.setURI("");
    resizedTextureCount++;
  }
  return { texturesResized: resizedTextureCount > 0, resizedTextureCount };
}

type GltfJson = {
  extensionsUsed?: string[];
  extensionsRequired?: string[];
  buffers?: { uri?: string }[];
  images?: { uri?: string }[];
};

/** The glTF JSON of a .gltf, or the JSON chunk of a GLB (which may still name sibling textures). */
function gltfJson(bytes: Buffer, ext: string): GltfJson {
  if (ext !== ".glb") return JSON.parse(bytes.toString("utf8"));
  if (bytes.length < 20 || bytes.readUInt32LE(0) !== 0x46546c67 || bytes.readUInt32LE(4) !== 2)
    throw new Error("不是 glTF 2.0 二进制模型（GLB）");
  const length = bytes.readUInt32LE(12);
  if (bytes.readUInt32LE(16) !== 0x4e4f534a || 20 + length > bytes.length) throw new Error("GLB 文件已损坏");
  return JSON.parse(bytes.subarray(20, 20 + length).toString("utf8"));
}

/** A .gltf, or a GLB such as Kenney's, reads its sibling buffers and images itself;
 * when a person or Agent selects or drops the whole folder, those companions are
 * not separate imports. A dropped folder stands for its visible files, one level deep. */
export async function withoutGltfCompanions(selected: string[]): Promise<string[]> {
  const paths: string[] = [];
  for (const file of selected) {
    const entries = await fs.readdir(file, { withFileTypes: true }).catch(() => undefined);
    if (!entries) {
      paths.push(file);
      continue;
    }
    paths.push(
      ...entries
        .filter(entry => entry.isFile() && !entry.name.startsWith("."))
        .map(entry => path.join(file, entry.name))
        .sort(),
    );
  }
  const companions = new Set<string>();
  for (const file of paths) {
    const ext = path.extname(file).toLowerCase();
    if (ext !== ".gltf" && ext !== ".glb") continue;
    let json: GltfJson;
    try {
      json = gltfJson(await fs.readFile(file), ext);
    } catch {
      continue;
    } // normalizeModel reports it
    for (const { uri } of [...(json.buffers ?? []), ...(json.images ?? [])]) {
      if (!uri || uri.startsWith("data:")) continue;
      companions.add(path.resolve(path.dirname(file), decodeURIComponent(uri)));
    }
  }
  return paths.filter(file => !companions.has(path.resolve(file)));
}

/** Only self-contained files next to a .gltf may be read: no URLs, absolute paths or parent folders. */
function assertLocalUris(json: { buffers?: { uri?: string }[]; images?: { uri?: string }[] }) {
  for (const { uri } of [...(json.buffers ?? []), ...(json.images ?? [])]) {
    if (uri === undefined || uri.startsWith("data:")) continue;
    const decoded = decodeURIComponent(uri);
    if (/^[a-z][a-z0-9+.-]*:/i.test(decoded) || path.isAbsolute(decoded) || decoded.split(/[\\/]/).includes(".."))
      throw new Error("模型引用了外部或网络文件，只能导入同一文件夹内的 glTF 资源");
  }
}

function statistics(document: Document): NonNullable<MediaAsset["model"]> {
  const root = document.getRoot();
  let triangles = 0;
  for (const mesh of root.listMeshes())
    for (const primitive of mesh.listPrimitives()) {
      const count = primitive.getIndices()?.getCount() ?? primitive.getAttribute("POSITION")?.getCount() ?? 0;
      // TRIANGLES=4, TRIANGLE_STRIP=5, TRIANGLE_FAN=6
      const mode = primitive.getMode();
      triangles += mode === 4 ? Math.floor(count / 3) : mode === 5 || mode === 6 ? Math.max(0, count - 2) : 0;
    }
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  const bounds = scene ? getBounds(scene) : { min: [0, 0, 0], max: [0, 0, 0] };
  const size = bounds.min.map((value, axis) =>
    Number.isFinite(value) && Number.isFinite(bounds.max[axis]) ? Math.max(0, bounds.max[axis] - value) : 0,
  ) as [number, number, number];
  return {
    triangles,
    animations: root.listAnimations().map((animation, index) => animation.getName() || `动画 ${index + 1}`),
    bounds: size,
  };
}

/** Validate a GLB or a .gltf with its sibling resources and write one self-contained GLB. */
export async function normalizeModel(
  file: string,
  outputDirectory: string,
): Promise<{ file: string; model: NonNullable<MediaAsset["model"]> }> {
  const ext = path.extname(file).toLowerCase();
  if (ext !== ".glb" && ext !== ".gltf") throw new Error("只支持 GLB 或 glTF 模型");
  const stat = await fs.stat(file);
  if (!stat.isFile() || stat.size === 0 || stat.size > MODEL_MAX_BYTES)
    throw new Error("模型文件为空、不是文件，或超过 200 MiB");
  const json = gltfJson(await fs.readFile(file), ext);
  assertLocalUris(json);
  const usesCompression = [...(json.extensionsUsed ?? []), ...(json.extensionsRequired ?? [])].some(name =>
    compressed.includes(name),
  );
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
  if (usesCompression) {
    try {
      io.registerDependencies(await modelDecoders());
    } catch (error) {
      throw new Error(`压缩模型解码器加载失败：${error instanceof Error ? error.message : String(error)}`);
    }
  }
  let document: Document;
  // Read from the path, not bytes, so a GLB can resolve sibling textures it names.
  try {
    document = await io.read(file);
  } catch (error) {
    throw new Error(`模型无法读取：${error instanceof Error ? error.message : String(error)}`);
  }
  if (!document.getRoot().listMeshes().length) throw new Error("模型里没有网格");
  // Geometry is already decoded; writing without these extensions stores it uncompressed.
  for (const extension of document.getRoot().listExtensionsUsed())
    if (compressed.includes(extension.extensionName)) extension.dispose();
  const model = { ...statistics(document), ...(await normalizeModelTextures(document)) };
  const glb = await io.writeBinary(document);
  if (glb.byteLength > MODEL_MAX_BYTES) throw new Error("打包后的模型超过 200 MiB");
  const output = path.join(
    outputDirectory,
    `${
      path
        .basename(file, ext)
        .replace(/[^\p{L}\p{N}_ -]/gu, "_")
        .slice(0, 80) || "model"
    }.glb`,
  );
  await fs.writeFile(output, glb);
  return { file: output, model };
}
