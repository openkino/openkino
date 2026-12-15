import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";

const root = fileURLToPath(new URL("../..", import.meta.url));
const cache = path.join(root, "release/agent-browser-build");
const out = path.join(root, "release/agent-browser");
const version = "0.39.4";
const sourceURL = `https://registry.npmjs.org/agent-browser/-/agent-browser-${version}.tgz`;
// npm dist.integrity of the pinned tarball.
const integrity = "sha512-R0ue5CWlpkGtbcXeq3ZKM96zLrCXkNKEGyttgWhi0eSNKoNSvxglvv1/D9NhKxe+MI+djiCFepPd4PYOM0H2Rg==";
const executable = "bin/agent-browser-darwin-arm64";
const sha256 = async file =>
  createHash("sha256")
    .update(await fs.readFile(file))
    .digest("hex");
const exists = file =>
  fs
    .access(file)
    .then(() => true)
    .catch(() => false);
const run = (name, args) => execFileSync(name, args, { stdio: "inherit" });
const capture = (name, args) => execFileSync(name, args, { encoding: "utf8" });

if (process.platform !== "darwin" || process.arch !== "arm64")
  throw Error("agent-browser runtime currently supports macOS arm64 only");
await fs.mkdir(cache, { recursive: true });
if (await exists(out)) {
  const manifest = JSON.parse(await fs.readFile(path.join(out, "manifest.json"), "utf8"));
  if (
    manifest.owner !== "openkino-agent-browser-runtime" ||
    manifest.version !== version ||
    manifest.executable !== executable
  )
    throw Error(
      "existing agent-browser runtime manifest does not match the pinned runtime; remove release/agent-browser and rerun",
    );
  if ((await sha256(path.join(out, executable))) !== manifest.sha256)
    throw Error("existing agent-browser runtime checksum mismatch");
  console.log(`agent-browser runtime ready (verified reuse): ${out}`);
} else {
  const archive = path.join(cache, `agent-browser-${version}.tgz`);
  if (!(await exists(archive)))
    run("/usr/bin/curl", ["--fail", "--location", "--show-error", "--silent", sourceURL, "-o", archive]);
  if (
    "sha512-" +
      createHash("sha512")
        .update(await fs.readFile(archive))
        .digest("base64") !==
    integrity
  )
    throw Error(`agent-browser integrity mismatch for ${archive}`);
  const staging = await fs.mkdtemp(path.join(cache, "runtime-staging-"));
  run("/usr/bin/tar", ["-xzf", archive, "-C", staging, "--strip-components", "1"]);
  // Keep the npm package layout (the CLI reads skills/ and skill-data/ beside bin/), drop the other platforms.
  for (const name of await fs.readdir(path.join(staging, "bin")))
    if (`bin/${name}` !== executable) await fs.rm(path.join(staging, "bin", name));
  await fs.rm(path.join(staging, "scripts"), { recursive: true, force: true });
  await fs.chmod(path.join(staging, executable), 0o755);
  if (capture(path.join(staging, executable), ["--version"]).trim() !== `agent-browser ${version}`)
    throw Error("downloaded agent-browser version mismatch");
  await fs.writeFile(
    path.join(staging, "manifest.json"),
    JSON.stringify(
      {
        owner: "openkino-agent-browser-runtime",
        version,
        executable,
        source: sourceURL,
        integrity,
        license: "Apache-2.0",
        sha256: await sha256(path.join(staging, executable)),
      },
      null,
      2,
    ) + "\n",
  );
  await fs.rename(staging, out);
  console.log(`agent-browser runtime prepared: ${out}`);
}
