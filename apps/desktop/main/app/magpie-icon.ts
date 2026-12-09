import { access, readFile } from "node:fs/promises";
import path from "node:path";
import os from "node:os";

/** Modern macOS ICNS containers embed PNG representations; keep artwork local. */
export function icnsPngDataURL(bytes: Buffer): string | null {
  if (
    bytes.length < 8 ||
    bytes.toString("ascii", 0, 4) !== "icns" ||
    bytes.readUInt32BE(4) !== bytes.length
  )
    return null;
  for (let offset = 8; offset + 8 <= bytes.length;) {
    const size = bytes.readUInt32BE(offset + 4);
    if (size < 8 || offset + size > bytes.length) return null;
    const image = bytes.subarray(offset + 8, offset + size);
    if (
      image
        .subarray(0, 8)
        .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    )
      return `data:image/png;base64,${image.toString("base64")}`;
    offset += size;
  }
  return null;
}

/** Fixed local application paths only; never accepts renderer filesystem input. */
export async function installedMagpieIcon(
  getFileIcon: (
    file: string,
    options: { size: "small" },
  ) => Promise<{ toDataURL(): string }>,
) {
  if (process.platform !== "darwin") return null;
  for (const file of [
    "/Applications/Magpie.app",
    path.join(os.homedir(), "Applications/Magpie.app"),
  ]) {
    try {
      await access(file);
      const native = (await getFileIcon(file, { size: "small" })).toDataURL();
      // Electron 44 on this Mac returns the generic bundle icon for Magpie.
      // Prefer its installed PNG representation when present, without shipping it.
      try {
        return (
          icnsPngDataURL(
            await readFile(path.join(file, "Contents/Resources/magpie.icns")),
          ) ?? native
        );
      } catch {
        return native;
      }
    } catch {
      /* Not installed at this location, or icon unavailable. */
    }
  }
  return null;
}
