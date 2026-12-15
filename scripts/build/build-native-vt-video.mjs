import { execFileSync } from "node:child_process";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
export async function buildNativeVTVideo(outdir = "dist-electron/native") {
  if (process.platform !== "darwin") return;
  await mkdir(outdir, { recursive: true });
  const output = path.resolve(outdir, "openkino-vt-video");
  const minimum = (await readFile(new URL("../macos-deployment-target.txt", import.meta.url), "utf8")).trim();
  execFileSync(
    "/usr/bin/xcrun",
    [
      "swiftc",
      "-swift-version",
      "5",
      "-O",
      "-target",
      `${process.arch === "arm64" ? "arm64" : "x86_64"}-apple-macosx${minimum}`,
      "native/OpenKinoVTVideo.swift",
      "-o",
      output,
    ],
    { stdio: "inherit" },
  );
  execFileSync("/usr/bin/codesign", ["--force", "--sign", "-", output], { stdio: "inherit" });
  return output;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  await buildNativeVTVideo(process.argv[2]);
