import type { ColorSpace, NativeImage } from "electron";
import sharp from "sharp";

const spaces: ColorSpace[] = [
  { primaries: "p3", transfer: "srgb", matrix: "rgb", range: "full" },
  { primaries: "bt709", transfer: "srgb", matrix: "rgb", range: "full" },
];
const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

/** Only accept opaque, 8-bit RGB native captures; other layouts retain the native path. */
function profileChunk(png: Buffer): { iccp?: Buffer; phys?: Buffer } | undefined {
  if (
    png.length < 33 ||
    !png.subarray(0, 8).equals(pngSignature) ||
    png.readUInt32BE(8) !== 13 ||
    png.toString("ascii", 12, 16) !== "IHDR" ||
    png[24] !== 8 ||
    png[25] !== 2
  )
    return;
  let iccp: Buffer | undefined;
  let phys: Buffer | undefined;
  for (let offset = 8; offset + 12 <= png.length;) {
    const length = png.readUInt32BE(offset);
    if (offset + length + 12 > png.length) return;
    const type = png.toString("ascii", offset + 4, offset + 8);
    // Do not omit alternative colour/HDR metadata that this encoder cannot preserve.
    if (["gAMA", "cHRM", "sRGB", "cICP", "mDCV", "cLLI"].includes(type)) return;
    if (type === "iCCP") {
      if (length > 1_000_000) return;
      iccp = Buffer.from(png.subarray(offset, offset + length + 12));
    }
    if (type === "pHYs") {
      if (length !== 9) return;
      phys = Buffer.from(png.subarray(offset, offset + length + 12));
    }
    offset += length + 12;
  }
  return { iccp, phys };
}

function tagNativeMetadata(png: Buffer, profile: { iccp?: Buffer; phys?: Buffer }): Buffer {
  const chunks = [png.subarray(0, 33)];
  if (profile.iccp) chunks.push(profile.iccp);
  if (profile.phys) chunks.push(profile.phys);
  for (let offset = 33; offset + 12 <= png.length;) {
    const length = png.readUInt32BE(offset),
      type = png.toString("ascii", offset + 4, offset + 8);
    if (type !== "iCCP" && type !== "pHYs") chunks.push(png.subarray(offset, offset + length + 12));
    offset += length + 12;
  }
  return Buffer.concat(chunks);
}

function opaqueRgb(image: NativeImage, space: ColorSpace, width: number, height: number): Buffer | undefined {
  const bgra = image.toBitmap({ colorSpace: space });
  if (bgra.length !== width * height * 4) return;
  const rgb = Buffer.allocUnsafe(width * height * 3);
  for (let source = 0, target = 0; source < bgra.length; source += 4, target += 3) {
    if (bgra[source + 3] !== 255) return;
    rgb[target] = bgra[source + 2];
    rgb[target + 1] = bgra[source + 1];
    rgb[target + 2] = bgra[source];
  }
  return rgb;
}

/** Preserve native capture colours while avoiding its synchronous PNG compression on later frames. */
export function createBrowserCaptureEncoder(
  width: number,
  height: number,
  supported = process.platform === "darwin" && Number(process.versions.electron?.split(".")[0]) >= 43,
) {
  let key: string | undefined;
  let calibrated: { space: ColorSpace; iccp?: Buffer; phys?: Buffer } | null | undefined;
  const resize = (png: Buffer) => sharp(png).resize(width, height).png().toBuffer();
  return async (image: NativeImage, displayKey: string): Promise<Buffer> => {
    if (!supported) return resize(image.toPNG());
    const size = image.getSize();
    const nextKey = `${displayKey}:${size.width}:${size.height}`;
    if (nextKey !== key) {
      key = nextKey;
      calibrated = undefined;
    }
    if (calibrated) {
      try {
        const rgb = opaqueRgb(image, calibrated.space, size.width, size.height);
        if (rgb) {
          const png = await sharp(rgb, { raw: { width: size.width, height: size.height, channels: 3 } })
            .png({ compressionLevel: 0 })
            .toBuffer();
          const tagged = tagNativeMetadata(png, calibrated);
          return await resize(tagged);
        }
      } catch {
        calibrated = null;
      }
      return resize(image.toPNG());
    }
    const native = image.toPNG();
    if (calibrated === null) return resize(native);
    try {
      const profile = profileChunk(native);
      if (!profile) {
        calibrated = null;
        return resize(native);
      }
      const raw = await sharp(native, { ignoreIcc: true }).raw().toBuffer({ resolveWithObject: true });
      if (raw.info.channels !== 3 || raw.info.width !== size.width || raw.info.height !== size.height) {
        calibrated = null;
        return resize(native);
      }
      const matches = spaces.filter(space => opaqueRgb(image, space, size.width, size.height)?.equals(raw.data));
      // Grey/blank images can match multiple spaces. Wait for an unambiguous frame.
      if (matches.length === 1) calibrated = { space: matches[0], ...profile };
      else if (!matches.length) calibrated = null;
    } catch {
      calibrated = null;
    }
    return resize(native);
  };
}
