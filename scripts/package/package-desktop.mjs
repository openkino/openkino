import { sealPackagedCreativeSkills } from "../build/build-creative-skills.mjs";
import { packager } from "@electron/packager";
import { createReadStream } from "node:fs";
import { access, copyFile, cp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { signDesktopApp, desktopSigningConfig } from "./sign-desktop.mjs";
import { validateUpscaleRuntime } from "../prepare/image-upscale-runtime.mjs";
import { trimDesktopPackage } from "./trim-desktop-package.mjs";
import { omitBundledAsrBase, omitOptionalRuntimes, trimElectronLocales } from "./slim-desktop-resources.mjs";
import { deduplicatePackagedFonts } from "./deduplicate-packaged-fonts.mjs";
import { assertNoDevMockProvider } from "../build/assert-no-dev-mock-provider.mjs";
import { claudeAgentSdkPlatformPackagePattern } from "./claude-agent-sdk-package-filter.mjs";
import { pruneStagedNodeModules, stageProductionNodeModules } from "./stage-node-modules.mjs";

await assertNoDevMockProvider();
const includesLocalRuntimes = process.platform === "darwin" && process.arch === "arm64";
const otherMacArch = process.arch === "arm64" ? "x64" : "arm64";
if (process.platform === "darwin") desktopSigningConfig();
if (includesLocalRuntimes) {
  await validateUpscaleRuntime(new URL("../../dist-electron/native/image-upscale", import.meta.url).pathname);
  await access(new URL("../../release/asr/manifest.json", import.meta.url)).catch(() => {
    throw new Error("Run npm run prepare:asr before packaging: the desktop must include its offline subtitle runtime.");
  });
  const asrManifest = JSON.parse(await readFile(new URL("../../release/asr/manifest.json", import.meta.url), "utf8"));
  const sourceTimePatchSha = createHash("sha256")
    .update(await readFile(new URL("../asr-source-time-json.patch", import.meta.url)))
    .digest("hex");
  if (
    asrManifest.tokenTimeSpace !== "original-source" ||
    asrManifest.sourceTimeJsonPatchSha256 !== sourceTimePatchSha
  ) {
    throw new Error("Offline subtitle source-time adapter is outdated; run npm run prepare:asr.");
  }
  await access(new URL("../../release/asr/bin/whisper-cli", import.meta.url), 1);
  if (
    createHash("sha1")
      .update(await readFile(new URL("../../release/asr/ggml-base.bin", import.meta.url)))
      .digest("hex") !== "465707469ff3a37a2b9b8d8f89f2f99de7299dac"
  ) {
    throw new Error("Offline subtitle model checksum mismatch; run npm run prepare:asr.");
  }
  if (
    createHash("sha256")
      .update(await readFile(new URL("../../release/asr/ggml-silero-v6.2.0.bin", import.meta.url)))
      .digest("hex") !== "2aa269b785eeb53a82983a20501ddf7c1d9c48e33ab63a41391ac6c9f7fb6987"
  ) {
    throw new Error("Offline speech detector checksum mismatch; run npm run prepare:asr.");
  }
}
for (const name of ["ffmpeg", "ffprobe"]) {
  await access(new URL(`../../release/media/bin/${name}`, import.meta.url), 1).catch(() => {
    throw new Error("Run npm run prepare:media before packaging: the desktop must include its media runtime.");
  });
}
const agentBrowserManifest = JSON.parse(
  await readFile(new URL("../../release/agent-browser/manifest.json", import.meta.url), "utf8").catch(() => {
    throw new Error(
      "Run npm run prepare:agent-browser before packaging: the desktop must include its headless browser runtime.",
    );
  }),
);
await access(new URL(`../../release/agent-browser/${agentBrowserManifest.executable}`, import.meta.url), 1);

execFileSync(process.execPath, [fileURLToPath(new URL("../prepare/stage-film.mjs", import.meta.url))], {
  stdio: "inherit",
});
execFileSync(process.execPath, [fileURLToPath(new URL("../prepare/stage-film-browser.mjs", import.meta.url))], {
  stdio: "inherit",
});
await access(new URL("../../release/node-runtime/node", import.meta.url), 1).catch(() => {
  throw new Error("Missing release/node-runtime/node; run npm run prepare:node-runtime first.");
});

const pkg = JSON.parse(await readFile(new URL("../../package.json", import.meta.url), "utf8"));
const brand = JSON.parse(await readFile(new URL("../../packages/shared/brand.json", import.meta.url), "utf8"));
const customOutput = process.env.OPENKINO_PACKAGE_OUT;
const packageSource = new URL("../..", import.meta.url).pathname;
const packageName = process.env.OPENKINO_PACKAGE_NAME || brand.name;
const packageId = process.env.OPENKINO_PACKAGE_BUNDLE_ID || "app.openkino.desktop";
if (!/^[A-Za-z0-9 -]{1,80}$/.test(packageName) || !/^[A-Za-z0-9.-]+$/.test(packageId)) {
  throw new Error("Invalid package identity");
}
const rawUpdateChannel = process.env.OPENKINO_UPDATE_CHANNEL?.trim();
const updateChannel = rawUpdateChannel || (process.env.OPENKINO_RELEASE_SIGNING === "1" ? "stable" : "");
if (updateChannel && updateChannel !== "stable" && updateChannel !== "test") {
  throw new Error(`Invalid OPENKINO_UPDATE_CHANNEL: ${updateChannel} (expected "stable" or "test")`);
}

let buildCommit = "dev";
try {
  buildCommit = execFileSync("git", ["rev-parse", "--short=7", "HEAD"], {
    cwd: new URL("../..", import.meta.url),
    encoding: "utf8",
  }).trim();
} catch {}

// The repo installs with pnpm's isolated linker; the packager gets a throwaway flat production tree.
const stagedRuntime = await stageProductionNodeModules({ platform: process.platform, arch: process.arch });
await pruneStagedNodeModules(stagedRuntime.nodeModules, [
  /^\/node_modules\/@openai\/codex(?:-darwin-(?:arm64|x64))?(?:\/|$)/,
  new RegExp(`^/node_modules/.*(?:/|-)darwin-${otherMacArch}(?:/|$)`),
  claudeAgentSdkPlatformPackagePattern,
  /^\/node_modules\/pdfjs-dist\/(?:build|web)(?:\/|$)/,
  /^\/node_modules\/@modelcontextprotocol\/sdk\/dist\/(?:esm|cjs)\/examples(?:\/|$)/,
  /^\/node_modules\/@stablelib\/[^/]+\/(?:lib\/)?[^/]+\.test\.[jt]s$/,
]);
for (const requiredModule of [
  "openai/package.json",
  "openai/index.mjs",
  "@earendil-works/pi-ai/dist/api/openai-completions.js",
]) {
  await access(join(stagedRuntime.nodeModules, requiredModule)).catch(() => {
    throw new Error(
      `Missing required cloud Agent runtime module after staging/pruning: node_modules/${requiredModule}`,
    );
  });
}

const outputs = await packager({
  dir: packageSource,
  name: packageName,
  icon: new URL("../../assets/brand/openkino-icon", import.meta.url).pathname,
  appBundleId: packageId,
  extendInfo: {
    LSMinimumSystemVersion: (await readFile(new URL("../macos-deployment-target.txt", import.meta.url), "utf8")).trim(),
  },
  afterCopy: [
    async ({ buildPath }) => {
      for (const directory of ["dist", "dist-electron"]) {
        await cp(join(packageSource, directory), join(buildPath, directory), { recursive: true });
      }
      await cp(stagedRuntime.nodeModules, join(buildPath, "node_modules"), { recursive: true });
      const metadataPath = join(buildPath, "package.json");
      const metadata = JSON.parse(await readFile(metadataPath, "utf8"));
      metadata.canvasStudioDistribution = "openkino";
      metadata.canvasStudioBuildTime = new Date().toISOString();
      metadata.canvasStudioBuildCommit = buildCommit;
      await writeFile(metadataPath, JSON.stringify(metadata, null, 2) + "\n");
    },
  ],
  appCategoryType: "public.app-category.graphics-design",
  protocols: [{ name: "OpenKino canvas element", schemes: [brand.protocolScheme] }],
  platform: process.platform,
  arch: process.arch,
  electronVersion: pkg.devDependencies.electron,
  electronZipDir: process.env.OPENKINO_ELECTRON_ZIP_DIR,
  out: customOutput || "release",
  overwrite: !customOutput,
  asar: false,
  prune: false,
  darwinDarkModeSupport: true,
  extraResource: [
    ...(includesLocalRuntimes ? ["release/asr"] : []),
    "release/media",
    "release/node-runtime",
    "release/film",
    "release/film-browsers",
    "assets/local-audio-denoise",
  ],
  ignore: [/^\/(?!assets(?:\/|$)|package\.json$).+/, /^\/assets\/(?!brand(?:\/|$)|fonts(?:\/|$)).+/],
});

if (process.platform === "darwin") {
  for (const output of outputs) {
    const appPath = join(output, `${packageName}.app`);
    await trimDesktopPackage(join(appPath, "Contents/Resources/app"));
    if (includesLocalRuntimes) await omitBundledAsrBase(join(appPath, "Contents/Resources"));
    for (const directory of ["skills", "plugins/claude/skills", "plugins/codex/skills"]) {
      await sealPackagedCreativeSkills(join(appPath, "Contents/Resources/app/dist-electron", directory));
    }
    await omitOptionalRuntimes(join(appPath, "Contents/Resources"));
    await trimElectronLocales(appPath);
    execFileSync("/usr/bin/ditto", [
      fileURLToPath(new URL("../../release/agent-browser", import.meta.url)),
      join(appPath, "Contents/Resources/agent-browser"),
    ]);
    const iconFile = `${packageName}.icns`;
    await copyFile(
      new URL("../../assets/brand/openkino-icon.icns", import.meta.url),
      join(appPath, "Contents/Resources", iconFile),
    );
    execFileSync("/usr/bin/plutil", [
      "-replace",
      "CFBundleIconFile",
      "-string",
      iconFile,
      join(appPath, "Contents/Info.plist"),
    ]);
    console.log(
      JSON.stringify({ fontDeduplication: await deduplicatePackagedFonts(join(appPath, "Contents/Resources")) }),
    );
    if (updateChannel) {
      await writeFile(
        join(appPath, "Contents/Resources/app-update.yml"),
        `provider: generic\nurl: https://openkino.app/api/updates/${updateChannel}\n`,
      );
    }
    await signDesktopApp(appPath);
    execFileSync(
      "/usr/bin/python3",
      [
        fileURLToPath(new URL("../build/check-macos-min-version.py", import.meta.url)),
        appPath,
        process.arch === "x64" ? "x86_64" : "arm64",
      ],
      {
        stdio: "inherit",
      },
    );
    if (
      process.env.OPENKINO_BUILD_UPDATE_ZIP === "1" ||
      (updateChannel && process.env.OPENKINO_RELEASE_SIGNING === "1")
    ) {
      const zipPath = join(customOutput || "release", `OpenKino-${pkg.version}-${process.arch}-mac.zip`);
      await rm(zipPath, { force: true });
      execFileSync("/usr/bin/ditto", ["-c", "-k", "--sequesterRsrc", "--keepParent", appPath, zipPath], {
        stdio: "inherit",
      });
      const hash = createHash("sha512");
      for await (const chunk of createReadStream(zipPath)) hash.update(chunk);
      const { size } = await stat(zipPath);
      console.log(
        JSON.stringify({
          updateZip: {
            path: zipPath,
            ...(updateChannel ? { channel: updateChannel } : {}),
            version: pkg.version,
            arch: process.arch,
            sha512: hash.digest("base64"),
            size,
          },
        }),
      );
    }
  }
}

await stagedRuntime.cleanup();
console.log("Packaged OpenKino desktop app:\n" + outputs.join("\n"));
