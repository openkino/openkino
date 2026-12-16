import { readdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';

// The cloud Agent (apps/desktop/main/agent/pi-agent.ts) talks openai-completions to the platform gateway, so `openai` is
// required at runtime and MUST NEVER be pruned. pi-ai imports its other provider SDKs lazily per API, so packages reachable
// only through unused providers never load. pi's docs and examples are not runtime files.
const UNUSED_PROVIDER_ROOTS = [
  '@anthropic-ai/sdk',
  '@google/genai',
  '@aws-sdk/client-bedrock-runtime',
  '@smithy/node-http-handler',
];
const PI_AI = 'node_modules/@earendil-works/pi-ai';
// The SDK entry (dist/index.js) never reaches dist/bundle, which serves pi's own CLI and rpc-entry.
const PI_DOCS = [
  'node_modules/@earendil-works/pi-coding-agent/docs',
  'node_modules/@earendil-works/pi-coding-agent/examples',
  'node_modules/@earendil-works/pi-coding-agent/CHANGELOG.md',
  'node_modules/@earendil-works/pi-coding-agent/dist/bundle',
  'node_modules/@earendil-works/pi-ai/README.md',
  'node_modules/@earendil-works/pi-coding-agent/node_modules/diff/release-notes.md',
];
// Source maps and typings of pi's own packages are not runtime files.
const PI_DEV_FILE = /^\/node_modules\/@earendil-works\/.+\.(?:map|d\.ts)$/;

function resolveDependency(packages, from, name) {
  for (let base = from; ; base = base.slice(0, Math.max(0, base.lastIndexOf('/node_modules/')))) {
    const key = `${base ? `${base}/` : ''}node_modules/${name}`;
    if (packages[key]) return key;
    if (!base) throw new Error(`package-lock has no ${name} for ${from}`);
  }
}

function closure(packages, roots, skip) {
  const seen = new Set();
  const stack = [...roots];
  while (stack.length) {
    const key = stack.pop();
    if (seen.has(key)) continue;
    seen.add(key);
    const entry = packages[key];
    for (const name of Object.keys({ ...entry.dependencies, ...entry.optionalDependencies })) {
      if (skip(key, name)) continue;
      // Optional dependencies for other platforms are absent from the lock.
      if (
        entry.optionalDependencies?.[name] &&
        !Object.keys(packages).some(candidate => candidate.endsWith(`node_modules/${name}`))
      )
        continue;
      stack.push(resolveDependency(packages, key, name));
    }
  }
  return seen;
}

/** package-lock keys (node_modules/…) of files the packaged app never loads for the cloud Agent. */
export function unusedPiPackages(lock) {
  const packages = lock.packages;
  const roots = Object.keys(lock.packages[''].dependencies).map(name => `node_modules/${name}`);
  const everything = closure(packages, roots, () => false);
  const used = closure(packages, roots, (from, name) => from === PI_AI && UNUSED_PROVIDER_ROOTS.includes(name));
  return [...[...everything].filter(key => !used.has(key)), ...PI_DOCS].sort();
}

export async function unusedPiPackagePattern(lockPath) {
  const keys = unusedPiPackages(JSON.parse(await readFile(lockPath, 'utf8')));
  const escaped = keys.map(key => key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`^/(?:${escaped.join('|')})(?:/|$)|${PI_DEV_FILE.source}`);
}

export async function omitUnusedPiPackages(lockPath, appRoot) {
  const keys = unusedPiPackages(JSON.parse(await readFile(lockPath, 'utf8')));
  for (const key of keys) await rm(path.join(appRoot, key), { recursive: true, force: true });
  const scope = path.join(appRoot, 'node_modules/@earendil-works');
  for (const file of await readdir(scope, { recursive: true }))
    if (PI_DEV_FILE.test(`/node_modules/@earendil-works/${file}`)) await rm(path.join(scope, file));
  return keys;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const [lockPath, appRoot] = process.argv.slice(2);
  console.log(
    JSON.stringify({ omitted: (await omitUnusedPiPackages(path.resolve(lockPath), path.resolve(appRoot))).length }),
  );
}
