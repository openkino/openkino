import { execFileSync } from "node:child_process";
import { mkdir, access, mkdtemp, readFile, rename, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** Optional Node-API acceleration; the reference JS path remains portable.
 * No download or dependency install. Uses headers already installed with Node. */
export async function buildCompositionKernels(outdir = "dist-electron/native") {
  if (process.platform !== "darwin") return;
  const candidates = [
    process.env.OPENKINO_NODE_INCLUDE,
    path.resolve(path.dirname(process.execPath), "../include/node"),
    "/opt/homebrew/include/node",
    "/usr/local/include/node",
  ].filter(Boolean);
  let headers;
  for (const dir of candidates)
    try {
      await access(path.join(dir, "node_api.h"));
      headers = dir;
      break;
    } catch {}
  if (!headers)
    throw Error(
      "Native composition build requires installed Node-API headers (OPENKINO_NODE_INCLUDE)",
    );
  await mkdir(outdir, { recursive: true });
  const output = path.resolve(outdir, "composition-kernels.node");
  const temporary = await mkdtemp(
    path.join(path.resolve(outdir), ".composition-kernels-"),
  );
  try {
    const candidate = path.join(temporary, "composition-kernels.node");
    execFileSync(
      "/usr/bin/clang",
      [
        "-arch",
        process.arch === "arm64" ? "arm64" : "x86_64",
        "-O3",
        "-ffp-contract=off",
        "-fno-fast-math",
        `-mmacosx-version-min=${(await readFile(new URL("../macos-deployment-target.txt", import.meta.url), "utf8")).trim()}`,
        "-bundle",
        "-undefined",
        "dynamic_lookup",
        "-I",
        headers,
        "-DNAPI_VERSION=8",
        fileURLToPath(
          new URL("../../native/composition-pixels.c", import.meta.url),
        ),
        "-o",
        candidate,
      ],
      { stdio: "inherit" },
    );
    await rename(candidate, output);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
  return output;
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await buildCompositionKernels(process.argv[2]);
