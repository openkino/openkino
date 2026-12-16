import { promises as fs } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
export const files = {
  "realesrgan-ncnn-vulkan": "c1c35d92079085de96b9d547fd7e4464bc8a2e9ccf28d7b8c712d72ade91b7cc",
  "models/realesrgan-x4plus.bin": "713ee713b0353afaa27976f0563a64a5043bd70b9bd8936c2e26e25ebcdbcddf",
  "models/realesrgan-x4plus.param": "35330ececcea33b6c397a72548e788d5d53becee4734c50b7fada36e89f10a86",
};
const sizes = {
  "realesrgan-ncnn-vulkan": 26787080,
  "models/realesrgan-x4plus.bin": 33424520,
  "models/realesrgan-x4plus.param": 116029,
};
export const licenses = [
  [
    "runner-MIT",
    "https://raw.githubusercontent.com/xinntao/Real-ESRGAN-ncnn-vulkan/master/LICENSE",
    "5abb941454de437b0e90d78dcb72e3688f74e14bcd4e24393273cb5cd0e9c937",
  ],
  [
    "model-BSD3",
    "https://raw.githubusercontent.com/xinntao/Real-ESRGAN/v0.2.5.0/LICENSE",
    "4a699ec4863d96a91fc265948a0c90033f7e8735d515524dcf3444736406e0c2",
  ],
  [
    "ncnn",
    "https://raw.githubusercontent.com/Tencent/ncnn/master/LICENSE.txt",
    "7c974bac98848df46be1af5bdaa3c3c9c01f6082a90f55caeb7f60c6208aa255",
  ],
  [
    "MoltenVK-Apache2",
    "https://raw.githubusercontent.com/KhronosGroup/MoltenVK/main/LICENSE",
    "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30",
  ],
  [
    "stb",
    "https://raw.githubusercontent.com/nothings/stb/master/LICENSE",
    "eb36e45c704dd0b59730115523e089b051852625b4db0a6fe76c991900af20e7",
  ],
  [
    "webp-BSD3",
    "https://raw.githubusercontent.com/webmproject/libwebp/main/COPYING",
    "5aec868f669e384a22372a4e8a1a6cd7d44c64cd451f960ca69cc170d1e13acf",
  ],
  [
    "SPIRV-Cross-Apache2",
    "https://raw.githubusercontent.com/KhronosGroup/SPIRV-Cross/main/LICENSE",
    "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30",
  ],
  [
    "glslang",
    "https://raw.githubusercontent.com/KhronosGroup/glslang/main/LICENSE.txt",
    "17e70c676e1521ff3e4686f04a2053d93a7e28a33be8de7ec37ab0ff72feb677",
  ],
];
export async function validateUpscaleRuntime(root) {
  const real = await fs.realpath(root),
    expected = { ...files, ...Object.fromEntries(licenses.map(([name, , hash]) => [`licenses/${name}.txt`, hash])) };
  for (const [relative, hash] of Object.entries(expected)) {
    const file = path.join(root, relative),
      info = await fs.lstat(file);
    if (
      !info.isFile() ||
      info.isSymbolicLink() ||
      (sizes[relative] !== undefined ? info.size !== sizes[relative] : info.size > 128 * 1024) ||
      !(await fs.realpath(file)).startsWith(real + path.sep)
    )
      throw Error("Invalid upscale runtime path: " + relative);
    if (
      createHash("sha256")
        .update(await fs.readFile(file))
        .digest("hex") !== hash
    )
      throw Error("Upscale runtime checksum mismatch: " + relative);
  }
  return expected;
}
