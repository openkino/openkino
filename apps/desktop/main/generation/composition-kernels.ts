import { createRequire } from "node:module";
import path from "node:path";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";

type Kernels = {
  abi?: number;
  run: (operation: number, buffers: Buffer[], parameters: number[]) => Buffer;
};
let loaded: Kernels | undefined;
let binaryHash: string | undefined;
// Host-only optional acceleration. A missing/incompatible addon retains the
// reference implementation; no compilation or downloaded code at runtime.
try {
  const directory =
    typeof __dirname === "string" && path.basename(__dirname) !== "electron"
      ? __dirname
      : path.resolve("dist-electron");
  const file = path.join(directory, "native/composition-kernels.node");
  loaded = createRequire(
    path.join(directory, "composition-kernels-loader.cjs"),
  )(file) as Kernels;
  if (loaded.abi !== 1 || typeof loaded.run !== "function") loaded = undefined;
  binaryHash = createHash("sha256").update(readFileSync(file)).digest("hex");
} catch {
  loaded = undefined;
  /* Portable reference path. */
}
export function compositionKernels(bytes = 0) {
  return process.env.OPENKINO_COMPOSITION_REFERENCE === "1" ||
    bytes > 256 * 1024 * 1024
    ? undefined
    : loaded;
}
export function compositionKernelBackend() {
  return compositionKernels()
    ? { kind: "native-node-api8", sha256: binaryHash }
    : { kind: "javascript" };
}
export function rgbaHasAlpha(rgba: Buffer) {
  const native = compositionKernels();
  let result = false;
  if (native) result = native.run(8, [rgba], [])[0] !== 0;
  else
    for (let i = 3; i < rgba.length; i += 4)
      if (rgba[i]) {
        result = true;
        break;
      }
  return result;
}
