import { readdir, rm } from "node:fs/promises";
import path from "node:path";

const PLATFORM_PACKAGE = /^claude-agent-sdk-(?:darwin|linux|win32)-(?:arm64|x64|arm64-musl|x64-musl)$/;
export const claudeAgentSdkPlatformPackagePattern = /^\/node_modules\/@anthropic-ai\/claude-agent-sdk-(?:darwin|linux|win32)-(?:arm64|x64|arm64-musl|x64-musl)(?:\/|$)/;

export function isClaudeAgentSdkPlatformPackage(relativePath) {
  const normalized = relativePath.replaceAll(path.sep, "/");
  return claudeAgentSdkPlatformPackagePattern.test(`${normalized}/`);
}

export async function omitClaudeAgentSdkPlatformPackages(nodeModules, { dryRun = false } = {}) {
  const scope = path.join(nodeModules, "@anthropic-ai");
  const names = await readdir(scope);
  const omitted = names.filter((name) => PLATFORM_PACKAGE.test(name));
  if (!dryRun) for (const name of omitted) await rm(path.join(scope, name), { recursive: true });
  return omitted;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const [nodeModules, mode] = process.argv.slice(2);
  const omitted = await omitClaudeAgentSdkPlatformPackages(path.resolve(nodeModules), { dryRun: mode === "--dry-run" });
  console.log(JSON.stringify({ dryRun: mode === "--dry-run", omitted }));
}
